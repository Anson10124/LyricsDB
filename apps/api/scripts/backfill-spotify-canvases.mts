// Looks up the Spotify Canvas of every track that has a Spotify ID and stores the
// result (including "no Canvas") in tracks.artwork.canvas. Slow on purpose, so the
// account behind SPOTIFY_SP_DC isn't flagged, and resumable: tracks already
// checked are skipped, so stopping (Ctrl+C) and starting again carries on.
//
// Needs SPOTIFY_SP_DC (sp_dc cookie of a spare Spotify account) and DATABASE_URL.
// Run from apps/api after `pnpm build` so the workspace packages are up to date:
//
//   node --env-file=../../.env scripts/backfill-spotify-canvases.mts
//
// Options:
//   --limit=N         stop after N tracks (default: all)
//   --delay=MS        pause between batches (default: 4000)
//   --batch=N         tracks per request, at most 50 (default: 50)
//   --recheck-days=N  also re-check tracks checked more than N days ago
//   --dry-run         look up and print, but don't write to the database
import {
  createDatabaseClient,
  isSpotifyUserTokenConfigured,
  lookupSpotifyCanvases,
  saveSpotifyCanvases,
  sql,
} from "@repo/database";
import { SpotifyCanvasError } from "@repo/music-resolver";

const db = createDatabaseClient();

function option(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

const limit = Number(option("limit") ?? Infinity);
const delayMs = Number(option("delay") ?? 4000);
const batchSize = Math.min(50, Math.max(1, Number(option("batch") ?? 50)));
const recheckDays = option("recheck-days");
const dryRun = process.argv.includes("--dry-run");

const MAX_CONSECUTIVE_FAILURES = 5;

let stopping = false;
process.on("SIGINT", () => {
  if (stopping) process.exit(130);
  stopping = true;
  console.log("\nStopping after this batch (Ctrl+C again to quit now)...");
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Keyset pagination on spotify_id, so rows written meanwhile don't shift pages
async function nextBatch(after: string): Promise<string[]> {
  const due = recheckDays
    ? sql`(t.artwork->'canvas' IS NULL OR (t.artwork->'canvas'->>'checkedAt')::timestamptz < now() - make_interval(days => ${Number(recheckDays)}))`
    : sql`t.artwork->'canvas' IS NULL`;

  // spotify_id is unique, so no DISTINCT is needed
  const rows = await db.execute<{ spotify_id: string }>(sql`
    SELECT t.spotify_id
    FROM tracks t
    WHERE t.spotify_id > ${after}
      AND t.spotify_id ~ '^[0-9A-Za-z]{22}$'
      AND ${due}
    ORDER BY t.spotify_id
    LIMIT ${batchSize}
  `);
  return rows.map((r) => r.spotify_id);
}

async function main(): Promise<void> {
  if (!isSpotifyUserTokenConfigured()) {
    console.error("SPOTIFY_SP_DC is not set.");
    process.exit(1);
  }

  const [{ remaining }] = await db.execute<{ remaining: number }>(sql`
    SELECT count(*)::int AS remaining
    FROM tracks t
    WHERE t.spotify_id ~ '^[0-9A-Za-z]{22}$' AND t.artwork->'canvas' IS NULL
  `);
  console.log(
    `${remaining} tracks never checked. Batches of ${batchSize}, ${delayMs} ms apart${dryRun ? " (dry run)" : ""}.`,
  );

  let after = "";
  let checked = 0;
  let found = 0;
  let images = 0;
  let failures = 0;
  const started = Date.now();

  while (!stopping && checked < limit) {
    const ids = (await nextBatch(after)).slice(0, limit - checked);
    if (ids.length === 0) break;

    try {
      const result = await lookupSpotifyCanvases(ids, { db, timeout: 20000 });
      if (!dryRun) await saveSpotifyCanvases(result, db);

      for (const canvas of result.values()) {
        if (!canvas) continue;
        found++;
        if (canvas.type === "image") images++;
        if (dryRun) console.log(canvas.url);
      }
      checked += ids.length;
      after = ids[ids.length - 1]!;
      failures = 0;

      const perHour = Math.round((checked / (Date.now() - started)) * 3_600_000);
      console.log(
        `checked ${checked}, with Canvas ${found} (${images} still images), ~${perHour}/h`,
      );
    } catch (err) {
      failures++;
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof SpotifyCanvasError && err.isAuthError) {
        console.error(
          `Spotify refused the logged-in token (${message}). The sp_dc cookie may be logged out or the account blocked. Stopping.`,
        );
        break;
      }
      if (failures >= MAX_CONSECUTIVE_FAILURES) {
        console.error(`${failures} failures in a row (${message}). Stopping.`);
        break;
      }
      const retryAfter =
        err instanceof SpotifyCanvasError ? err.retryAfterMs : undefined;
      const backoff = Math.max(retryAfter ?? 0, delayMs * 2 ** failures);
      console.warn(`Batch failed (${message}); retrying in ${Math.round(backoff / 1000)} s`);
      await sleep(backoff);
      continue;
    }

    if (!stopping) await sleep(delayMs);
  }

  console.log(
    `Done: checked ${checked}, with Canvas ${found}. Run again to continue.`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
