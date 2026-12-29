const assert = require("node:assert/strict");
const { test } = require("node:test");
const { plainToInstance } = require("class-transformer");
const { validateSync } = require("class-validator");
const {
  applyLayerRequest,
  layerChoiceHeader,
  wantsLayers,
} = require("../dist/tracks/lyric-layers.service.js");
const { lyricsCachePolicy, sendLyricsResponse } = require("../dist/tracks/lyrics-response.js");
const { CDN_POLICIES } = require("../dist/common/cdn-cache/cdn-cache.service.js");
const { LyricsQueryService } = require("../dist/tracks/lyrics-query.service.js");
const {
  GetLyricsQueryDto,
  layerRequestOf,
} = require("../dist/tracks/dto/track-query.dto.js");

// Invented words, one token per word
const line = (startMs, text, ...strings) => [
  ...text.split(" ").map((word, i) => [1, startMs + i * 400, 350, `${word} `]),
  ...strings,
];
const lyrics = [line(1000, "Zorb ul", "一", "zoru"), line(5000, "Melo tavi", "二", "")];

const EN = "0b8f6c3e-2a4d-4f1e-9c7b-5d3e2f1a0b9c";
const layers = [
  {
    id: EN, kind: "translation", lang: "en", source: "apple-music",
    authorship: "human", status: "ok", coverage: 1, lines: ["one", "two"],
  },
  {
    id: null, kind: "translation", lang: "zh-Hans", source: "legacy",
    authorship: "unknown", status: "ok", coverage: 1, lines: ["一", "二"],
  },
];

test("a chosen language fills its slot and leaves the other as stored", () => {
  const out = applyLayerRequest(lyrics, layers, { translation: ["en"] });
  assert.deepEqual(out.lyrics[0].slice(-2), ["one", "zoru"]);
  assert.deepEqual(out.languages, { translation: "en" });
  assert.equal(
    layerChoiceHeader(out.choices[0]),
    `en; source=apple-music; authorship=human; layer=${EN}`,
  );
});

test("further languages asked for travel along for TTML, in order", () => {
  const out = applyLayerRequest(lyrics, layers, { translation: ["fr", "zh", "en"] });
  assert.equal(out.choices[0].lang, "zh-Hans");
  assert.deepEqual(out.languages, {
    translation: "zh-Hans",
    extraTranslations: [{ lang: "en", lines: ["one", "two"] }],
  });
  // A pinned layer is the only one
  const pinned = applyLayerRequest(lyrics, layers, { translation: ["zh"], layerIds: [EN] });
  assert.equal(pinned.languages.extraTranslations, undefined);
});

test("a missing language empties the slot instead of sending another one", () => {
  const out = applyLayerRequest(lyrics, layers, { translation: ["fr"] });
  assert.deepEqual(out.lyrics[0].slice(-2), ["", "zoru"]);
  assert.equal(out.lyrics[1].some((item) => typeof item === "string"), false);
  assert.equal(layerChoiceHeader(out.choices[0]), "unavailable");
  const off = applyLayerRequest(lyrics, layers, { translation: ["none"] });
  assert.equal(layerChoiceHeader(off.choices[0]), "none");
});

test("a layer ID must belong to the track, one per kind", () => {
  assert.throws(
    () => applyLayerRequest(lyrics, layers, { layerIds: ["11111111-2222-4333-8444-555555555555"] }),
    /no layer/,
  );
  const out = applyLayerRequest(lyrics, layers, { translation: ["zh"], layerIds: [EN] });
  assert.equal(out.choices[0].lang, "en");
});

test("headers name each choice, and an unavailable one is cached briefly", () => {
  const headers = {};
  const res = { setHeader: (k, v) => (headers[k] = v), send: (b) => b };
  const choices = [
    { kind: "translation", status: "unavailable" },
    { kind: "pronunciation", status: "ok", lang: "ja-Latn", source: "netease", authorship: "unknown", layerId: null },
  ];
  sendLyricsResponse({ content: [], contentType: "application/json", layers: choices }, res);
  assert.equal(headers["X-Lyrics-Translation"], "unavailable");
  assert.equal(headers["X-Lyrics-Pronunciation"], "ja-Latn; source=netease; authorship=unknown");
  assert.equal(lyricsCachePolicy({ layers: choices, lyricsType: "word" }), CDN_POLICIES.trackUnpurged);
  assert.equal(lyricsCachePolicy({ lyricsType: "word" }), CDN_POLICIES.lyricsWord);
  assert.equal(lyricsCachePolicy({ lyricsType: "line" }), CDN_POLICIES.lyricsLine);
  assert.equal(lyricsCachePolicy({ lyricsType: "plain" }), CDN_POLICIES.lyricsLine);
});

test("the query parameters are validated and parsed", () => {
  const parse = (query) => {
    const dto = plainToInstance(GetLyricsQueryDto, query);
    return { errors: validateSync(dto), request: layerRequestOf(dto) };
  };
  assert.deepEqual(parse({ translation: "en, zh-Hans" }).request, {
    translation: ["en", "zh-Hans"], pronunciation: undefined, layerIds: undefined,
  });
  assert.equal(parse({}).request, undefined);
  assert.equal(parse({ translation: "a,b,c,d,e,f" }).errors.length, 1);
  assert.equal(parse({ translation: "<script>" }).errors.length, 1);
  assert.equal(parse({ layer: "not-a-uuid" }).errors.length, 1);
  assert.equal(wantsLayers(undefined), false);
});

test("lyrics without layer parameters are formatted as stored, with no layers read", async () => {
  const service = new LyricsQueryService({}, {}, {}, {}, {}, {}, {}, {
    forLyrics: async () => assert.fail("layers were read"),
  });
  const out = await service.formatWithLayers({ id: "t" }, lyrics, "json", undefined);
  assert.deepEqual(out.content, lyrics);
  assert.equal("layers" in out, false);
});

test("TTML labels the chosen translation with its own language", async () => {
  const service = new LyricsQueryService({}, {}, {}, {}, {}, {}, {}, {
    forLyrics: async () => layers,
  });
  const out = await service.formatWithLayers({ id: "t" }, lyrics, "ttml", { translation: ["en"] });
  assert.match(out.content, /xml:lang="en"/);
  assert.doesNotMatch(out.content, /xml:lang="zh-Hans"/);
});
