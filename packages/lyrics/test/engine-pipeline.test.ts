import assert from "node:assert/strict";
import { test } from "node:test";
import { runWithAbortSignal } from "@repo/music-resolver";
import { formatLyricsPayload } from "../src/utils/converter.js";
import {
  annotations,
  deezerLines,
  deezerWords,
  LINES,
  lrc,
  payload,
  type Answers,
  qrc,
  richsync,
  runEngine,
  textLines,
  ttml,
  yrc,
} from "./helpers/engine.js";

// A mask no dictionary fills, so only a reference can
const MASKED = ["Alpha z*p", ...LINES.slice(1)];

// ---------- Sources ----------

const SOURCES: Array<{ source: string; provider: string; answers: Answers }> = [
  { source: "amll-ttml", provider: "amll-db", answers: { amlldb: [{ ttml: ttml() }] } },
  { source: "apple-music-ttml", provider: "apple-music", answers: { applemusiclyrics: [ttml()] } },
  { source: "qq-qrc", provider: "qqmusic", answers: { qqmusic: [{ qrc: qrc() }] } },
  {
    source: "deezer-word",
    provider: "deezer",
    answers: { deezer: [{ synchronizedWordByWordLines: deezerWords() }] },
  },
  {
    source: "netease-yrc",
    provider: "netease",
    answers: { netease: [{ code: 200, yrc: { lyric: yrc() } }] },
  },
  {
    source: "musixmatch-richsync",
    provider: "musixmatch",
    answers: { musixmatch: [{ richsync: richsync() }] },
  },
  { source: "qq-lrc", provider: "qqmusic", answers: { qqmusic: [{ lrc: lrc() }] } },
  { source: "qq-full-lrc", provider: "qqmusic", answers: { qqmusic: [null, lrc()] } },
  {
    source: "deezer-synced",
    provider: "deezer",
    answers: { deezer: [{ synchronizedLines: deezerLines() }] },
  },
  {
    source: "netease-lrc",
    provider: "netease",
    answers: { netease: [{ code: 200, lrc: { lyric: lrc() } }] },
  },
  {
    source: "musixmatch-subtitles",
    provider: "musixmatch",
    answers: { musixmatch: [{ subtitles: lrc() }] },
  },
  { source: "lrclib", provider: "lrclib", answers: { lrclib: [{ syncedLyrics: lrc() }] } },
  {
    source: "deezer-plain",
    provider: "deezer",
    answers: { deezer: [{ text: LINES.join("\n") }] },
  },
  {
    source: "musixmatch-plain",
    provider: "musixmatch",
    answers: { musixmatch: [{ plainLyrics: LINES.join("\n") }] },
  },
  {
    source: "lrclib-plain",
    provider: "lrclib",
    answers: {
      lrclib: [
        { plainLyrics: LINES.join("\n") },
        { plainLyrics: LINES.join("\n") },
      ],
    },
  },
  {
    source: "genius-plain",
    provider: "genius",
    answers: { genius: [LINES.join("\n")] },
  },
];

for (const [i, { source, provider, answers }] of SOURCES.entries()) {
  test(`${source} is used when only it has lyrics`, async (t) => {
    const { result, log } = await runEngine(t, { answers });
    const lyricsType = i < 6 ? "word" : i < 12 ? "line" : "plain";
    assert.equal(result?.source, source);
    assert.equal(result?.provider, provider);
    assert.equal(result?.lyricsType, lyricsType);
    assert.deepEqual(textLines(result?.lyrics), LINES);
    assert.equal(log.at(-1), `found ${provider} ${lyricsType} found`);
  });
}

const PROVIDERS = ["amlldb", "applemusiclyrics", "qqmusic", "deezer", "netease", "musixmatch", "lrclib", "genius"];

test("searches every source in order, one shared response per provider", async (t) => {
  const { result, log } = await runEngine(t, {});
  assert.equal(result, null);
  assert.deepEqual(log, [
    "search amll-db word searching",
    "call amlldb",
    "search apple-music word searching",
    "call applemusiclyrics",
    "search qqmusic word searching",
    "call qqmusic",
    "search deezer word searching",
    "call deezer",
    "search netease word searching",
    "call netease",
    "search musixmatch word searching",
    "call musixmatch",
    // Apple Music's line lyrics come from the response the word search had
    "search apple-music line searching",
    "search qqmusic line searching",
    "search deezer line searching",
    "search netease line searching",
    "search musixmatch line searching",
    "search lrclib line searching",
    "call lrclib",
    // The full LRC is asked for after the cached QQ response turns out empty
    "call qqmusic",
    // Plain text: only LRCLIB is asked again, the rest answer from cache
    "search deezer plain searching",
    "search musixmatch plain searching",
    "search lrclib plain searching",
    "call lrclib",
    "search apple-music plain searching",
    "search netease plain searching",
    "search qqmusic plain searching",
    // Genius is asked only after every other source came back empty
    "search genius plain searching",
    "call genius",
  ]);
});

