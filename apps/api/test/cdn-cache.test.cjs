const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  API_CACHE_TAG,
  CDN_POLICIES,
  CdnCacheService,
  cacheControlValue,
  setCdnCache,
  trackCacheTag,
} = require("../dist/common/cdn-cache/cdn-cache.service.js");
const { TracksController } = require("../dist/tracks/tracks.controller.js");
const { LyricsController } = require("../dist/tracks/lyrics.controller.js");
const { StorageService } = require("../dist/storage/storage.service.js");

const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";
const OTHER_ID = "11111111-2222-4333-8444-555555555555";

function fakeRes() {
  const headers = {};
  return {
    headers,
    setHeader: (name, value) => (headers[name] = value),
    send: (body) => body,
  };
}

// A purge service whose requests are recorded and answered with `statuses`
function purger(statuses = []) {
  const calls = [];
  const service = new CdnCacheService({
    zoneId: "zone123",
    token: "secret",
    fetch: async (url, init) => {
      calls.push({ url, init, tags: JSON.parse(init.body).tags });
      const status = statuses.shift() ?? 200;
      return { ok: status < 400, status, text: async () => "{}" };
    },
  });
  return { service, calls };
}

test("Cache-Control lets a CDN share a response while browsers revalidate", () => {
  assert.equal(
    cacheControlValue({ sMaxAge: 60, staleWhileRevalidate: 30 }),
    "public, max-age=0, s-maxage=60, stale-while-revalidate=30",
  );
  assert.equal(
    cacheControlValue({ sMaxAge: 300, maxAge: 300 }),
    "public, max-age=300, s-maxage=300",
  );
});

test("track responses are tagged with the API tag and each track's tag", () => {
  const res = fakeRes();
  setCdnCache(res, CDN_POLICIES.search, [TRACK_ID.toUpperCase(), null, TRACK_ID]);
  assert.equal(res.headers["Cache-Tag"], `${API_CACHE_TAG},${trackCacheTag(TRACK_ID)}`);
  assert.match(res.headers["Cache-Control"], /^public, max-age=0, s-maxage=60/);
  // No response object (a direct call): nothing to do
  assert.doesNotThrow(() => setCdnCache(undefined, CDN_POLICIES.search));
});

test("without a zone and token nothing is purged and track data is kept briefly", async () => {
  let fetched = false;
  const service = new CdnCacheService({
    zoneId: "",
    token: "",
    fetch: async () => {
      fetched = true;
      return { ok: true, status: 200, text: async () => "" };
    },
  });
  service.onModuleInit();
  service.purgeTracks(TRACK_ID);
  await service.flush();
  assert.equal(fetched, false);
  assert.equal(service.pendingCount, 0);
  assert.deepEqual(service.trackPolicy(), CDN_POLICIES.trackUnpurged);
});

test("changes are purged by tag, together, in one request", async () => {
  const { service, calls } = purger();
  assert.deepEqual(service.trackPolicy(), CDN_POLICIES.trackPurged);
  service.purgeTracks(TRACK_ID, OTHER_ID, TRACK_ID);
  await service.flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.cloudflare.com/client/v4/zones/zone123/purge_cache");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer secret");
  assert.deepEqual(calls[0].tags, [trackCacheTag(TRACK_ID), trackCacheTag(OTHER_ID)]);
  assert.equal(service.pendingCount, 0);
});

test("startup purges every API response once", async () => {
  const { service, calls } = purger();
  service.onModuleInit();
  await service.flush();
  assert.deepEqual(calls[0].tags, [API_CACHE_TAG]);
});

test("a rate-limited or failed purge is kept for a retry; a refused one is dropped", async () => {
  const { service, calls } = purger([429]);
  service.purgeTracks(TRACK_ID);
  await service.flush();
  assert.equal(calls.length, 1);
  assert.equal(service.pendingCount, 1, "kept after 429");
  // A 429 empties the local budget, so an immediate retry waits
  await service.flush();
  assert.equal(calls.length, 1);

  const refused = purger([403]);
  refused.service.purgeTracks(TRACK_ID);
  await refused.service.flush();
  assert.equal(refused.service.pendingCount, 0, "a bad token won't fix itself");

  const offline = new CdnCacheService({
    zoneId: "z",
    token: "t",
    fetch: async () => {
      throw new Error("network down");
    },
  });
  offline.purgeTracks(TRACK_ID);
  await offline.flush();
  assert.equal(offline.pendingCount, 1);
});

