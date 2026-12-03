import { eq, inArray, sql } from "drizzle-orm";
import {
  SpotifyCanvasError,
  fetchCanvasViaPathfinder,
  fetchCanvasesBatch,
  isSpotifyTrackId,
  scrapeSpotifyCanvasHash,
  type SpotifyCanvas,
} from "@repo/music-resolver";
import { db as defaultDb, type DatabaseClient } from "./client.js";
import {
  getSpotifyUserToken,
  isSpotifyUserTokenConfigured,
  refreshSpotifyUserToken,
} from "./jwt-manager.js";
import { spotifyCanvases, type SpotifyCanvasRow } from "./schema/canvases.js";

// How long a lookup result stays good before it is checked again
export const CANVAS_FOUND_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const CANVAS_NONE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

// Minimum gap between Spotify requests from cache-on-miss lookups in this
// process, so a burst of page views can't hammer the account
const ON_MISS_MIN_GAP_MS = 1000;

export type CanvasLookup = Map<string, SpotifyCanvas | null>;

// "canvas" persisted-query hash, scraped again when Spotify rejects it
let pathfinderHash: string | undefined;

async function pathfinderLookup(
  token: string,
  trackId: string,
  timeout?: number,
): Promise<SpotifyCanvas | null> {
  try {
    return await fetchCanvasViaPathfinder(token, trackId, {
      hash: pathfinderHash,
      timeout,
    });
  } catch (err) {
    // HTTP errors (auth, rate limit) aren't a stale hash
    if (err instanceof SpotifyCanvasError && err.status) throw err;
    pathfinderHash = await scrapeSpotifyCanvasHash({ timeout });
    return fetchCanvasViaPathfinder(token, trackId, {
      hash: pathfinderHash,
      timeout,
    });
  }
}

async function lookupWithToken(
  token: string,
  ids: string[],
  timeout?: number,
): Promise<CanvasLookup> {
  const result: CanvasLookup = new Map();

  let batch: Map<string, SpotifyCanvas> | null = null;
  try {
    batch = await fetchCanvasesBatch(token, ids, { timeout });
  } catch (err) {
    // Auth and rate-limit errors apply to Pathfinder too, so don't fall back
    if (
      err instanceof SpotifyCanvasError &&
      (err.isAuthError || err.status === 429)
    ) {
      throw err;
    }
    batch = null;
  }

  // canvaz-cache answers an empty list both for "none of these have a Canvas"
  // and when it stops serving data. Spot-check an empty batch with Pathfinder.
  if (batch && batch.size === 0 && ids.length >= 5) {
    try {
      for (const id of ids.slice(0, 2)) {
        if (await pathfinderLookup(token, id, timeout)) {
          batch = null;
          break;
        }
      }
    } catch (err) {
      if (err instanceof SpotifyCanvasError && err.status === 429) throw err;
      // Pathfinder is unavailable too: trust the empty batch
    }
  }

  if (batch) {
    for (const id of ids) result.set(id, batch.get(id) ?? null);
    return result;
  }

  for (const id of ids) {
    result.set(id, await pathfinderLookup(token, id, timeout));
  }
  return result;
}

// Asks Spotify for the Canvas of each track ID (at most 50). Doesn't touch the
// spotify_canvases table. Throws SpotifyCanvasError on auth or rate-limit errors.
export async function lookupSpotifyCanvases(
  trackIds: string[],
  options?: { db?: DatabaseClient; timeout?: number },
): Promise<CanvasLookup> {
  const client = options?.db || defaultDb;
  const ids = [...new Set(trackIds)].filter(isSpotifyTrackId);
  if (ids.length === 0) return new Map();

  const token = await getSpotifyUserToken(client, options);
  try {
    return await lookupWithToken(token, ids, options?.timeout);
  } catch (err) {
    if (!(err instanceof SpotifyCanvasError) || !err.isAuthError) throw err;
    // The cached token may have been revoked early: get a new one, once
    const fresh = await refreshSpotifyUserToken(client, options);
    return lookupWithToken(fresh, ids, options?.timeout);
  }
}

