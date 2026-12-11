import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CompactLyricLine, SyncedLyricsPayload } from "@repo/types";
import {
  applyLayersToLyrics,
  bestLayerPerLanguage,
  chooseLayer,
  chooseLayers,
  layerToLrc,
  type SelectableLayer,
} from "../src/utils/layer-select.js";
import { inlineLegacyLayers } from "../src/utils/layers.js";

// Invented words, as in layers.test.ts
const line = (startMs: number, text: string, ...strings: string[]): CompactLyricLine => [
  ...text.split(" ").map((word, i) => [1, startMs + i * 400, 350, `${word} `] as [1, number, number, string]),
  ...strings,
];

const layer = (over: Partial<SelectableLayer>): SelectableLayer => ({
  id: "x",
  kind: "translation",
  lang: "en",
  source: "netease",
  authorship: "human",
  status: "ok",
  coverage: 1,
  lines: ["a", "b"],
  ...over,
});

describe("chooseLayer", () => {
  it("takes the first language the track has, and matches a prefix", () => {
    const layers = [layer({ id: "zh", lang: "zh-Hans" }), layer({ id: "en", lang: "en" })];
    assert.equal(chooseLayer(layers, "translation", ["fr", "zh"])?.id, "zh");
    assert.equal(chooseLayer(layers, "translation", ["en", "zh"])?.id, "en");
    assert.equal(chooseLayer(layers, "translation", ["fr"]), null);
  });

  it("never answers with another script", () => {
    const layers = [
      layer({ id: "hans", lang: "zh-Hans" }),
      layer({ id: "en", lang: "en" }),
      layer({ id: "kana", kind: "pronunciation", lang: "ko-Kana" }),
    ];
    assert.equal(chooseLayer(layers, "translation", ["zh-Hant"]), null);
    assert.equal(chooseLayer(layers, "translation", ["zh-Hant", "en"])?.id, "en");
    assert.equal(chooseLayer(layers, "pronunciation", ["ko-Latn"]), null);
    assert.equal(chooseLayer(layers, "pronunciation", ["ko"])?.id, "kana");
  });

  it('treats "none" as the end of the list', () => {
    const layers = [layer({ lang: "en" })];
    assert.equal(chooseLayer(layers, "translation", ["none"]), null);
    assert.equal(chooseLayer(layers, "translation", ["fr", "none", "en"]), null);
  });

  it("prefers a person's edit, then Apple's own, then NetEase, then machine-made", () => {
    const layers = [
      layer({ id: "qq", source: "qqmusic", authorship: "unknown" }),
      layer({ id: "auto", source: "apple-music", authorship: "machine" }),
      layer({ id: "ne", source: "netease" }),
      layer({ id: "apple", source: "apple-music" }),
    ];
    assert.equal(chooseLayer(layers, "translation", ["en"])?.id, "apple");
    assert.equal(
      chooseLayer([...layers, layer({ id: "edit", source: "community" })], "translation", ["en"])?.id,
      "edit",
    );
    assert.equal(chooseLayer(layers.slice(0, 2), "translation", ["en"])?.id, "qq");
  });

  it("never chooses a thin or absent layer, but always the inline text", () => {
    const layers = [
      layer({ id: "thin", coverage: 0.2 }),
      layer({ id: "absent", status: "absent" }),
    ];
    assert.equal(chooseLayer(layers, "translation", ["en"]), null);
    const legacy = layer({ id: null, source: "legacy", authorship: "unknown", coverage: 0.1 });
    assert.equal(chooseLayer([...layers, legacy], "translation", ["en"]), legacy);
  });

  it("keeps kinds apart", () => {
    const layers = [layer({ kind: "pronunciation", lang: "ja-Latn" })];
    assert.equal(chooseLayer(layers, "translation", ["ja"]), null);
    assert.equal(chooseLayer(layers, "pronunciation", ["ja"])?.lang, "ja-Latn");
    assert.deepEqual([...bestLayerPerLanguage(layers, "pronunciation").keys()], ["ja-Latn"]);
  });
});

describe("chooseLayers", () => {
  it("gives every language asked for that the track has, in the request's order", () => {
    const layers = [
      layer({ lang: "en" }),
      layer({ lang: "zh-Hans" }),
      layer({ lang: "zh-Hant" }),
      layer({ lang: "ja" }),
    ];
    const langs = (prefs: string[]) => chooseLayers(layers, "translation", prefs).map((l) => l.lang);
    assert.deepEqual(langs(["fr", "zh", "en"]), ["zh-Hans", "en"]);
    // Each preference picks one language; the same one never comes twice
    assert.deepEqual(langs(["zh", "zh", "zh-Hans"]), ["zh-Hans", "zh-Hant"]);
    assert.deepEqual(langs(["ja", "none", "en"]), ["ja"]);
    assert.equal(chooseLayer(layers, "translation", ["fr", "en"])?.lang, "en");
  });
});

describe("applyLayersToLyrics", () => {
  const lyrics: SyncedLyricsPayload = [
    line(1000, "Zorb ul", "trans one", "roma one"),
    line(5000, "Melo tavi"),
  ];

  it("keeps a kind not asked for, and the two-string form", () => {
    const out = applyLayersToLyrics(lyrics, { translation: ["new one", "new two"] });
    assert.deepEqual(out[0]!.slice(-2), ["new one", "roma one"]);
    assert.deepEqual(out[1]!.slice(-2), ["new two", ""]);
  });

  it("puts a pronunciation in the second slot even without a translation", () => {
    const out = applyLayersToLyrics(lyrics, { translation: null, pronunciation: [null, "ro"] });
    assert.equal(out[0]!.some((item) => typeof item === "string"), false);
    assert.deepEqual(out[1]!.slice(-2), ["", "ro"]);
  });

  it("returns the same lines when nothing is asked", () => {
    assert.deepEqual(applyLayersToLyrics(lyrics, {}), lyrics);
  });
});

describe("inlineLegacyLayers", () => {
  it("offers the stored translation and romaji when a track has no layers", () => {
    const lyrics: SyncedLyricsPayload = [
      line(1000, "Zorb ul", "这是翻译", "zoru"),
      line(5000, "Melo tavi", "另一行"),
    ];
    const [translation, pronunciation] = inlineLegacyLayers(lyrics, "ja");
    assert.equal(translation!.lang, "zh-Hans");
    assert.equal(translation!.source, "legacy");
    assert.deepEqual(translation!.lines, ["这是翻译", "另一行"]);
    assert.equal(pronunciation!.lang, "ja-Latn");
    assert.equal(pronunciation!.coverage, 0.5);
  });
});

describe("layerToLrc", () => {
  it("times each line by its lyrics line and skips empty ones", () => {
    const lyrics: SyncedLyricsPayload = [line(1000, "Zorb"), line(65_430, "Melo"), line(70_000, "Ka")];
    assert.equal(
      layerToLrc(lyrics, ["one", { text: "two", words: [] }, null]),
      "[00:01.00]one\n[01:05.43]two",
    );
  });
});
