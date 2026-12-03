import { sql } from "drizzle-orm";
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
import type { ArtworkMetadata, StoredSpotifyCanvas } from "@repo/types";

// How long a lookup result stays good before it is checked again
export const CANVAS_FOUND_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const CANVAS_NONE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

// Minimum gap between Spotify requests from cache-on-miss lookups in this
// process, so a burst of page views can't hammer the account
const ON_MISS_MIN_GAP_MS = 1000;

// How long cache-on-miss lookups stop after Spotify refuses one, so page views
// can't keep hitting a rate-limited or logged-out account
export const CANVAS_RATE_LIMIT_PAUSE_MS = 5 * 60 * 1000;
export const CANVAS_AUTH_PAUSE_MS = 60 * 60 * 1000;

let pausedUntil = 0;

function pauseAfter(err: unknown): void {
  if (!(err instanceof SpotifyCanvasError)) return;
  let pause = 0;
  if (err.status === 429) {
    pause = Math.max(err.retryAfterMs ?? 0, CANVAS_RATE_LIMIT_PAUSE_MS);
  } else if (err.isAuthError) {
    pause = CANVAS_AUTH_PAUSE_MS;
  }
  if (pause) pausedUntil = Math.max(pausedUntil, Date.now() + pause);
}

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
// stored artwork. Throws SpotifyCanvasError on auth or rate-limit errors.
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

// The stored form of a lookup result, kept in tracks.artwork.canvas
export function toStoredCanvas(
  canvas: SpotifyCanvas | null,
  checkedAt = new Date(),
): StoredSpotifyCanvas {
  return canvas
    ? { url: canvas.url, type: canvas.type, checkedAt: checkedAt.toISOString() }
    : { url: null, checkedAt: checkedAt.toISOString() };
}

// Writes lookup results into tracks.artwork.canvas of the tracks with these
// Spotify IDs, in one statement. jsonb_set changes only the canvas key, so
// artwork written meanwhile isn't overwritten, and updated_at is left alone
// (a Canvas lookup isn't an edit of the track).
export async function saveSpotifyCanvases(
  lookup: CanvasLookup,
  dbClient?: DatabaseClient,
): Promise<void> {
  const client = dbClient || defaultDb;
  const now = new Date();
  const values = [...lookup].map(
    ([spotifyId, canvas]) =>
      sql`(${spotifyId}, ${JSON.stringify(toStoredCanvas(canvas, now))}::jsonb)`,
  );
  if (values.length === 0) return;

  await client.execute(sql`
    UPDATE tracks AS t
    SET artwork = jsonb_set(COALESCE(t.artwork, '{}'::jsonb), '{canvas}', v.canvas)
    FROM (VALUES ${sql.join(values, sql`, `)}) AS v(spotify_id, canvas)
    WHERE t.spotify_id = v.spotify_id
  `);
}

export function isCanvasFresh(
  canvas: StoredSpotifyCanvas | null | undefined,
  now = Date.now(),
): boolean {
  if (!canvas?.checkedAt) return false;
  const checked = new Date(canvas.checkedAt).getTime();
  if (Number.isNaN(checked)) return false;
  const maxAge = canvas.url ? CANVAS_FOUND_MAX_AGE_MS : CANVAS_NONE_MAX_AGE_MS;
  return now - checked < maxAge;
}

export function canvasFromArtwork(
  artwork: ArtworkMetadata | null | undefined,
): SpotifyCanvas | null {
  const stored = artwork?.canvas;
  if (!stored?.url) return null;
  return { url: stored.url, type: stored.type ?? "video" };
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

// Cache-on-miss for one track: its stored Canvas when fresh, otherwise one
// lookup that is saved into its artwork for next time. Falls back to what is
// stored (possibly outdated) when SPOTIFY_SP_DC isn't set or Spotify fails, so
// callers never see an error. Pass the track row the caller already has.
export async function getSpotifyCanvas(
  track: { spotifyId?: string | null; artwork?: ArtworkMetadata | null },
  options?: { db?: DatabaseClient; timeout?: number },
): Promise<SpotifyCanvas | null> {
  const spotifyId = track.spotifyId;
  const stored = canvasFromArtwork(track.artwork);
  if (!spotifyId || !isSpotifyTrackId(spotifyId)) return null;
  if (isCanvasFresh(track.artwork?.canvas)) return stored;
  if (!isSpotifyUserTokenConfigured()) return stored;
  if (Date.now() < pausedUntil) return stored;

  const pending = inFlight.get(spotifyId);
  if (pending) return pending;

  const client = options?.db || defaultDb;
  const lookup = spaced(async () => {
    // Lookups queued before the pause began are dropped too
    if (Date.now() < pausedUntil) return stored;
    const result = await lookupSpotifyCanvases([spotifyId], options);
    await saveSpotifyCanvases(result, client);
    return result.get(spotifyId) ?? null;
  })
    .catch((err) => {
      pauseAfter(err);
      console.warn(
        `[spotify-canvas] Lookup failed for ${spotifyId}:`,
        err instanceof Error ? err.message : err,
      );
      return stored;
    })
    .finally(() => inFlight.delete(spotifyId));

  inFlight.set(spotifyId, lookup);
  return lookup;
}
