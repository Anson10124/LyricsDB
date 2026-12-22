import assert from "node:assert/strict";
import { test } from "node:test";
import { alignLinesByText } from "../src/utils/singers.js";
import { alignTranslationsAndRomaji, wordSimilarity } from "../src/utils/translation-matcher.js";

// How often texts are normalised (each time lowercases them once)
function lowercased(run: () => void): number {
  const original = String.prototype.toLowerCase;
  let count = 0;
  String.prototype.toLowerCase = function (this: string) {
    count++;
    return original.call(this);
  };
  try {
    run();
  } finally {
    String.prototype.toLowerCase = original;
  }
  return count;
}

const texts = Array.from({ length: 60 }, (_, i) => `line ${i} about love number${i} tonight`);

test("matching a translation prepares each line a few times, not once per pair", () => {
  const lines = texts.map((word, i) => ({
    words: [{ startTime: i * 3000, endTime: i * 3000 + 2000, word }],
    startTime: i * 3000,
    endTime: i * 3000 + 2000,
    translatedLyric: "",
    romanLyric: "",
    isBG: false,
    isDuet: false,
  }));
  let aligned: Array<{ translatedLyric: string }> = [];
  const count = lowercased(() => {
    aligned = alignTranslationsAndRomaji(lines as Parameters<typeof alignTranslationsAndRomaji>[0], {
      translationLines: texts.map((originalText, i) => ({ startTime: i * 3000, text: `t${i}`, originalText })),
    });
  });
  assert.deepEqual(aligned.map((l) => l.translatedLyric), texts.map((_, i) => `t${i}`));
  // 60 x 60 pairs would be thousands
  assert.ok(count < 1000, `normalised ${count} times`);
});

test("pairing lines with their singers prepares each line once", () => {
  let pairs: Array<number | null> = [];
  const count = lowercased(() => (pairs = alignLinesByText(texts, texts)));
  assert.deepEqual(pairs, texts.map((_, i) => i));
  assert.ok(count < 300, `normalised ${count} times`);
});

test("similarity counts repeats, characters and missing spaces as before", () => {
  assert.equal(wordSimilarity("yah yah yah", "yah"), 0.5);
  assert.equal(wordSimilarity("Don't stop", "dont stop"), 1);
  assert.equal(wordSimilarity("晴天", "晴日"), 0.5);
  assert.equal(wordSimilarity("If you should ever go blind", "Ifyoushouldevergoblind"), 1);
  assert.equal(wordSimilarity("", "love"), 0);
});
