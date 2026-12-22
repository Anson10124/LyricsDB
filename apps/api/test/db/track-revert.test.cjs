const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, trackRevisions, tracks } = require("@repo/database");
const { TrackEditService } = require("../../dist/tracks/track-edit.service.js");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

// Reverting is how a bad edit is repaired, so it must not lose anything itself.
// What it restores is covered in security.test.cjs.

const db = connectTestDatabase();
const editsWith = (storageService) =>
  new TrackEditService(db, storageService, stubs.ipRateLimiter, {});
const edits = editsWith(stubs.storageService);

// Invented words
const lyrics = [[[1, 1000, 500, "Zorb "], [1, 1500, 500, "ul"], "one"]];
const edited = [[[1, 1200, 400, "Quin "], [1, 1600, 400, "sala"]]];

async function storedTrack(values = {}) {
  const [row] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      lyrics,
      lyricsType: "word",
      lyricsProvider: "netease",
      hasTranslation: true,
      ...values,
    })
    .returning();
  return row;
}

const readTrack = async (id) => (await db.select().from(tracks).where(eq(tracks.id, id)))[0];
const revisionsOf = (id) =>
  db
    .select()
    .from(trackRevisions)
    .where(eq(trackRevisions.trackId, id))
    .orderBy(trackRevisions.createdAt);

beforeEach(() => emptyTables(db));

test("a revert to before a track had lyrics takes them off again", async () => {
  const stored = await storedTrack({ lyrics: null, lyricsType: null, lyricsProvider: null });
  await edits.editTrack(stored.id, { lyrics: edited });

  const [edit] = await revisionsOf(stored.id);
  await edits.revertToRevision(stored.id, edit.id);

  const row = await readTrack(stored.id);
  assert.equal(row.lyrics, null);
  assert.equal(row.lyricsType, null);
});

test("a revert is refused while the lyrics it would replace can't be read", async () => {
  // Object storage goes down after the edit: replacing the lyrics now would
  // record none in the revision, and they'd be lost for good
  let down = false;
  const files = new Map([["lyrics/stored.json", lyrics]]);
  const service = editsWith({
    isConfigured: () => true,
    getLyrics: async (path) => (down ? null : (files.get(path) ?? null)),
    saveLyrics: async (key, saved) => {
      files.set(`lyrics/${key}.json`, saved);
      return `lyrics/${key}.json`;
    },
    deleteLyrics: async (path) => files.delete(path),
  });
  const stored = await storedTrack({ lyrics: null, lyricsStoragePath: "lyrics/stored.json" });
  await service.editTrack(stored.id, { lyrics: edited });
  const before = await readTrack(stored.id);
  const [edit] = await revisionsOf(stored.id);
  down = true;

  await assert.rejects(
    service.revertToRevision(stored.id, edit.id),
    (err) => err.getStatus() === 503,
  );

  assert.deepEqual(await readTrack(stored.id), before);
  assert.equal((await revisionsOf(stored.id)).length, 1);
});
