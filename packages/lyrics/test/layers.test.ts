import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CompactLyricLine, SyncedLyricsPayload } from "@repo/types";
import { chineseScript } from "../src/utils/language.js";
import {
  annotationLayerCandidates,
  inlineLayerCandidates,
  projectLayer,
  ttmlLayerCandidates,
  withoutNul,
} from "../src/utils/layers.js";

// Invented words. A line: word tokens from `startMs`, 400 ms apart, then the
// optional inline translation and romaji
const line = (startMs: number, text: string, ...strings: string[]): CompactLyricLine => [
  ...text.split(" ").map((word, i) => [1, startMs + i * 400, 350, `${word} `] as [1, number, number, string]),
  ...strings,
];
const LYRICS: SyncedLyricsPayload = [
  line(1000, "Zorb ul ka"),
  line(5000, "Melo tavi"),
  line(9000, "Quin sala"),
];

const lrcTime = (ms: number) => {
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(2).padStart(5, "0");
  return `[${String(m).padStart(2, "0")}:${s}]`;
};
const lrc = (lines: Array<[number, string]>) => lines.map(([ms, text]) => `${lrcTime(ms)}${text}`).join("\n");

describe("projectLayer", () => {
  it("puts each translation on the line it was timed for", () => {
    const { lines, coverage } = projectLayer(LYRICS, {
      kind: "translation",
      sourceLines: [
        { startMs: 1000, text: "佐布尔卡" },
        { startMs: 9000, text: "昆萨拉" },
      ],
    });
    assert.deepEqual(lines, ["佐布尔卡", null, "昆萨拉"]);
    assert.equal(coverage, 2 / 3);
  });

  it("keeps the lyrics' own line numbers when some lines have no words", () => {
    const withGap: SyncedLyricsPayload = [LYRICS[0]!, [], LYRICS[1]!, LYRICS[2]!];
    const { lines } = projectLayer(withGap, {
      kind: "pronunciation",
      sourceLines: [
        { startMs: 5000, text: "me ro ta bi" },
        { startMs: 9000, text: "ku in sa ra" },
      ],
    });
    assert.deepEqual(lines, [null, null, "me ro ta bi", "ku in sa ra"]);
  });

  it("returns nothing for an empty layer", () => {
    assert.deepEqual(projectLayer(LYRICS, { kind: "translation", sourceLines: [] }), {
      lines: [null, null, null],
      coverage: 0,
    });
  });
});

describe("annotationLayerCandidates", () => {
  const reference = lrc([[1000, "Zorb ul ka"], [5000, "Melo tavi"], [9000, "Quin sala"]]);

  it("keeps every NetEase and QQ Music file as its own layer", () => {
    const candidates = annotationLayerCandidates(
      {
        code: 200,
        lrc: { lyric: reference },
        tlyric: { lyric: lrc([[1000, "佐布尔卡"], [5000, "们梅洛"], [9000, "昆萨拉"]]) },
        romalrc: { lyric: lrc([[1000, "zo bu ru ka"], [5000, "me ro"], [9000, "ku in"]]) },
      },
      { lrc: reference, tlyric: lrc([[1000, "佐布爾卡"], [5000, "們梅洛"], [9000, "這昆"]]) },
      "ja",
      {},
    );
    assert.deepEqual(
      candidates.map((c) => `${c.kind}|${c.lang}|${c.source}|${c.authorship}`),
      [
        "translation|zh-Hans|netease|human",
        "pronunciation|ja-Latn|netease|unknown",
        "translation|zh-Hant|qqmusic|unknown",
      ],
    );
    assert.equal(candidates[0]!.sourceLines.length, 3);
    assert.equal(candidates[0]!.sourceLines[1]!.startMs, 5000);
  });

  it("leaves out romaji of lyrics already in Latin script", () => {
    const candidates = annotationLayerCandidates(
      { code: 200, lrc: { lyric: reference }, romalrc: { lyric: reference } },
      null,
      "en",
      {},
    );
    assert.deepEqual(candidates, []);
  });
});

describe("inlineLayerCandidates", () => {
  it("turns a provider's own translation and romaji into layers on its lines", () => {
    const lyrics: SyncedLyricsPayload = [
      line(1000, "Zorb ul ka", "佐布尔卡", "zo bu ru ka"),
      line(5000, "Melo tavi"),
      line(9000, "Quin sala", "昆萨拉"),
    ];
    const candidates = inlineLayerCandidates(lyrics, "Lyricify", "ko");
    assert.deepEqual(
      candidates.map((c) => [c.kind, c.lang, c.source, c.sourceLines.map((l) => l.startMs)]),
      [
        ["translation", "zh-Hans", "Lyricify", [1000, 9000]],
        ["pronunciation", "ko-Latn", "Lyricify", [1000]],
      ],
    );
    assert.deepEqual(projectLayer(lyrics, candidates[0]!).lines, ["佐布尔卡", null, "昆萨拉"]);
  });
});

describe("ttmlLayerCandidates", () => {
  const NS = 'xmlns="http://www.w3.org/ns/ttml"';
  const ttml =
    '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Line" xml:lang="ja">' +
    '<head><metadata><iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">' +
    '<translations>' +
    '<translation type="subtitle" xml:lang="zh-Hans-CN"><text for="L1">佐布尔卡</text></translation>' +
    '<translation type="replacement" xml:lang="ja-Hira"><text for="L1">ぞるぶ</text></translation>' +
    "</translations>" +
    '<transliterations><transliteration automaticallyCreated="true" xml:lang="ja-Latn">' +
    `<text for="L1"><span begin="1.000" end="2.000" ${NS}>zorubu</span></text>` +
    "</transliteration></transliterations>" +
    "</iTunesMetadata></metadata></head>" +
    '<body><div><p begin="1.000" end="2.000" itunes:key="L1">ゾルブ</p></div></body></tt>';

  it("keeps translations and transliterations, not other-script replacements", () => {
    const candidates = ttmlLayerCandidates(ttml, "apple-music", "ja");
    assert.deepEqual(
      candidates.map((c) => [c.kind, c.lang, c.sourceLang, c.authorship, c.meta.appleType ?? null]),
      [
        ["translation", "zh-Hans", "zh-Hans-CN", "human", "subtitle"],
        ["pronunciation", "ja-Latn", "ja-Latn", "machine", null],
      ],
    );
    assert.equal(candidates[0]!.sourceLines[0]!.key, "L1");
  });
});

describe("chineseScript", () => {
  it("tells Simplified from Traditional by their own characters", () => {
    assert.equal(chineseScript("我们这里"), "Hans");
    assert.equal(chineseScript("我們這裡"), "Hant");
    assert.equal(chineseScript("我在"), null);
  });
});

describe("withoutNul", () => {
  it("drops U+0000 from every string, which Postgres can't store", () => {
    const sourceLines = [
      { startMs: 0, text: "la la", originalText: "ラ ラ" },
      { startMs: 900, text: "lu lu \u0000", originalText: "ル ル" },
    ];
    assert.deepEqual(withoutNul(sourceLines), [
      { startMs: 0, text: "la la", originalText: "ラ ラ" },
      { startMs: 900, text: "lu lu", originalText: "ル ル" },
    ]);
    assert.deepEqual(withoutNul(["a\u0000b", null]), ["ab", null]);
    assert.ok(!JSON.stringify(withoutNul(sourceLines)).includes("\\u0000"));
  });
});