test("asks each provider with the track's own IDs and details", async (t) => {
  const { requests } = await runEngine(t, {
    context: { artist: undefined, artists: ["Artist", "Guest"] },
    answers: { musixmatch: [null] },
    fetching: ["amlldb", "qqmusic", "lrclib"],
  });
  const amll =
    "https://raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main";
  const lrclib =
    "https://lrclib.net/api/get?isrc=USRC17607839&track_name=Song&artist_name=Artist&album_name=Album&duration=180";
  assert.deepEqual(requests, [
    `${amll}/ncm-lyrics/2.ttml`,
    `${amll}/am-lyrics/4.ttml`,
    `${amll}/qq-lyrics/3.ttml`,
    `${amll}/spotify-lyrics/4cOdK2wGLETKBW3PvgPWqT.ttml`,
    `https://u.y.qq.com/cgi-bin/musicu.fcg ${JSON.stringify({
      comm: { ct: 24, cv: 0 },
      req_0: {
        module: "music.musichallSong.PlayLyricInfo",
        method: "GetPlayLyricInfo",
        param: { songID: 3, qrc: 1, trans: 1, roma: 1 },
      },
    })}`,
    lrclib,
    "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?musicid=3&format=json&nobase64=1",
    lrclib,
  ]);
});

test("LRCLIB is asked the same way when filling masked words", async (t) => {
  const { requests } = await runEngine(t, {
    answers: { amlldb: [{ ttml: ttml(MASKED) }] },
    fetching: ["lrclib"],
  });
  assert.deepEqual(requests, [
    "https://lrclib.net/api/get?isrc=USRC17607839&track_name=Song&artist_name=Artist&album_name=Album&duration=180",
  ]);
});

test("without any platform ID only title searches run", async (t) => {
  const { log } = await runEngine(t, {
    context: {
      isrc: undefined,
      deezerId: undefined,
      neteaseId: undefined,
      qqMusicId: undefined,
      appleMusicId: undefined,
      spotifyId: undefined,
    },
  });
  assert.deepEqual(log, [
    "search musixmatch word searching",
    "call musixmatch",
    "search musixmatch line searching",
    "search lrclib line searching",
    "call lrclib",
    "search musixmatch plain searching",
    "search lrclib plain searching",
    "call lrclib",
    "search genius plain searching",
    "call genius",
  ]);
});

test("without a title or any ID nothing is searched", async (t) => {
  const { result, log } = await runEngine(t, {
    context: {
      title: "",
      isrc: undefined,
      deezerId: undefined,
      neteaseId: undefined,
      qqMusicId: undefined,
      appleMusicId: undefined,
      spotifyId: undefined,
    },
  });
  assert.equal(result, null);
  assert.deepEqual(log, []);
});

test("a Musixmatch ID alone is enough to ask Musixmatch", async (t) => {
  const { result } = await runEngine(t, {
    context: {
      title: "",
      isrc: undefined,
      deezerId: undefined,
      neteaseId: undefined,
      qqMusicId: undefined,
      appleMusicId: undefined,
      spotifyId: undefined,
      musixmatchId: "9",
    },
    answers: { musixmatch: [{ richsync: richsync() }] },
  });
  assert.equal(result?.source, "musixmatch-richsync");
});

// ---------- Lyricify ----------

// What the engine makes of a parsed Lyricify response
const LYRICIFY_RESULT = {
  lyrics: payload(),
  provider: "Lyricify",
  source: "lyricify-qrc",
};

test("Lyricify is asked once and announced in every tier", async (t) => {
  const { log, calls } = await runEngine(t, {
    lyricify: true,
  });
  assert.equal(log[0], "search Lyricify word searching");
  assert.equal(log[1], "call lyricify");
  assert.equal(calls.filter((c) => c === "call lyricify").length, 1);
  assert.deepEqual(
    log.filter((l) => l.includes("Lyricify")),
    [
      "search Lyricify word searching",
      "search Lyricify line searching",
      "search Lyricify plain searching",
    ],
  );
});

