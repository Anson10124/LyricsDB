const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { test } = require("node:test");
const { LyricsController } = require("../dist/tracks/lyrics.controller.js");
const { lyricsEventStream } = require("../dist/tracks/lyrics-response.js");
const { RequestStatsMiddleware } = require("../dist/stats/request-stats.middleware.js");
const {
  ActivityService,
  MAX_STREAMS_PER_CLIENT,
  MAX_STREAMS_TOTAL,
} = require("../dist/activity/activity.service.js");

const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";

test("a loose lookup says how well it matched, and with what type of content", async () => {
  const headers = {};
  const res = { setHeader: (name, value) => (headers[name] = value), send: (body) => body };
  const controller = new LyricsController({
    getLyricsByFuzzy: async () => ({
      result: { content: "[00:01.00]Zorb", contentType: "text/plain; charset=utf-8" },
      score: 0.98765,
      trackId: TRACK_ID,
      cachedInDb: true,
    }),
  });

  assert.equal(await controller.getLyricsFuzzy({ title: "x" }, "203.0.113.9", res), "[00:01.00]Zorb");

  assert.equal(headers["Content-Type"], "text/plain; charset=utf-8");
  assert.equal(headers["X-Match-Score"], "0.988");
  assert.equal(headers["X-Match-Track-Id"], TRACK_ID);
  assert.equal(headers["X-Cached-In-DB"], "true");
});

test("a visitor who leaves mid-lookup stops the work it started", () => {
  let signal;
  const stream = lyricsEventStream(
    {
      streamLyrics: (_options, _emit, _ip, given) => {
        signal = given;
        return new Promise(() => {});
      },
    },
    { platform: "spotify", id: "x" },
  );
  const subscription = stream.subscribe();
  assert.equal(signal.aborted, false);
  subscription.unsubscribe();
  assert.equal(signal.aborted, true);
});

test("a stream that fails says so and ends, without the internal cause in production", async () => {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const events = [];
    await new Promise((resolve) => {
      lyricsEventStream(
        { streamLyrics: async () => { throw new Error('relation "tracks" does not exist'); } },
        { platform: "spotify", id: "x" },
      ).subscribe({ next: (event) => events.push(event.data), complete: resolve });
    });
    assert.equal(events.length, 1);
    assert.equal(events[0].stage, "error");
    assert.equal(events[0].data.error, "An internal server error occurred.");
  } finally {
    if (before === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = before;
  }
});

test("requests are counted once they are answered, and only when they succeed", () => {
  const counted = [];
  const middleware = new RequestStatsMiddleware({ record: (headers) => counted.push(headers.name) });
  const request = (name, originalUrl, statusCode) => {
    const res = Object.assign(new EventEmitter(), { statusCode });
    let passedOn = false;
    middleware.use({ method: "GET", originalUrl, headers: { name } }, res, () => (passedOn = true));
    assert.equal(passedOn, true);
    res.emit("close");
  };
  request("lyrics", "/api/lyrics", 200);
  request("unknown page", "/wp-login.php", 404);
  request("health check", "/api/health", 200);
  assert.deepEqual(counted, ["lyrics"]);
});

test("all clients together can only hold so many live streams", () => {
  const service = new ActivityService({ select: () => ({ from: async () => [{ value: 1 }] }) });
  const open = [];
  for (let i = 0; i < MAX_STREAMS_TOTAL; i++) {
    const client = `client ${Math.floor(i / MAX_STREAMS_PER_CLIENT)}`;
    open.push(service.openLiveStream(client, service.trackAdded$).subscribe());
  }
  assert.throws(
    () => service.openLiveStream("one more", service.trackAdded$),
    (err) => err.getStatus() === 429,
  );
  open.pop().unsubscribe();
  open.push(service.openLiveStream("one more", service.trackAdded$).subscribe());
  for (const subscription of open) subscription.unsubscribe();
});
