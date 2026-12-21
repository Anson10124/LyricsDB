const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const {
  artistPlatformIds,
  artists,
  eq,
  findDuplicateArtists,
  joinArtists,
  linkTrackArtists,
  trackArtists,
  tracks,
} = require("@repo/database");
const { ArtistsService } = require("../../dist/artists/artists.service.js");
const { connectTestDatabase, emptyTables } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const service = new ArtistsService(db);

// The real IDs: Deezer has two pages for one Aitana (11928391 and 429285281)
const AITANA = { apple: "1302824608", spotify: "7eLcDZDYHXZCebtQmVFL25", netease: "12335198", qq: "003xagzL2ss3fL" };
const GARRIX = { deezer: "3968561", apple: "430932944", netease: "780003", qq: "003gHa6S2vmcbq" };

async function storedTrack(title, names, values = {}) {
  const [row] = await db
    .insert(tracks)
    .values({ title, artists: names, durationMs: 180000, ...values })
    .returning();
  return row;
}

// { deezer: { Aitana: "1" }, ... } as each platform's credits
const credits = (byPlatform) =>
  Object.fromEntries(
    Object.entries(byPlatform).map(([platform, ids]) => [
      platform,
      Object.entries(ids).map(([name, id]) => ({ id, name })),
    ]),
  );

const allArtists = () => db.select().from(artists);
const artistOf = async (platform, id) => {
  const rows = await db.select().from(artistPlatformIds).where(eq(artistPlatformIds.platformId, id));
  return rows.find((row) => row.platform === platform)?.artistId;
};

beforeEach(() => emptyTables(db));

test("a new song creates its artists with their IDs, order and roles", async () => {
  const track = await storedTrack("Not Giving Up On Us", ["Martin Garrix", "Aitana"]);
  const linked = await linkTrackArtists(db, track, {
    deezer: [
      { id: GARRIX.deezer, name: "Martin Garrix", role: "main", imageUrl: "https://img/garrix.jpg" },
      { id: "11928391", name: "Aitana", role: "featured" },
    ],
    apple: [{ id: GARRIX.apple, name: "Martin Garrix" }, { id: AITANA.apple, name: "Aitana" }],
  });

  assert.equal(linked, 2);
  const rows = await db
    .select()
    .from(trackArtists)
    .innerJoin(artists, eq(artists.id, trackArtists.artistId))
    .orderBy(trackArtists.position);
  assert.deepEqual(
    rows.map((r) => [r.artists.name, r.track_artists.role, r.track_artists.platformIds]),
    [
      ["Martin Garrix", "main", { deezer: GARRIX.deezer, apple: GARRIX.apple }],
      ["Aitana", "featured", { deezer: "11928391", apple: AITANA.apple }],
    ],
  );
  assert.equal(rows[0].artists.imageUrl, "https://img/garrix.jpg");
});

test("two people with the same name stay two artists", async () => {
  const one = await storedTrack("LALISA", ["LISA"]);
  const two = await storedTrack("Gurenge", ["LiSA"]);
  await linkTrackArtists(db, one, credits({ deezer: { LISA: "1" }, apple: { LISA: "10" } }));
  await linkTrackArtists(db, two, credits({ deezer: { LiSA: "2" }, apple: { LiSA: "20" } }));
  assert.equal((await allArtists()).length, 2);
  assert.deepEqual(await findDuplicateArtists(db), { same: [], unsure: [] });
});

test("a new song with Aitana's second Deezer page goes to the Aitana already stored", async () => {
  const older = await storedTrack("SUPERESTRELLA", ["Aitana"]);
  await linkTrackArtists(db, older, {
    ...credits({ deezer: { Aitana: "11928391" }, apple: { Aitana: AITANA.apple }, spotify: { Aitana: AITANA.spotify } }),
  });
  const newer = await storedTrack("Not Giving Up On Us", ["Martin Garrix", "Aitana"]);
  await linkTrackArtists(
    db,
    newer,
    credits({
      deezer: { "Martin Garrix": GARRIX.deezer, Aitana: "429285281" },
      apple: { "Martin Garrix": GARRIX.apple, Aitana: AITANA.apple },
      spotify: { Aitana: AITANA.spotify },
    }),
  );

  assert.equal((await allArtists()).length, 2);
  assert.equal(await artistOf("deezer", "429285281"), await artistOf("deezer", "11928391"));
});