test("Lyricify lyrics only count in the tier of their own timing", async (t) => {
  const { result } = await runEngine(t, {
    lyricify: true,
    answers: {
      lyricify: [{ ...LYRICIFY_RESULT, lyricsType: "line" }],
      lrclib: [{ syncedLyrics: lrc() }],
    },
  });
  assert.equal(result?.provider, "Lyricify");
  assert.equal(result?.lyricsType, "line");

  const words = await runEngine(t, {
    lyricify: true,
    answers: {
      lyricify: [{ ...LYRICIFY_RESULT, lyricsType: "line" }],
      netease: [{ code: 200, yrc: { lyric: yrc() } }],
    },
  });
  assert.equal(words.result?.source, "netease-yrc");
});

test("Lyricify needs an artist, and a failing or cooling Lyricify is skipped", async (t) => {
  const noArtist = await runEngine(t, {
    lyricify: true,
    context: { artist: undefined, artists: undefined },
  });
  assert.ok(!noArtist.log.some((l) => /lyricify/i.test(l)));

  const artistsOnly = await runEngine(t, {
    lyricify: true,
    context: { artist: undefined, artists: ["Artist"] },
  });
  assert.ok(artistsOnly.calls.includes("call lyricify"));

  const cooling = await runEngine(t, { lyricify: true, unavailable: ["lyricify"] });
  assert.ok(!cooling.log.some((l) => /lyricify/i.test(l)));

  const failing = await runEngine(t, {
    lyricify: true,
    answers: { lyricify: [new Error("down")], lrclib: [{ syncedLyrics: lrc() }] },
  });
  assert.equal(failing.result?.source, "lrclib");
});

// ---------- Cooldowns and failures ----------

test("providers cooling down are announced but not asked, except Apple Music and LRCLIB", async (t) => {
  const { result, log } = await runEngine(t, { unavailable: PROVIDERS });
  assert.equal(result, null);
  assert.deepEqual(log, [
    "search amll-db word searching",
    "search qqmusic word searching",
    "search deezer word searching",
    "search netease word searching",
    "search musixmatch word searching",
    "search qqmusic line searching",
    "search deezer line searching",
    "search netease line searching",
    "search musixmatch line searching",
    "search deezer plain searching",
    "search musixmatch plain searching",
    "search netease plain searching",
    "search qqmusic plain searching",
  ]);
});

test("each source reports how long it took and whether it had lyrics", async (t) => {
  const { result, checks } = await runEngine(t, {
    context: {
      isrc: undefined,
      deezerId: undefined,
      neteaseId: undefined,
      qqMusicId: undefined,
      appleMusicId: undefined,
      spotifyId: undefined,
    },
    answers: { lrclib: [{ syncedLyrics: lrc() }] },
  });
  assert.equal(result?.source, "lrclib");
  assert.deepEqual(
    checks.map((c) => [c.provider, c.lyricsType, c.status]),
    [
      ["musixmatch", "word", "miss"],
      ["musixmatch", "line", "miss"],
      ["lrclib", "line", "hit"],
    ],
  );
  for (const check of checks) {
    assert.equal(typeof check.elapsedMs, "number");
    assert.ok(check.elapsedMs! >= 0);
  }
});

test("a provider that starts cooling down between tiers is not read from cache", async (t) => {
  let searched = false;
  const { result, log } = await runEngine(t, {
    answers: {
      netease: [{ code: 200, lrc: { lyric: lrc() } }],
      lrclib: [{ syncedLyrics: lrc() }],
    },
    unavailable: (provider) => provider === "netease" && searched,
    onCall: (provider) => {
      if (provider === "musixmatch") searched = true;
    },
  });
  assert.ok(log.includes("search netease line searching"));
  assert.equal(result?.source, "lrclib");
});

test("a failing provider is skipped and the rest still count", async (t) => {
  const down = new Error("upstream down");
  const allDown = Object.fromEntries(PROVIDERS.map((p) => [p, [down, down, down]]));
  assert.equal((await runEngine(t, { answers: allDown })).result, null);

  for (const { source, provider, answers } of SOURCES) {
    const limiterName = { "amll-db": "amlldb", "apple-music": "applemusiclyrics" }[provider] ?? provider;
    const { result } = await runEngine(t, {
      answers: { ...allDown, [limiterName]: answers[limiterName] },
    });
    assert.equal(result?.source, source);
  }
});

// ---------- Choosing ----------

