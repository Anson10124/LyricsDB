import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CompactLyricLine, SyncedLyricsPayload } from "@repo/types";
import { formatLyricsPayload } from "../src/utils/converter.js";

// Invented words: a main line with a background line, and a second main line
const lyrics: SyncedLyricsPayload = [
  [[1, 1000, 350, "Zorb "], [1, 1400, 350, "ka"], "one", "zoru"],
  [[2, 1500, 300, "oo"], "bg", ""],
  [[1, 5000, 350, "Melo"], "two", ""],
] as CompactLyricLine[];

const content = (format: string, languages = {}) =>
  formatLyricsPayload(lyrics, format, {}, languages).content as string;

describe("language-aware exports", () => {
  it("TTML writes every translation asked for, each with its language", () => {
    const ttml = content("ttml", {
      translation: "en",
      pronunciation: "ko-Latn",
      extraTranslations: [{ lang: "zh-Hans", lines: ["一", "背景", null] }],
      extraPronunciations: [{ lang: "ko-Kana", lines: [{ text: "ゾル", words: [] }, null, null] }],
    });
    assert.match(ttml, /x-translation" xml:lang="en">one</);
    assert.match(ttml, /x-translation" xml:lang="zh-Hans">一</);
    assert.match(ttml, /x-roman" xml:lang="ko-Latn">zoru</);
    assert.match(ttml, /x-roman" xml:lang="ko-Kana">ゾル</);
    // The background line gets its own, inside its span
    assert.match(ttml, /x-bg"[^]*xml:lang="zh-Hans">背景</);
    // A line with no text in that language gets none
    assert.equal(ttml.match(/xml:lang="zh-Hans"/g)?.length, 2);
  });

  it("TTML without a request keeps today's labels", () => {
    const ttml = content("ttml");
    assert.match(ttml, /x-translation" xml:lang="zh-Hans">one</);
    assert.match(ttml, /x-roman" xml:lang="ja-Latn">zoru</);
  });

  it("LQE names the pronunciation's language only when one was chosen", () => {
    assert.match(content("lqe"), /\[pronunciation: format@LRC, language@romaji\]/);
    assert.match(
      content("lqe", { pronunciation: "ko-Latn" }),
      /\[pronunciation: format@LRC, language@ko-Latn\]/,
    );
  });

  it("ASS notes the languages in its script info", () => {
    const ass = content("ass", { translation: "en", pronunciation: "ko-Latn" });
    assert.match(ass, /^\[Script Info\]\n; Translation: en \(the -trans lines\)\n; Pronunciation: ko-Latn \(the -roman lines\)\n/);
    assert.match(content("ass"), /^\[Script Info\]\n\[Events\]/);
  });
});
