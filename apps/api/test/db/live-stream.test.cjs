const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { trackLyricLayers, trackPlatformIds, tracks } = require("@repo/database");
const { LyricLayersService } = require("../../dist/tracks/lyric-layers.service.js");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

// A song that isn't stored yet, looked up through the live stream (what the
// website uses), with the resolver and the lyrics sources stood in for

const db = connectTestDatabase();

const DEEZER_ID = "7654321";
const VIDEO_ID = "videovideov";
// Invented words
const lyrics = [[[1, 1000, 350, "Zorb "], [1, 1400, 350, "ul"]], [[1, 5000, 350, "Melo"]]];

beforeEach(() => emptyTables(db));

test("a live lookup sends the lyrics, and stores the song, its translation and the ID asked for", async () => {
  const { lyricsQuery, sync } = createTracks(
    db,
    {
      // A music video: the song itself is another recording's ID
      resolveUrl: async () => ({
        sourcePlatform: "youtube",
        source: { platform: "youtube", id: VIDEO_ID, kind: "omv", timingReliable: false },
        metadata: {
          title: "Northern Lights",
          artist: "Aurora Vale",
          artists: ["Aurora Vale"],
          durationMs: 200000,
          type: "song",
        },
        links: { deezer: { platform: "deezer", id: DEEZER_ID, isVerified: true, score: 1 } },
      }),
    },
    stubs.storageService,
    stubs.ipRateLimiter,
    stubs.activityService,
  );
  sync.canvas = { refreshInBackground() {} };
  sync.lyricLayers = new LyricLayersService(db);
  sync.lyricsEngine = {
    resolveLyrics: async () => ({
      provider: "netease",
      lyricsType: "word",
      lyrics,
      layers: [
        {
          kind: "translation",
          lang: "en",
          sourceLang: null,
          source: "netease",
          authorship: "human",
          sourceLines: [
            { startMs: 1000, text: "one", originalText: "Zorb ul" },
            { startMs: 5000, text: "two", originalText: "Melo" },
          ],
          meta: {},
        },
      ],
    }),
  };

  const events = [];
  await lyricsQuery.streamLyrics({ platform: "youtube", id: VIDEO_ID }, (event) => events.push(event));

  const last = events.at(-1);
  assert.equal(last.stage, "done", JSON.stringify(last));
  assert.deepEqual(last.data.lyrics, lyrics);
  // The video may have an intro the song doesn't
  assert.equal(last.data.source.timingReliable, false);

  const [track] = await db.select().from(tracks);
  assert.equal(track.id, last.data.track.id);
  assert.deepEqual(track.lyrics, lyrics);
  assert.equal(track.youtubeId, null, "the video isn't the song's own ID");
  const ids = await db.select().from(trackPlatformIds);
  assert.deepEqual(
    ids.map((row) => `${row.platform}:${row.platformId}`).sort(),
    [`deezer:${DEEZER_ID}`, `youtube:${VIDEO_ID}`],
  );
  const layers = await db.select().from(trackLyricLayers);
  assert.deepEqual(layers.map((layer) => [layer.lang, layer.lines]), [["en", ["one", "two"]]]);
});
