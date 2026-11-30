import assert from "node:assert/strict";
import { beforeEach, test, type TestContext } from "node:test";
import { ProviderProtectionManager } from "@repo/music-resolver";
import {
  AppleMusicBlockedError,
  canFetchAppleMusicLyrics,
  fetchAppleMusicTtml,
  resetAppleMusicStorefront,
  type AppleMusicLyricsQuery,
} from "../src/fetchers/apple-music.js";
import { hasWordTiming } from "../src/engine.js";
import { parseTtml } from "../src/parsers/ttml.js";
import { formatLyricsPayload } from "../src/utils/converter.js";

const ISRC = "GBUM71029604";
const TTML = "<tt></tt>";
const env = { APPLE_MUSIC_USER_TOKEN: "user-token" };

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };

const storefront = (id = "gb"): Reply => ({ body: { data: [{ id }] } });
const lyrics = (ttml = TTML): Reply => ({
  body: { data: [{ attributes: { ttmlLocalizations: ttml } }] },
});
const songs = (...list: Array<[id: string, synced: boolean]>): Reply => ({
  body: {
    data: list.map(([id, hasTimeSyncedLyrics]) => ({
      id,
      attributes: { hasTimeSyncedLyrics },
    })),
  },
});
const missing: Reply = { status: 404, body: { errors: [] } };

beforeEach(() => resetAppleMusicStorefront());

// Answers requests by path, in order; anything else is a 404
function mockApi(t: TestContext, replies: Record<string, Reply | Reply[]>) {
  const requests: Array<{ path: string; headers: Headers }> = [];
  const asked: Record<string, number> = {};
  t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
    const { origin, pathname, search } = new URL(url);
    assert.equal(origin, "https://amp-api.music.apple.com");
    const path = pathname + search;
    requests.push({ path, headers: new Headers(init?.headers) });
    const list = [replies[path] ?? missing].flat();
    const index = asked[path] ?? 0;
    asked[path] = index + 1;
    const { status = 200, body, headers } = list[Math.min(index, list.length - 1)]!;
    return new Response(JSON.stringify(body ?? {}), { status, headers });
  });
  return { requests, paths: () => requests.map((r) => r.path) };
}

const STOREFRONT = "/v1/me/storefront";
const lyricsPath = (id: string, sf = "gb") =>
  `/v1/catalog/${sf}/songs/${id}/syllable-lyrics?l%5Blyrics%5D=zh-Hans-CN&extend=ttmlLocalizations`;
const isrcPath = `/v1/catalog/gb/songs?filter%5Bisrc%5D=${ISRC}`;

function run(query: AppleMusicLyricsQuery, refreshes: boolean[] = []) {
  return fetchAppleMusicTtml(query, {
    env,
    getDeveloperToken: async (force) => {
      refreshes.push(force);
      return force ? "fresh-token" : "developer-token";
    },
  });
}

function blocked(status: number | undefined, retryAfter?: string) {
  return (error: unknown) => {
    assert.ok(error instanceof AppleMusicBlockedError);
    assert.equal(error.status, status);
    assert.equal(error.retryAfter, retryAfter);
    return true;
  };
}

test("needs a user token and a usable Apple Music ID or ISRC", async (t) => {
  assert.equal(canFetchAppleMusicLyrics({ appleMusicId: "1" }, env), true);
  assert.equal(canFetchAppleMusicLyrics({ isrc: " gbum71029604 " }, env), true);
  assert.equal(canFetchAppleMusicLyrics({ appleMusicId: "1" }, {}), false);
  assert.equal(
    canFetchAppleMusicLyrics({ appleMusicId: "1" }, { APPLE_MUSIC_USER_TOKEN: " " }),
    false,
  );
  assert.equal(
    canFetchAppleMusicLyrics({ appleMusicId: "../1", isrc: "nope" }, env),
    false,
  );

  const { requests } = mockApi(t, {});
  assert.equal(await fetchAppleMusicTtml({ appleMusicId: "1" }, { env: {} }), null);
  assert.equal(requests.length, 0);
});

