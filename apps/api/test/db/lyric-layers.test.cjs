const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { eq, trackLyricLayers, tracks } = require("@repo/database");
const { applyLayerRequest, LyricLayersService } = require("../../dist/tracks/lyric-layers.service.js");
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

const convertedOf = async (trackId) =>
  (await layersOf(trackId)).filter((row) => row.source === "opencc");

test("Traditional Chinese is converted from a person's Simplified on first read, once", async () => {
  const track = await storedTrack();
  await layers.saveResolved(track.id, lyrics, [
    translation("netease", [[1000, "爱过"], [5000, "头发"], [9000, "里面"]]),
  ]);
  const [netease] = await layersOf(track.id);

  const served = await layers.forLyrics(track, lyrics);
  const traditional = served.find((l) => l.lang === "zh-Hant");
  assert.equal(traditional.source, "opencc");
  assert.equal(traditional.authorship, "unknown");
  assert.deepEqual(traditional.lines, ["愛過", "頭髮", "裏面"]);
  let rows = await convertedOf(track.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, traditional.id);
  assert.equal(rows[0].derivedFrom, netease.id);

  // Read again: the same row, not written again
  const firstWrite = rows[0].updatedAt.getTime();
  const again = await layers.forLyrics(track, lyrics);
  assert.equal(again.find((l) => l.lang === "zh-Hant").id, traditional.id);
  rows = await convertedOf(track.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].updatedAt.getTime(), firstWrite);

  // The Simplified changes: converted again, same id
  await layers.saveResolved(track.id, lyrics, [
    translation("netease", [[1000, "爱过"], [5000, "头发"], [9000, "后来"]]),
  ]);
  const changed = (await layers.forLyrics(track, lyrics)).find((l) => l.lang === "zh-Hant");
  assert.equal(changed.id, traditional.id);
  assert.deepEqual(changed.lines, ["愛過", "頭髮", "後來"]);
});

test("no conversion from machine-made Simplified, beside a person's Traditional, or when nothing changes", async () => {
  const track = await storedTrack();
  // Apple's machine-made Simplified
  await layers.saveResolved(track.id, lyrics, [
    { ...translation("apple-music", [[1000, "爱过"]]), authorship: "machine" },
  ]);
  await layers.forLyrics(track, lyrics);
  assert.equal((await convertedOf(track.id)).length, 0);

  // A person's Simplified makes one; a person's Traditional then removes it
  await layers.saveResolved(track.id, lyrics, [translation("netease", [[1000, "爱过"], [5000, "头发"]])]);
  await layers.forLyrics(track, lyrics);
  assert.equal((await convertedOf(track.id)).length, 1);
  await layers.saveResolved(track.id, lyrics, [
    { ...translation("netease", [[1000, "愛過"], [5000, "頭髮"]]), lang: "zh-Hant" },
  ]);
  const served = await layers.forLyrics(track, lyrics);
  assert.deepEqual(served.filter((l) => l.lang === "zh-Hant").map((l) => l.source), ["netease"]);
  assert.equal((await convertedOf(track.id)).length, 0);

  // Text written the same in both scripts
  const plain = await storedTrack();
  await layers.saveResolved(plain.id, lyrics, [translation("netease", [[1000, "一"], [5000, "二"]])]);
  await layers.forLyrics(plain, lyrics);
  assert.equal((await convertedOf(plain.id)).length, 0);
});

test("Traditional Chinese is converted from NetEase over Apple, and from QQ alone", async () => {
  const track = await storedTrack();
  await layers.saveResolved(track.id, lyrics, [
    translation("apple-music", [[1000, "爱"], [5000, "发"]]),
    translation("netease", [[1000, "爱过"], [5000, "头发"]]),
  ]);
  await layers.forLyrics(track, lyrics);
  const rows = await layersOf(track.id);
  const [converted] = await convertedOf(track.id);
  assert.equal(converted.derivedFrom, rows.find((r) => r.source === "netease").id);

  const qqOnly = await storedTrack();
  await layers.saveResolved(qqOnly.id, lyrics, [
    { ...translation("qqmusic", [[1000, "爱过"], [5000, "头发"]]), authorship: "unknown" },
  ]);
  await layers.forLyrics(qqOnly, lyrics);
  assert.equal((await convertedOf(qqOnly.id)).length, 1);
});

