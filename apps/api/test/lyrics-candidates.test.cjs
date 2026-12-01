const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  CACHE_MAX_ENTRIES,
  LyricsCandidatesService,
} = require("../dist/tracks/lyrics-candidates.service.js");
const { TracksController } = require("../dist/tracks/tracks.controller.js");

const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";
const lyrics = [
  [[1, 1000, 500, "Hello "], [1, 1500, 500, "world "]],
  [[1, 170000, 1000, "Last "]],
];

function baseTrack(overrides = {}) {
  return {
    id: TRACK_ID,
    title: "Example",
    artists: ["Someone", "Guest"],
    album: "Album",
    durationMs: 180000,
    needsEnrichment: false,
    isVerified: false,
    lyricsProvider: "netease",
    isrc: "USRC17607839",
    spotifyId: "4cOdK2wGLETKBW3PvgPWqT",
    appleMusicId: null,
    deezerId: "3135556",
    neteaseId: null,
    qqMusicId: null,
    youtubeId: null,
    ...overrides,
  };
}

// Only select() exists, so any write would throw
function fakeDb(track) {
  const q = { from: () => q, where: () => q, limit: async () => [track].filter(Boolean) };
  return { select: () => q };
}

const candidate = (overrides = {}) => ({
  source: "netease-yrc",
  provider: "netease",
  lyricsType: "word",
  lyrics,
  isComplete: true,
  lineCount: 2,
  rating: 64.4,
  hasTranslation: true,
  ...overrides,
});

function createService(track, answer = [candidate()]) {
  const service = new LyricsCandidatesService(fakeDb(track));
  const calls = [];
  service.lyricsEngine = {
    listCandidates: async (context) => {
      calls.push(context);
      return typeof answer === "function" ? answer() : answer;
    },
  };
  return { service, calls };
}

test("looks up by the stored details and IDs, and shapes the list for the editor", async () => {
  const { service, calls } = createService(baseTrack());
  const { candidates } = await service.list(TRACK_ID);
  assert.deepEqual(calls, [
    {
      title: "Example",
      artist: "Someone",
      artists: ["Someone", "Guest"],
      album: "Album",
      durationMs: 180000,
      isrc: "USRC17607839",
      deezerId: "3135556",
      neteaseId: undefined,
      qqMusicId: undefined,
      appleMusicId: undefined,
      spotifyId: "4cOdK2wGLETKBW3PvgPWqT",
    },
  ]);
  assert.deepEqual(candidates, [
    {
      id: "netease-yrc",
      provider: "netease",
      lyricsType: "word",
      score: 64,
      isComplete: true,
      lineCount: 2,
      hasTranslation: true,
      hasRomaji: false,
      lyrics,
    },
  ]);
});

test("community-edited tracks can be compared, verified and unknown ones can't", async () => {
  const edited = createService(baseTrack({ lyricsProvider: "community" }));
  assert.equal((await edited.service.list(TRACK_ID)).candidates.length, 1);

  const verified = createService(baseTrack({ isVerified: true }));
  await assert.rejects(verified.service.list(TRACK_ID), (err) => err.getStatus() === 409);
  const missing = createService(null);
  await assert.rejects(missing.service.list(TRACK_ID), (err) => err.getStatus() === 404);
  assert.equal(verified.calls.length + missing.calls.length, 0);
});

test("leaves out an imported row's placeholder duration", async () => {
  const { service, calls } = createService(baseTrack({ needsEnrichment: true, durationMs: 1 }));
  await service.list(TRACK_ID);
  assert.equal(calls[0].durationMs, undefined);
});

test("a stretched last word is cut to what an edit accepts; invalid lyrics are dropped", async () => {
  const { service } = createService(baseTrack(), [
    candidate({ lyrics: [[[1, 170000, 90000, "Last "]]] }),
    candidate({ source: "broken", lyrics: [[[1, 0, 100, "   "]]] }),
  ]);
  const { candidates } = await service.list(TRACK_ID);
  assert.equal(candidates.length, 1);
  // 180s plus the 5% tolerance
  assert.deepEqual(candidates[0].lyrics, [[[1, 170000, 19000, "Last "]]]);
});

test("repeat requests share one lookup, until an ID it uses changes", async () => {
  const { service, calls } = createService(baseTrack());
  await Promise.all([service.list(TRACK_ID), service.list(TRACK_ID)]);
  await service.list(TRACK_ID);
  assert.equal(calls.length, 1);
  service.db = fakeDb(baseTrack({ neteaseId: "123" }));
  await service.list(TRACK_ID);
  assert.equal(calls.length, 2);
});

test("empty lists and failures are not kept", async () => {
  const answers = [
    () => [],
    () => {
      throw new Error("engine failed");
    },
    () => [candidate()],
  ];
  const { service } = createService(baseTrack(), () => answers.shift()());
  assert.deepEqual(await service.list(TRACK_ID), { candidates: [] });
  await assert.rejects(service.list(TRACK_ID), /engine failed/);
  assert.equal((await service.list(TRACK_ID)).candidates.length, 1);
});

test("after a timeout, what was found is returned but not kept; nothing found is a 504", async () => {
  const slow = (result) => () => new Promise((r) => setTimeout(() => r(result), 40));
  const answers = [slow([candidate()]), slow([])];
  const { service, calls } = createService(baseTrack(), () => answers.shift()());
  service.sourcesTimeoutMs = 10;
  assert.equal((await service.list(TRACK_ID)).candidates.length, 1);
  await assert.rejects(service.list(TRACK_ID), (err) => err.getStatus() === 504);
  assert.equal(calls.length, 2);
});

test("the cache stays bounded", async () => {
  const { service } = createService(null);
  for (let i = 0; i < CACHE_MAX_ENTRIES + 10; i++) {
    service.db = fakeDb(baseTrack({ id: `track-${i}` }));
    await service.list(`track-${i}`);
  }
  assert.ok(service.cache.size <= CACHE_MAX_ENTRIES);
});

test("the route has its own limit of 5 requests a minute per IP", () => {
  const handler = TracksController.prototype.listLyricsCandidates;
  assert.equal(Reflect.getMetadata("THROTTLER:LIMITmedium", handler), 5);
  assert.equal(Reflect.getMetadata("THROTTLER:TTLmedium", handler), 60_000);
});