test("a better-ranked word source wins, and a score tie goes to the first source", async (t) => {
  const { result: amll } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml() }],
      applemusiclyrics: [ttml()],
      qqmusic: [{ qrc: qrc() }],
    },
  });
  assert.equal(amll?.source, "amll-ttml");

  const { result: apple } = await runEngine(t, {
    answers: { applemusiclyrics: [ttml()], qqmusic: [{ qrc: qrc() }] },
  });
  assert.equal(apple?.source, "apple-music-ttml");

  const { result: tie } = await runEngine(t, {
    answers: {
      netease: [{ code: 200, yrc: { lyric: yrc() } }],
      qqmusic: [{ qrc: qrc() }],
    },
  });
  assert.equal(tie?.source, "qq-qrc");

  const { result: deezerLast } = await runEngine(t, {
    answers: {
      deezer: [{ synchronizedWordByWordLines: deezerWords() }],
      musixmatch: [{ richsync: richsync() }],
    },
  });
  assert.equal(deezerLast?.source, "musixmatch-richsync");
});

test("word lyrics skip the line search, and line lyrics skip the plain one", async (t) => {
  const word = await runEngine(t, { answers: { amlldb: [{ ttml: ttml() }] } });
  assert.ok(!word.log.some((l) => l.startsWith("search") && l.includes(" line ")));
  const line = await runEngine(t, {
    answers: { lrclib: [{ syncedLyrics: lrc() }] },
  });
  assert.equal(line.calls.filter((c) => c === "call lrclib").length, 1);
});

test("incomplete word lyrics lose to complete line lyrics", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      netease: [{ code: 200, yrc: { lyric: yrc(LINES.slice(0, 2)) } }],
      lrclib: [{ syncedLyrics: lrc() }],
    },
  });
  assert.equal(result?.source, "lrclib");
});

test("incomplete line lyrics lose to plain text", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      netease: [{ code: 200, lrc: { lyric: lrc(LINES.slice(0, 2)) } }],
      deezer: [{ text: LINES.join("\n") }],
    },
  });
  assert.equal(result?.source, "deezer-plain");
});

test("Apple Music is not asked without a user token or an ID to look up by", async (t) => {
  const noToken = await runEngine(t, { appleMusic: false });
  assert.ok(!noToken.log.some((l) => /apple/i.test(l)));
  const noIds = await runEngine(t, {
    context: { appleMusicId: undefined, isrc: undefined },
  });
  assert.ok(!noIds.log.some((l) => /apple/i.test(l)));
  const isrcOnly = await runEngine(t, { context: { appleMusicId: undefined } });
  assert.ok(isrcOnly.calls.includes("call applemusiclyrics"));
});

test("providers that need a token are skipped when the app supplies none", async (t) => {
  const { log, calls } = await runEngine(t, { tokens: false });
  assert.ok(!log.some((l) => /apple/i.test(l)));
  assert.ok(!calls.includes("call applemusiclyrics"));
});

test("Apple Music lyrics without word timing count as line lyrics", async (t) => {
  const oneWordPerLine = ttml().replace(/<span[^>]*>/g, "").replace(/<\/span>/g, "");
  const { result, calls } = await runEngine(t, {
    answers: { applemusiclyrics: [oneWordPerLine] },
  });
  assert.equal(result?.source, "apple-music-line");
  assert.equal(result?.lyricsType, "line");
  assert.deepEqual(textLines(result?.lyrics), LINES);
  // One request serves both searches
  assert.equal(calls.filter((c) => c === "call applemusiclyrics").length, 1);
});

