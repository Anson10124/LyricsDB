const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, tracks } = require("@repo/database");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

// Stored tracks are resolved again without anyone asking: an import still
// missing its details, or a song whose lyrics weren't found last time. What the
// row already holds has to survive that.

const db = connectTestDatabase();

// IDs and words are invented
const FIRST_SPOTIFY_ID = "A".repeat(22);
const OTHER_SPOTIFY_ID = "B".repeat(22);
const DEEZER_ID = "7654321";
const lyrics = [[[1, 1000, 350, "Zorb "], [1, 1400, 350, "ul"]], [[1, 5000, 350, "Melo"]]];

async function storedTrack(values) {
  const [row] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      spotifyId: FIRST_SPOTIFY_ID,
      deezerId: DEEZER_ID,
      lyrics,
      lyricsType: "word",
      lyricsProvider: "community",
      ...values,
    })
    .returning();
  return row;
}

// Resolves the stored track again. The resolver finds the same recording, with
// another release's Spotify ID; a lyrics search would find other lyrics.
async function resync({ storageService = stubs.storageService, details = {} } = {}) {
  const purged = [];
  let lyricsSearches = 0;
  const { sync } = createTracks(
    db,
    {
      resolveUrl: async () => ({
        sourcePlatform: "deezer",
        metadata: {
          id: DEEZER_ID,
          title: "Northern Lights",
          artist: "Aurora Vale",
          artists: ["Aurora Vale"],
          durationMs: 200000,
          type: "song",
          ...details,
        },
        links: {
          deezer: { platform: "deezer", id: DEEZER_ID, isVerified: true, matchReason: "direct" },
          spotify: { platform: "spotify", id: OTHER_SPOTIFY_ID, isVerified: true, score: 1 },
        },
      }),
    },
    storageService,
    stubs.ipRateLimiter,
    stubs.activityService,
  );
  sync.cdnCache = { purgeTracks: (...ids) => purged.push(...ids) };
  sync.lyricsEngine = {
    resolveLyrics: async () => {
      lyricsSearches++;
      return { provider: "Other", lyricsType: "line", lyrics: [[[1, 0, 900, "Quin"]]] };
    },
  };
  await sync.syncDeduped(`deezer:${DEEZER_ID}`, `https://www.deezer.com/track/${DEEZER_ID}`);
  const rows = await db.select().from(tracks);
  assert.equal(rows.length, 1, "the stored row is updated, not duplicated");
  return { row: rows[0], purged, lyricsSearches };
}

beforeEach(() => emptyTables(db));

test("a re-sync keeps a track's verified mark and the platform IDs it already has", async () => {
  await storedTrack({ isVerified: true, needsEnrichment: true });

  const { row } = await resync();

  assert.equal(row.needsEnrichment, false, "the re-sync was saved");
  assert.equal(row.isVerified, true);
  assert.equal(row.spotifyId, FIRST_SPOTIFY_ID);
});

test("a re-sync keeps lyrics that are in object storage instead of searching again", async () => {
  await storedTrack({ lyrics: null, lyricsStoragePath: "lyrics/edited.json" });

  const { row, lyricsSearches } = await resync({
    storageService: {
      isConfigured: () => true,
      getLyrics: async () => lyrics,
      saveLyrics: async () => "lyrics/found-again.json",
    },
  });

  assert.equal(lyricsSearches, 0);
  assert.equal(row.lyricsStoragePath, "lyrics/edited.json");
  assert.equal(row.lyricsProvider, "community");
});

test("a re-synced track is purged from the CDN", async () => {
  const stored = await storedTrack({ needsEnrichment: true });

  const { purged } = await resync();

  assert.deepEqual(purged, [stored.id]);
});

test("a track without a title or an artist is not saved", async () => {
  const { sync } = createTracks(db, {}, stubs.storageService, stubs.ipRateLimiter, stubs.activityService);
  const details = { title: "Northern Lights", artists: ["Aurora Vale"], durationMs: 200000 };

  await assert.rejects(sync.safeSaveTrack({ ...details, title: "  " }), /title cannot be empty/);
  await assert.rejects(sync.safeSaveTrack({ ...details, artists: [" "] }), /artists list cannot be empty/);

  assert.equal((await db.select().from(tracks).where(eq(tracks.durationMs, 200000))).length, 0);
});
