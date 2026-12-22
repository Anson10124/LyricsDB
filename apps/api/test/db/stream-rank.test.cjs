const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { tracks } = require("@repo/database");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const SPOTIFY_ID = "4cOdK2wGLETKBW3PvgPWqT";
const DEEZER_ID = "7654321";

const link = (platform, id, extra) => ({
  platform,
  id,
  url: "",
  isVerified: true,
  score: 1,
  matchReason: "isrc",
  ...extra,
});
const { sync, tracks: service } = createTracks(
  db,
  {
    resolveUrl: async (url) => ({
      sourceUrl: url,
      sourcePlatform: "spotify",
      sourceId: SPOTIFY_ID,
      metadata: {
        id: SPOTIFY_ID,
        type: "song",
        title: "Northern Lights",
        artist: "Aurora Vale",
        artists: ["Aurora Vale"],
        durationMs: 200000,
      },
      query: "Northern Lights Aurora Vale",
      links: {
        spotify: link("spotify", SPOTIFY_ID),
        deezer: link("deezer", DEEZER_ID, { raw: { rank: 812345 } }),
      },
    }),
  },
  stubs.storageService,
  { consume() {}, tryConsume: () => true },
  stubs.activityService,
);
sync.lyricsEngine = { resolveLyrics: async () => null };

beforeEach(() => emptyTables(db));

const query = { platform: "spotify", id: SPOTIFY_ID };
for (const [way, add] of [
  ["the API", () => service.getOrSyncTrack(query)],
  ["the website's stream", () => service.streamLyrics(query, () => {})],
]) {
  test(`a song added through ${way} keeps the Deezer rank it came with`, async () => {
    await add();
    const [row] = await db.select().from(tracks);
    assert.equal(row.deezerId, DEEZER_ID);
    assert.equal(row.deezerRank, 812345);
    assert.ok(row.deezerRankCheckedAt);
  });
}
