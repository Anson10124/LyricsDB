const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const {
  backfillTrackPlatformIds,
  eq,
  trackPlatformIds,
  trackRejectedPlatformIds,
  tracks,
} = require("@repo/database");
const { PlatformIdService } = require("../../dist/tracks/platform-id.service.js");
const { connectTestDatabase, emptyTables } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const platformIds = new PlatformIdService(db);

const SPOTIFY_ID = "A".repeat(22);
const OTHER_SPOTIFY_ID = "B".repeat(22);

async function storedTrack(values = {}) {
  const [row] = await db
    .insert(tracks)
    .values({ title: "Northern Lights", artists: ["Aurora Vale"], durationMs: 200000, ...values })
    .returning();
  return row;
}

const song = { title: "Northern Lights", artists: ["Aurora Vale"], durationMs: 200000, type: "song" };
const link = (platform, id, values = {}) => ({ platform, id, isVerified: true, score: 1, ...values });
// IDs a person took off the track because they were another song's
const reject = (track, platform, platformId) =>
  db.insert(trackRejectedPlatformIds).values({ trackId: track.id, platform, platformId });

beforeEach(() => emptyTables(db));

test("a track is found by every ID recorded for it, not only its primary one", async () => {
  const track = await storedTrack({ spotifyId: SPOTIFY_ID });
  await platformIds.recordPlatformIds(track.id, [{ platform: "spotify", platformId: OTHER_SPOTIFY_ID }]);

  assert.equal((await platformIds.findByPlatformId("spotify", OTHER_SPOTIFY_ID)).id, track.id);
  // The same text as an ID of another platform is another song
  assert.equal(await platformIds.findByPlatformId("qq", OTHER_SPOTIFY_ID), null);
});

test("a link a person took off a track doesn't lead back to it", async () => {
  // Still in the column, as when the wrong ID came back before it was rejected
  const track = await storedTrack({ spotifyId: SPOTIFY_ID, deezerId: "7654321" });
  const links = {
    spotify: link("spotify", SPOTIFY_ID, { matchReason: "direct" }),
    deezer: link("deezer", "7654321"),
  };
  assert.equal((await platformIds.findExistingTrackByPlatformLinks(links, song)).id, track.id);

  await reject(track, "spotify", SPOTIFY_ID);
  assert.equal(await platformIds.findExistingTrackByPlatformLinks(links, song), null);
});

test("a refresh keeps rejected IDs out, and looks lyrics up by the corrected ones", async () => {
  const track = await storedTrack({ spotifyId: SPOTIFY_ID });
  await reject(track, "spotify", OTHER_SPOTIFY_ID);
  await reject(track, "netease", "1234567");
  await reject(track, "isrc", "USRC17607839");

  const cleaned = await platformIds.withoutRejectedIds(
    { ...song, isrc: "USRC17607839" },
    { spotifyId: "C".repeat(22), neteaseId: "1234567", deezerId: "7654321" },
    track,
  );

  assert.equal(cleaned.meta.isrc, undefined);
  assert.equal(cleaned.validIds.neteaseId, undefined);
  assert.equal(cleaned.validIds.deezerId, "7654321");
  // A person chose this track's Spotify ID: a third one from the resolver doesn't win
  assert.equal(cleaned.validIds.spotifyId, SPOTIFY_ID);
});

test("lyrics aren't promised to fit a video that isn't the song's own", async () => {
  const track = await storedTrack({ youtubeId: "songsongson" });
  const describe = async (id) =>
    (await platformIds.describeSource({ platform: "youtube", id }, track)).timingReliable;

  assert.equal(await describe("songsongson"), true);
  assert.equal(await describe("videovideov"), false);
});

test("the start-up backfill records every primary ID once, and moves none", async () => {
  const ids = {
    spotifyId: SPOTIFY_ID,
    appleMusicId: "1440818839",
    deezerId: "7654321",
    neteaseId: "1234567",
    qqMusicId: "0039MnYb0qxYtV",
    youtubeId: "songsongson",
    isrc: "USRC17607839",
  };
  const track = await storedTrack(ids);
  const other = await storedTrack({ title: "Quiet Room" });
  await platformIds.recordPlatformIds(other.id, [{ platform: "netease", platformId: "1234567" }]);

  assert.equal(await backfillTrackPlatformIds(db), 6);
  assert.equal(await backfillTrackPlatformIds(db), 0);

  const rows = await db.select().from(trackPlatformIds).where(eq(trackPlatformIds.trackId, track.id));
  assert.deepEqual(
    Object.fromEntries(rows.map((row) => [row.platform, row.platformId])),
    {
      spotify: SPOTIFY_ID,
      apple: "1440818839",
      deezer: "7654321",
      qq: "0039MnYb0qxYtV",
      youtube: "songsongson",
      isrc: "USRC17607839",
    },
  );
});
