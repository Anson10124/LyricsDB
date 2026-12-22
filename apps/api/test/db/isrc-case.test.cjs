const assert = require("node:assert/strict");
const { test } = require("node:test");
const { tracks } = require("@repo/database");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();

test("a stored song is found by its ISRC in small letters too", async () => {
  await emptyTables(db);
  const [stored] = await db
    .insert(tracks)
    .values({
      title: "Crazy",
      artists: ["Gnarls Barkley"],
      durationMs: 178000,
      isrc: "GBARL0600786",
      lyrics: [[[1, 0, 500, "I remember when"]]],
      lyricsType: "line",
    })
    .returning();
  const { tracks: service } = createTracks(
    db,
    {},
    stubs.storageService,
    stubs.ipRateLimiter,
    stubs.activityService,
  );
  for (const id of ["GBARL0600786", "gbarl0600786"]) {
    const track = await service.getOrSyncTrack({ platform: "isrc", id });
    assert.equal(track.id, stored.id, id);
  }
});
