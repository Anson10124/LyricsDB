import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CompactLyricLine, SyncedLyricsPayload } from "@repo/types";
import type { NeteaseLyricsResponse } from "../src/fetchers/netease.js";
import { realignStoredLyrics } from "../src/engine/realign.js";
import {
  ARTIST,
  EXPECTED_TRANSLATIONS,
  NETEASE_LRC,
  NETEASE_TLYRIC,
  QQ_QRC,
  QQ_TLYRIC,
  SUNG,
  TITLE,
} from "./fixtures/header-and-adlibs.js";

const metadata = { title: TITLE, artist: ARTIST };
const netease: NeteaseLyricsResponse = {
  code: 200,
  lrc: { lyric: NETEASE_LRC },
  tlyric: { lyric: NETEASE_TLYRIC },
};
const qq = { qrc: QQ_QRC, tlyric: QQ_TLYRIC };

// Stored lyrics: [start ms, text, translation] per line
function stored(lines: Array<[number, string, string?]>): SyncedLyricsPayload {
  return lines.map(([start, text, translation]) => {
    const words = text.split(" ").map((word, i, all) => [
      1,
      start + i * 300,
      300,
      i < all.length - 1 ? `${word} ` : word,
    ]);
    return translation ? [...words, translation, ""] : words;
  }) as SyncedLyricsPayload;
}

// What the old engine stored for the made-up song: QQ's "(Explicit)" left over as
// a sung line, taking the first translation and pushing every other one down
const SHIFTED = stored([
  [2319, "Explicit", EXPECTED_TRANSLATIONS[0]],
  ...SUNG.map(([start, text], i): [number, string, string?] => [
    start,
    text,
    EXPECTED_TRANSLATIONS[i + 1],
  ]),
]);

const words = (line: CompactLyricLine) => line.filter((item) => Array.isArray(item));
const translations = (payload: SyncedLyricsPayload) =>
  payload.map((line) => line.find((item) => typeof item === "string") ?? "");

describe("realigning stored lyrics", () => {
  it("removes the leftover header line and puts every translation back on its line", () => {
    const result = realignStoredLyrics(SHIFTED, {
      provider: "qqmusic",
      metadata,
      netease,
      qq,
    });

    assert.deepEqual(result.removedLines, [0]);
    assert.deepEqual(translations(result.lyrics), EXPECTED_TRANSLATIONS);
    assert.equal(result.sources.translationProvider, "netease");
    assert.equal(result.hasTranslation, true);
    // Only the strings change: every kept line keeps its stored words
    result.lyrics.forEach((line, i) => {
      assert.deepEqual(words(line), words(SHIFTED[i + 1]!));
    });
  });

  it("takes QQ's translation when NetEase's leaves lines out", () => {
    // NetEase's own lyrics merge or drop some lines, so its translation has none for them
    const gappy: NeteaseLyricsResponse = {
      code: 200,
      lrc: { lyric: NETEASE_LRC.split("\n").filter((_, i) => i < 5 || i > 7).join("\n") },
      tlyric: { lyric: NETEASE_TLYRIC.split("\n").filter((_, i) => i < 6 || i > 8).join("\n") },
    };
    const result = realignStoredLyrics(SHIFTED, {
      provider: "musixmatch",
      metadata,
      netease: gappy,
      qq,
    });

    assert.equal(result.sources.translationProvider, "qqmusic");
    assert.deepEqual(translations(result.lyrics), EXPECTED_TRANSLATIONS);
  });

  it("changes nothing when run again on its own result", () => {
    const options = { provider: "qqmusic", metadata, netease, qq };
    const once = realignStoredLyrics(SHIFTED, options);
    const twice = realignStoredLyrics(once.lyrics, options);

    assert.deepEqual(twice.removedLines, []);
    assert.deepEqual(twice.lyrics, once.lyrics);
  });

  it("keeps Apple Music's own translations exactly as stored", () => {
    const apple = stored(
      SUNG.map(([start, text], i) => [start, text, `苹果自己的翻译${i}`]),
    );
    const result = realignStoredLyrics(apple, {
      provider: "apple-music",
      metadata,
      netease,
      qq,
    });

    assert.equal(result.keepsTranslation, true);
    assert.equal(result.sources.translation, null);
    assert.deepEqual(result.lyrics, apple);
  });

  it("realigns Apple Music translations that came from NetEase", () => {
    const apple = SHIFTED.slice(1).map((line, i) =>
      i === 0 ? line : [...words(line), EXPECTED_TRANSLATIONS[i - 1]!, ""],
    ) as SyncedLyricsPayload;
    const result = realignStoredLyrics(apple, {
      provider: "apple-music",
      metadata,
      netease,
      qq,
    });

    assert.equal(result.keepsTranslation, false);
    assert.deepEqual(translations(result.lyrics), EXPECTED_TRANSLATIONS);
  });

  it("gives an ad-lib line its bracketed piece of the main line's translation", () => {
    const song = stored([
      [22526, "Counting paper every day"],
      [23900, "Shh", "继续走我的路"],
      [24760, "Moving forward on my way", "每天数着钞票（嘘）"],
    ]);
    song[1]!.forEach((word) => Array.isArray(word) && (word[0] = 2));
    const result = realignStoredLyrics(song, {
      provider: "apple-music",
      metadata,
      netease: {
        code: 200,
        lrc: { lyric: "[00:22.29]Counting paper every day (Shh)\n[00:24.50]Moving forward on my way" },
        tlyric: { lyric: "[00:22.29]每天数着钞票（嘘）\n[00:24.50]继续走我的路" },
      },
    });

    assert.deepEqual(translations(result.lyrics), ["每天数着钞票", "嘘", "继续走我的路"]);
  });

  it("keeps an AMLL DB line's own translation and realigns the rest", () => {
    const amll = SHIFTED.slice(1).map((line, i) =>
      i === 3 ? [...words(line), "自带的翻译", ""] : line,
    ) as SyncedLyricsPayload;
    const result = realignStoredLyrics(amll, {
      provider: "amll-db",
      metadata,
      netease,
      qq,
    });

    const expected = [...EXPECTED_TRANSLATIONS];
    expected[3] = "自带的翻译";
    assert.deepEqual(translations(result.lyrics), expected);
    assert.equal(result.keptStored.translation, 1);
  });

  it("leaves the translations alone when no translation file is left", () => {
    const result = realignStoredLyrics(SHIFTED, {
      provider: "qqmusic",
      metadata,
      netease: { code: 200, lrc: { lyric: NETEASE_LRC } },
      qq: { qrc: QQ_QRC },
    });

    assert.deepEqual(result.removedLines, [0]);
    assert.deepEqual(result.lyrics, SHIFTED.slice(1));
    assert.equal(result.sources.translation, null);
  });

  it("adds no translations to lyrics that had none", () => {
    const bare = stored(SUNG.map(([start, text]) => [start, text]));
    const result = realignStoredLyrics(bare, {
      provider: "qqmusic",
      metadata,
      netease,
      qq,
    });

    assert.equal(result.hasTranslation, false);
    assert.deepEqual(result.lyrics, bare);
  });
});