test("purges stay within Cloudflare's Free plan budget", async () => {
  const { service, calls } = purger();
  for (let i = 0; i < 15; i++) {
    service.purgeTracks(`00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await service.flush();
  }
  assert.equal(calls.length, 10, "a burst of 10, then wait for the bucket to refill");
  assert.equal(service.pendingCount, 5);
});

test("track routes send Cache-Control and Cache-Tag; edits purge the track", async () => {
  const { service } = purger();
  const purged = [];
  service.purgeTracks = (...ids) => purged.push(...ids);
  const track = { id: TRACK_ID, title: "Example" };
  const tracksService = {
    findById: async () => track,
    findNeighbors: async () => ({ prev: null, next: null }),
    search: async () => [track],
    getLyrics: async () => ({
      content: [],
      contentType: "application/json",
      trackId: TRACK_ID,
      lyricsType: "word",
    }),
    presentTrack: (t) => ({ ...t }),
    setVerified: async () => track,
  };
  const controller = new TracksController(
    tracksService,
    { verify: async () => {} },
    { editTrack: async () => track, revertToRevision: async () => track },
    {},
    {},
    undefined,
    service,
  );

  const byId = fakeRes();
  await controller.getById(TRACK_ID, "ip", byId);
  assert.equal(byId.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.trackPurged));
  assert.equal(byId.headers["Cache-Tag"], `${API_CACHE_TAG},${trackCacheTag(TRACK_ID)}`);

  const lyrics = fakeRes();
  await controller.getLyricsById(TRACK_ID, { format: "json" }, "ip", lyrics);
  assert.equal(lyrics.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.lyricsWord));
  assert.equal(lyrics.headers["Cache-Tag"], `${API_CACHE_TAG},${trackCacheTag(TRACK_ID)}`);

  const search = fakeRes();
  await controller.search({ q: "x" }, "ip", search);
  assert.equal(search.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.search));
  assert.equal(search.headers["Cache-Tag"], API_CACHE_TAG);

  await controller.edit(TRACK_ID, { lyrics: [] }, "ip");
  await controller.verify(TRACK_ID);
  await controller.unverify(TRACK_ID);
  await controller.revert(TRACK_ID, OTHER_ID);
  assert.deepEqual(purged, [TRACK_ID, TRACK_ID, TRACK_ID, TRACK_ID]);
});

test("a failed lookup sends no Cache-Control, so the CDN doesn't keep the error", async () => {
  const controller = new TracksController(
    {
      findById: async () => {
        throw Object.assign(new Error("not found"), { status: 404 });
      },
    },
    {},
    {},
    {},
    {},
  );
  const res = fakeRes();
  await assert.rejects(controller.getById(TRACK_ID, "ip", res));
  assert.equal("Cache-Control" in res.headers, false);
});

test("lyrics stay cached by sync type; fuzzy hits last longer when the track was already stored", async () => {
  const word = {
    content: "[00:01.00]Hi",
    contentType: "text/plain",
    trackId: TRACK_ID,
    lyricsType: "word",
  };
  const line = { ...word, lyricsType: "line" };
  const controller = new LyricsController({
    findLyrics: async (query) => (query.q === "line" ? line : word),
    getLyricsByFuzzy: async (query) => ({
      result: word,
      score: 0.9,
      trackId: TRACK_ID,
      cachedInDb: query.title === "stored",
    }),
  });

  const byId = fakeRes();
  await controller.getLyrics({ platform: "spotify", id: "abc" }, "ip", byId);
  assert.equal(byId.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.lyricsWord));
  assert.equal(byId.headers["Cache-Tag"], `${API_CACHE_TAG},${trackCacheTag(TRACK_ID)}`);

  const byKeyword = fakeRes();
  await controller.getLyrics({ q: "line" }, "ip", byKeyword);
  assert.equal(byKeyword.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.lyricsLine));

  const stored = fakeRes();
  await controller.getLyricsFuzzy({ title: "stored" }, "ip", stored);
  assert.equal(stored.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.lyricsFuzzyStored));

  const saved = fakeRes();
  await controller.getLyricsFuzzy({ title: "new" }, "ip", saved);
  assert.equal(saved.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.lyricsFuzzyNew));
  assert.equal(saved.headers["Cache-Tag"], `${API_CACHE_TAG},${trackCacheTag(TRACK_ID)}`);
});

test("a lyrics 404 is cached briefly; a 429 is not", async () => {
  const { NotFoundException } = require("@nestjs/common");
  const { IpRateLimiterService } = require("../dist/common/rate-limiter/ip-rate-limiter.service.js");
  const limiter = new IpRateLimiterService({ uncachedRpm: 1 });
  try {
    limiter.consume("ip", "uncached");
    let limited;
    try {
      limiter.consume("ip", "uncached");
    } catch (err) {
      limited = err;
    }

    const missing = new LyricsController({
      findLyrics: async () => {
        throw new NotFoundException("Lyrics not available for this track.");
      },
    });
    const notFound = fakeRes();
    await assert.rejects(missing.getLyrics({ platform: "spotify", id: "abc" }, "ip", notFound));
    assert.equal(notFound.headers["Cache-Control"], cacheControlValue(CDN_POLICIES.lyricsNotFound));
    assert.equal(notFound.headers["Cache-Tag"], API_CACHE_TAG);

    const throttled = new LyricsController({
      findLyrics: async () => {
        throw limited;
      },
    });
    const tooMany = fakeRes();
    await assert.rejects(throttled.getLyrics({ platform: "spotify", id: "abc" }, "ip", tooMany));
    assert.equal("Cache-Control" in tooMany.headers, false);
  } finally {
    limiter.onModuleDestroy();
  }
});

test("the stored-lyrics memory cache drops the least recently used entry", () => {
  const storage = new StorageService();
  Object.defineProperty(storage, "maxCacheSize", { value: 2 });
  storage.setCache("a", "A");
  storage.setCache("b", "B");
  // Saving "a" again must not push "b" out
  storage.setCache("a", "A2");
  assert.equal(storage.getCache("b"), "B");
  // "a" is now the least recently used
  storage.setCache("c", "C");
  assert.equal(storage.getCache("a"), null);
  assert.equal(storage.getCache("b"), "B");
  assert.equal(storage.getCache("c"), "C");
});

test("routes with fixed policies get the headers on success only", async () => {
  require("reflect-metadata");
  const { NestFactory } = require("@nestjs/core");
  const { Module } = require("@nestjs/common");
  const { StatsController } = require("../dist/stats/stats.controller.js");
  const { StatsService } = require("../dist/stats/stats.service.js");
  const { AllExceptionsFilter } = require("../dist/common/filters/http-exception.filter.js");

  let fail = false;
  class StatsOnly {}
  Module({
    controllers: [StatsController],
    providers: [
      {
        provide: StatsService,
        useValue: {
          getStats: async () => {
            if (fail) throw new Error("database down");
            return { totalTracks: 1 };
          },
        },
      },
    ],
  })(StatsOnly);
  const app = await NestFactory.create(StatsOnly, { logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(0, "127.0.0.1");
  try {
    const url = `${await app.getUrl()}/api/stats`;
    const ok = await fetch(url);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), cacheControlValue(CDN_POLICIES.stats));
    assert.equal(ok.headers.get("cache-tag"), API_CACHE_TAG);

    fail = true;
    const failed = await fetch(url);
    assert.equal(failed.status, 500);
    assert.equal(failed.headers.get("cache-control"), null, "a CDN must not keep a 500");
  } finally {
    await app.close();
  }
});

test("lyrics HTTP responses keep the cache headers, including a 404", async () => {
  require("reflect-metadata");
  const { NestFactory } = require("@nestjs/core");
  const { Module, NotFoundException } = require("@nestjs/common");
  const { LyricsQueryService } = require("../dist/tracks/lyrics-query.service.js");
  const { AllExceptionsFilter } = require("../dist/common/filters/http-exception.filter.js");

  let mode = "word";
  class LyricsOnly {}
  Module({
    controllers: [LyricsController],
    providers: [
      {
        provide: LyricsQueryService,
        useValue: {
          findLyrics: async () => {
            if (mode === "missing") {
              throw new NotFoundException("Lyrics not available for this track.");
            }
            if (mode === "down") throw new Error("database down");
            return {
              content: "[00:01.00]Hi",
              contentType: "text/plain",
              trackId: TRACK_ID,
              lyricsType: mode,
            };
          },
        },
      },
    ],
  })(LyricsOnly);
  const app = await NestFactory.create(LyricsOnly, { logger: false });
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.listen(0, "127.0.0.1");
  try {
    const url = `${await app.getUrl()}/api/lyrics?platform=spotify&id=abc&format=lrc`;
    const word = await fetch(url);
    assert.equal(word.status, 200);
    assert.equal(word.headers.get("cache-control"), cacheControlValue(CDN_POLICIES.lyricsWord));

    mode = "line";
    const line = await fetch(url);
    assert.equal(line.headers.get("cache-control"), cacheControlValue(CDN_POLICIES.lyricsLine));

    mode = "missing";
    const missing = await fetch(url);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), cacheControlValue(CDN_POLICIES.lyricsNotFound));

    mode = "down";
    const down = await fetch(url);
    assert.equal(down.status, 500);
    assert.equal(down.headers.get("cache-control"), null, "a CDN must not keep a 500");
  } finally {
    await app.close();
  }
});
