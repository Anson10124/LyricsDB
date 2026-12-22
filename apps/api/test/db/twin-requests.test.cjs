const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { tracks, trackRejectedPlatformIds } = require("@repo/database");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

// Two requests for one new song at the same time. The second is still searching
// for lyrics when the first is saved.

const db = connectTestDatabase();
const SPOTIFY_ID = "4cOdK2wGLETKBW3PvgPWqT";
const DEEZER_ID = "7654321";
const LYRICS = [[[1, 1000, 1500, "Hello world"]]];

const link = (platform, id, direct) => ({
  platform,
  id,
  url: "",
  isVerified: true,
  score: 1,
  matchReason: direct ? "direct" : "isrc",
});
const resolverService = {
  resolveUrl: async (url) => {
    const sourcePlatform = url.includes("deezer") ? "deezer" : "spotify";
    return {
      sourceUrl: url,
      sourcePlatform,
      metadata: {
        id: sourcePlatform === "deezer" ? DEEZER_ID : SPOTIFY_ID,
        type: "song",
        title: "Northern Lights",
        artist: "Aurora Vale",
        artists: ["Aurora Vale"],
        durationMs: 200000,
      },
      links: {
        spotify: link("spotify", SPOTIFY_ID, sourcePlatform === "spotify"),
        deezer: link("deezer", DEEZER_ID, sourcePlatform === "deezer"),
      },
    };
  },
};

const bySpotify = { platform: "spotify", id: SPOTIFY_ID };
const byDeezer = { platform: "deezer", id: DEEZER_ID };
const viaApi = (query) => (services) => services.tracks.getOrSyncTrack(query);
const viaStream = (query) => async (services) => {
  let track;
  await services.tracks.streamLyrics(query, (event) => {
    if (event.stage === "done") track = event.data.track;
    assert.notEqual(event.stage, "error", event.data?.error);
  });
  return track;
};

// Runs both requests; the one whose lyrics search starts second also ends second
async function together(...requests) {
  const services = createTracks(
    db,
    resolverService,
    stubs.storageService,
    { consume() {}, tryConsume: () => true },
    stubs.activityService,
  );
  let searches = 0;
  let release;
  const firstSaved = new Promise((resolve) => (release = resolve));
  let bothSearching;
  const started = new Promise((resolve) => (bothSearching = resolve));
  services.sync.lyricsEngine = {
    resolveLyrics: async () => {
      if (++searches === 2) {
        bothSearching();
        await firstSaved;
      }
      await started;
      return { lyrics: LYRICS, lyricsType: "line", provider: "lrclib" };
    },
  };
  const running = requests.map((request) => request(services));
  await Promise.race(running);
  release();
  const answers = await Promise.all(running);
  assert.equal(searches, 2, "both requests searched for lyrics");
  return answers;
}

beforeEach(() => emptyTables(db));

for (const [name, first, second] of [
  ["by its Spotify and its Deezer ID", viaApi(bySpotify), viaApi(byDeezer)],
  ["in two browser tabs", viaStream(bySpotify), viaStream(bySpotify)],
  ["through the website and the API", viaStream(bySpotify), viaApi(bySpotify)],
]) {
  test(`a new song asked for twice at once ${name} is stored once`, async () => {
    const [a, b] = await together(first, second);

    const rows = await db.select().from(tracks);
    assert.deepEqual(
      rows.map((row) => [row.title, row.spotifyId, row.deezerId]),
      [["Northern Lights", SPOTIFY_ID, DEEZER_ID]],
    );
    assert.equal(a.id, b.id);
  });
}

test("a song a person said is not this ID stays a track of its own", async () => {
  const [stored] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      spotifyId: SPOTIFY_ID,
      lyrics: LYRICS,
      lyricsType: "line",
    })
    .returning();
  await db.insert(trackRejectedPlatformIds).values({
    trackId: stored.id,
    platform: "deezer",
    platformId: DEEZER_ID,
  });
  const { sync, tracks: service } = createTracks(
    db,
    resolverService,
    stubs.storageService,
    { consume() {}, tryConsume: () => true },
    stubs.activityService,
  );
  sync.lyricsEngine = { resolveLyrics: async () => null };

  const other = await service.getOrSyncTrack(byDeezer);
  assert.notEqual(other.id, stored.id);
  assert.equal(other.deezerId, DEEZER_ID);
  assert.equal(other.spotifyId, null);
});
