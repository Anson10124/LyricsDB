const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Subject } = require("rxjs");
const {
  StatsService,
  STATS_REFRESH_INTERVAL_MS,
  fillDailyRows,
  foldLanguageRows,
  foldProviderRows,
  foldRequestRows,
} = require("../dist/stats/stats.service.js");
const {
  ActivityService,
  MAX_STREAMS_PER_CLIENT,
} = require("../dist/activity/activity.service.js");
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
  const s = new StatsService({}, undefined, overrides.activity);
  let calls = 0;
  s.queryTotals = async () => {
    calls++;
    return overrides.totals ?? totals;
  };
  s.queryProviderRows = async () => overrides.providerRows ?? [];
  s.queryDailyRows = async () => overrides.dailyRows ?? [];
  s.queryRecentRows = async () => overrides.recentRows ?? [];
  s.queryRequestRows = async () => overrides.requestRows ?? [];
  s.queryLyricsLanguageRows = async () => overrides.lyricsLanguageRows ?? [];
  s.queryLayerLanguageRows =
    overrides.queryLayerLanguageRows ?? (async () => overrides.layerLanguageRows ?? []);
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

test("language rows fold into sorted counts with a total per layer kind", () => {
  const result = foldLanguageRows(
    [
      { code: "ja", value: 2 },
      { code: "en", value: 5 },
      { code: "und", value: 0 },
    ],
    [
      { kind: "translation", code: "zh-Hans", value: 3 },
      { kind: "translation", code: "en", value: 4 },
      { kind: "translation", code: null, value: 6 },
      { kind: "pronunciation", code: "Latn", value: 1 },
      { kind: "pronunciation", code: null, value: 1 },
    ],
  );
  assert.deepEqual(result, {
    lyrics: [
      { code: "en", count: 5 },
      { code: "ja", count: 2 },
    ],
    translated: 6,
    translations: [
      { code: "en", count: 4 },
      { code: "zh-Hans", count: 3 },
    ],
    pronounced: 1,
    pronunciations: [{ code: "Latn", count: 1 }],
  });
});

test("language counts are kept longer than the rest, and a failure doesn't fail the stats", async () => {
  let layerCalls = 0;
  const { s } = serviceWith({
    queryLayerLanguageRows: async () => {
      layerCalls++;
      if (layerCalls > 1) throw new Error("layers down");
      return [
        { kind: "translation", code: "en", value: 2 },
        { kind: "translation", code: null, value: 2 },
      ];
    },
  });
  const first = await s.getStats();
  assert.equal(first.languages.translated, 2);

  // The rest expires; the language counts are reused
  s.cached.expiresAt = Date.now() - 1;
  await s.getStats();
  assert.equal(layerCalls, 1);

  // Once they expire too and the query fails, the last counts go out
  s.cached.expiresAt = Date.now() - 1;
  s.languages.expiresAt = Date.now() - 1;
  const third = await s.getStats();
  assert.equal(layerCalls, 2);
  assert.equal(third.languages.translated, 2);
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

// ---------- Live stats stream ----------

const tick = () => new Promise((resolve) => setImmediate(resolve));

function addedEvent(id) {
  return {
    id: `event-${id}`,
    type: "added",
    track: { id, title: `Song ${id}`, artist: "Artist", artworkUrl: null },
    timestamp: Date.now(),
  };
}

// A StatsService wired to a stand-in for ActivityService's added tracks
function liveService() {
  const added = new Subject();
  const activity = {
    trackAdded$: added.asObservable(),
    openLiveStream: (_key, stream) => stream,
  };
  const service = serviceWith({ activity });
  service.s.onModuleInit();
  return { ...service, added };
}

function watch(s) {
  const events = [];
  const subscription = s.getStatsStream().subscribe((message) => {
    events.push(message.data);
  });
  return { events, subscription };
}

test("the stats stream opens with a snapshot", async () => {
  const { s } = liveService();
  const { events, subscription } = watch(s);
  await tick();
  try {
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "stats");
    assert.equal(events[0].stats.totals.tracks, 10);
  } finally {
    subscription.unsubscribe();
    s.onModuleDestroy();
  }
});

test("added tracks are ignored while nobody watches the stats", async () => {
  const { s, calls, added } = liveService();
  added.next(addedEvent("a"));
  await tick();
  assert.equal(calls(), 0);
  assert.equal(s.refreshTimer, null);
  s.onModuleDestroy();
});

test("a burst of added tracks is announced at once and shares one recompute", async () => {
  const { s, calls, added } = liveService();
  const { events, subscription } = watch(s);
  await tick();
  try {
    assert.equal(calls(), 1); // the opening snapshot

    added.next(addedEvent("a"));
    added.next(addedEvent("b"));
    added.next(addedEvent("c"));
    assert.deepEqual(
      events.filter((e) => e.type === "added").map((e) => e.track.id),
      ["a", "b", "c"],
    );

    // The refresh runs on a zero-delay timer, then recomputes
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Recomputed although the cached snapshot was still valid
    assert.equal(calls(), 2);
    const snapshots = events.filter((e) => e.type === "stats");
    assert.equal(snapshots.length, 2);
    assert.equal(snapshots[1].stats, s.cached.value);

    // Another track this soon waits for the refresh window
    added.next(addedEvent("d"));
    await tick();
    assert.equal(calls(), 2);
    assert.notEqual(s.refreshTimer, null);
    assert.ok(STATS_REFRESH_INTERVAL_MS >= 1000);
  } finally {
    subscription.unsubscribe();
    s.onModuleDestroy();
  }
  assert.equal(s.watchers, 0);
  assert.equal(s.refreshTimer, null);
});

test("an older computation that finishes last does not replace a newer one", async () => {
  const { s } = serviceWith();
  let releaseSlow;
  const slow = new Promise((resolve) => {
    releaseSlow = resolve;
  });
  s.queryTotals = async () => {
    await slow;
    return { ...totals, tracks: 10 };
  };
  const older = s.getStats();
  await new Promise((resolve) => setTimeout(resolve, 5));

  s.queryTotals = async () => ({ ...totals, tracks: 11 });
  const newer = await s.recompute();
  assert.equal(newer.totals.tracks, 11);

  releaseSlow();
  await older;
  assert.equal(s.cached.value.totals.tracks, 11);
  assert.equal(s.inFlight, null);
});

test("stats and activity streams share one client's live stream limit", () => {
  const db = {
    select: () => ({ from: async () => [{ value: 42 }] }),
  };
  const activity = new ActivityService(db);
  const { s } = serviceWith({ activity });
  const subscriptions = [];
  try {
    for (let i = 0; i < MAX_STREAMS_PER_CLIENT; i++) {
      const stream =
        i % 2 === 0
          ? s.openStatsStream("198.51.100.1")
          : activity.openActivityStream("198.51.100.1");
      subscriptions.push(stream.subscribe());
    }
    assert.throws(
      () => s.openStatsStream("198.51.100.1"),
      (err) => err.getStatus() === 429,
    );
    assert.throws(
      () => activity.openActivityStream("198.51.100.1"),
      (err) => err.getStatus() === 429,
    );
  } finally {
    for (const subscription of subscriptions) subscription.unsubscribe();
  }
  assert.equal(activity.openStreamsTotal, 0);
  assert.equal(s.watchers, 0);
});
