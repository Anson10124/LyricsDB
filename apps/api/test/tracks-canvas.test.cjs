const assert = require("node:assert/strict");
const { test } = require("node:test");
const { TracksController } = require("../dist/tracks/tracks.controller.js");
const { keepStoredDetails } = require("../dist/tracks/platform-ids.js");
const { artworkWithoutCanvas } = require("../dist/tracks/canvas.service.js");
const { createTracks } = require("./helpers/tracks.cjs");

const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";
const SPOTIFY_ID = "3OHfY25tqY28d16oZczHc8";
const VIDEO_URL =
  "https://canvaz.scdn.co/upload/licensor/5bSw7fRotCnRCcO9br14W5/video/60e9129aa6d14c5ea2ccb3626a692bb1.cnvs.mp4";
const IMAGE_URL = "https://canvaz.scdn.co/upload/artist/abc/image/still.jpg";
const COVER = {
  url: "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/81/c5/0a/075679562494.jpg/1000x1000bb.jpg",
  width: 1425,
  height: 1425,
  bgColor: "#122227",
};
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

function stored(overrides = {}) {
  return { url: VIDEO_URL, type: "video", checkedAt: ago(0), ...overrides };
}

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
    artwork: { ...COVER },
    ...overrides,
  };
}

// Track services over a db holding these tracks, with Spotify faked:
// `lookups` records the tracks a background lookup was started for
function setup({ rows = [baseTrack()], lookup } = {}) {
  const db = {
    select: (fields) => {
      // The search selects each row as { track, searchScore }
      const ranked = Boolean(fields && "searchScore" in fields);
      const q = {
        from: () => q,
        where: () => q,
        orderBy: () => q,
        limit: async () =>
          ranked ? rows.map((track) => ({ track, searchScore: 0 })) : rows,
      };
      return q;
    },
    // The search's query normalization (lyricsdb_search_norm)
    execute: async () => [{ norm: "example" }],
  };
  const s = createTracks(db, {}, {}, { consume: () => {}, tryConsume: () => true }, {});
  const lookups = [];
  s.canvas.lookup = (track) => {
    lookups.push(track.spotifyId);
    return lookup ? lookup(track) : Promise.resolve();
  };
  const controller = new TracksController(s.tracks, {}, {}, {}, {});
  return { s, controller, lookups };
}

test("the track API sends artwork.canvas: null when no Canvas is stored", async () => {
  const { controller } = setup({ lookup: () => new Promise(() => {}) });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.artwork.url, COVER.url, "the rest of the artwork is unchanged");
  assert.ok("canvas" in body.artwork);
  assert.equal(body.artwork.canvas, null);
  assert.equal(body.canvas, undefined, "no top-level canvas field");
  assert.equal(body.lyrics, undefined, "still sanitized");
});

