const assert = require("node:assert/strict");
const { before, test } = require("node:test");
const { eq, sql, tracks } = require("@repo/database");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const { tracks: service, lyricsQuery } = createTracks(
  db,
  {},
  stubs.storageService,
  stubs.ipRateLimiter,
  stubs.activityService,
);

// Titles in the order found
const ranked = async (query, limit) =>
  (await service.search(query, limit)).map((t) => `${t.title} - ${t.artists[0]}`);
// Titles in any order
const titles = async (query, limit) =>
  (await service.search(query, limit)).map((t) => t.title).sort();

const LYRICS = [[[1, 0, 500, "Hello"]]];
const track = (title, artists, extra = {}) => ({
  title,
  artists,
  album: null,
  durationMs: 200000,
  lyrics: LYRICS,
  lyricsType: "word",
  ...extra,
});

before(async () => {
  await emptyTables(db);
  await db.insert(tracks).values([
    track("Northern Lights", ["Aurora Vale"], { album: "Polar Nights" }),
    track("100% Pure", ["The Percent"], { album: "Signs_and_Symbols", lyrics: null, lyricsType: null }),
    track("Quiet Room", ["Low Tide", "Guest Singer"], { lyrics: null, lyricsType: null }),
    // Same title, told apart by Deezer rank
    track("Love Story", ["Taylor Swift"], { deezerRank: 780000 }),
    track("Love Story", ["Indila"], { deezerRank: 880000 }),
    track("Love Story (Piano Arrangement)", ["Piano Covers"], { deezerRank: 900000 }),
    track("Love Story (Karaoke Version)", ["Karaoke Stars"]),
    track("Halo", ["Beyoncé"]),
    track("Don’t Stop Me Now", ["Queen"]),
    track("Don't Stop Me Now (Live at Wembley)", ["Queen"]),
    track("Despacito", ["Luis Fonsi", "Daddy Yankee"]),
    track("Despacito (Remix)", ["Luis Fonsi", "Justin Bieber"]),
    track("Never Gonna Give You Up", ["Rick Astley"]),
    track("晴天", ["周杰伦"], { album: "叶惠美" }),
    track("Hello", ["Nobody Known"], { lyrics: null, lyricsType: null, deezerRank: 999999 }),
    track("Hello", ["Adele"], { deezerRank: 890000 }),
  ]);
});

test("search finds a title by any part of it, ignoring case", async () => {
  assert.deepEqual(await titles("northern"), ["Northern Lights"]);
  assert.deepEqual(await titles("ERN LIG"), ["Northern Lights"]);
});

test("search looks through every artist and the album", async () => {
  assert.deepEqual(await titles("guest sing"), ["Quiet Room"]);
  assert.deepEqual(await titles("polar"), ["Northern Lights"]);
  assert.deepEqual(await titles("叶惠美"), ["晴天"]);
});

test("title and artist together find the song, in either order", async () => {
  assert.deepEqual(await ranked("Rick Astley Never Gonna Give You Up"), [
    "Never Gonna Give You Up - Rick Astley",
  ]);
  assert.deepEqual(await ranked("never gonna give you up rick astley"), [
    "Never Gonna Give You Up - Rick Astley",
  ]);
  assert.deepEqual(await ranked("taylor swift love story", 1), ["Love Story - Taylor Swift"]);
  assert.deepEqual(await ranked("周杰伦 晴天"), ["晴天 - 周杰伦"]);
});

test("accents, apostrophes and full-width letters don't have to match", async () => {
  assert.deepEqual(await titles("beyonce halo"), ["Halo"]);
  assert.deepEqual(await ranked("dont stop me now", 1), ["Don’t Stop Me Now - Queen"]);
  assert.deepEqual(await ranked("don't stop me now", 1), ["Don’t Stop Me Now - Queen"]);
  assert.deepEqual(await titles("ｈａｌｏ"), ["Halo"]);
});

test("exact titles first, then more popular, versions not asked for last", async () => {
  assert.deepEqual(await ranked("love story"), [
    "Love Story - Indila",
    "Love Story - Taylor Swift",
    "Love Story (Piano Arrangement) - Piano Covers",
    "Love Story (Karaoke Version) - Karaoke Stars",
  ]);
  assert.deepEqual(await ranked("despacito"), [
    "Despacito - Luis Fonsi",
    "Despacito (Remix) - Luis Fonsi",
  ]);
});

