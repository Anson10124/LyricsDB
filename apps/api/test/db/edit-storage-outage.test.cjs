const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, trackRevisions, tracks } = require("@repo/database");
const { TrackEditService } = require("../../dist/tracks/track-edit.service.js");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const LYRICS = [[[1, 1000, 1500, "Hello world"]]];
const PATH = "lyrics/northern_lights.json";

// Object storage holding one file; `down` makes reads fail as StorageService
// reports it: null
let down = false;
const files = new Map([[PATH, LYRICS]]);
const storage = {
  isConfigured: () => true,
  getLyrics: async (path) => (down ? null : (files.get(path) ?? null)),
  saveLyrics: async (key, lyrics) => {
    files.set(`lyrics/${key}.json`, lyrics);
    return `lyrics/${key}.json`;
  },
  deleteLyrics: async (path) => void files.delete(path),
};
const edits = new TrackEditService(db, storage, stubs.ipRateLimiter, {});

beforeEach(async () => {
  down = false;
  await emptyTables(db);
});

test("reverting an ID edit made while the lyrics could not be read keeps the lyrics", async () => {
  const [track] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      lyricsStoragePath: PATH,
      lyricsType: "line",
    })
    .returning();

  down = true;
  await edits.editTrack(track.id, { ids: { neteaseId: "1234567" } });
  down = false;

  // An admin puts the wrong ID back
  const [revision] = await db.select().from(trackRevisions);
  await edits.revertToRevision(track.id, revision.id);
  const [after] = await db.select().from(tracks).where(eq(tracks.id, track.id));
  assert.equal(after.neteaseId, null);
  assert.equal(after.lyricsType, "line");
  assert.ok(after.lyricsStoragePath, "the revert removed the track's lyrics");
  assert.deepEqual(files.get(after.lyricsStoragePath), LYRICS);
});
