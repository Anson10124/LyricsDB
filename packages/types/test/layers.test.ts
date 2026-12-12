import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalLanguageTag,
  layerLanguageTag,
  matchLanguageTag,
} from "../src/layers.js";

describe("canonicalLanguageTag", () => {
  it("fixes case and separators, and rejects non-tags", () => {
    assert.equal(canonicalLanguageTag("ZH-hans-cn"), "zh-Hans-CN");
    assert.equal(canonicalLanguageTag("ja_latn"), "ja-Latn");
    assert.equal(canonicalLanguageTag("zh-latn-PINYIN"), "zh-Latn-pinyin");
    assert.equal(canonicalLanguageTag("not a tag"), null);
    assert.equal(canonicalLanguageTag(""), null);
  });
});

describe("layerLanguageTag", () => {
  it("drops regions that don't matter for lyrics", () => {
    assert.equal(layerLanguageTag("es-MX"), "es");
    assert.equal(layerLanguageTag("ja-JP"), "ja");
    assert.equal(layerLanguageTag("en-US"), "en");
    assert.equal(layerLanguageTag("de"), "de");
  });

  it("keeps Chinese script, taking it from the region when missing", () => {
    assert.equal(layerLanguageTag("zh-Hans"), "zh-Hans");
    assert.equal(layerLanguageTag("zh-Hans-CN"), "zh-Hans");
    assert.equal(layerLanguageTag("zh-CN"), "zh-Hans");
    assert.equal(layerLanguageTag("zh-TW"), "zh-Hant");
    assert.equal(layerLanguageTag("zh-HK"), "zh-Hant");
    assert.equal(layerLanguageTag("zh"), "zh");
  });

  it("keeps a pronunciation's script and variant, as Apple writes them", () => {
    assert.equal(layerLanguageTag("ja-Latn"), "ja-Latn");
    assert.equal(layerLanguageTag("ko-Kana"), "ko-Kana");
    assert.equal(layerLanguageTag("en-Hang"), "en-Hang");
    assert.equal(layerLanguageTag("zh-Latn-pinyin"), "zh-Latn-pinyin");
    assert.equal(layerLanguageTag("yue-Latn-jyutping"), "yue-Latn-jyutping");
  });

  it("returns null for anything that isn't a tag", () => {
    assert.equal(layerLanguageTag("chinese please"), null);
  });
});

describe("matchLanguageTag", () => {
  const available = ["zh-Hans", "zh-Hant", "en", "ja-Latn"];

  it("takes the first preference that matches, exactly or as a prefix", () => {
    assert.equal(matchLanguageTag(["fr", "en"], available), "en");
    assert.equal(matchLanguageTag(["zh-Hant", "zh-Hans"], available), "zh-Hant");
    assert.equal(matchLanguageTag(["zh"], available), "zh-Hans");
    assert.equal(matchLanguageTag(["ja"], available), "ja-Latn");
  });

  it("reads a Chinese region in its script", () => {
    for (const tag of ["zh-HK", "zh-TW", "zh-MO", "zh_TW"]) {
      assert.equal(matchLanguageTag([tag], available), "zh-Hant", tag);
    }
    for (const tag of ["zh-CN", "zh-SG", "zh"]) {
      assert.equal(matchLanguageTag([tag], available), "zh-Hans", tag);
    }
    assert.equal(matchLanguageTag(["yue"], available), "zh-Hant");
    assert.equal(matchLanguageTag(["yue-HK"], ["yue", "zh-Hant"]), "yue");
    // Only the other script there: still found
    assert.equal(matchLanguageTag(["zh-HK"], ["zh-Hans"]), "zh-Hans");
    assert.equal(matchLanguageTag(["zh"], ["zh-Hant"]), "zh-Hant");
    // A preference ahead of it still comes first
    assert.equal(matchLanguageTag(["en", "zh-HK"], available), "en");
  });

  it("falls back by dropping subtags from the end", () => {
    assert.equal(matchLanguageTag(["zh-Hant-TW"], available), "zh-Hant");
    assert.equal(matchLanguageTag(["en-GB"], available), "en");
    // A script is never dropped
    assert.equal(matchLanguageTag(["zh-Hant"], ["zh-Hans", "en"]), null);
    assert.equal(matchLanguageTag(["zh-Hant", "en"], ["zh-Hans", "en"]), "en");
    assert.equal(matchLanguageTag(["ko-Latn"], ["ko-Kana"]), null);
    assert.equal(matchLanguageTag(["zh-Hant-TW"], ["zh-Hans"]), null);
  });

  it("ignores case and returns the tag as available wrote it", () => {
    assert.equal(matchLanguageTag(["ZH-HANT"], available), "zh-Hant");
  });

  it("returns null when nothing matches", () => {
    assert.equal(matchLanguageTag(["ko", "none"], available), null);
    assert.equal(matchLanguageTag([], available), null);
    assert.equal(matchLanguageTag(["en"], []), null);
  });
});