// Untimed lyrics as each provider sends them, wrapped in its own metadata
const UNTIMED_TTML = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="None"><body><div><p>${LINES[0]}</p><p>${LINES[1]}</p></div><div><p>${LINES[2]}</p><p>${LINES[3]}</p></div></body></tt>`;
const NETEASE_UNTIMED = ['{"t":0,"c":[{"tx":"作词: "},{"tx":"Someone"}]}', "作曲 : Someone", ...LINES].join("\n");
const QQ_UNTIMED = ["[ti:Song]", "[ar:Artist]", "[offset:0]", "Song - Artist", "词：Someone", ...LINES, "OP：Label"].join("\n");

const UNTIMED_SOURCES: Array<{ source: string; provider: string; answers: Answers; text: string[] }> = [
  {
    source: "apple-music-plain",
    provider: "apple-music",
    answers: { applemusiclyrics: [UNTIMED_TTML] },
    text: [LINES[0]!, LINES[1]!, "", LINES[2]!, LINES[3]!],
  },
  {
    source: "netease-plain",
    provider: "netease",
    answers: { netease: [{ code: 200, lrc: { lyric: NETEASE_UNTIMED } }] },
    text: LINES,
  },
  // The QRC download has nothing, so the line search asks for the full LRC
  { source: "qq-plain", provider: "qqmusic", answers: { qqmusic: [null, QQ_UNTIMED] }, text: LINES },
  { source: "qq-plain", provider: "qqmusic", answers: { qqmusic: [{ lrc: QQ_UNTIMED }] }, text: LINES },
];

for (const { source, provider, answers, text } of UNTIMED_SOURCES) {
  test(`${source} is the untimed text of ${provider}, without its metadata`, async (t) => {
    const { result, calls, log } = await runEngine(t, { answers });
    assert.equal(result?.source, source);
    assert.equal(result?.provider, provider);
    assert.equal(result?.lyricsType, "plain");
    assert.deepEqual(textLines(result?.lyrics), text);
    assert.equal(log.at(-1), `found ${provider} plain found`);
    // Plain text never carries translation or romaji flags
    assert.equal(result?.hasTranslation, undefined);
    assert.equal(result?.hasRomaji, undefined);
    // Read from responses the earlier searches had
    const providerCalls = calls.filter((c) => c === `call ${Object.keys(answers)[0]}`);
    assert.equal(providerCalls.length, provider === "qqmusic" ? 2 : 1);
  });
}

test("timed or placeholder text of NetEase and QQ Music is not plain lyrics", async (t) => {
  const timed = await runEngine(t, {
    answers: {
      netease: [{ code: 200, lrc: { lyric: lrc(LINES.slice(0, 2)) } }],
      qqmusic: [null, lrc(LINES.slice(0, 2))],
    },
  });
  assert.equal(timed.result, null);

  const placeholder = await runEngine(t, {
    answers: {
      netease: [{ code: 200, lrc: { lyric: "作词 : Someone\n纯音乐，请欣赏" } }],
      qqmusic: [null, "[ti:Song]\n此歌曲为没有填词的纯音乐，请您欣赏"],
    },
  });
  assert.equal(placeholder.result, null);
});

test("Apple Music's untimed lyrics are not line lyrics, nor its timed ones plain", async (t) => {
  const { result, log } = await runEngine(t, {
    answers: { applemusiclyrics: [UNTIMED_TTML.replace('itunes:timing="None"', 'itunes:timing="Line"')] },
  });
  // Lines without times parse to nothing, and Line TTML is not plain text
  assert.equal(result, null);
  assert.ok(log.includes("search apple-music plain searching"));
});

test("the older plain sources win a score tie", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      musixmatch: [{ plainLyrics: LINES.join("\n") }],
      netease: [{ code: 200, lrc: { lyric: LINES.join("\n") } }],
      qqmusic: [{ lrc: LINES.join("\n") }],
    },
  });
  assert.equal(result?.source, "musixmatch-plain");
});

test("plain text is used even when incomplete, the better-scored one first", async (t) => {
  const { result: short } = await runEngine(t, {
    answers: { deezer: [{ text: "Alpha one\nBravo two" }] },
  });
  assert.equal(short?.source, "deezer-plain");

  const { result: full } = await runEngine(t, {
    answers: {
      deezer: [{ text: "Alpha one\nBravo two" }],
      musixmatch: [{ plainLyrics: LINES.join("\n") }],
    },
  });
  assert.equal(full?.source, "musixmatch-plain");
});

test("Genius is asked only when every other source is empty", async (t) => {
  const found = await runEngine(t, {
    answers: { lrclib: [null, { plainLyrics: LINES.join("\n") }] },
  });
  assert.equal(found.result?.source, "lrclib-plain");
  assert.equal(
    found.log.some((entry) => entry.includes("genius")),
    false,
  );

  const empty = await runEngine(t, {
    answers: { genius: [LINES.join("\n")] },
  });
  assert.equal(empty.result?.source, "genius-plain");
  assert.equal(empty.result?.provider, "genius");
  assert.deepEqual(textLines(empty.result?.lyrics), LINES);
});

test("plain text of instrumentals and placeholders is ignored", async (t) => {
  const text = LINES.join("\n");
  const instrumental = await runEngine(t, {
    answers: {
      musixmatch: [{ plainLyrics: text, track: { instrumental: 1 } }],
      lrclib: [null, { plainLyrics: text, instrumental: true }],
    },
  });
  assert.equal(instrumental.result, null);

  const placeholder = "此歌曲为没有填词的纯音乐，请您欣赏";
  const placeholders = await runEngine(t, {
    answers: {
      deezer: [{ text: placeholder }],
      musixmatch: [{ plainLyrics: placeholder }],
      lrclib: [null, { plainLyrics: placeholder }],
    },
  });
  assert.equal(placeholders.result, null);
});

test("lyrics timed for a longer version are neither used nor a reference", async (t) => {
  const longer = await runEngine(t, {
    answers: { amlldb: [{ ttml: ttml(LINES, 60_000) }] },
  });
  assert.equal(longer.result, null);

  // Its uncensored word must not fill the mask of the right version. AMLL is also
  // consulted by name when unmasking, so it is the one provider that still can
  const { result } = await runEngine(t, {
    answers: {
      applemusiclyrics: [ttml(["Alpha wrong", ...LINES.slice(1)], 60_000)],
      lrclib: [null, null, null],
      musixmatch: [{ richsync: richsync(["Alpha w***g", ...LINES.slice(1)]) }],
    },
  });
  assert.equal(result?.source, "musixmatch-richsync");
  assert.notEqual(textLines(result?.lyrics)[0], "Alpha wrong");
});

// ---------- Unmasking ----------

const clean = (word: string) => [`Alpha ${word}`, ...LINES.slice(1)];

test("masked words are filled from another candidate of the same tier", async (t) => {
  const { result, calls } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml(MASKED) }],
      netease: [{ code: 200, yrc: { lyric: yrc(clean("zip")) } }],
    },
  });
  assert.equal(result?.provider, "amll-db");
  assert.equal(textLines(result?.lyrics)[0], "Alpha zip");
  assert.ok(!calls.includes("call lrclib"), "nothing left to ask LRCLIB for");
  assert.equal(new Set(calls).size, calls.length, "no provider is asked twice");
});

const REFERENCES: Array<[string, Answers]> = [
  ["Musixmatch plain text", { musixmatch: [{ plainLyrics: clean("zip").join("\n") }] }],
  ["Musixmatch subtitles", { musixmatch: [{ subtitles: lrc(clean("zip")) }] }],
  ["Deezer text", { deezer: [{ text: clean("zip").join("\n") }] }],
  ["Deezer lines", { deezer: [{ synchronizedLines: deezerLines(clean("zip")) }] }],
  ["NetEase LRC", { netease: [{ code: 200, lrc: { lyric: lrc(clean("zip")) } }] }],
  ["QQ Music LRC", { qqmusic: [{ lrc: lrc(clean("zip")) }] }],
  ["LRCLIB synced", { lrclib: [{ syncedLyrics: lrc(clean("zip")) }] }],
  ["LRCLIB plain", { lrclib: [{ plainLyrics: clean("zip").join("\n") }] }],
];

for (const [name, answers] of REFERENCES) {
  test(`masked words are filled from ${name}`, async (t) => {
    const { result, calls } = await runEngine(t, {
      answers: { amlldb: [{ ttml: ttml(MASKED) }], ...answers },
    });
    assert.equal(result?.provider, "amll-db");
    assert.equal(textLines(result?.lyrics)[0], "Alpha zip");
    assert.equal(
      calls.filter((c) => c === "call lrclib").length,
      name.startsWith("LRCLIB") ? 1 : 0,
    );
  });
}

test("candidates are preferred over cached responses as references", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml(MASKED) }],
      musixmatch: [{ plainLyrics: clean("zap").join("\n") }],
      netease: [{ code: 200, yrc: { lyric: yrc(clean("zip")) } }],
    },
  });
  assert.equal(textLines(result?.lyrics)[0], "Alpha zip");
});

test("word candidates are references in source order, plain ones best-scored first", async (t) => {
  const { result: word } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml(MASKED) }],
      // Deezer scores lowest but comes before NetEase
      deezer: [{ synchronizedWordByWordLines: deezerWords(clean("zip")) }],
      netease: [{ code: 200, yrc: { lyric: yrc(clean("zap")) } }],
    },
  });
  assert.equal(textLines(word?.lyrics)[0], "Alpha zip");

  const { result: plain } = await runEngine(t, {
    answers: {
      deezer: [{ text: "Alpha zip\nBravo two" }],
      musixmatch: [{ plainLyrics: [...MASKED, "Echo five and six and seven"].join("\n") }],
      lrclib: [null, { plainLyrics: clean("zap").join("\n") }],
    },
  });
  assert.equal(plain?.source, "musixmatch-plain");
  assert.equal(textLines(plain?.lyrics)[0], "Alpha zap");
});

test("still-masked lyrics are returned when LRCLIB is down, fails, or has no title", async (t) => {
  const answers = { amlldb: [{ ttml: ttml(["Alpha x*z", ...LINES.slice(1)]) }] };
  for (const run of [
    { answers, unavailable: ["lrclib"] },
    { answers: { ...answers, lrclib: [new Error("down")] } },
    { answers, context: { title: "" } },
  ]) {
    const { result, calls } = await runEngine(t, run);
    assert.equal(result?.provider, "amll-db");
    assert.equal(textLines(result?.lyrics)[0], "Alpha x*z");
    assert.equal(calls.includes("call lrclib"), "lrclib" in run.answers);
  }
});

test("masked plain text is filled too", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      deezer: [{ text: [...MASKED, "Echo five six seven"].join("\n") }],
      musixmatch: [{ plainLyrics: clean("zip").join("\n") }],
    },
  });
  assert.equal(result?.source, "deezer-plain");
  assert.equal(textLines(result?.lyrics)[0], "Alpha zip");
});

// ---------- Translations and romaji ----------

const TRANSLATED = ["第一句", "第二句", "第三句", "第四句"];
const ROMAJI = ["romaji one", "romaji two", "romaji three", "romaji four"];

test("NetEase translations and romaji are added to another provider's lyrics", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml() }],
      netease: [
        {
          code: 200,
          lrc: { lyric: lrc() },
          tlyric: { lyric: lrc(TRANSLATED) },
          romalrc: { lyric: lrc(ROMAJI) },
        },
      ],
    },
  });
  assert.equal(result?.provider, "amll-db");
  assert.equal(result?.hasTranslation, true);
  assert.equal(result?.hasRomaji, true);
  assert.deepEqual(
    annotations(result?.lyrics),
    TRANSLATED.map((line, i) => [line, ROMAJI[i]!]),
  );
});

test("QQ Music fills what NetEase has no translation or romaji for", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml() }],
      netease: [
        { code: 200, lrc: { lyric: lrc() }, tlyric: { lyric: lrc(TRANSLATED) } },
      ],
      qqmusic: [
        {
          lrc: lrc(),
          tlyric: lrc(["not", "this", "one", "here"]),
          romaQrc: qrc(ROMAJI),
        },
      ],
    },
  });
  assert.deepEqual(
    annotations(result?.lyrics).map((a) => a[0]),
    TRANSLATED,
  );
  assert.equal(result?.hasRomaji, true);
});

test("every translation either provider sent is kept as a layer", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml() }],
      netease: [
        { code: 200, lrc: { lyric: lrc() }, tlyric: { lyric: lrc(TRANSLATED) } },
      ],
      qqmusic: [{ lrc: lrc(), tlyric: lrc(["们一", "们二", "们三", "们四"]) }],
    },
  });
  const translations = (result?.layers ?? []).filter((l) => l.kind === "translation");
  assert.deepEqual(
    translations.map((l) => `${l.source}|${l.lang}`),
    ["netease|zh-Hans", "qqmusic|zh-Hans"],
  );
  // The inline strings still hold just the picked one
  assert.deepEqual(
    annotations(result?.lyrics).map((a) => a[0]),
    TRANSLATED,
  );
});

test("QQ Music alone supplies a translation", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      amlldb: [{ ttml: ttml() }],
      qqmusic: [{ lrc: lrc(), tlyric: lrc(TRANSLATED) }],
    },
  });
  assert.equal(result?.hasTranslation, true);
  assert.equal(result?.hasRomaji, false);
  assert.deepEqual(
    annotations(result?.lyrics).map((a) => a[0]),
    TRANSLATED,
  );
});

// Apple Music lyrics with a translation on each line that has one here
function appleTtml(translations: string[]): string {
  return formatLyricsPayload(
    payload().map((line, i) =>
      translations[i] ? [...line, translations[i]!, ""] : line,
    ),
    "ttml",
  ).content as string;
}

const OTHERS: Answers = {
  netease: [
    {
      code: 200,
      lrc: { lyric: lrc() },
      tlyric: { lyric: lrc(TRANSLATED) },
      romalrc: { lyric: lrc(ROMAJI) },
    },
  ],
  qqmusic: [{ lrc: lrc(), tlyric: lrc(TRANSLATED) }],
};

test("Apple Music lyrics keep exactly their own translations, with romaji added", async (t) => {
  // The line without one isn't filled, nor is a neighbour's split over it
  for (const own of [
    ["甲", "乙", "丙", "丁"],
    ["甲 乙", "", "丙", "丁"],
  ]) {
    const { result } = await runEngine(t, {
      answers: { ...OTHERS, applemusiclyrics: [appleTtml(own)] },
    });
    assert.equal(result?.provider, "apple-music");
    assert.equal(result?.hasTranslation, true);
    assert.equal(result?.hasRomaji, true);
    assert.deepEqual(
      annotations(result?.lyrics),
      own.map((line, i) => [line, ROMAJI[i]!]),
    );
  }
});

test("Apple Music lyrics without translations get them from NetEase or QQ Music", async (t) => {
  for (const answers of [OTHERS, { qqmusic: OTHERS.qqmusic }]) {
    const { result } = await runEngine(t, {
      answers: { ...answers, applemusiclyrics: [appleTtml([])] },
    });
    assert.equal(result?.provider, "apple-music");
    assert.deepEqual(
      annotations(result?.lyrics).map((a) => a[0]),
      TRANSLATED,
    );
  }
});

test("other lyrics never get Apple Music's translations", async (t) => {
  const { result } = await runEngine(t, {
    answers: {
      ...OTHERS,
      amlldb: [{ ttml: ttml() }],
      applemusiclyrics: [appleTtml(["甲", "乙", "丙", "丁"])],
    },
  });
  assert.equal(result?.provider, "amll-db");
  assert.deepEqual(
    annotations(result?.lyrics).map((a) => a[0]),
    TRANSLATED,
  );
});

test("line lyrics are enriched too, and flags are false without a source", async (t) => {
  const enriched = await runEngine(t, {
    answers: {
      netease: [
        { code: 200, lrc: { lyric: lrc() }, tlyric: { lyric: lrc(TRANSLATED) } },
      ],
    },
  });
  assert.equal(enriched.result?.source, "netease-lrc");
  assert.equal(enriched.result?.hasTranslation, true);

  const bare = await runEngine(t, { answers: { amlldb: [{ ttml: ttml() }] } });
  assert.equal(bare.result?.hasTranslation, false);
  assert.equal(bare.result?.hasRomaji, false);
});

test("plain text carries no translation flags", async (t) => {
  const { result } = await runEngine(t, {
    answers: { deezer: [{ text: LINES.join("\n") }] },
  });
  assert.deepEqual(Object.keys(result!).sort(), [
    "lyrics",
    "lyricsType",
    "provider",
    "source",
  ]);
});

// ---------- Cancellation ----------

for (const [tier, at, answers] of [
  ["word", "netease", { amlldb: [{ ttml: ttml() }] }],
  ["line", "lrclib", { lrclib: [{ syncedLyrics: lrc() }] }],
] as Array<[string, string, Answers]>) {
  test(`a cancelled ${tier} search throws instead of returning what it has`, async (t) => {
    const controller = new AbortController();
    const log: string[] = [];
    await assert.rejects(
      runWithAbortSignal(controller.signal, () =>
        runEngine(t, {
          answers,
          onCall: (provider) => {
            log.push(provider);
            if (provider === at) controller.abort(new Error("deadline"));
          },
        }),
      ),
      /deadline/,
    );
    // Nothing from the next tier was asked
    assert.equal(log.filter((p) => p === "lrclib").length, tier === "word" ? 0 : 1);
  });
}

test("a cancelled plain-text search throws", async (t) => {
  const controller = new AbortController();
  let lrclibCalls = 0;
  await assert.rejects(
    runWithAbortSignal(controller.signal, () =>
      runEngine(t, {
        answers: { deezer: [{ text: LINES.join("\n") }] },
        onCall: (provider) => {
          if (provider === "lrclib" && ++lrclibCalls === 2) {
            controller.abort(new Error("deadline"));
          }
        },
      }),
    ),
    /deadline/,
  );
});

test("an already cancelled search throws even with nothing to search", async (t) => {
  await assert.rejects(
    runWithAbortSignal(AbortSignal.abort(new Error("deadline")), () =>
      runEngine(t, {
        context: {
          title: "",
          isrc: undefined,
          deezerId: undefined,
          neteaseId: undefined,
          qqMusicId: undefined,
          appleMusicId: undefined,
          spotifyId: undefined,
        },
      }),
    ),
    /deadline/,
  );
});