test("asks the account's own storefront, which is only looked up once", async (t) => {
  const { requests, paths } = mockApi(t, {
    [STOREFRONT]: storefront("jp"),
    [lyricsPath("1", "jp")]: lyrics(),
    [lyricsPath("2", "jp")]: lyrics(),
  });
  assert.equal(await run({ appleMusicId: "1", isrc: ISRC }), TTML);
  assert.equal(await run({ appleMusicId: "2" }), TTML);
  assert.deepEqual(paths(), [
    STOREFRONT,
    lyricsPath("1", "jp"),
    lyricsPath("2", "jp"),
  ]);
  for (const { headers } of requests) {
    assert.equal(headers.get("authorization"), "Bearer developer-token");
    assert.equal(headers.get("media-user-token"), "user-token");
    assert.equal(headers.get("origin"), "https://music.apple.com");
  }
});

test("concurrent lookups share one storefront request", async (t) => {
  const { paths } = mockApi(t, {
    [STOREFRONT]: storefront(),
    [lyricsPath("1")]: lyrics(),
    [lyricsPath("2")]: lyrics(),
  });
  await Promise.all([run({ appleMusicId: "1" }), run({ appleMusicId: "2" })]);
  assert.equal(paths().filter((p) => p === STOREFRONT).length, 1);
});

test("falls back to another listing of the recording by ISRC", async (t) => {
  const { paths } = mockApi(t, {
    [STOREFRONT]: storefront(),
    [isrcPath]: songs(["1", true], ["2", false], ["3", true]),
    [lyricsPath("3")]: lyrics(),
  });
  assert.equal(await run({ appleMusicId: "1", isrc: ISRC.toLowerCase() }), TTML);
  assert.deepEqual(paths(), [STOREFRONT, lyricsPath("1"), isrcPath, lyricsPath("3")]);
});

test("looks up by ISRC alone, and gives up when no listing has synced lyrics", async (t) => {
  const { paths } = mockApi(t, {
    [STOREFRONT]: storefront(),
    [isrcPath]: [songs(["7", true]), songs(["7", false]), songs()],
    [lyricsPath("7")]: lyrics(),
  });
  assert.equal(await run({ isrc: ISRC }), TTML);
  assert.deepEqual(paths(), [STOREFRONT, isrcPath, lyricsPath("7")]);
  assert.equal(await run({ isrc: ISRC }), null);
  assert.equal(await run({ isrc: ISRC }), null);
});

test("keeps only translations into Chinese", async (t) => {
  const withTranslation = (tag: string) =>
    `<tt><translations>${tag}</translations><body/></tt>`;
  const translation = (lang: string, type = "subtitle") =>
    `<translation type="${type}" xml:lang="${lang}"><text for="L1">x</text></translation>`;
  const cases: Array<[sent: string, kept: string]> = [
    [translation("zh-Hans"), translation("zh-Hans")],
    [translation("zh-Hans", "replacement"), ""],
    [translation("en-US"), ""],
    [translation("en-US") + translation("zh-Hans"), translation("zh-Hans")],
    ['<translation xml:lang="en"/>' + translation("zh-Hans"), translation("zh-Hans")],
  ];
  mockApi(t, {
    [STOREFRONT]: storefront(),
    [lyricsPath("1")]: cases.map(([sent]) => lyrics(withTranslation(sent))),
  });
  for (const [, kept] of cases) {
    assert.equal(await run({ appleMusicId: "1" }), withTranslation(kept));
  }
});

test("ignores answers that are not TTML", async (t) => {
  mockApi(t, {
    [STOREFRONT]: storefront(),
    [lyricsPath("1")]: lyrics("[00:01.00]line lyrics"),
    [lyricsPath("2")]: { body: { data: [] } },
  });
  assert.equal(await run({ appleMusicId: "1" }), null);
  assert.equal(await run({ appleMusicId: "2" }), null);
});

test("a 401 renews the developer token once", async (t) => {
  const { requests } = mockApi(t, {
    [STOREFRONT]: [{ status: 401 }, storefront()],
    [lyricsPath("1")]: lyrics(),
  });
  const refreshes: boolean[] = [];
  assert.equal(await run({ appleMusicId: "1" }, refreshes), TTML);
  assert.deepEqual(refreshes, [false, true, false]);
  assert.equal(requests[1]!.headers.get("authorization"), "Bearer fresh-token");

  resetAppleMusicStorefront();
  t.mock.restoreAll();
  const warn = t.mock.method(console, "warn", () => {});
  const down = mockApi(t, { [STOREFRONT]: { status: 401 } });
  await assert.rejects(run({ appleMusicId: "1" }), blocked(undefined));
  assert.equal(down.requests.length, 2);
  // Not the user token's fault
  assert.equal(warn.mock.callCount(), 0);
});

