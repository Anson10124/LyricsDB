const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const {
  and,
  backfillTrackPlatformIds,
  eq,
  sql,
  trackPlatformIds,
  tracks,
} = require("@repo/database");
const { connectTestDatabase, emptyTables } = require("./helpers/database.cjs");

const db = connectTestDatabase();

const storedTrack = async (values) => {
  const [row] = await db
    .insert(tracks)
    .values({ title: "Home", artists: ["Someone"], durationMs: 180000, ...values })
    .returning();
  return row;
};
const ownerOf = async (platform, id) => {
  const [row] = await db
    .select()
    .from(trackPlatformIds)
    .where(and(eq(trackPlatformIds.platform, platform), eq(trackPlatformIds.platformId, id)));
  return row?.trackId;
};

beforeEach(() => emptyTables(db));

test("the backfill records every primary ID that is missing, once", async () => {
  const a = await storedTrack({
    isrc: "USRC17607839", spotifyId: "s1", appleMusicId: "1", deezerId: "1",
    neteaseId: "1", qqMusicId: "q1", youtubeId: "y1",
  });
  const b = await storedTrack({ deezerId: "2" });
  assert.equal(await backfillTrackPlatformIds(db), 8);
  assert.equal(await ownerOf("isrc", "USRC17607839"), a.id);
  // The same number on another platform is another ID
  assert.equal(await ownerOf("apple", "1"), a.id);
  assert.equal(await ownerOf("deezer", "2"), b.id);
  assert.equal(await backfillTrackPlatformIds(db), 0);
});

test("the backfill leaves an ID recorded for another track alone", async () => {
  const a = await storedTrack({ deezerId: "1" });
  const b = await storedTrack({ spotifyId: "s2" });
  await db.insert(trackPlatformIds).values({ platform: "deezer", platformId: "1", trackId: b.id });
  assert.equal(await backfillTrackPlatformIds(db), 1);
  assert.equal(await ownerOf("deezer", "1"), b.id);
  assert.notEqual(a.id, b.id);
});

// It runs on every start: with every ID recorded, it must not try to insert them again
test("the backfill attempts no inserts when nothing is missing", async () => {
  await storedTrack({ deezerId: "1", spotifyId: "s1" });
  await backfillTrackPlatformIds(db);
  let statement;
  await backfillTrackPlatformIds({ execute: async (query) => ((statement = query), []) });
  const [row] = await db.execute(sql`explain (analyze, format json) ${statement}`);
  const plan = JSON.stringify(row["QUERY PLAN"]);
  assert.match(plan, /"Tuples Inserted":0/);
  assert.match(plan, /"Conflicting Tuples":0/);
});
