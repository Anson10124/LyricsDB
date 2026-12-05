const assert = require("node:assert/strict");
const { before, test } = require("node:test");
const { sql, tracks } = require("@repo/database");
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

const titles = async (query, limit) =>
  (await service.search(query, limit)).map((t) => t.title).sort();

before(async () => {
  await emptyTables(db);
  await db.insert(tracks).values([
    {
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      album: "Polar Nights",
      durationMs: 200000,
      lyrics: [[[1, 0, 500, "Hello"]]],
    },
    {
      title: "100% Pure",
      artists: ["The Percent"],
      album: "Signs_and_Symbols",
      durationMs: 180000,
    },
    {
      title: "Quiet Room",
      artists: ["Low Tide", "Guest Singer"],
      album: null,
      durationMs: 210000,
    },
  ]);
});

test("search finds a title by any part of it, ignoring case", async () => {
  assert.deepEqual(await titles("northern"), ["Northern Lights"]);
  assert.deepEqual(await titles("ERN LIG"), ["Northern Lights"]);
});

test("search looks through every artist and the album", async () => {
  assert.deepEqual(await titles("guest sing"), ["Quiet Room"]);
  assert.deepEqual(await titles("polar"), ["Northern Lights"]);
});

test("% and _ in a search are literal, not wildcards", async () => {
  assert.deepEqual(await titles("100%"), ["100% Pure"]);
  assert.deepEqual(await titles("%"), ["100% Pure"]);
  assert.deepEqual(await titles("s_a"), ["100% Pure"]);
  assert.deepEqual(await titles("_"), ["100% Pure"]);
});

test("search results never carry lyrics", async () => {
  const [found] = await service.search("northern");
  assert.equal(found.title, "Northern Lights");
  assert.equal(found.lyrics, undefined);
});

test("a search that matches nothing, or is blank, finds nothing", async () => {
  assert.deepEqual(await titles("nothing like this"), []);
  assert.deepEqual(await titles("   "), []);
});

test("the trigram indexes can serve the search", async () => {
  // With so few rows Postgres would rather read the table, so ask what plan it
  // uses when it can't: a broken index or operator would leave a table scan
  const plan = await db.transaction(async (tx) => {
    await tx.execute(sql`set local enable_seqscan = off`);
    const rows = await tx.execute(
      sql`explain select id from tracks where title ilike ${"%north%"}`,
    );
    return rows.map((row) => row["QUERY PLAN"]).join("\n");
  });
  assert.match(plan, /idx_tracks_title_trgm/);
});
