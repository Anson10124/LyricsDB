import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SyncedLyricsPayload } from "@repo/types";
import { convertCompactToAmllLines } from "../src/utils/converter.js";
import {
  alignTranslationsAndRomaji,
  parseTimestampedLines,
} from "../src/utils/translation-matcher.js";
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
import { runEngine } from "./helpers/engine.js";

const metadata = { title: TITLE, artist: ARTIST };

// The sung lines as stored lyrics, optionally led by extra untranslated lines
function payload(extra: Array<[number, string]> = []): SyncedLyricsPayload {
  return [...extra, ...SUNG].map(([start, text]) => {
    const words = text.split(" ");
    return words.map((word, i) => [
      1,
      start + i * 300,
      300,
      i < words.length - 1 ? `${word} ` : word,
    ]);
  }) as SyncedLyricsPayload;
}

function lineText(line: { words: Array<{ word: string }> }): string {
  return line.words.map((w) => w.word).join("").trim();
}

describe("aligning translations to lines", () => {
  it("gives each repetitive ad-lib line its own translation", () => {
    const aligned = alignTranslationsAndRomaji(convertCompactToAmllLines(payload()), {
      translation: NETEASE_TLYRIC,
      referenceLrc: NETEASE_LRC,
      metadata,
    });
    assert.deepEqual(
      aligned.map((l) => l.translatedLyric),
      EXPECTED_TRANSLATIONS,
    );
  });

  it("leaves an untranslatable line before the song alone instead of shifting every translation", () => {
    const aligned = alignTranslationsAndRomaji(
      convertCompactToAmllLines(payload([[2319, "Explicit"]])),
      { translation: NETEASE_TLYRIC, referenceLrc: NETEASE_LRC, metadata },
    );
    assert.equal(aligned[0]!.translatedLyric, "");
    assert.deepEqual(
      aligned.slice(1).map((l) => l.translatedLyric),
      EXPECTED_TRANSLATIONS,
    );
  });

  it("spreads a translation over the lines its original text covers, not into the next line", () => {
    const base = convertCompactToAmllLines([
      [[1, 53590, 2000, "Never wanna share with anyone "]],
      [[1, 55930, 1400, "Keep it for myself "]],
      [[1, 57420, 3000, "No love in front of the camera "]],
    ]);
    const aligned = alignTranslationsAndRomaji(base, {
      translation: "[00:53.60]不想与人分享 想独自拥有\n[00:57.50]不想在镜头前露面",
      referenceLrc:
        "[00:53.60]Never wanna share with anyone, keep it to myself\n[00:57.50]No love in front of the camera",
    });
    assert.deepEqual(
      aligned.map((l) => l.translatedLyric),
      ["不想与人分享", "想独自拥有", "不想在镜头前露面"],
    );
  });

  it("still splits one translation over the lines it covers when nothing contradicts it", () => {
    const base = convertCompactToAmllLines([
      [[1, 12835, 1100, "心を動かして "]],
      [[1, 14231, 1800, "風を切って駆け抜けて "]],
      [[1, 20000, 1500, "次の行 "]],
    ]);
    const aligned = alignTranslationsAndRomaji(base, {
      translation: "[00:12.83]且任心潮澎湃 迎着风飞驰而去\n[00:20.00]下一行",
    });
    assert.deepEqual(
      aligned.map((l) => l.translatedLyric),
      ["且任心潮澎湃", "迎着风飞驰而去", "下一行"],
    );
  });
});

describe("reading translation sources", () => {
  it("skips QQ's AI translation notice and its placeholders", () => {
    const lines = parseTimestampedLines(QQ_TLYRIC, metadata);
    assert.deepEqual(
      lines.map((l) => l.text),
      EXPECTED_TRANSLATIONS,
    );
  });

  it("pairs a translation line with the closest original line, not the first one in range", () => {
    const lines = parseTimestampedLines(
      "[00:14.31]说到做到\n[00:14.58]眼里只有钞票",
      metadata,
      "[00:14.31]I mean it\n[00:14.58]All about the paper",
    );
    assert.deepEqual(
      lines.map((l) => l.originalText),
      ["I mean it", "All about the paper"],
    );
  });

  it("matches far-off lines against original text written without spaces", () => {
    const base = convertCompactToAmllLines([
      [[1, 5000, 2000, "Counting paper every day "]],
      [[1, 13000, 2000, "Never looking back again "]],
    ]);
    // Timed for another edit of the song, 20 s later
    const aligned = alignTranslationsAndRomaji(base, {
      translation: "[00:25.00]每天数着钞票\n[00:33.00]再也不回头",
      referenceLrc: "[00:25.00]Countingpapereveryday\n[00:33.00]Neverlookingbackagain",
    });
    assert.deepEqual(
      aligned.map((l) => l.translatedLyric),
      ["每天数着钞票", "再也不回头"],
    );
  });

  it("pairs translation lines with original text from a QRC reference", () => {
    const lines = parseTimestampedLines(QQ_TLYRIC, metadata, QQ_QRC);
    assert.deepEqual(
      lines.map((l) => l.originalText),
      SUNG.map(([, text]) => text),
    );
  });
});

describe("engine: QQ word lyrics with a NetEase translation", () => {
  it("drops the header and keeps every translation on its own line", async (t) => {
    const { result } = await runEngine(t, {
      context: { title: TITLE, artist: ARTIST, durationMs: 60_000 },
      answers: {
        qqmusic: [{ qrc: QQ_QRC }],
        netease: [{ code: 200, lrc: { lyric: NETEASE_LRC }, tlyric: { lyric: NETEASE_TLYRIC } }],
      },
      appleMusic: false,
    });
    assert.equal(result?.source, "qq-qrc");
    const lines = convertCompactToAmllLines(result!.lyrics as SyncedLyricsPayload);
    assert.deepEqual(
      lines.map((l) => [lineText(l), l.translatedLyric]),
      SUNG.map(([, text], i) => [
        // The censored word is filled in from NetEase's lines
        text.replace("sh*t", "shit"),
        EXPECTED_TRANSLATIONS[i],
      ]),
    );
  });
});
