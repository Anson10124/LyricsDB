const assert = require("node:assert/strict");
const { test } = require("node:test");
const { CanvasService } = require("../dist/tracks/canvas.service.js");
const { TracksController } = require("../dist/tracks/tracks.controller.js");
const { createTracks } = require("./helpers/tracks.cjs");

const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";
const SPOTIFY_ID = "3OHfY25tqY28d16oZczHc8";
const VIDEO_URL =
  "https://canvaz.scdn.co/upload/licensor/5bSw7fRotCnRCcO9br14W5/video/60e9129aa6d14c5ea2ccb3626a692bb1.cnvs.mp4";
const IMAGE_URL = "https://canvaz.scdn.co/upload/artist/abc/image/still.jpg";
const DAY = 24 * 60 * 60 * 1000;

function baseTrack(overrides = {}) {
  return {
    id: TRACK_ID,
    title: "Example",
    artists: ["Artist"],
    durationMs: 180000,
    needsEnrichment: false,
    isVerified: false,
    lyrics: [[[1, 1000, 500, "Hello "]]],
    lyricsStoragePath: null,
    lyricsType: "word",
    spotifyId: SPOTIFY_ID,
    ...overrides,
  };
}

function row(overrides = {}) {
  return {
    spotifyId: SPOTIFY_ID,
    canvasUrl: VIDEO_URL,
    canvasType: "video",
    canvasUri: null,
    checkedAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

// Track services over a db holding one track, with the spotify_canvases table
// and Spotify faked: `rows` is what is stored, `lookup` records background lookups
function setup({ track = baseTrack(), rows = [], lookup } = {}) {
  const db = {
    select: () => {
      const q = {
        from: () => q,
        where: () => q,
        limit: async () => [track],
      };
      return q;
    },
  };
  const s = createTracks(db, {}, {}, { consume: () => {}, tryConsume: () => true }, {});
  const reads = [];
  const lookups = [];
  s.canvas.stored = async (ids) => {
    reads.push(ids);
    return new Map(rows.filter((r) => ids.includes(r.spotifyId)).map((r) => [r.spotifyId, r]));
  };
  s.canvas.lookup = (id) => {
    lookups.push(id);
    return lookup ? lookup(id) : Promise.resolve();
  };
  const controller = new TracksController(s.tracks, {}, {}, {}, {});
  return { s, controller, reads, lookups };
}

test("track responses carry canvas: null when nothing is stored", async () => {
  const { controller } = setup();
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.id, TRACK_ID);
  assert.ok("canvas" in body, "the field is always there");
  assert.equal(body.canvas, null);
  assert.equal(body.lyrics, undefined, "still sanitized");
});

test("a stored Canvas is returned as { url, type }", async () => {
  const { controller, lookups } = setup({ rows: [row()] });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.deepEqual(body.canvas, { url: VIDEO_URL, type: "video" });
  assert.deepEqual(lookups, [], "a fresh row isn't looked up again");
});

test("a still-image Canvas keeps its image type", async () => {
  const { controller } = setup({
    rows: [row({ canvasUrl: IMAGE_URL, canvasType: "image" })],
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.deepEqual(body.canvas, { url: IMAGE_URL, type: "image" });
});

test("a track with no Spotify ID has canvas: null and looks nothing up", async () => {
  const { controller, reads, lookups } = setup({
    track: baseTrack({ spotifyId: null }),
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.canvas, null);
  assert.deepEqual(reads, []);
  assert.deepEqual(lookups, []);
});

test("a missing row starts a background lookup without delaying the response", async () => {
  // Spotify never answers: the response must not wait for it
  const { controller, lookups } = setup({ lookup: () => new Promise(() => {}) });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.canvas, null);
  assert.deepEqual(lookups, [SPOTIFY_ID]);
});

test("an outdated row is served as stored and refreshed in the background", async () => {
  const stale = row({ checkedAt: new Date(Date.now() - 40 * DAY) });
  const { controller, lookups } = setup({
    rows: [stale],
    lookup: () => new Promise(() => {}),
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.deepEqual(body.canvas, { url: VIDEO_URL, type: "video" });
  assert.deepEqual(lookups, [SPOTIFY_ID]);
});

test("a failing background lookup doesn't fail the request or go unhandled", async () => {
  const { controller, lookups } = setup({
    lookup: () => Promise.reject(new Error("Spotify answered HTTP 429")),
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.canvas, null);
  assert.deepEqual(lookups, [SPOTIFY_ID]);
  // Let the rejection settle: an unhandled one would fail this test run
  await new Promise((resolve) => setImmediate(resolve));
});

test("search reads stored Canvases in one query and looks nothing up", async () => {
  const other = baseTrack({ id: "other", spotifyId: "7qiZfU4dY1lWllzX7mPBI3" });
  const none = baseTrack({ id: "none", spotifyId: null });
  const db = {
    select: () => {
      const q = { from: () => q, where: () => q, limit: async () => [baseTrack(), other, none] };
      return q;
    },
  };
  const s = createTracks(db, {}, {}, { consume: () => {} }, {});
  const reads = [];
  const lookups = [];
  s.canvas.stored = async (ids) => {
    reads.push(ids);
    return new Map([[SPOTIFY_ID, row()]]);
  };
  s.canvas.lookup = async (id) => lookups.push(id);

  const results = await s.tracks.search("example", 20, "203.0.113.7");
  assert.deepEqual(
    results.map((t) => t.canvas),
    [{ url: VIDEO_URL, type: "video" }, null, null],
  );
  assert.equal(reads.length, 1, "one batched read");
  assert.deepEqual(lookups, [], "list endpoints only read stored data");
});

test("canvas is null instead of an error when the table can't be read", async () => {
  // e.g. the API was deployed before migration 0010 created spotify_canvases
  const broken = {
    select: () => {
      throw new Error('relation "spotify_canvases" does not exist');
    },
  };
  const canvas = new CanvasService(broken);
  assert.deepEqual(await canvas.stored([SPOTIFY_ID]), new Map());
  canvas.lookup = async () => {};
  assert.deepEqual(
    await canvas.withCanvas({ id: TRACK_ID, spotifyId: SPOTIFY_ID }),
    { id: TRACK_ID, spotifyId: SPOTIFY_ID, canvas: null },
  );
});

test("lyrics responses stay lyrics only, with no Canvas", async () => {
  const { s, reads, lookups } = setup({ rows: [row()] });
  const result = await s.tracks.getLyrics({ trackId: TRACK_ID, format: "json" });
  assert.ok(Array.isArray(result.content));
  assert.equal(result.canvas, undefined);
  assert.deepEqual(reads, [], "lyrics routes don't read Canvases");
  assert.deepEqual(lookups, []);
});

test("saving a track with a Spotify ID looks up its Canvas in the background", async () => {
  const { s, lookups } = setup({ lookup: () => new Promise(() => {}) });
  s.platformIds.dropIdsOwnedElsewhere = async (data) => data;
  s.sync.safeSaveTrack = async (data) => ({ ...data, id: TRACK_ID });
  s.platformIds.findPlatformIdOwners = async () => new Map();
  s.platformIds.recordPlatformIds = async () => {};

  const saved = await s.sync.saveTrackWithPlatformIds(
    { title: "Example", artists: ["Artist"], durationMs: 1, spotifyId: SPOTIFY_ID },
    { spotifyId: SPOTIFY_ID },
  );
  assert.equal(saved.id, TRACK_ID, "the save returns without waiting for Spotify");
  assert.deepEqual(lookups, [SPOTIFY_ID]);

  const noSpotify = setup();
  noSpotify.s.platformIds.dropIdsOwnedElsewhere = async (data) => data;
  noSpotify.s.sync.safeSaveTrack = async (data) => ({ ...data, id: TRACK_ID });
  noSpotify.s.platformIds.findPlatformIdOwners = async () => new Map();
  noSpotify.s.platformIds.recordPlatformIds = async () => {};
  await noSpotify.s.sync.saveTrackWithPlatformIds(
    { title: "Example", artists: ["Artist"], durationMs: 1, neteaseId: "1" },
    { neteaseId: "1" },
  );
  assert.deepEqual(noSpotify.lookups, []);
});
