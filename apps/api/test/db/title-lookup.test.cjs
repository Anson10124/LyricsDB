const assert = require("node:assert/strict");
const { beforeEach, afterEach, test } = require("node:test");
const { tracks } = require("@repo/database");
const { MatchService } = require("../../dist/match/match.service.js");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const { tracks: service } = createTracks(
  db,
  {},
  stubs.storageService,
  stubs.ipRateLimiter,
  stubs.activityService,
);

// Deezer finds nothing, so an answer can only come from the stored tracks
const realFetch = globalThis.fetch;
beforeEach(async () => {
  await emptyTables(db);
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ data: [] }), {
      headers: { "content-type": "application/json" },
    });
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const track = (title, artist, durationMs) => ({
  title,
  artists: [artist],
  durationMs,
  lyrics: [[[1, 1000, 1500, `${artist} - ${title}`]]],
  lyricsType: "line",
});
const others = (title, count) =>
  Array.from({ length: count }, (_, i) => track(title, `Band ${i}`, 200000));
const lyricsOf = async (query) =>
  (await service.getLyricsByFuzzy({ format: "txt", ...query })).result.content
    .trim()
    .replace(/^\[[\d:.]+\]/, "");

test("a common title still finds the asked artist's song", async () => {
  await db.insert(tracks).values(others("Hello", 60));
  await db.insert(tracks).values(track("Hello", "Adele", 295000));

  assert.equal(await lyricsOf({ title: "Hello", artist: "Adele" }), "Adele - Hello");
  assert.equal(
    await lyricsOf({ title: "Hello", artist: "Adele", duration: 295 }),
    "Adele - Hello",
  );
});

test("a stored song is found by its own title, whatever the script", async () => {
  const songs = [
    ["봄날", "방탄소년단"],
    ["ガラスの少年", "KinKi Kids"],
    ["Déjà Vu", "Beyoncé"],
    ["Don’t Stop", "Fleetwood Mac"],
    ["Yellow", "Coldplay"],
    ["100% Pure", "Crystal Waters"],
    ["???", "Nobody"],
  ];
  await db.insert(tracks).values(songs.map(([t, a]) => track(t, a, 240000)));
  for (const [title, artist] of songs) {
    assert.equal(await lyricsOf({ title, artist, duration: 240 }), `${artist} - ${title}`);
  }
});

test("a heard recording finds its stored copy under a common title", async () => {
  await db.insert(tracks).values(others("Hello", 60));
  await db.insert(tracks).values(track("Hello", "Adele", 295000));

  const match = new MatchService(db, service, {});
  const copies = await match.indexedCopies(
    { cleanTitle: "Hello", durationMs: 295100, entries: [] },
    new Map(),
  );
  assert.deepEqual(copies.map((t) => t.artists[0]), ["Adele"]);
});
