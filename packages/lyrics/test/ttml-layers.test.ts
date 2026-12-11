import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTtml } from "../src/parsers/ttml.js";
import { parseTtmlLayers, type TtmlLayer } from "../src/parsers/ttml-layers.js";

// Synthetic files shaped like Apple's ttmlLocalizations answers: invented
// words, real structure (head metadata keyed by itunes:key, <text> entries out
// of line order, x-bg spans, syllable-timed transliterations).
const TT_OPEN =
  '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="en">';
const BG = 'xmlns:ttm="http://www.w3.org/ns/ttml#metadata" ttm:role="x-bg" xmlns="http://www.w3.org/ns/ttml"';
const NS = 'xmlns="http://www.w3.org/ns/ttml"';

const BODY =
  '<body dur="0:20.000"><div begin="1.000" end="12.000" itunes:songPart="Verse">' +
  '<p begin="1.000" end="3.000" itunes:key="L1" ttm:agent="v1">' +
  '<span begin="1.000" end="1.500">Zorb</span> <span begin="1.500" end="2.000">ul</span><span begin="2.000" end="3.000">ka</span></p>' +
  '<p begin="4.000" end="8.000" itunes:key="L2" ttm:agent="v1">' +
  '<span begin="4.000" end="5.000">Melo</span> <span begin="5.000" end="6.000">tavi</span>' +
  '<span ttm:role="x-bg"><span begin="6.500" end="7.000">(fen</span> <span begin="7.000" end="8.000">dor)</span></span></p>' +
  '<p begin="9.000" end="12.000" itunes:key="L3" ttm:agent="v1">' +
  '<span begin="9.000" end="10.000">Quin</span> <span begin="10.000" end="12.000">sala</span></p>' +
  "</div></body>";

const HEAD =
  "<head><metadata><iTunesMetadata xmlns=\"http://music.apple.com/lyric-ttml-internal\">" +
  "<translations>" +
  '<translation type="subtitle" xml:lang="ja-JP">' +
  // Out of line order, and L3 has none
  '<text for="L2">メロタヴィ <span ' + BG + ">(フェンドル)</span></text>" +
  '<text for="L1">ゾルブルカ</text>' +
  "</translation>" +
  "</translations>" +
  "<transliterations>" +
  '<transliteration automaticallyCreated="true" xml:lang="en-Kana">' +
  '<text for="L1"><span begin="1.000" end="1.500" ' + NS + '>ゾルブ</span> <span begin="1.500" end="2.000" ' + NS + '>ウル</span><span begin="2.000" end="3.000" ' + NS + ">カ</span></text>" +
  '<text for="L3"><span begin="9.000" end="10.000" ' + NS + '>クイン</span> <span begin="10.000" end="12.000" ' + NS + ">サラ</span></text>" +
  '<text for="L2"><span begin="4.000" end="5.000" ' + NS + '>メロ</span> <span begin="5.000" end="6.000" ' + NS + ">タヴィ</span>" +
  "<span " + BG + '><span begin="6.500" end="7.000" ' + NS + '>(フェン</span> <span begin="7.000" end="8.000" ' + NS + ">ドル)</span></span></text>" +
  "</transliteration>" +
  "</transliterations>" +
  "</iTunesMetadata></metadata></head>";

const APPLE_TTML = `${TT_OPEN}${HEAD}${BODY}</tt>`;

const byKind = (layers: TtmlLayer[], kind: TtmlLayer["kind"]) => {
  const layer = layers.find((l) => l.kind === kind);
  assert.ok(layer, `no ${kind} layer`);
  return layer;
};

