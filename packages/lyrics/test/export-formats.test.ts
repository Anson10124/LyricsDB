import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SUPPORTED_LYRIC_FORMATS, type CompactLyricLine, type SyncedLyricsPayload } from "@repo/types";
import { formatLyricsPayload } from "../src/utils/converter.js";

// Invented words: a line with a translation and a pronunciation, one with a
// background vocal, and one by a second singer a minute later
const lyrics: SyncedLyricsPayload = [
  [[1, 1000, 350, "Zorb "], [1, 1400, 350, "ul"], "one", "zoru"],
  [[1, 3000, 400, "Quin"]],
  [[2, 3500, 300, "oo"]],
  [[3, 65000, 500, "Me"], [3, 65600, 900, "lo"]],
] as CompactLyricLine[];

// What a player of each format expects, written out. A line lasts as long as its
// background vocal, so "Quin" ends at 3.8 s though its word ends at 3.4 s.
const EXPECTED: Record<string, string[]> = {
  // A time per line
  lrc: [
    "[00:01.000]Zorb ul",
    "[00:01.000]one",
    "[00:01.000]zoru",
    "[00:03.000]Quin",
    "[00:03.500](oo)",
    "[01:05.000]Melo",
  ],
  // Enhanced LRC: each word after its start, in angle brackets
  lrca2: [
    "[00:01.000]<00:01.000>Zorb <00:01.400>ul<00:01.750>",
    "[00:01.000]one",
    "[00:01.000]zoru",
    "[00:03.000]Quin[00:03.800]",
    "[00:03.500](oo)[00:03.800]",
    "[01:05.000]<01:05.000>Me<01:05.600>lo<01:06.500>",
  ],
  // ESLyric: each word before its end, in square brackets
  eslrc: [
    "[00:01.000]Zorb [00:01.400]ul[00:01.750]",
    "[00:01.000]one",
    "[00:01.000]zoru",
    "[00:03.000]Quin[00:03.800]",
    "[00:03.500](oo)[00:03.800]",
    "[01:05.000]Me[01:05.600]lo[01:06.500]",
  ],
  // NetEase: [start,length](start,length,0)word, times in ms
  yrc: [
    "[1000,750](1000,350,0)Zorb (1400,350,0)ul",
    "[3000,800](3000,400,0)Quin",
    "[3500,300](3500,300,0)（oo）",
    "[65000,1500](65000,500,0)Me(65600,900,0)lo",
  ],
  // QQ Music: [start,length]word(start,length)
  qrc: [
    "[1000,750]Zorb (1000,350)ul(1400,350)",
    "[3000,800]Quin(3000,400)",
    "[3500,300]（oo）(3500,300)",
    "[65000,1500]Me(65000,500)lo(65600,900)",
  ],
  // Lyricify Lines: [start,end]line
  lyl: [
    "[type:LyricifyLines]",
    "[1000,1750]Zorb ul",
    "[3000,3800]Quin",
    "[3500,3800](oo)",
    "[65000,66500]Melo",
  ],
  // Lyricify Syllable: 4 main, 5 second singer, 7 background
  lys: [
    "[4]Zorb (1000,350)ul(1400,350)",
    "[4]Quin(3000,400)",
    "[7]oo(3500,300)",
    "[5]Me(65000,500)lo(65600,900)",
  ],
  // Lyricify Quick Export: the same, then the translation and pronunciation
  lqe: [
    "[Lyricify Quick Export]",
    "[version:1.0]",
    "[lyrics: format@Lyricify Syllable]",
    "[4]Zorb (1000,350)ul(1400,350)",
    "[4]Quin(3000,400)",
    "[7]oo(3500,300)",
    "[5]Me(65000,500)lo(65600,900)",
    "[translation: format@LRC]",
    "[00:01.000]one",
    "[pronunciation: format@LRC, language@romaji]",
    "[00:01.000]zoru",
  ],
};

const lines = (content: unknown) =>
  (content as string).split("\n").map((line) => line.trimEnd()).filter(Boolean);

describe("export formats", () => {
  for (const [format, expected] of Object.entries(EXPECTED)) {
    it(`${format} is written the way its players read it`, () => {
      const result = formatLyricsPayload(lyrics, format);
      assert.equal(result.contentType, "text/plain; charset=utf-8");
      assert.deepEqual(lines(result.content), expected);
    });
  }

  it("ass has a subtitle per line, with each word's length in hundredths", () => {
    const events = lines(formatLyricsPayload(lyrics, "ass").content).filter((line) =>
      line.startsWith("Dialogue:"),
    );
    assert.deepEqual(events.map((line) => line.replace(/^Dialogue: 0,/, "")), [
      "0:00:01.00, 0:00:01.75, Default, v1,0,0,0,,{\\k35}Zorb {\\k5}{\\k35}ul",
      "0:00:01.00, 0:00:01.75, Default, v1-trans,0,0,0,,one",
      "0:00:01.00, 0:00:01.75, Default, v1-roman,0,0,0,,zoru",
      "0:00:03.00, 0:00:03.40, Default, v1,0,0,0,,{\\k40}Quin",
      "0:00:03.50, 0:00:03.80, Default, v1-bg,0,0,0,,{\\k30}oo",
      "0:01:05.00, 0:01:06.50, Default, v2,0,0,0,,{\\k50}Me{\\k10}{\\k90}lo",
    ]);
  });

  it("every format the API accepts is covered here or has tests of its own", () => {
    const elsewhere = ["json", "ttml"];
    assert.deepEqual(
      [...SUPPORTED_LYRIC_FORMATS].sort(),
      [...Object.keys(EXPECTED), "ass", ...elsewhere].sort(),
    );
  });

  it("lyrics without times are sent as they are, and as an object in JSON", () => {
    const plain = "Zorb ul\nMelo";
    assert.deepEqual(formatLyricsPayload(plain, "json"), {
      content: { plain },
      contentType: "application/json",
    });
    assert.deepEqual(formatLyricsPayload(plain, "lrc"), {
      content: plain,
      contentType: "text/plain; charset=utf-8",
    });
  });
});
