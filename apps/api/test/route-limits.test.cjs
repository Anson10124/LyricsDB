const assert = require("node:assert/strict");
const { mock, test } = require("node:test");
const { IpRateLimiterService } = require("../dist/common/rate-limiter/ip-rate-limiter.service.js");
const { TracksController } = require("../dist/tracks/tracks.controller.js");
const { LyricsController } = require("../dist/tracks/lyrics.controller.js");
const { MatchController } = require("../dist/match/match.controller.js");
const { ResolverController } = require("../dist/resolver/resolver.controller.js");

const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";

test("routes that ask other services have stricter limits per client", () => {
  const limits = [
    [TracksController, "getPreview", 2],
    [TracksController, "streamTracks", 20],
    [LyricsController, "streamLyrics", 20],
    [ResolverController, "resolveByQuery", 30],
    [ResolverController, "resolveByBody", 30],
  ];
  for (const [controller, name, limit] of limits) {
    const handler = controller.prototype[name];
    assert.equal(Reflect.getMetadata("THROTTLER:LIMITmedium", handler), limit, name);
    assert.equal(Reflect.getMetadata("THROTTLER:TTLmedium", handler), 60_000, name);
  }
});

test("routes that ask providers on every miss stop when the whole site's budget is spent", async () => {
  // Many addresses get past a limit per client, but not past this one. The
  // services are left out: asking one before the budget is checked would throw.
  const budgets = [];
  const spent = {
    consumeShared(name, limit) {
      budgets.push([name, limit]);
      throw new Error("budget spent");
    },
  };
  const tracks = new TracksController(null, null, null, null, null, spent);
  const match = new MatchController(null, spent);

  await assert.rejects(tracks.getPreview(TRACK_ID, {}), /budget spent/);
  await assert.rejects(tracks.searchPlatform(TRACK_ID, { platform: "deezer" }), /budget spent/);
  await assert.rejects(tracks.listLyricsCandidates(TRACK_ID), /budget spent/);
  await assert.rejects(match.match({}, "203.0.113.9"), /budget spent/);

  assert.deepEqual(budgets, [
    ["preview", 60],
    ["platform-search", 60],
    ["lyrics-candidates", 30],
    ["match", 120],
  ]);
});

test("a client gets 6 live lookups and 60 cached ones a minute, and new ones a minute later", () => {
  mock.timers.enable({ apis: ["Date", "setInterval"] });
  const limiter = new IpRateLimiterService();
  try {
    for (const [type, limit] of [["uncached", 6], ["cached", 60]]) {
      for (let i = 0; i < limit; i++) limiter.consume("203.0.113.9", type);
      assert.throws(
        () => limiter.consume("203.0.113.9", type),
        (err) => err.getStatus() === 429 && err.getResponse().retryAfter === 60,
        type,
      );
    }
    mock.timers.tick(60_001);
    limiter.consume("203.0.113.9", "uncached");
    limiter.consume("203.0.113.9", "cached");
  } finally {
    limiter.onModuleDestroy();
    mock.timers.reset();
  }
});
