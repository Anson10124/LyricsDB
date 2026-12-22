const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mergeIntoStoredTrack } = require("../dist/tracks/platform-ids.js");

const stored = {
  id: "twin",
  title: "夜に駆ける",
  artists: ["YOASOBI"],
  durationMs: 261000,
  isVerified: false,
  needsEnrichment: false,
};
const fresh = { title: "夜に駆ける", artists: ["YOASOBI"], durationMs: 261000 };
const japanese = {
  lyrics: [[[1, 1000, 1500, "沈むように溶けてゆくように"]]],
  lyricsType: "line",
  lyricsLanguage: "ja",
};
const romanized = {
  lyrics: [[[1, 1000, 1500, "shizumu you ni tokete yuku you ni"]]],
  lyricsType: "line",
  lyricsLanguage: "en",
};

test("kept lyrics keep their language when tracks are merged", () => {
  const kept = { ...stored, ...japanese };
  assert.equal(mergeIntoStoredTrack(kept, { ...fresh, ...romanized }).lyricsLanguage, "ja");
  // The other save found no lyrics at all
  const none = { ...fresh, lyrics: null, lyricsType: null, lyricsLanguage: null };
  assert.equal(mergeIntoStoredTrack(kept, none).lyricsLanguage, "ja");
});

test("fresh lyrics bring their language", () => {
  const merged = mergeIntoStoredTrack(stored, { ...fresh, ...japanese });
  assert.equal(merged.lyricsLanguage, "ja");
});
