import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CompactLyricLine, SyncedLyricsPayload } from "@repo/types";
import { detectLyricsLanguage } from "../src/utils/language.js";

// Lines from plain sentences: one word token per word, then optional strings
// (translation, romaji) that detection must ignore
const line = (text: string, ...strings: string[]): CompactLyricLine => [
  ...text.split(" ").map((word, i) => [1, i * 500, 400, `${word} `] as [1, number, number, string]),
  ...strings,
];
const lyrics = (...lines: CompactLyricLine[]): SyncedLyricsPayload => lines;

describe("detectLyricsLanguage", () => {
  it("reads non-Latin scripts directly", () => {
    assert.equal(detectLyricsLanguage(lyrics(line("너를 보고 있어"), line("오늘 밤에"))).language, "ko");
    assert.equal(detectLyricsLanguage(lyrics(line("きみ の こと を"), line("夜 に 見た"))).language, "ja");
    assert.equal(detectLyricsLanguage(lyrics(line("我 在 这里 等 你"), line("夜 很 长"))).language, "zh");
    assert.equal(detectLyricsLanguage(lyrics(line("मैं यहाँ हूँ"))).language, "hi");
  });

  it("doesn't take a few kana in Chinese lyrics for Japanese", () => {
    const zh = Array.from({ length: 12 }, () => line("我 在 这里 等 你 很 久"));
    assert.equal(detectLyricsLanguage(lyrics(...zh, line("の"))).language, "zh");
  });

  it("keeps the main language of songs with English choruses", () => {
    const kpop = lyrics(
      line("너를 보고 있어 오늘 밤에 너와 함께"),
      line("Baby you know I want it"),
      line("Baby you know I want it"),
    );
    assert.deepEqual(
      { ...detectLyricsLanguage(kpop), confidence: undefined },
      { language: "ko", script: "Hang", confidence: undefined },
    );
  });

  it("tells Latin-script languages apart by their common words", () => {
    const en = lyrics(line("I know that you want me to stay"), line("and it is all in my head"), line("don't let the night end"));
    const es = lyrics(line("yo sé que tú quieres más"), line("y el amor es como una luz"), line("pero no con los demás"));
    const fr = lyrics(line("je sais que tu es dans mon cœur"), line("et pas une nuit sans toi"), line("mais c'est pour nous"));
    assert.equal(detectLyricsLanguage(en).language, "en");
    assert.equal(detectLyricsLanguage(es).language, "es");
    assert.equal(detectLyricsLanguage(fr).language, "fr");
    assert.equal(detectLyricsLanguage(en).script, "Latn");
  });

  it("ignores translation and romaji strings", () => {
    const en = lyrics(
      line("I know that you want me to stay", "我知道你想让我留下"),
      line("and it is all in my head", "这一切都在我脑海里"),
      line("don't let the night end", "别让夜晚结束"),
    );
    assert.equal(detectLyricsLanguage(en).language, "en");
  });

  it("returns null when it can't tell", () => {
    assert.deepEqual(detectLyricsLanguage([]), { language: null, script: null, confidence: 0 });
    assert.deepEqual(detectLyricsLanguage(null), { language: null, script: null, confidence: 0 });
    // Too few common words to decide
    assert.equal(detectLyricsLanguage(lyrics(line("la la la"), line("oh oh oh"))).language, null);
    assert.equal(detectLyricsLanguage(lyrics(line("la la la"))).script, "Latn");
  });
});
