const assert = require("node:assert/strict");
const { beforeEach, test } = require("node:test");
const { tracks } = require("@repo/database");
const { LyricLayersService } = require("../../dist/tracks/lyric-layers.service.js");
const { TrackEditService } = require("../../dist/tracks/track-edit.service.js");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

const db = connectTestDatabase();
const counted = [];
const edits = new TrackEditService(
  db,
  stubs.storageService,
  { consume: (ip, type) => counted.push([ip, type]) },
  {},
  new LyricLayersService(db),
);

// Invented words
const lyrics = [[[1, 1000, 350, "Zorb "], [1, 1400, 350, "ul"]]];

async function storedTrack(values = {}) {
  const [row] = await db
    .insert(tracks)
    .values({
      title: "Northern Lights",
      artists: ["Aurora Vale"],
      durationMs: 200000,
      lyrics,
      lyricsType: "word",
      ...values,
    })
    .returning();
  return row;
}

beforeEach(() => emptyTables(db));

test("an edit counts against the client's budget", async () => {
  const track = await storedTrack();
  await edits.editTrack(track.id, { ids: { neteaseId: "1234567" } }, "203.0.113.9");
  assert.deepEqual(counted, [["203.0.113.9", "cached"]]);
});

test("one edit changes at most ten languages", async () => {
  const track = await storedTrack();
  const layers = ["en", "fr", "de", "es", "pt", "it", "nl", "pl", "sv", "fi", "da"].map((lang) => ({
    kind: "translation",
    lang,
    lines: ["one"],
  }));
  await assert.rejects(
    edits.editTrack(track.id, { layers }),
    (err) => err.getStatus() === 400 && /at most 10 languages/.test(err.message),
  );
  const saved = await edits.editTrack(track.id, { layers: layers.slice(0, 10) });
  assert.equal(saved.id, track.id);
});

test("a translation sent along can't be larger than a song's text", async () => {
  const lines = Array.from({ length: 101 }, (_, i) => [[1, i * 1000, 350, "Zorb"]]);
  const track = await storedTrack({ lyrics: lines });
  const layer = (length) => [{ kind: "translation", lang: "en", lines: lines.map(() => "a".repeat(length)) }];
  await assert.rejects(
    edits.editTrack(track.id, { layers: layer(1000) }),
    (err) => err.getStatus() === 400 && /at most 100000 characters/.test(err.message),
  );
  assert.equal((await edits.editTrack(track.id, { layers: layer(900) })).id, track.id);
});

test("an imported song's placeholder length doesn't refuse its edits", async () => {
  // Its real length is only known once a platform has been asked
  const late = [[[1, 90000, 350, "Quin "], [1, 90400, 350, "sala"]]];
  const imported = await storedTrack({ durationMs: 1000, needsEnrichment: true });
  assert.deepEqual((await edits.editTrack(imported.id, { lyrics: late })).lyrics, late);

  const known = await storedTrack({ durationMs: 1000 });
  await assert.rejects(
    edits.editTrack(known.id, { lyrics: late }),
    (err) => err.getStatus() === 400 && /past the end of the song/.test(err.message),
  );
});
