const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  StatsService,
  fillDailyRows,
  foldProviderRows,
  foldRequestRows,
} = require("../dist/stats/stats.service.js");
const {
  RequestStatsService,
  classifyRequest,
} = require("../dist/stats/request-stats.service.js");
const { isCountedRequest } = require("../dist/stats/request-stats.middleware.js");

const totals = {
  tracks: 10,
  withLyrics: 7,
  word: 4,
  line: 2,
  plain: 1,
  translation: 3,
  romaji: 1,
  verified: 0,
  spotify: 9,
  appleMusic: 5,
  deezer: 6,
  netease: 2,
  qqMusic: 1,
  youtube: 4,
};

function serviceWith(overrides = {}) {
  const s = new StatsService({});
  let calls = 0;
  s.queryTotals = async () => {
    calls++;
    return overrides.totals ?? totals;
  };
  s.queryProviderRows = async () => overrides.providerRows ?? [];
  s.queryDailyRows = async () => overrides.dailyRows ?? [];
  s.queryRecentRows = async () => overrides.recentRows ?? [];
  s.queryRequestRows = async () => overrides.requestRows ?? [];
  return { s, calls: () => calls };
}

test("provider rows fold into per-provider sync breakdowns sorted by total", () => {
  const result = foldProviderRows([
    { provider: "lrclib", lyricsType: "line", value: 2 },
    { provider: "amll-db", lyricsType: "word", value: 3 },
    { provider: "lrclib", lyricsType: "plain", value: 1 },
    { provider: "amll-db", lyricsType: "line", value: 1 },
    { provider: null, lyricsType: "word", value: 1 },
  ]);
  assert.deepEqual(result, [
    { provider: "amll-db", total: 4, word: 3, line: 1, plain: 0 },
    { provider: "lrclib", total: 3, word: 0, line: 2, plain: 1 },
    { provider: "unknown", total: 1, word: 1, line: 0, plain: 0 },
  ]);
});

test("the daily series covers 30 UTC days and fills missing days with zero", () => {
  const now = Date.UTC(2026, 9, 24, 15, 30);
  const result = fillDailyRows(
    [
      { date: "2026-10-24", value: 5 },
      { date: "2026-09-25", value: 2 },
    ],
    now,
  );
  assert.equal(result.length, 30);
  assert.deepEqual(result[0], { date: "2026-09-25", count: 2 });
  assert.deepEqual(result[29], { date: "2026-10-24", count: 5 });
  assert.equal(
    result.slice(1, 29).every((d) => d.count === 0),
    true,
  );
});

test("stats derive tracks without lyrics and list every platform", async () => {
  const { s } = serviceWith();
  const stats = await s.getStats();
  assert.equal(stats.totals.none, 3);
  assert.deepEqual(
    stats.platforms.map((p) => [p.platform, p.count]),
    [
      ["spotify", 9],
      ["appleMusic", 5],
      ["deezer", 6],
      ["netease", 2],
      ["qqMusic", 1],
      ["youtube", 4],
    ],
  );
});

test("recently added tracks expose createdAt as UNIX milliseconds", async () => {
  const createdAt = new Date(Date.UTC(2026, 9, 24, 12));
  const { s } = serviceWith({
    recentRows: [
      {
        id: "a",
        title: "Song",
        artists: ["Artist"],
        album: null,
        lyricsType: "word",
        artwork: null,
        createdAt,
      },
    ],
  });
  const stats = await s.getStats();
  assert.deepEqual(stats.recentlyAdded, [
    {
      id: "a",
      title: "Song",
      artists: ["Artist"],
      album: null,
      lyricsType: "word",
      artwork: null,
      createdAt: createdAt.getTime(),
    },
  ]);
});

test("results are cached within the TTL and concurrent misses share one query", async () => {
  const { s, calls } = serviceWith();
  const [a, b] = await Promise.all([s.getStats(), s.getStats()]);
  assert.equal(calls(), 1);
  assert.equal(a, b);
  assert.equal(await s.getStats(), a);
  assert.equal(calls(), 1);

  s.cached.expiresAt = Date.now() - 1;
  await s.getStats();
  assert.equal(calls(), 2);
});

