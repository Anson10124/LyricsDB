import assert from "node:assert/strict";
import { test } from "node:test";
import { runWithAbortSignal } from "@repo/music-resolver";
import {
  evaluateLyricsCandidate,
  rateLyricsCandidate,
  type ResolvedLyricsResult,
} from "../src/engine.js";
import {
  annotations,
  deezerLines,
  deezerWords,
  DURATION_MS,
  LINES,
  lrc,
  payload,
  qrc,
  richsync,
  runListing,
  textLines,
  ttml,
  yrc,
} from "./helpers/engine.js";

const EVERY_SOURCE = {
  amlldb: [{ ttml: ttml() }],
  // Each source differs a little, or they would count as the same lyrics
  applemusiclyrics: [ttml(LINES, 100)],
  qqmusic: [{ qrc: qrc(["Alpha qq", ...LINES.slice(1)]), lrc: lrc(LINES, 200) }],
  deezer: [
    {
      synchronizedWordByWordLines: deezerWords(["Alpha dz", ...LINES.slice(1)]),
      synchronizedLines: deezerLines(["Alpha dzl", ...LINES.slice(1)]),
    },
  ],
  netease: [
    { code: 200, yrc: { lyric: yrc(["Alpha ne", ...LINES.slice(1)]) }, lrc: { lyric: lrc(LINES, 300) } },
  ],
  musixmatch: [
    { richsync: richsync(["Alpha mm", ...LINES.slice(1)]), subtitles: lrc(LINES, 400) },
  ],
  lrclib: [{ syncedLyrics: lrc(LINES, 500) }],
};

test("lists every synced source, best rated first, asking each provider once", async (t) => {
  const { result, calls } = await runListing(t, { answers: EVERY_SOURCE });
  assert.deepEqual(result.map((c) => c.source).sort(), [
    "amll-ttml",
    "apple-music-ttml",
    "deezer-synced",
    "deezer-word",
    "lrclib",
    "musixmatch-richsync",
    "musixmatch-subtitles",
    "netease-lrc",
    "netease-yrc",
    "qq-lrc",
    "qq-qrc",
  ]);
  assert.deepEqual(result.slice(0, 2).map((c) => c.source), ["amll-ttml", "apple-music-ttml"]);
  const ratings = result.map((c) => c.rating);
  assert.deepEqual(ratings, [...ratings].sort((a, b) => b - a));
  assert.ok(ratings.every((rating) => rating >= 1 && rating <= 100));
  // Every word-synced source comes before the line-synced ones
  const types = result.map((c) => c.lyricsType);
  assert.equal(types.lastIndexOf("word"), types.indexOf("line") - 1);
  assert.equal(calls.length, 7);
});

test("leaves out plain text and lyrics timed for a longer version", async (t) => {
  const { result } = await runListing(t, {
    answers: {
      deezer: [{ text: LINES.join("\n") }],
      netease: [{ code: 200, lrc: { lyric: lrc(LINES, 60_000) } }],
      lrclib: [{ syncedLyrics: lrc(), plainLyrics: LINES.join("\n") }],
    },
  });
  assert.deepEqual(result.map((c) => c.source), ["lrclib"]);
});

test("the same lyrics from two sources are listed once", async (t) => {
  const { result } = await runListing(t, {
    answers: {
      musixmatch: [{ subtitles: lrc() }],
      lrclib: [{ syncedLyrics: lrc() }],
    },
  });
  assert.equal(result.length, 1);
});

test("every candidate gets translations and has masked words filled in", async (t) => {
  const { result, calls } = await runListing(t, {
    answers: {
      netease: [
        {
          code: 200,
          lrc: { lyric: lrc(["Alpha z*p", ...LINES.slice(1)]) },
          tlyric: { lyric: lrc(["T one", "T two", "T three", "T four"]) },
        },
      ],
      lrclib: [{ syncedLyrics: lrc(["Alpha zap", ...LINES.slice(1)], 500) }],
    },
  });
  assert.deepEqual(result.map((c) => c.source).sort(), ["lrclib", "netease-lrc"]);
  for (const candidate of result) {
    assert.equal(textLines(candidate.lyrics)[0], "Alpha zap");
    assert.equal(candidate.hasTranslation, true);
    assert.equal(annotations(candidate.lyrics)[0]?.[0], "T one");
  }
  assert.equal(calls.filter((c) => c === "call lrclib").length, 1);
});

test("failing and cooling providers are skipped", async (t) => {
  const { result } = await runListing(t, {
    answers: { ...EVERY_SOURCE, netease: [new Error("down")] },
    unavailable: ["qqmusic"],
  });
  const providers = new Set(result.map((c) => c.provider));
  assert.ok(!providers.has("netease") && !providers.has("qqmusic"));
  assert.ok(providers.has("lrclib"));
});

test("a source still pending when time runs out doesn't hold up the others", async (t) => {
  const controller = new AbortController();
  const { result } = await runWithAbortSignal(controller.signal, () =>
    runListing(t, {
      answers: {
        // Never answers, and is also asked for translations
        netease: [new Promise(() => {})],
        lrclib: [{ syncedLyrics: lrc() }],
      },
      onCall: (provider) => {
        if (provider === "lrclib") setTimeout(() => controller.abort(), 20);
      },
    }),
  );
  assert.deepEqual(result.map((c) => c.source), ["lrclib"]);
});

test("ratings put complete lyrics first and word timing above line timing", () => {
  const rate = (overrides: Partial<ResolvedLyricsResult>) =>
    rateLyricsCandidate(
      evaluateLyricsCandidate(
        { lyrics: payload(), lyricsType: "word", source: "s", provider: "qqmusic", ...overrides },
        DURATION_MS,
      ),
    );
  const truncated = payload().slice(0, 2);
  assert.ok(rate({ lyricsType: "line" }) > rate({ lyrics: truncated, provider: "Lyricify" }));
  assert.ok(rate({ provider: "deezer" }) > rate({ lyricsType: "line", provider: "Lyricify" }));
  assert.ok(rate({ provider: "Lyricify" }) > rate({ provider: "amll-db" }));
  assert.ok(rate({ provider: "amll-db" }) > rate({ provider: "apple-music" }));
  assert.ok(rate({ provider: "apple-music" }) > rate({}));
});
