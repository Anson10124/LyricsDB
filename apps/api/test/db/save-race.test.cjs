const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, tracks } = require("@repo/database");
const { TrackEditService } = require("../../dist/tracks/track-edit.service.js");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

// A live sync reads the track, searches providers for seconds, then writes. What
// people changed on the track in between must survive that write.

const db = connectTestDatabase();
const SPOTIFY_ID = "4cOdK2wGLETKBW3PvgPWqT";
const DEEZER_ID = "7654321";
const HOUR = 3_600_000;

const communityLyrics = [
  [[1, 1000, 500, "Written "], [1, 1500, 500, "by "], [1, 2000, 500, "hand"]],
];
const providerLyrics = [[[1, 1000, 1500, "From a provider"]]];

const resolverService = {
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
      // New to the stored row, so every test can tell that the sync did save
      deezer: {
        platform: "deezer",
        id: DEEZER_ID,
        url: `https://www.deezer.com/track/${DEEZER_ID}`,
        isVerified: true,
        score: 1,
        matchReason: "isrc",
      },
      spotify: {
        platform: "spotify",
        id: SPOTIFY_ID,
        url,
        isVerified: true,
        score: 1,
        matchReason: "direct",
      },
    },
  }),
};

const ipRateLimiter = { consume() {}, tryConsume: () => true };

// `during` runs while the lyrics search is under way
function syncing(during, found) {
  const services = createTracks(
    db,
    resolverService,
    stubs.storageService,
    ipRateLimiter,
    stubs.activityService,
  );
  services.sync.lyricsEngine = {
    resolveLyrics: async () => {
      await during();
      return found;
    },
  };
  return services;
}

const edits = new TrackEditService(db, stubs.storageService, ipRateLimiter, {});

// A stored song without lyrics whose last search was two hours ago, so any
// request for it searches again
async function songWithoutLyrics(values = {}) {
  const [row] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      spotifyId: SPOTIFY_ID,
      updatedAt: new Date(Date.now() - 2 * HOUR),
      ...values,
    })
    .returning();
  return row;
}

// The row after the sync, which must have written what it resolved
async function savedTrack(id) {
  const [row] = await db.select().from(tracks).where(eq(tracks.id, id));
  assert.equal(row.deezerId, DEEZER_ID, "the sync didn't save");
  return row;
}

beforeEach(() => emptyTables(db));

test("lyrics someone adds while a search that finds nothing runs are kept", async () => {
  const stored = await songWithoutLyrics();
  const { tracks: api } = syncing(
    () => edits.editTrack(stored.id, { lyrics: communityLyrics }),
    null,
  );

  await api.getOrSyncTrack({ platform: "spotify", id: SPOTIFY_ID });

  const after = await savedTrack(stored.id);
  assert.deepEqual(after.lyrics, communityLyrics);
  assert.equal(after.lyricsProvider, "community");
});

test("lyrics someone adds while a search that finds others runs are kept", async () => {
  const stored = await songWithoutLyrics();
  const { tracks: api } = syncing(
    () => edits.editTrack(stored.id, { lyrics: communityLyrics }),
    { provider: "lrclib", lyricsType: "line", lyrics: providerLyrics },
  );

  await api.getOrSyncTrack({ platform: "spotify", id: SPOTIFY_ID });

  const after = await savedTrack(stored.id);
  assert.deepEqual(after.lyrics, communityLyrics);
  assert.equal(after.lyricsProvider, "community");
});

test("the website's lyrics stream keeps lyrics added while it searches", async () => {
  const stored = await songWithoutLyrics();
  const { tracks: api } = syncing(
    () => edits.editTrack(stored.id, { lyrics: communityLyrics }),
    { provider: "lrclib", lyricsType: "line", lyrics: providerLyrics },
  );

  const events = [];
  await api.streamLyrics({ platform: "spotify", id: SPOTIFY_ID }, (e) => events.push(e));

  const after = await savedTrack(stored.id);
  assert.deepEqual(after.lyrics, communityLyrics);
  assert.equal(after.lyricsProvider, "community");
  assert.equal(events.at(-1).stage, "done");
});

test("a refresh doesn't replace lyrics someone edited while it was searching", async () => {
  const stored = await songWithoutLyrics({
    lyrics: providerLyrics,
    lyricsType: "line",
    lyricsProvider: "lrclib",
  });
  const { tracks: api } = syncing(
    () => edits.editTrack(stored.id, { lyrics: communityLyrics }),
    { provider: "netease", lyricsType: "line", lyrics: providerLyrics },
  );

  await api.streamLyrics(
    { platform: "spotify", id: SPOTIFY_ID, forceRefresh: true },
    () => {},
  );

  const after = await savedTrack(stored.id);
  assert.deepEqual(after.lyrics, communityLyrics);
  assert.equal(after.lyricsProvider, "community");
});

test("a platform ID removed while a search runs isn't put back", async () => {
  const stored = await songWithoutLyrics({ neteaseId: "1234567" });
  const { tracks: api } = syncing(
    () => edits.editTrack(stored.id, { ids: { neteaseId: null } }),
    null,
  );

  await api.getOrSyncTrack({ platform: "spotify", id: SPOTIFY_ID });

  assert.equal((await savedTrack(stored.id)).neteaseId, null);
});

test("a track verified while a search runs stays verified, with its lyrics", async () => {
  const stored = await songWithoutLyrics({
    lyrics: communityLyrics,
    lyricsType: "word",
    lyricsProvider: "lrclib",
  });
  const { tracks: api } = syncing(() => api.setVerified(stored.id, true), {
    provider: "netease",
    lyricsType: "line",
    lyrics: providerLyrics,
  });

  await api.streamLyrics(
    { platform: "spotify", id: SPOTIFY_ID, forceRefresh: true },
    () => {},
  );

  const after = await savedTrack(stored.id);
  assert.equal(after.isVerified, true);
  assert.deepEqual(after.lyrics, communityLyrics);
});
