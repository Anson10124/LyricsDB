const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, trackLyricLayers, tracks } = require("@repo/database");
const { LyricLayersService } = require("../../dist/tracks/lyric-layers.service.js");
const { TrackEditService } = require("../../dist/tracks/track-edit.service.js");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const layers = new LyricLayersService(db);
const edits = new TrackEditService(db, stubs.storageService, stubs.ipRateLimiter, {}, layers);

// Invented words, one token per word
const line = (startMs, text) =>
  text.split(" ").map((word, i) => [1, startMs + i * 400, 350, `${word} `]);
const lyrics = [line(1000, "Zorb ul ka"), line(5000, "Melo tavi"), line(9000, "Quin sala")];
const ORIGINALS = { 1000: "Zorb ul ka", 5000: "Melo tavi", 9000: "Quin sala" };

const translation = (source, texts) => ({
  kind: "translation",
  lang: "zh-Hans",
  sourceLang: null,
  source,
  authorship: "human",
  // As NetEase and QQ give them: each with the original line it translates
  sourceLines: texts.map(([startMs, text]) => ({
    startMs,
    text,
    originalText: ORIGINALS[startMs],
  })),
  meta: {},
});

async function storedTrack() {
  const [row] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      lyrics,
      lyricsType: "word",
    })
    .returning();
  return row;
}

const layersOf = (trackId) =>
  db.select().from(trackLyricLayers).where(eq(trackLyricLayers.trackId, trackId));

beforeEach(() => emptyTables(db));

test("a resolve stores one projected layer per source, and a new resolve replaces it", async () => {
  const track = await storedTrack();

  await layers.saveResolved(track.id, lyrics, [
    translation("netease", [[1000, "一"], [5000, "二"]]),
    translation("qqmusic", [[9000, "三"]]),
  ]);
  let rows = await layersOf(track.id);
  assert.equal(rows.length, 2);
  const netease = rows.find((r) => r.source === "netease");
  assert.deepEqual(netease.lines, ["一", "二", null]);
  assert.ok(Math.abs(netease.coverage - 2 / 3) < 1e-6);
  assert.match(netease.baseHash, /^[0-9a-f]{64}$/);

  await layers.saveResolved(track.id, lyrics, [translation("netease", [[9000, "新"]])]);
  rows = await layersOf(track.id);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.find((r) => r.source === "netease").lines, [null, null, "新"]);
});

test("a lyrics edit matches the stored layers to the new lines", async () => {
  const track = await storedTrack();
  await layers.saveResolved(track.id, lyrics, [
    translation("netease", [[1000, "一"], [5000, "二"], [9000, "三"]]),
  ]);
  const [before] = await layersOf(track.id);

  // A line is added at the start: every translation moves down one
  const edited = [line(200, "Fen dor"), ...lyrics];
  const saved = await edits.editTrack(track.id, { lyrics: edited });

  const [after] = await layersOf(track.id);
  assert.deepEqual(after.lines, [null, "一", "二", "三"]);
  assert.notEqual(after.baseHash, before.baseHash);
  assert.equal(saved.lyricsProvider, "community");
});

test("layers go with their track", async () => {
  const track = await storedTrack();
  await layers.saveResolved(track.id, lyrics, [translation("netease", [[1000, "一"]])]);
  await db.delete(tracks).where(eq(tracks.id, track.id));
  assert.equal((await layersOf(track.id)).length, 0);
});

test("layers matched to older lyrics are matched to the served ones before they're used", async () => {
  const track = await storedTrack();
  await layers.saveResolved(track.id, lyrics, [
    translation("netease", [[1000, "一"], [5000, "二"], [9000, "三"]]),
  ]);

  // The lyrics changed without a re-projection (as an older deploy could leave them)
  const edited = [line(200, "Fen dor"), ...lyrics];
  const served = await layers.forLyrics(track, edited);
  const netease = served.find((l) => l.source === "netease");
  assert.deepEqual(netease.lines, [null, "一", "二", "三"]);
  // No inline fallback when the track has stored layers of that kind
  assert.equal(served.some((l) => l.source === "legacy"), false);
});

test("a track without layers offers its inline translation", async () => {
  const track = await storedTrack();
  const inline = [[...line(1000, "Zorb ul ka"), "一", ""], ...lyrics.slice(1)];
  const served = await layers.forLyrics(track, inline);
  assert.equal(served.length, 1);
  assert.equal(served[0].source, "legacy");
  assert.equal(served[0].lang, "zh-Hans");
});

test("a source that has none doesn't hide the inline translation", async () => {
  const track = await storedTrack();
  await db.insert(trackLyricLayers).values({
    trackId: track.id, kind: "translation", lang: "en", source: "apple-music", status: "absent",
  });
  const inline = [[...line(1000, "Zorb ul ka"), "一", ""], ...lyrics.slice(1)];
  const served = await layers.forLyrics(track, inline);
  assert.deepEqual(served.map((l) => l.source), ["legacy"]);
});