export async function saveSpotifyCanvases(
  lookup: CanvasLookup,
  dbClient?: DatabaseClient,
): Promise<void> {
  const client = dbClient || defaultDb;
  const now = new Date();
  const rows = [...lookup].map(([spotifyId, canvas]) => ({
    spotifyId,
    canvasUrl: canvas?.url ?? null,
    canvasType: canvas?.type ?? null,
    canvasUri: canvas?.canvasUri ?? null,
    checkedAt: now,
  }));
  if (rows.length === 0) return;

  await client
    .insert(spotifyCanvases)
    .values(rows)
    .onConflictDoUpdate({
      target: spotifyCanvases.spotifyId,
      set: {
        canvasUrl: sql`excluded.canvas_url`,
        canvasType: sql`excluded.canvas_type`,
        canvasUri: sql`excluded.canvas_uri`,
        checkedAt: sql`excluded.checked_at`,
      },
    });
}

export async function getStoredSpotifyCanvases(
  spotifyIds: string[],
  dbClient?: DatabaseClient,
): Promise<Map<string, SpotifyCanvasRow>> {
  const client = dbClient || defaultDb;
  const ids = [...new Set(spotifyIds)];
  if (ids.length === 0) return new Map();
  const rows = await client
    .select()
    .from(spotifyCanvases)
    .where(inArray(spotifyCanvases.spotifyId, ids));
  return new Map(rows.map((r) => [r.spotifyId, r]));
}

export function isCanvasRowFresh(row: SpotifyCanvasRow, now = Date.now()) {
  const maxAge = row.canvasUrl ? CANVAS_FOUND_MAX_AGE_MS : CANVAS_NONE_MAX_AGE_MS;
  return now - new Date(row.checkedAt).getTime() < maxAge;
}

function rowToCanvas(row: SpotifyCanvasRow | undefined): SpotifyCanvas | null {
  if (!row?.canvasUrl) return null;
  return {
    url: row.canvasUrl,
    type: row.canvasType ?? "video",
    canvasUri: row.canvasUri ?? undefined,
  };
}

const inFlight = new Map<string, Promise<SpotifyCanvas | null>>();
let onMissQueue: Promise<unknown> = Promise.resolve();

function spaced<T>(task: () => Promise<T>): Promise<T> {
  const run = onMissQueue.then(task, task);
  onMissQueue = run
    .catch(() => undefined)
    .then(() => new Promise((r) => setTimeout(r, ON_MISS_MIN_GAP_MS)));
  return run;
}

// Cache-on-miss: the stored Canvas when it is fresh, otherwise one lookup that
// is saved for next time. Falls back to whatever is stored (possibly stale)
// when SPOTIFY_SP_DC isn't set or Spotify fails, so callers never see an error.
export async function getSpotifyCanvas(
  spotifyId: string,
  options?: { db?: DatabaseClient; timeout?: number },
): Promise<SpotifyCanvas | null> {
  if (!isSpotifyTrackId(spotifyId)) return null;
  const client = options?.db || defaultDb;

  const [stored] = await client
    .select()
    .from(spotifyCanvases)
    .where(eq(spotifyCanvases.spotifyId, spotifyId))
    .limit(1);
  if (stored && isCanvasRowFresh(stored)) return rowToCanvas(stored);
  if (!isSpotifyUserTokenConfigured()) return rowToCanvas(stored);

  const pending = inFlight.get(spotifyId);
  if (pending) return pending;

  const lookup = spaced(async () => {
    const result = await lookupSpotifyCanvases([spotifyId], options);
    await saveSpotifyCanvases(result, client);
    return result.get(spotifyId) ?? null;
  })
    .catch((err) => {
      console.warn(
        `[spotify-canvas] Lookup failed for ${spotifyId}:`,
        err instanceof Error ? err.message : err,
      );
      return rowToCanvas(stored);
    })
    .finally(() => inFlight.delete(spotifyId));

  inFlight.set(spotifyId, lookup);
  return lookup;
}