test("a refused user token is reported once and then left alone", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { requests } = mockApi(t, { [STOREFRONT]: { status: 403 } });
  await assert.rejects(run({ appleMusicId: "1" }), blocked(undefined));
  await assert.rejects(run({ appleMusicId: "2" }), blocked(undefined));
  assert.equal(requests.length, 1);
  assert.equal(warn.mock.callCount(), 1);
  const message = String(warn.mock.calls[0]!.arguments[0]);
  assert.match(message, /APPLE_MUSIC_USER_TOKEN/);
  assert.doesNotMatch(message, /user-token/);

  // A replaced token is tried straight away
  await assert.rejects(
    fetchAppleMusicTtml(
      { appleMusicId: "1" },
      {
        env: { APPLE_MUSIC_USER_TOKEN: "new" },
        getDeveloperToken: async () => "developer-token",
      },
    ),
  );
  assert.equal(requests.length, 2);
});

test("a storefront problem other than a refusal is retried on the next lookup", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  mockApi(t, {
    [STOREFRONT]: [
      { status: 500 },
      { status: 429, headers: { "Retry-After": "120" } },
      storefront(),
    ],
    [lyricsPath("1")]: lyrics(),
  });
  await assert.rejects(run({ appleMusicId: "1" }));
  await assert.rejects(run({ appleMusicId: "1" }), blocked(429, "120"));
  assert.equal(await run({ appleMusicId: "1" }), TTML);
  assert.equal(warn.mock.callCount(), 0);
});

test("the limiter counts refusals as failures and missing songs as healthy", async (t) => {
  mockApi(t, {
    [STOREFRONT]: storefront(),
    [lyricsPath("2")]: { status: 403 },
  });
  const limiter = new ProviderProtectionManager();
  const metrics = () =>
    limiter.getAllMetrics().find((m) => m.provider === "applemusiclyrics")!;

  await limiter.schedule("applemusiclyrics", () => run({ appleMusicId: "1" }));
  assert.equal(metrics().totalFailures, 0);

  await assert.rejects(
    limiter.schedule("applemusiclyrics", () => run({ appleMusicId: "2" })),
  );
  assert.equal(metrics().totalFailures, 1);
  assert.match(metrics().lastError ?? "", /403/);
});

// The shape Apple sends: joined syllables, spaces between words outside the spans,
// and times with and without minutes
const appleTtml = (lines: string) =>
  `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="en"><head><metadata><ttm:agent type="person" xml:id="v1"/></metadata></head><body dur="3:01.270"><div begin="13.759" end="1:01.000" itunes:songPart="Chorus">${lines}</div></body></tt>`;

test("parses Apple's syllables into words", () => {
  const parsed = parseTtml(
    appleTtml(
      `<p begin="13.759" end="15.354" itunes:key="L1" ttm:agent="v1"><span begin="13.759" end="14.050">Gar</span><span begin="14.050" end="14.262">den</span> <span begin="14.262" end="15.354">path</span></p><p begin="59.590" end="1:01.000" itunes:key="L2" ttm:agent="v1"><span begin="59.590" end="59.801">Mor</span><span begin="59.801" end="1:00.010">ning</span> <span begin="1:00.010" end="1:01.000">rain</span></p>`,
    ),
  );
  assert.deepEqual(parsed, [
    [[1, 13759, 291, "Gar"], [1, 14050, 212, "den "], [1, 14262, 1092, "path "]],
    [[1, 59590, 211, "Mor"], [1, 59801, 209, "ning "], [1, 60010, 990, "rain "]],
  ]);
  assert.equal(hasWordTiming(parsed), true);
});

test("accepts word timing and rejects line-only TTML", () => {
  const wordTtml = formatLyricsPayload(
    [
      [[1, 1000, 400, "First "], [1, 1400, 400, "line"]],
      [[1, 3000, 400, "Second "], [1, 3400, 400, "line"]],
    ],
    "ttml",
  ).content as string;
  assert.equal(hasWordTiming(parseTtml(wordTtml)), true);

  const lineTtml = formatLyricsPayload(
    [[[1, 1000, 800, "First line"]], [[1, 3000, 800, "Second line"]]],
    "ttml",
  ).content as string;
  assert.equal(hasWordTiming(parseTtml(lineTtml)), false);
});