describe("parseTtmlLayers", () => {
  it("returns one layer per translation and transliteration, with Apple's flags", () => {
    const { language, layers } = parseTtmlLayers(APPLE_TTML);
    assert.equal(language, "en");
    assert.equal(layers.length, 2);

    const translation = byKind(layers, "translation");
    assert.equal(translation.lang, "ja-JP");
    assert.equal(translation.type, "subtitle");
    assert.equal(translation.automatic, false);

    const pronunciation = byKind(layers, "pronunciation");
    assert.equal(pronunciation.lang, "en-Kana");
    assert.equal(pronunciation.type, null);
    assert.equal(pronunciation.automatic, true);

    for (const layer of layers) {
      assert.equal(layer.keyMapping, "key");
      assert.equal(layer.unmatchedKeys, 0);
    }
  });

  it("matches text to lines by key, in body order, and skips lines without one", () => {
    const translation = byKind(parseTtmlLayers(APPLE_TTML).layers, "translation");
    assert.deepEqual(
      translation.lines.map((l) => [l.key, l.background, l.text]),
      [
        ["L1", false, "ゾルブルカ"],
        ["L2", false, "メロタヴィ"],
        ["L2", true, "フェンドル"],
      ],
    );
    const [l1] = translation.lines;
    assert.equal(l1!.startMs, 1000);
    assert.equal(l1!.endMs, 3000);
    assert.equal(l1!.originalText, "Zorb ulka");
    assert.equal(l1!.words, undefined);
  });

  it("gives the background part its own timing and original text", () => {
    const bg = byKind(parseTtmlLayers(APPLE_TTML).layers, "translation").lines.find(
      (l) => l.background,
    );
    assert.equal(bg?.startMs, 6500);
    assert.equal(bg?.endMs, 8000);
    assert.equal(bg?.originalText, "fen dor");
  });

  it("keeps syllable timing of transliterations, with spaces as in word tokens", () => {
    const lines = byKind(parseTtmlLayers(APPLE_TTML).layers, "pronunciation").lines;
    assert.deepEqual(
      lines.map((l) => [l.key, l.background]),
      [
        ["L1", false],
        ["L2", false],
        ["L2", true],
        ["L3", false],
      ],
    );
    assert.deepEqual(lines[0]!.words, [
      { startMs: 1000, endMs: 1500, text: "ゾルブ " },
      { startMs: 1500, endMs: 2000, text: "ウル" },
      { startMs: 2000, endMs: 3000, text: "カ" },
    ]);
    assert.equal(lines[0]!.text, "ゾルブ ウルカ");
    assert.deepEqual(
      lines[2]!.words?.map((w) => [w.startMs, w.text]),
      [
        [6500, "フェン "],
        [7000, "ドル"],
      ],
    );
  });

  const withTranslation = (texts: string) =>
    `${TT_OPEN}<head><metadata><iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">` +
    `<translations><translation type="subtitle" xml:lang="en-US">${texts}</translation></translations>` +
    `</iTunesMetadata></metadata></head>${BODY}</tt>`;

  it("matches renumbered keys in order when there is one text per line", () => {
    // Keys written for another version of the lyrics: L4, L9, L10 for L1–L3
    const { layers } = parseTtmlLayers(
      withTranslation('<text for="L10">three</text><text for="L4">one</text><text for="L9">two</text>'),
    );
    assert.equal(layers[0]!.keyMapping, "order");
    assert.equal(layers[0]!.unmatchedKeys, 0);
    assert.deepEqual(
      layers[0]!.lines.map((l) => [l.key, l.text]),
      [
        ["L1", "one"],
        ["L2", "two"],
        ["L3", "three"],
      ],
    );
  });

  it("keeps matching by key when only some keys have no line", () => {
    // A text past the last line, as Apple sometimes sends
    const { layers } = parseTtmlLayers(
      withTranslation(
        '<text for="L1">one</text><text for="L2">two</text><text for="L3">three</text><text for="L4">four</text>',
      ),
    );
    assert.equal(layers[0]!.keyMapping, "key");
    assert.equal(layers[0]!.unmatchedKeys, 1);
    assert.deepEqual(
      layers[0]!.lines.map((l) => l.key),
      ["L1", "L2", "L3"],
    );
  });

  it("doesn't match in order when keys are right but one line has no text and one key is extra", () => {
    // Same count as lines (3), but L2 has no text and L4 is past the end:
    // in order, "three" would land on L2
    const { layers } = parseTtmlLayers(
      withTranslation('<text for="L1">One one</text><text for="L3">Three thr</text><text for="L4">Four, four, four, four</text>'),
    );
    assert.equal(layers[0]!.keyMapping, "key");
    assert.equal(layers[0]!.unmatchedKeys, 1);
    assert.deepEqual(
      layers[0]!.lines.map((l) => [l.key, l.text]),
      [
        ["L1", "One one"],
        ["L3", "Three thr"],
      ],
    );
  });

  it("matches renumbered timed transliterations in order when their timing fits", () => {
    const head =
      "<head><metadata><iTunesMetadata xmlns=\"http://music.apple.com/lyric-ttml-internal\">" +
      '<transliterations><transliteration xml:lang="ja-Latn">' +
      `<text for="L8"><span begin="9.000" end="10.000" ${NS}>kuin</span> <span begin="10.000" end="12.000" ${NS}>sara</span></text>` +
      `<text for="L6"><span begin="1.000" end="2.000" ${NS}>zorbu</span> <span begin="2.000" end="3.000" ${NS}>ka</span></text>` +
      `<text for="L7"><span begin="4.000" end="5.000" ${NS}>mero</span> <span begin="5.000" end="6.000" ${NS}>tavi</span></text>` +
      "</transliteration></transliterations></iTunesMetadata></metadata></head>";
    const { layers } = parseTtmlLayers(`${TT_OPEN}${head}${BODY}</tt>`);
    assert.equal(layers[0]!.keyMapping, "order");
    assert.deepEqual(
      layers[0]!.lines.map((l) => [l.key, l.text]),
      [
        ["L1", "zorbu ka"],
        ["L2", "mero tavi"],
        ["L3", "kuin sara"],
      ],
    );
  });

  it("keeps an x-bg part in the line's text when the original line has no background", () => {
    const { layers } = parseTtmlLayers(
      withTranslation(
        `<text for="L1">one <span ${BG}>(echo)</span></text>` +
          `<text for="L2">two <span ${BG}>(far)</span></text>`,
      ),
    );
    assert.deepEqual(
      layers[0]!.lines.map((l) => [l.key, l.background, l.text]),
      [
        ["L1", false, "one (echo)"],
        ["L2", false, "two"],
        ["L2", true, "far"],
      ],
    );
  });

  it("reads Apple's replacement type (another script of the same lyrics)", () => {
    const head =
      "<head><metadata><iTunesMetadata xmlns=\"http://music.apple.com/lyric-ttml-internal\">" +
      '<translations><translation type="replacement" xml:lang="zh-Hant">' +
      '<text for="L1">甲乙丙</text></translation></translations>' +
      "</iTunesMetadata></metadata></head>";
    const { layers } = parseTtmlLayers(`${TT_OPEN}${head}${BODY}</tt>`);
    assert.equal(layers.length, 1);
    assert.equal(layers[0]!.kind, "translation");
    assert.equal(layers[0]!.lang, "zh-Hant");
    assert.equal(layers[0]!.type, "replacement");
  });

  it("reads inline AMLL-style translations and romanizations", () => {
    const ttml =
      `${TT_OPEN}<body><div>` +
      '<p begin="1.000" end="3.000" itunes:key="L1">' +
      '<span begin="1.000" end="2.000">Zorb</span> <span begin="2.000" end="3.000">ulka</span>' +
      '<span ttm:role="x-translation" xml:lang="zh-Hans">甲乙</span>' +
      '<span ttm:role="x-roman">zo-ru-bu</span></p>' +
      "</div></body></tt>";
    const { layers } = parseTtmlLayers(ttml);
    assert.deepEqual(
      layers.map((l) => [l.kind, l.lang, l.type, l.automatic, l.lines[0]?.text]),
      [
        ["translation", "zh-Hans", null, false, "甲乙"],
        ["pronunciation", null, null, false, "zo-ru-bu"],
      ],
    );
  });

  it("returns no layers for files without any, or that don't parse", () => {
    assert.deepEqual(parseTtmlLayers(`${TT_OPEN}${BODY}</tt>`), { language: "en", layers: [] });
    assert.deepEqual(parseTtmlLayers(""), { language: null, layers: [] });
    assert.deepEqual(parseTtmlLayers("<tt><body"), { language: null, layers: [] });
  });

  it("leaves parseTtml's output as it was", () => {
    const lines = parseTtml(APPLE_TTML);
    const strings = lines.map((line) => line.filter((item) => typeof item === "string"));
    assert.equal(strings[0]?.[0], "ゾルブルカ");
    // parseTtml loses word-timed transliterations (AMLL puts them in romanWord,
    // which the compact converter doesn't read); parseTtmlLayers keeps them
    assert.equal(strings[0]?.[1], "");
  });
});