test("a stored Canvas is sent as { url, type } without checkedAt", async () => {
  const { controller, lookups } = setup({
    rows: [baseTrack({ artwork: { ...COVER, canvas: stored() } })],
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.deepEqual(body.artwork.canvas, { url: VIDEO_URL, type: "video" });
  assert.deepEqual(lookups, [], "a fresh Canvas isn't looked up again");
});

test("a still-image Canvas keeps its image type", async () => {
  const { controller } = setup({
    rows: [baseTrack({ artwork: { ...COVER, canvas: stored({ url: IMAGE_URL, type: "image" }) } })],
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.deepEqual(body.artwork.canvas, { url: IMAGE_URL, type: "image" });
});

test("'checked, no Canvas' is sent as null and not looked up again while fresh", async () => {
  const { controller, lookups } = setup({
    rows: [baseTrack({ artwork: { ...COVER, canvas: { url: null, checkedAt: ago(DAY) } } })],
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.artwork.canvas, null);
  assert.deepEqual(lookups, []);
});

test("a track with only a Canvas stored still gets an artwork object", async () => {
  const { controller } = setup({ rows: [baseTrack({ artwork: { canvas: stored() } })] });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.deepEqual(body.artwork, { canvas: { url: VIDEO_URL, type: "video" } });
});

test("a track with no Spotify ID and no artwork has artwork: null and looks nothing up", async () => {
  const { controller, lookups } = setup({
    rows: [baseTrack({ spotifyId: null, artwork: null })],
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.artwork, null);
  assert.deepEqual(lookups, []);
});

test("an existing track without a Canvas is left as it is (the backfill fills it in)", async () => {
  const { controller, lookups } = setup();
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.equal(body.artwork.canvas, null);
  assert.deepEqual(lookups, []);
});

test("an outdated Canvas is sent as stored and not refreshed", async () => {
  const { controller, lookups } = setup({
    rows: [baseTrack({ artwork: { ...COVER, canvas: stored({ checkedAt: ago(40 * DAY) }) } })],
  });
  const body = await controller.getById(TRACK_ID, "203.0.113.7");
  assert.deepEqual(body.artwork.canvas, { url: VIDEO_URL, type: "video" });
  assert.deepEqual(lookups, []);
});

test("search sends stored Canvases and looks nothing up", async () => {
  const { s, lookups } = setup({
    rows: [
      baseTrack({ artwork: { ...COVER, canvas: stored() } }),
      baseTrack({ id: "other", spotifyId: "7qiZfU4dY1lWllzX7mPBI3" }),
      baseTrack({ id: "none", spotifyId: null, artwork: null }),
    ],
  });
  const results = await s.tracks.search("example", 20, "203.0.113.7");
  assert.deepEqual(
    results.map((t) => t.artwork && t.artwork.canvas),
    [{ url: VIDEO_URL, type: "video" }, null, null],
  );
  assert.deepEqual(lookups, [], "list endpoints only read stored data");
});

test("every other response has the Canvas taken out of artwork", async () => {
  const { s } = setup();
  const sanitized = s.tracks.sanitizeTrack(
    baseTrack({ artwork: { ...COVER, canvas: stored() } }),
  );
  assert.deepEqual(sanitized.artwork, COVER);
  assert.equal(
    s.tracks.sanitizeTrack(baseTrack({ artwork: { canvas: stored() } })).artwork,
    null,
    "artwork that only held a Canvas becomes null",
  );
  assert.deepEqual(artworkWithoutCanvas({ ...COVER, canvas: stored() }), COVER);
  assert.equal(artworkWithoutCanvas(null), null);
});

test("lyrics responses stay lyrics only", async () => {
  const { s, lookups } = setup({
    rows: [baseTrack({ artwork: { ...COVER, canvas: stored() } })],
  });
  const result = await s.tracks.getLyrics({ trackId: TRACK_ID, format: "json" });
  assert.ok(Array.isArray(result.content));
  assert.equal(JSON.stringify(result).includes("canvaz"), false);
  assert.deepEqual(lookups, []);
});

test("re-resolving keeps the stored Canvas while the artwork is rewritten", () => {
  const canvas = stored();
  const existing = baseTrack({ artwork: { ...COVER, canvas } });
  const fresh = { url: "https://example.com/new.jpg" };

  // A settled row keeps its own artwork, Canvas included
  assert.deepEqual(
    keepStoredDetails(existing, { title: "x", artists: ["y"], durationMs: 1, artwork: fresh }).artwork,
    { ...COVER, canvas },
  );
  // An imported row being enriched takes the fresh picture but keeps the Canvas
  assert.deepEqual(
    keepStoredDetails(
      { ...existing, needsEnrichment: true },
      { title: "x", artists: ["y"], durationMs: 1, artwork: fresh },
    ).artwork,
    { ...fresh, canvas },
  );
  // A row with only a Canvas stored still picks up fresh artwork
  assert.deepEqual(
    keepStoredDetails(
      baseTrack({ artwork: { canvas } }),
      { title: "x", artists: ["y"], durationMs: 1, artwork: fresh },
    ).artwork,
    { ...fresh, canvas },
  );
  // A brand-new track has no Canvas to keep
  assert.deepEqual(
    keepStoredDetails(null, { title: "x", artists: ["y"], durationMs: 1, artwork: fresh }).artwork,
    fresh,
  );
});

test("fresh artwork with Apple's animated cover replaces a still stored cover", () => {
  const canvas = stored();
  const still = { url: "https://cdn-images.dzcdn.net/images/cover/abc/1000x1000.jpg", canvas };
  const animated = {
    ...COVER,
    squareHlsUrl: "https://mvod.itunes.apple.com/square.m3u8",
    squareVideoUrl: "https://mvod.itunes.apple.com/square.mp4",
  };
  const existing = baseTrack({ spotifyId: SPOTIFY_ID, artwork: still });
  const details = (artwork) => ({ title: "x", artists: ["y"], durationMs: 1, artwork });

  // The still cover gives way, and the row's Canvas stays
  assert.deepEqual(keepStoredDetails(existing, details(animated)).artwork, { ...animated, canvas });
  // Still fresh artwork doesn't replace it
  assert.deepEqual(keepStoredDetails(existing, details(COVER)).artwork, still);
  // Stored animated artwork isn't swapped for another release's
  const other = { ...animated, squareHlsUrl: "https://mvod.itunes.apple.com/other.m3u8" };
  const storedAnimated = baseTrack({ spotifyId: SPOTIFY_ID, artwork: { ...animated, canvas } });
  assert.deepEqual(keepStoredDetails(storedAnimated, details(other)).artwork, { ...animated, canvas });
});

test("only a newly added track gets its Canvas looked up, in the background", async () => {
  const saveWith = async (data, lookup = () => new Promise(() => {})) => {
    const { s, lookups } = setup({ lookup });
    s.platformIds.dropIdsOwnedElsewhere = async (d) => d;
    s.sync.safeSaveTrack = async (d) => ({ ...d, id: TRACK_ID });
    s.platformIds.findPlatformIdOwners = async () => new Map();
    s.platformIds.recordPlatformIds = async () => {};
    const saved = await s.sync.saveTrackWithPlatformIds(
      { title: "Example", artists: ["Artist"], durationMs: 1, ...data },
      {},
    );
    assert.equal(saved.id, TRACK_ID, "the save returns without waiting for Spotify");
    return lookups;
  };

  // A new row (no id yet): Spotify never answers, and the save doesn't wait
  assert.deepEqual(await saveWith({ spotifyId: SPOTIFY_ID, artwork: COVER }), [SPOTIFY_ID]);
  assert.deepEqual(await saveWith({ neteaseId: "1", artwork: COVER }), [], "no Spotify ID");
  // A re-sync or enrichment of a stored row carries its id: left as it is,
  // with or without a Canvas
  assert.deepEqual(
    await saveWith({ id: TRACK_ID, spotifyId: SPOTIFY_ID, artwork: COVER }),
    [],
  );
  assert.deepEqual(
    await saveWith({
      id: TRACK_ID,
      spotifyId: SPOTIFY_ID,
      artwork: { ...COVER, canvas: stored({ checkedAt: ago(40 * DAY) }) },
    }),
    [],
  );
  // A failing lookup doesn't fail the save or go unhandled
  assert.deepEqual(
    await saveWith({ spotifyId: SPOTIFY_ID, artwork: COVER }, () =>
      Promise.reject(new Error("Spotify answered HTTP 429")),
    ),
    [SPOTIFY_ID],
  );
  await new Promise((resolve) => setImmediate(resolve));
});