test("a failed computation is not cached", async () => {
  const { s } = serviceWith();
  s.queryTotals = async () => {
    throw new Error("db down");
  };
  await assert.rejects(s.getStats(), /db down/);
  assert.equal(s.cached, null);
  assert.equal(s.inFlight, null);
});

test("requests are sorted by the client header first, then by same-origin", () => {
  // The extension's player is on the LyricsDB site, so the header must win
  assert.equal(
    classifyRequest({ "x-lyricsdb-client": "extension/0.1.0", "sec-fetch-site": "same-origin" }),
    "extension",
  );
  assert.equal(classifyRequest({ "x-lyricsdb-client": "web" }), "web");
  assert.equal(classifyRequest({ "sec-fetch-site": "same-origin" }), "web");
  assert.equal(classifyRequest({ "sec-fetch-site": "cross-site" }), "api");
  assert.equal(classifyRequest({ "x-lyricsdb-client": "something-else" }), "api");
  assert.equal(classifyRequest({}), "api");
});

test("health checks, docs and preflights are not counted", () => {
  assert.equal(isCountedRequest("GET", "/api/stats"), true);
  assert.equal(isCountedRequest("GET", "/tracks/abc"), true);
  assert.equal(isCountedRequest("GET", "/api/health"), false);
  assert.equal(isCountedRequest("GET", "/health"), false);
  assert.equal(isCountedRequest("GET", "/api/docs/swagger-ui.css"), false);
  assert.equal(isCountedRequest("GET", "/docs"), false);
  assert.equal(isCountedRequest("OPTIONS", "/api/stats"), false);
});

test("request counts gather per client and user agent and flush as one upsert", async () => {
  const written = [];
  const db = {
    insert: () => ({
      values: (rows) => ({
        onConflictDoUpdate: async () => {
          written.push(...rows);
        },
      }),
    }),
  };
  const service = new RequestStatsService(db);
  try {
    service.record({ "user-agent": "curl/8.5.0", "sec-fetch-site": "same-origin" });
    service.record({ "user-agent": "curl/8.5.0", "sec-fetch-site": "same-origin" });
    service.record({ "user-agent": "curl/8.5.0", "x-lyricsdb-client": "extension/0.1.0" });
    service.record({});
    assert.deepEqual(service.pendingByClient(), { web: 2, api: 1, extension: 1 });

    await service.flush();
    assert.deepEqual(
      written.map((r) => [r.client, r.userAgent, r.count]),
      [
        ["web", "curl", 2],
        ["extension", "curl", 1],
        ["api", "", 1],
      ],
    );
    assert.deepEqual(service.pendingByClient(), { web: 0, api: 0, extension: 0 });
  } finally {
    await service.onModuleDestroy();
  }
});

test("a failed flush keeps its counts for the next one", async () => {
  const db = {
    insert: () => ({
      values: () => ({
        onConflictDoUpdate: async () => {
          throw new Error("db down");
        },
      }),
    }),
  };
  const service = new RequestStatsService(db);
  service.logger.warn = () => {};
  service.record({ "x-lyricsdb-client": "web" });
  await service.flush();
  service.record({ "x-lyricsdb-client": "web" });
  assert.deepEqual(service.pendingByClient(), { web: 2, api: 0, extension: 0 });
  clearInterval(service.timer);
});

test("request totals list every client and add counts not saved yet", () => {
  assert.deepEqual(
    foldRequestRows([{ client: "web", value: "10" }, { client: "api", value: 4 }], {
      web: 1,
      extension: 2,
    }),
    {
      total: 17,
      clients: [
        { client: "web", count: 11 },
        { client: "api", count: 4 },
        { client: "extension", count: 2 },
      ],
    },
  );
});