test("a version the search asks for comes first", async () => {
  assert.deepEqual(await ranked("despacito remix", 1), ["Despacito (Remix) - Luis Fonsi"]);
  assert.deepEqual(await ranked("love story karaoke", 1), [
    "Love Story (Karaoke Version) - Karaoke Stars",
  ]);
});

test("a track with lyrics ranks above one without, whatever its popularity", async () => {
  assert.deepEqual(await ranked("hello"), ["Hello - Adele", "Hello - Nobody Known"]);
});

test("a typo, or CJK without spaces, still finds the closest tracks", async () => {
  assert.deepEqual(await ranked("rick astly never gona give", 1), [
    "Never Gonna Give You Up - Rick Astley",
  ]);
  assert.deepEqual(await ranked("周杰伦晴天", 1), ["晴天 - 周杰伦"]);
});

test("a query of only short words matches whole titles", async () => {
  assert.deepEqual(await titles("晴天"), ["晴天"]);
  assert.deepEqual(await titles("lo"), []);
});

test("punctuation is never a wildcard: on its own it finds nothing", async () => {
  assert.deepEqual(await titles("100%"), ["100% Pure"]);
  assert.deepEqual(await titles("%"), []);
  assert.deepEqual(await titles("_"), []);
  assert.deepEqual(await titles('", "'), []);
  assert.deepEqual(await titles("["), []);
});

test("the limit caps the results", async () => {
  assert.equal((await service.search("love story", 2)).length, 2);
});

test("search results never carry lyrics or bookkeeping columns", async () => {
  const [found] = await service.search("northern");
  assert.equal(found.title, "Northern Lights");
  assert.equal(found.lyrics, undefined);
  assert.equal(found.searchText, undefined);
  assert.equal(found.searchTitle, undefined);
  assert.equal(found.deezerRankCheckedAt, undefined);
  assert.ok("deezerRank" in found);
});

test("a search that matches nothing, or is blank, finds nothing", async () => {
  assert.deepEqual(await titles("nothing like this"), []);
  assert.deepEqual(await titles("   "), []);
});

test("the lyrics search takes the best match that has lyrics", async () => {
  const best = await lyricsQuery.getLyricsBySearch("hello", "lrc");
  const [adele] = await db
    .select({ id: tracks.id })
    .from(tracks)
    .where(sql`${tracks.artists} = '["Adele"]'::jsonb`);
  assert.equal(best.trackId, adele.id);
});

test("the lyrics search never guesses by spelling: a near miss finds nothing", async () => {
  await assert.rejects(
    lyricsQuery.getLyricsBySearch("rick astly never gona give", "lrc"),
    /No lyrics found/,
  );
});

test("the database keeps the search columns up to date on every write", async () => {
  const [saved] = await db
    .insert(tracks)
    .values(track("Ça Va", ["Zoé"], { searchText: "made up", searchTitle: "made up" }))
    .returning();
  assert.equal(saved.searchTitle, "ca va");
  assert.equal(saved.searchText, "ca va zoe");

  const [renamed] = await db
    .update(tracks)
    .set({ title: "Ça Ira", album: "L'Été" })
    .where(eq(tracks.id, saved.id))
    .returning();
  assert.equal(renamed.searchTitle, "ca ira");
  assert.equal(renamed.searchText, "ca ira zoe lete");
  await db.delete(tracks).where(eq(tracks.id, saved.id));
});

test("the trigram index can serve the search", async () => {
  // With so few rows Postgres would rather read the table, so ask what plan it
  // uses when it can't: a broken index or operator would leave a table scan
  const plan = await db.transaction(async (tx) => {
    await tx.execute(sql`set local enable_seqscan = off`);
    const rows = await tx.execute(
      sql`explain select id from tracks where search_text like ${"%north%"} and search_text like ${"%lig%"}`,
    );
    return rows.map((row) => row["QUERY PLAN"]).join("\n");
  });
  assert.match(plan, /idx_tracks_search_text_trgm/);
});
