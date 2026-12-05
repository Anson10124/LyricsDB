const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { beforeEach, test } = require("node:test");
const {
  eq,
  sql,
  trackPlatformIds,
  trackRevisions,
  tracks,
} = require("@repo/database");
const { TrackEditService } = require("../../dist/tracks/track-edit.service.js");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const edits = new TrackEditService(db, stubs.storageService, stubs.ipRateLimiter, {});

const SPOTIFY_ID = "4cOdK2wGLETKBW3PvgPWqT";
const lyrics = [[[1, 1000, 500, "Hello "], [1, 1500, 500, "world"]]];

// A stored track. Its updatedAt has microseconds, like every timestamp Postgres
// sets itself, which a JS Date (milliseconds) can't hold.
async function storedTrack(values = {}) {
  const [row] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      lyrics,
      lyricsType: "word",
      updatedAt: sql`'2026-11-25T10:00:00.123456Z'::timestamptz`,
      ...values,
    })
    .returning();
  return row;
}

const readTrack = async (id) =>
  (await db.select().from(tracks).where(eq(tracks.id, id)))[0];
const revisionsOf = (id) =>
  db.select().from(trackRevisions).where(eq(trackRevisions.trackId, id));
const aliasesOf = (id) =>
  db.select().from(trackPlatformIds).where(eq(trackPlatformIds.trackId, id));
const isConflict = (message) => (err) => {
  assert.equal(err.getStatus?.(), 409);
  if (message) assert.match(err.message, message);
  return true;
};

beforeEach(() => emptyTables(db));

test("an edit is saved with its revision when the track hasn't changed since it was read", async () => {
  const stored = await storedTrack();

  const saved = await edits.editTrack(stored.id, {
    ids: { neteaseId: "1234567" },
    baseUpdatedAt: stored.updatedAt.toISOString(),
  });

  assert.equal(saved.neteaseId, "1234567");
  const revisions = await revisionsOf(stored.id);
  assert.equal(revisions.length, 1);
  assert.deepEqual(revisions[0].changed, ["ids"]);
  assert.equal(revisions[0].previous.ids.neteaseId, null);
  assert.deepEqual(
    (await aliasesOf(stored.id)).map((a) => [a.platform, a.platformId]),
    [["netease", "1234567"]],
  );
});

test("an edit that lost a race to another save is refused and leaves nothing behind", async () => {
  const stored = await storedTrack();
  // Another save lands between this edit's read and its write
  await db
    .update(tracks)
    .set({ title: "Northern Lights (Remastered)", updatedAt: new Date() })
    .where(eq(tracks.id, stored.id));

  await assert.rejects(
    edits.saveWithRevision(
      stored,
      {
        id: randomUUID(),
        trackId: stored.id,
        previous: edits.snapshot(stored, stored.lyrics),
        changed: ["ids"],
        editorHash: null,
      },
      { updatedAt: new Date(), neteaseId: "1234567" },
      [{ platform: "netease", field: "neteaseId", from: null, to: "1234567" }],
      null,
      "changed in between",
    ),
    isConflict(/changed in between/),
  );

  const after = await readTrack(stored.id);
  assert.equal(after.title, "Northern Lights (Remastered)");
  assert.equal(after.neteaseId, null);
  assert.equal((await revisionsOf(stored.id)).length, 0);
  assert.equal((await aliasesOf(stored.id)).length, 0);
});

test("an edit whose new ID another track took in the meantime is refused and rolled back", async () => {
  await storedTrack({ title: "Owner", spotifyId: SPOTIFY_ID });
  const stored = await storedTrack({ title: "Quiet Room" });

  await assert.rejects(
    edits.saveWithRevision(
      stored,
      {
        id: randomUUID(),
        trackId: stored.id,
        previous: edits.snapshot(stored, stored.lyrics),
        changed: ["ids"],
        editorHash: null,
      },
      { updatedAt: new Date(), spotifyId: SPOTIFY_ID },
      [{ platform: "spotify", field: "spotifyId", from: null, to: SPOTIFY_ID }],
      null,
      "changed in between",
    ),
    isConflict(/just given to another track/),
  );

  assert.equal((await readTrack(stored.id)).spotifyId, null);
  assert.equal((await revisionsOf(stored.id)).length, 0);
});

test("a revert puts the IDs back and is saved as a revision of its own", async () => {
  const stored = await storedTrack({ neteaseId: "1111111" });
  await edits.editTrack(stored.id, { ids: { neteaseId: "2222222" } });
  const [edit] = await revisionsOf(stored.id);

  const reverted = await edits.revertToRevision(stored.id, edit.id);

  assert.equal(reverted.neteaseId, "1111111");
  assert.equal((await revisionsOf(stored.id)).length, 2);
  assert.deepEqual(
    (await aliasesOf(stored.id)).map((a) => a.platformId),
    ["1111111"],
  );
});