test("a backfill, Deezer first, ends with one Aitana whose main page is the real one", async () => {
  const hers = [];
  for (const title of ["SUPERESTRELLA", "Formentera", "6 DE FEBRERO"]) {
    hers.push(await storedTrack(title, ["Aitana"]));
  }
  const garrix = await storedTrack("Not Giving Up On Us", ["Martin Garrix", "Aitana"]);

  for (const track of hers) {
    await linkTrackArtists(db, track, {
      deezer: [{ id: "11928391", name: "Aitana", role: "main", imageUrl: "https://img/real.jpg" }],
    });
  }
  await linkTrackArtists(db, garrix, {
    deezer: [
      { id: GARRIX.deezer, name: "Martin Garrix", role: "main" },
      { id: "429285281", name: "Aitana", role: "main", imageUrl: "https://img/duplicate.jpg" },
    ],
  });
  // Nothing says they're one person yet
  assert.equal((await allArtists()).length, 3);
  assert.deepEqual(await findDuplicateArtists(db), { same: [], unsure: [] });

  // One other platform is a hint, not proof
  const pass = async (platform) => {
    await linkTrackArtists(db, garrix, credits({ [platform]: { "Martin Garrix": GARRIX[platform], Aitana: AITANA[platform] } }));
    for (const track of hers) {
      await linkTrackArtists(db, track, credits({ [platform]: { Aitana: AITANA[platform] } }));
    }
  };
  await pass("apple");
  let found = await findDuplicateArtists(db);
  assert.equal(found.same.length, 0);
  assert.deepEqual(found.unsure.map((p) => p.agree), [["apple"]]);

  await pass("netease");
  await pass("qq");
  found = await findDuplicateArtists(db);
  assert.equal(found.unsure.length, 0);
  assert.equal(found.same.length, 1);
  const [pair] = found.same;
  assert.equal(pair.keep.songs, 3);
  assert.equal(pair.drop.songs, 1);
  // The join says what it moved, so it could be undone
  const moved = await joinArtists(db, pair.keep.id, pair.drop.id);
  assert.equal(moved.dropped.id, pair.drop.id);
  assert.deepEqual(moved.trackIds, [garrix.id]);
  assert.ok(moved.platformIds.some((p) => p.platform === "deezer" && p.platformId === "429285281"));

  assert.equal((await allArtists()).length, 2);
  assert.deepEqual(await findDuplicateArtists(db), { same: [], unsure: [] });
  // Both Deezer links lead to her, the main one first
  const aitana = await service.findByPlatformId("deezer", "429285281");
  assert.equal(aitana.id, (await service.findByPlatformId("deezer", "11928391")).id);
  assert.equal(aitana.trackCount, 4);
  assert.equal(aitana.imageUrl, "https://img/real.jpg");
  assert.deepEqual(
    aitana.platforms.filter((p) => p.platform === "deezer").map((p) => [p.id, p.isMain, p.trackCount]),
    [["11928391", true, 3], ["429285281", false, 1]],
  );
  // Linking the song again doesn't bring the second entry back
  await linkTrackArtists(db, garrix, credits({ deezer: { Aitana: "429285281" } }));
  assert.equal((await allArtists()).length, 2);
});

test("same-named artists that one platform mixes up are left for a person to check", async () => {
  const country = await storedTrack("Drinkin' Problem", ["Midland"]);
  const dj = await storedTrack("Final Credits", ["Midland"]);
  await linkTrackArtists(db, country, credits({ deezer: { Midland: "1" }, apple: { Midland: "10" }, netease: { Midland: "7" }, qq: { Midland: "8" } }));
  await linkTrackArtists(db, dj, credits({ deezer: { Midland: "2" }, apple: { Midland: "20" }, netease: { Midland: "7" }, qq: { Midland: "8" } }));
  const { same, unsure } = await findDuplicateArtists(db);
  assert.equal(same.length, 0);
  assert.deepEqual(unsure.map((p) => [p.agree.sort(), p.disagree]), [[["netease", "qq"], ["apple"]]]);
});

test("songs saved at the same moment share one new artist", async () => {
  const songs = await Promise.all(
    Array.from({ length: 12 }, (_, i) => storedTrack(`Song ${i}`, i % 2 ? ["Aitana", "Quevedo"] : ["Quevedo", "Aitana"])),
  );
  await Promise.all(
    songs.map((track) =>
      linkTrackArtists(db, track, credits({ deezer: { Aitana: "11928391", Quevedo: "6705223" }, apple: { Aitana: AITANA.apple, Quevedo: "99" } })),
    ),
  );
  assert.equal((await allArtists()).length, 2);
  assert.equal((await db.select().from(trackArtists)).length, 24);
});

test("a song first linked without Deezer moves over once Deezer says who it is", async () => {
  const known = await storedTrack("SUPERESTRELLA", ["Aitana"]);
  await linkTrackArtists(db, known, credits({ deezer: { Aitana: "11928391" } }));
  const track = await storedTrack("Formentera", ["Aitana"]);
  await linkTrackArtists(db, track, credits({ qq: { Aitana: AITANA.qq } }));
  assert.equal((await allArtists()).length, 2);

  await linkTrackArtists(db, track, credits({ deezer: { Aitana: "11928391" } }));
  const rows = await db.select().from(trackArtists).where(eq(trackArtists.trackId, track.id));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].artistId, await artistOf("deezer", "11928391"));
  assert.deepEqual(rows[0].platformIds, { deezer: "11928391", qq: AITANA.qq });
  // The entry left without songs is found and joined
  const { same } = await findDuplicateArtists(db);
  assert.equal(same.length, 1);
  await joinArtists(db, same[0].keep.id, same[0].drop.id);
  assert.equal(await artistOf("qq", AITANA.qq), rows[0].artistId);
});

test("a deleted track takes its links with it, not its artists", async () => {
  const track = await storedTrack("SUPERESTRELLA", ["Aitana"]);
  await linkTrackArtists(db, track, credits({ deezer: { Aitana: "11928391" } }));
  await db.delete(tracks).where(eq(tracks.id, track.id));
  assert.equal((await db.select().from(trackArtists)).length, 0);
  assert.equal((await allArtists()).length, 1);
});

test("an artist's tracks come most popular first, in pages", async () => {
  for (const [title, deezerRank] of [["Low", 10], ["Unranked", null], ["High", 900]]) {
    const track = await storedTrack(title, ["Aitana"], { deezerRank });
    await linkTrackArtists(db, track, credits({ deezer: { Aitana: "11928391" } }));
  }
  const { id } = await service.findByPlatformId("deezer", "11928391");
  const first = await service.findTracks(id, 2, 0);
  assert.equal(first.total, 3);
  assert.deepEqual(first.rows.map((t) => t.title), ["High", "Low"]);
  assert.deepEqual((await service.findTracks(id, 2, 2)).rows.map((t) => t.title), ["Unranked"]);
  await assert.rejects(service.findTracks("791f8b9b-9593-46ce-9852-b1801d88a5d1", 2, 0), /not found/);
  await assert.rejects(service.findByPlatformId("deezer", "404"), /No stored artist/);
});
