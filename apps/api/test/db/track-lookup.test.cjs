const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, tracks } = require("@repo/database");
const { TrackLookupService } = require("../../dist/tracks/track-lookup.service.js");
const { TrackLyricsService } = require("../../dist/tracks/track-lyrics.service.js");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const trackLyrics = new TrackLyricsService(stubs.storageService, db);
const lookup = new TrackLookupService(db, stubs.ipRateLimiter, trackLyrics, {
  enrichInBackground() {},
});

const lyrics = [[[1, 1000, 350, "Zorb "], [1, 1400, 350, "ul"]]];

async function storedTrack(title, values = {}) {
  const [row] = await db
    .insert(tracks)
    .values({ title, artists: ["Aurora Vale"], durationMs: 200000, lyricsType: "word", lyrics, ...values })
    .returning();
  return row;
}

const isVerified = async (id) =>
  (await db.select().from(tracks).where(eq(tracks.id, id)))[0].isVerified;

beforeEach(() => emptyTables(db));

test("verifying a track and taking it back changes that track only", async () => {
  const track = await storedTrack("Northern Lights");
  const other = await storedTrack("Quiet Room");
  const verified = await storedTrack("Polar Nights", { isVerified: true });

  assert.equal((await lookup.setVerified(track.id, true)).isVerified, true);
  assert.equal(await isVerified(track.id), true);
  assert.equal(await isVerified(other.id), false);

  assert.equal((await lookup.setVerified(track.id, false)).isVerified, false);
  assert.equal(await isVerified(track.id), false);
  assert.equal(await isVerified(verified.id), true);

  await assert.rejects(
    lookup.setVerified("791f8b9b-9593-46ce-9852-b1801d88a5d1", true),
    (err) => err.getStatus() === 404,
  );
});

test("previous and next are the synced songs added just before and after", async () => {
  const at = (second) => ({ createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)) });
  const first = await storedTrack("First", at(1));
  await storedTrack("No lyrics", { ...at(2), lyrics: null, lyricsType: null });
  await storedTrack("Unsynced lyrics", { ...at(3), lyrics: "Zorb ul", lyricsType: "plain" });
  // An import saves many songs with one timestamp: their IDs decide the order
  const sameTime = [
    await storedTrack("Import one", at(4)),
    await storedTrack("Import two", { ...at(4), lyricsType: "line" }),
  ].sort((a, b) => (a.id < b.id ? -1 : 1));

  assert.deepEqual(await lookup.findNeighbors(first.id), { prev: null, next: sameTime[0].id });
  assert.deepEqual(await lookup.findNeighbors(sameTime[0].id), {
    prev: first.id,
    next: sameTime[1].id,
  });
  assert.deepEqual(await lookup.findNeighbors(sameTime[1].id), {
    prev: sameTime[0].id,
    next: null,
  });
});

test("a track read without its lyrics still gets them when they're asked for", async () => {
  const stored = await storedTrack("Northern Lights");

  const track = await lookup.findById(stored.id, "203.0.113.7", { withLyrics: false });

  assert.notDeepEqual(track.lyrics, lyrics);
  assert.deepEqual(await trackLyrics.resolveTrackLyrics(track), lyrics);
});
