const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, trackPlatformIds, tracks } = require("@repo/database");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const { platformIds, sync } = createTracks(
  db,
  {},
  stubs.storageService,
  stubs.ipRateLimiter,
  stubs.activityService,
);

const SPOTIFY_ID = "4cOdK2wGLETKBW3PvgPWqT";

async function storedTrack(values) {
  const [row] = await db
    .insert(tracks)
    .values({ title: "Northern Lights", artists: ["Aurora Vale"], durationMs: 200000, ...values })
    .returning();
  return row;
}

const allTracks = () => db.select().from(tracks);

beforeEach(() => emptyTables(db));

// safeSaveTrack is called directly with an ID another row owns, as when a
// concurrent save takes it after the check: Postgres's own unique-index error
// has to be recognised through drizzle's wrapper for the recovery to run

test("a new track whose ID was just taken by a different recording is saved without it", async () => {
  const owner = await storedTrack({ spotifyId: SPOTIFY_ID });

  const saved = await sync.safeSaveTrack({
    title: "Something Else",
    artists: ["Another Band"],
    durationMs: 320000,
    spotifyId: SPOTIFY_ID,
    neteaseId: "1234567",
  });

  assert.notEqual(saved.id, owner.id);
  assert.equal(saved.spotifyId, null);
  assert.equal(saved.neteaseId, "1234567");
  const rows = await allTracks();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.id === owner.id).spotifyId, SPOTIFY_ID);
});

test("a new track that is the same recording as the row holding its ID is merged into it", async () => {
  const owner = await storedTrack({ spotifyId: SPOTIFY_ID, album: "Polar Nights" });

  const saved = await sync.safeSaveTrack({
    title: "Northern Lights",
    artists: ["Aurora Vale"],
    durationMs: 201000,
    spotifyId: SPOTIFY_ID,
    deezerId: "7654321",
  });

  assert.equal(saved.id, owner.id);
  assert.equal(saved.deezerId, "7654321");
  assert.equal(saved.album, "Polar Nights");
  assert.equal((await allTracks()).length, 1);
});

test("an update that collides with another row's ID keeps its own row and drops the ID", async () => {
  const owner = await storedTrack({ spotifyId: SPOTIFY_ID });
  const target = await storedTrack({ title: "Quiet Room", artists: ["Low Tide"], durationMs: 150000 });

  const saved = await sync.safeSaveTrack({
    ...target,
    lyricsProvider: "lrclib",
    spotifyId: SPOTIFY_ID,
  });

  assert.equal(saved.id, target.id);
  assert.equal(saved.spotifyId, null);
  assert.equal(saved.lyricsProvider, "lrclib");
  const [stillOwner] = await db.select().from(tracks).where(eq(tracks.id, owner.id));
  assert.equal(stillOwner.spotifyId, SPOTIFY_ID);
});

test("saving a stored track updates its row in place and moves updatedAt on", async () => {
  const stored = await storedTrack({ neteaseId: "1234567" });

  const saved = await sync.safeSaveTrack({ ...stored, title: "  Northern Lights (Live)  " });

  assert.equal(saved.id, stored.id);
  assert.equal(saved.title, "Northern Lights (Live)");
  assert.ok(saved.updatedAt > stored.updatedAt);
  assert.equal((await allTracks()).length, 1);
});

test("platform IDs are recorded once, however often they are saved", async () => {
  const stored = await storedTrack({ spotifyId: SPOTIFY_ID });
  const ref = { platform: "spotify", platformId: SPOTIFY_ID };

  await platformIds.recordPlatformIds(stored.id, [ref]);
  await platformIds.recordPlatformIds(stored.id, [ref]);

  const rows = await db
    .select()
    .from(trackPlatformIds)
    .where(eq(trackPlatformIds.trackId, stored.id));
  assert.equal(rows.length, 1);
  assert.equal((await platformIds.findByPlatformId("spotify", SPOTIFY_ID)).id, stored.id);
});