test("a converted layer doesn't hide the inline text", async () => {
  const track = await storedTrack();
  await layers.saveResolved(track.id, lyrics, [translation("netease", [[1000, "爱过"]])]);
  await layers.forLyrics(track, lyrics);
  // The source goes (as the homelab job's legacy cleanup can): its conversion goes with it
  await db.delete(trackLyricLayers).where(eq(trackLyricLayers.source, "netease"));
  assert.equal((await convertedOf(track.id)).length, 0);
  const inline = [[...line(1000, "Zorb ul ka"), "爱过", ""], ...lyrics.slice(1)];
  let served = await layers.forLyrics(track, inline);
  assert.deepEqual(served.map((l) => `${l.source} ${l.lang}`), ["legacy zh-Hans"]);

  // A leftover converted row without its source: removed, the inline text still offered
  await db.insert(trackLyricLayers).values({
    trackId: track.id, kind: "translation", lang: "zh-Hant", source: "opencc",
    sourceLines: [{ startMs: 1000, text: "愛過", originalText: "Zorb ul ka" }],
    lines: ["愛過", null, null], coverage: 1 / 3,
  });
  served = await layers.forLyrics(track, inline);
  assert.deepEqual(served.map((l) => `${l.source} ${l.lang}`), ["legacy zh-Hans"]);
  assert.equal((await convertedOf(track.id)).length, 0);
});

const communityOf = async (trackId) =>
  (await layersOf(trackId))
    .filter((row) => row.source === "community")
    .map((row) => `${row.kind} ${row.lang}: ${row.lines.map((l) => l ?? "-").join("|")}`)
    .sort();

test("an edit saves each language sent as the community's own, and a revert puts back what it replaced", async () => {
  const track = await storedTrack();

  // A first edit adds English
  await edits.editTrack(track.id, {
    layers: [{ kind: "translation", lang: "en", lines: ["One", null, "Three"] }],
  });
  assert.deepEqual(await communityOf(track.id), ["translation en: One|-|Three"]);

  // A second one changes it and adds a pronunciation
  const second = await edits.editTrack(track.id, {
    layers: [
      { kind: "translation", lang: "EN", lines: ["One", "Two", "Three"] },
      { kind: "pronunciation", lang: "ja-Latn", lines: ["zoru", null, null] },
    ],
  });
  assert.deepEqual(await communityOf(second.id), [
    "pronunciation ja-Latn: zoru|-|-",
    "translation en: One|Two|Three",
  ]);
  const [revision] = await edits.listRevisions(track.id);
  assert.deepEqual(revision.changed, ["layers"]);

  // Reverting the second edit brings back the first English and removes the pronunciation
  await edits.revertToRevision(track.id, revision.id);
  assert.deepEqual(await communityOf(track.id), ["translation en: One|-|Three"]);

  // All lines empty removes a language
  await edits.editTrack(track.id, {
    layers: [{ kind: "translation", lang: "en", lines: [null, "", null] }],
  });
  assert.deepEqual(await communityOf(track.id), []);
});

test("an edit of the inline translation is saved in its language, and lines follow the edited lyrics", async () => {
  const track = await storedTrack();
  const withTranslation = (texts) => lyrics.map((l, i) => (texts[i] ? [...l, texts[i]] : l));

  // Only the words change: no layer
  await edits.editTrack(track.id, { lyrics: [line(1000, "Zorb ul ka"), line(5000, "Melo"), line(9000, "Quin sala")] });
  assert.deepEqual(await communityOf(track.id), []);

  await edits.editTrack(track.id, { lyrics: withTranslation(["一行", "二行", "三行"]) });
  assert.deepEqual(await communityOf(track.id), ["translation zh-Hans: 一行|二行|三行"]);
  // It's chosen first for its language
  const [stored] = await db.select().from(tracks).where(eq(tracks.id, track.id));
  const edited = withTranslation(["一行", "二行", "三行"]);
  const served = applyLayerRequest(edited, await layers.forLyrics(stored, edited), { translation: ["zh"] });
  assert.equal(served.choices[0].source, "community");

  // Lines must match the lyrics the edit ends with
  await assert.rejects(
    edits.editTrack(track.id, { layers: [{ kind: "translation", lang: "en", lines: ["x"] }] }),
    /one entry per line/,
  );
  await assert.rejects(
    edits.editTrack(track.id, { layers: [{ kind: "translation", lang: "not a tag!", lines: [null, null, null] }] }),
    /language tag/,
  );
});

test("a language-only edit follows the stored lines, lines without words included; moving text isn't writing it", async () => {
  // A line without words sits between the others (an instrumental gap)
  const [track] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      lyrics: [lyrics[0], [], lyrics[1], lyrics[2]],
      lyricsType: "word",
    })
    .returning();
  await edits.editTrack(track.id, {
    layers: [{ kind: "translation", lang: "en", lines: ["One", null, "Two", null] }],
  });
  assert.deepEqual(await communityOf(track.id), ["translation en: One|-|Two|-"]);

  // Inline translations moved one line down: the same texts, nobody's new text
  const other = await storedTrack();
  const withTexts = (texts) => lyrics.map((l, i) => (texts[i] ? [...l, texts[i]] : l));
  await db.update(tracks).set({ lyrics: withTexts(["一", "二", null]) }).where(eq(tracks.id, other.id));
  await edits.editTrack(other.id, { lyrics: withTexts([null, "一", "二"]) });
  assert.deepEqual(await communityOf(other.id), []);
});
