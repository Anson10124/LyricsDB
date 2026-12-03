// Live check of the Spotify Canvas routes, without a database.
// Needs SPOTIFY_SP_DC in the environment. Prints no secrets.
//
//   pnpm --filter @repo/music-resolver build
//   cd packages/music-resolver && pnpm exec tsx scripts/canvas-live-check.ts [trackId ...]
import {
  fetchCanvasViaPathfinder,
  fetchCanvasesBatch,
  scrapeSpotifyCanvasHash,
} from "../src/utils/spotify-canvas.js";
import { fetchSpotifyUserToken } from "../src/utils/totp.js";

const ids = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "3OHfY25tqY28d16oZczHc8", // has a Canvas
      "7qiZfU4dY1lWllzX7mPBI3", // Shape of You, has a Canvas
      "0VjIjW4GlUZAMYd2vXMi3b", // Blinding Lights, no Canvas
    ];

const spDc = process.env.SPOTIFY_SP_DC?.trim();
if (!spDc) {
  console.error("Set SPOTIFY_SP_DC first.");
  process.exit(1);
}

const token = await fetchSpotifyUserToken({ spDc });
console.log(`token ok, anonymous: ${token.isAnonymous}`);

try {
  const batch = await fetchCanvasesBatch(token.accessToken, ids);
  console.log("\ncanvaz-cache (batch):");
  for (const id of ids) console.log(`  ${id}  ${batch.get(id)?.url ?? "no canvas"}`);
} catch (err) {
  console.log(`\ncanvaz-cache failed: ${(err as Error).message}`);
}

let hash: string | undefined;
try {
  hash = await scrapeSpotifyCanvasHash();
  console.log(`\nscraped canvas hash: ${hash}`);
} catch (err) {
  console.log(`\nhash scrape failed (using default): ${(err as Error).message}`);
}

console.log("\nPathfinder:");
for (const id of ids) {
  try {
    const c = await fetchCanvasViaPathfinder(token.accessToken, id, { hash });
    console.log(`  ${id}  ${c?.url ?? "no canvas"}`);
  } catch (err) {
    console.log(`  ${id}  failed: ${(err as Error).message}`);
  }
}
