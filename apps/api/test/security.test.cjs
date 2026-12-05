const assert = require("node:assert/strict");
const { test, afterEach } = require("node:test");
const { firstValueFrom, take, toArray } = require("rxjs");
const { GUARDS_METADATA } = require("@nestjs/common/constants");
const { HttpException, NotFoundException } = require("@nestjs/common");
const { trackPlatformIds, trackRejectedPlatformIds, trackRevisions, tracks } = require("@repo/database");

const {
  AdminGuard,
  isAdminAuthorization,
} = require("../dist/common/guards/admin.guard.js");
const {
  extractClientIp,
  rateLimitKey,
} = require("../dist/common/decorators/client-ip.decorator.js");
const { IpRateLimiterService } = require("../dist/common/rate-limiter/ip-rate-limiter.service.js");
const { normalizeUserAgent } = require("../dist/stats/request-stats.service.js");
const { isCountedStatus } = require("../dist/stats/request-stats.middleware.js");
const {
  ActivityService,
  MAX_STREAMS_PER_CLIENT,
} = require("../dist/activity/activity.service.js");
const { publicErrorMessage } = require("../dist/common/filters/public-error.js");
const { TurnstileService } = require("../dist/turnstile/turnstile.service.js");
const { TrackEditService, hashEditorIp } = require("../dist/tracks/track-edit.service.js");
const { TracksController } = require("../dist/tracks/tracks.controller.js");
const { LyricsController } = require("../dist/tracks/lyrics.controller.js");
const { ResolverController } = require("../dist/resolver/resolver.controller.js");
const { MatchController } = require("../dist/match/match.controller.js");
const { ActivityController } = require("../dist/activity/activity.controller.js");
const { StatsController } = require("../dist/stats/stats.controller.js");
const { SystemController } = require("../dist/system/system.controller.js");

const TOKEN = "a".repeat(40);
const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";
const REVISION_ID = "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a";
const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

function httpContext(headers = {}) {
  return { switchToHttp: () => ({ getRequest: () => ({ headers }) }) };
}

// ---------- Admin routes ----------

test("admin routes are refused when ADMIN_TOKEN is missing or too short", () => {
  const guard = new AdminGuard();
  guard.logger.warn = () => {};
  for (const token of [undefined, "", "short-token"]) {
    if (token === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = token;
    assert.throws(
      () => guard.canActivate(httpContext({ authorization: `Bearer ${token}` })),
      (err) => err.getStatus() === 403,
    );
  }
});

test("admin routes need the exact token as a bearer token", () => {
  process.env.ADMIN_TOKEN = TOKEN;
  const guard = new AdminGuard();
  for (const authorization of [undefined, TOKEN, `Bearer ${TOKEN}x`, "Bearer ", `Basic ${TOKEN}`]) {
    assert.throws(
      () => guard.canActivate(httpContext({ authorization })),
      (err) => err.getStatus() === 401,
    );
  }
  assert.equal(guard.canActivate(httpContext({ authorization: `Bearer ${TOKEN}` })), true);
  assert.equal(isAdminAuthorization(`bearer   ${TOKEN}  `, TOKEN), true);
  assert.equal(isAdminAuthorization(`Bearer ${TOKEN}`, null), false);
});

test("verify, unverify, the edit history and revert are behind the admin guard", () => {
  for (const method of ["verify", "unverify", "listRevisions", "revert"]) {
    const guards = Reflect.getMetadata(GUARDS_METADATA, TracksController.prototype[method]);
    assert.ok(guards?.includes(AdminGuard), `${method} has no AdminGuard`);
  }
  // Community edits stay public (Turnstile-protected)
  assert.equal(Reflect.getMetadata(GUARDS_METADATA, TracksController.prototype.edit), undefined);
});

test("verify and unverify set the flag without a Turnstile check", async () => {
  const calls = [];
  const tracksService = {
    setVerified: async (id, value) => {
      calls.push([id, value]);
      return { id, isVerified: value };
    },
    presentTrack: (track) => track,
  };
  const turnstile = {
    verify: async () => {
      throw new Error("Turnstile must not be asked for an admin action");
    },
  };
  const controller = new TracksController(tracksService, turnstile, {}, {}, {});
  assert.deepEqual(await controller.verify(TRACK_ID), { id: TRACK_ID, isVerified: true });
  assert.deepEqual(await controller.unverify(TRACK_ID), { id: TRACK_ID, isVerified: false });
  assert.deepEqual(calls, [
    [TRACK_ID, true],
    [TRACK_ID, false],
  ]);
});

// Every @Throttle names one of the throttlers AppModule defines
test("no route sets limits for a throttler that doesn't exist", () => {
  const controllers = [
    TracksController,
    LyricsController,
    ResolverController,
    MatchController,
    ActivityController,
    StatsController,
    SystemController,
  ];
  for (const controller of controllers) {
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (typeof handler !== "function") continue;
      const keys = Reflect.getMetadataKeys(handler).filter(
        (key) => typeof key === "string" && key.startsWith("THROTTLER:"),
      );
      for (const key of keys) {
        assert.match(
          key,
          /(short|medium)$/,
          `${controller.name}.${name} has throttler metadata "${key}"`,
        );
      }
    }
  }
  // And the routes that meant to be stricter really are
  assert.equal(
    Reflect.getMetadata("THROTTLER:LIMITmedium", TracksController.prototype.edit),
    10,
  );
  assert.equal(
    Reflect.getMetadata("THROTTLER:LIMITmedium", TracksController.prototype.streamTracks),
    20,
  );
});

// ---------- Client IPs and rate limits ----------

test("IPv6 clients are rate limited by their /64", () => {
  assert.equal(rateLimitKey("203.0.113.9"), "203.0.113.9");
  assert.equal(rateLimitKey("::ffff:203.0.113.9"), "203.0.113.9");
  assert.equal(rateLimitKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(rateLimitKey("2001:0db8:0001:0002::1"), "2001:db8:1:2::/64");
  assert.equal(rateLimitKey("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(rateLimitKey("::1"), "0:0:0:0::/64");
  assert.equal(rateLimitKey("fe80::1%eth0"), "fe80:0:0:0::/64");
});

test("addresses in one /64 share a budget; other networks don't", () => {
  const limiter = new IpRateLimiterService({ uncachedRpm: 2 });
  try {
    limiter.consume("2001:db8:1:2::1", "uncached");
    limiter.consume("2001:db8:1:2::2", "uncached");
    assert.throws(() => limiter.consume("2001:db8:1:2::3", "uncached"), HttpException);
    limiter.consume("2001:db8:1:3::1", "uncached");
    limiter.consume("198.51.100.1", "uncached");
  } finally {
    limiter.onModuleDestroy();
  }
});

test("a shared budget holds across every client", () => {
  const limiter = new IpRateLimiterService();
  try {
    limiter.consumeShared("candidates", 2);
    limiter.consumeShared("candidates", 2);
    assert.throws(
      () => limiter.consumeShared("candidates", 2),
      (err) => err.getStatus() === 429,
    );
    limiter.consumeShared("other", 2);
  } finally {
    limiter.onModuleDestroy();
  }
});

test("the client IP comes from CLIENT_IP_HEADER only when it is set and valid", () => {
  const req = (headers) => ({ headers, ip: "10.0.0.5", socket: {} });
  delete process.env.CLIENT_IP_HEADER;
  assert.equal(extractClientIp(req({ "cf-connecting-ip": "198.51.100.7" })), "10.0.0.5");

  process.env.CLIENT_IP_HEADER = "CF-Connecting-IP";
  assert.equal(extractClientIp(req({ "cf-connecting-ip": "198.51.100.7" })), "198.51.100.7");
  assert.equal(extractClientIp(req({ "cf-connecting-ip": " 2001:db8::7 " })), "2001:db8::7");
  // Garbage or a missing header falls back to req.ip
  assert.equal(extractClientIp(req({ "cf-connecting-ip": "not an ip" })), "10.0.0.5");
  assert.equal(extractClientIp(req({})), "10.0.0.5");
  assert.equal(
    extractClientIp({ headers: {}, ip: "::ffff:192.0.2.1", socket: {} }),
    "192.0.2.1",
  );
});

// ---------- Request counts ----------

test("user agents are stored as a short family, never as sent", () => {
  const family = (ua) => normalizeUserAgent({ "user-agent": ua });
  assert.equal(
    family("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"),
    "Chrome",
  );
  assert.equal(
    family("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0 Safari/537.36 Edg/133.0"),
    "Edge",
  );
  assert.equal(
    family("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"),
    "Safari",
  );
  assert.equal(family("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0"), "Firefox");
  assert.equal(family("curl/8.5.0"), "curl");
  assert.equal(family("python-requests/2.31"), "Python");
  assert.equal(family("Googlebot/2.1 (+http://www.google.com/bot.html)"), "Bot");
  assert.equal(family(`random-${Math.random()}`), "(other)");
  assert.equal(family(""), "");
});

test("only answered requests are counted", () => {
  assert.equal(isCountedStatus(200), true);
  assert.equal(isCountedStatus(304), true);
  for (const status of [400, 403, 404, 429, 500]) {
    assert.equal(isCountedStatus(status), false);
  }
});

// ---------- Activity stream ----------

function activityService() {
  let counts = 0;
  const db = {
    select: () => ({
      from: async () => {
        counts++;
        return [{ value: 42 }];
      },
    }),
  };
  return { service: new ActivityService(db), counted: () => counts };
}

test("one client can only hold a few activity streams, and closing one frees it", async () => {
  const { service } = activityService();
  const subscriptions = [];
  for (let i = 0; i < MAX_STREAMS_PER_CLIENT; i++) {
    subscriptions.push(service.openActivityStream("198.51.100.1").subscribe());
  }
  assert.throws(
    () => service.openActivityStream("198.51.100.1"),
    (err) => err.getStatus() === 429,
  );
  // Another client is unaffected
  const other = service.openActivityStream("198.51.100.2").subscribe();

  subscriptions.pop().unsubscribe();
  subscriptions.push(service.openActivityStream("198.51.100.1").subscribe());
  for (const s of [...subscriptions, other]) s.unsubscribe();
  assert.equal(service.openStreamsTotal, 0);
});

test("the activity stream reuses the track count instead of counting per client", async () => {
  const { service, counted } = activityService();
  const first = await firstValueFrom(service.openActivityStream("a").pipe(take(1), toArray()));
  const second = await firstValueFrom(service.openActivityStream("b").pipe(take(1), toArray()));
  assert.equal(first[0].data.totalTracks, 42);
  assert.equal(second[0].data.totalTracks, 42);
  assert.equal(await service.getTotalTracks(), 42);
  assert.equal(counted(), 1);
});

// ---------- Error messages ----------

test("internal errors are hidden from clients in production", () => {
  process.env.NODE_ENV = "production";
  assert.equal(
    publicErrorMessage(new Error('relation "tracks" does not exist')),
    "An internal server error occurred.",
  );
  assert.equal(publicErrorMessage(new NotFoundException("Lyrics not available.")), "Lyrics not available.");
  const ssrf = new Error("Outbound request blocked");
  ssrf.name = "SsrfError";
  assert.equal(publicErrorMessage(ssrf), "Outbound request blocked");

  process.env.NODE_ENV = "development";
  assert.equal(publicErrorMessage(new Error("db down")), "db down");
});

// ---------- Turnstile ----------

function turnstile(env) {
  for (const key of ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY", "TURNSTILE_HOSTNAMES", "TURNSTILE_DISABLED"]) {
    delete process.env[key];
  }
  Object.assign(process.env, env);
  const service = new TurnstileService();
  service.logger.error = () => {};
  return service;
}

test("in production, a missing Turnstile secret refuses edits instead of allowing them", async () => {
  await assert.rejects(
    turnstile({ NODE_ENV: "production" }).verify(undefined, "edit-track"),
    (err) => err.getStatus() === 403,
  );
  // Switched off on purpose
  await turnstile({ NODE_ENV: "production", TURNSTILE_DISABLED: "true" }).verify(undefined, "edit-track");
  // Development keeps working without keys
  await turnstile({ NODE_ENV: "development" }).verify(undefined, "edit-track");
});

// ---------- Editor IP hash ----------

test("the editor hash is keyed, and prefers IP_HASH_SECRET", () => {
  assert.match(hashEditorIp("198.51.100.1", "k1"), /^[0-9a-f]{64}$/);
  assert.notEqual(hashEditorIp("198.51.100.1", "k1"), hashEditorIp("198.51.100.1", "k2"));
  process.env.TURNSTILE_SECRET_KEY = "turnstile";
  process.env.IP_HASH_SECRET = "dedicated";
  assert.equal(hashEditorIp("198.51.100.1"), hashEditorIp("198.51.100.1", "dedicated"));
  delete process.env.IP_HASH_SECRET;
  assert.equal(hashEditorIp("198.51.100.1"), hashEditorIp("198.51.100.1", "turnstile"));
});

// ---------- Revert ----------

const vandalised = [[[1, 0, 1000, "spam "]]];
const original = [[[1, 1000, 500, "Hello "], [1, 1500, 500, "world "]]];

function revertDb({ track, revision }) {
  const log = [];
  const answers = [[track].filter(Boolean), [revision].filter(Boolean)];
  const query = (result) => {
    const q = {
      from: () => q,
      where: () => q,
      orderBy: () => q,
      limit: async () => result,
    };
    return q;
  };
  const db = {
    log,
    select: () => query(answers.shift() ?? []),
    insert: (table) => ({
      values: (values) => {
        log.push({ op: "insert", table, values });
        return {
          returning: async () => [{ id: "rev-new" }],
          onConflictDoNothing: async () => {},
        };
      },
    }),
    update: (table) => ({
      set: (values) => ({
        where: (condition) => ({
          returning: async () => {
            log.push({ op: "update", table, values, condition });
            // Set updateMatches = false to act as if another save changed the row first
            return db.updateMatches === false ? [] : [{ ...track, ...values }];
          },
        }),
      }),
    }),
    delete: (table) => ({
      where: async () => log.push({ op: "delete", table }),
    }),
    // Writes made in a transaction that throws are undone (moved to rolledBack)
    rolledBack: [],
    transaction: async (fn) => {
      const start = log.length;
      try {
        return await fn(db);
      } catch (err) {
        db.rolledBack.push(...log.splice(start));
        throw err;
      }
    },
  };
  return db;
}

function vandalisedTrack(overrides = {}) {
  return {
    id: TRACK_ID,
    title: "Example",
    durationMs: 180000,
    isVerified: true,
    lyrics: vandalised,
    lyricsStoragePath: null,
    lyricsType: "line",
    lyricsProvider: "community",
    hasTranslation: false,
    hasRomaji: false,
    isrc: "USRC17607839",
    spotifyId: "7GhIk7Il098yCjg4BQjzvb",
    appleMusicId: null,
    deezerId: null,
    neteaseId: null,
    qqMusicId: null,
    youtubeId: null,
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    ...overrides,
  };
}

const revision = {
  id: REVISION_ID,
  trackId: TRACK_ID,
  changed: ["lyrics", "ids"],
  previous: {
    lyrics: original,
    lyricsType: "word",
    lyricsProvider: "netease-yrc",
    hasTranslation: true,
    hasRomaji: false,
    isVerified: false,
    // From before YouTube was supported: youtubeId must be left alone
    ids: {
      isrc: "USRC17607839",
      spotifyId: "4cOdK2wGLETKBW3PvgPWqT",
      appleMusicId: null,
      deezerId: null,
      neteaseId: null,
      qqMusicId: null,
    },
  },
};

const noStorage = { isConfigured: () => false, getLyrics: async () => null };

test("revert restores a vandalised, verified track and keeps what it replaced", async () => {
  const db = revertDb({ track: vandalisedTrack({ youtubeId: "dQw4w9WgXcQ" }), revision });
  const service = new TrackEditService(db, noStorage, {}, {});

  const saved = await service.revertToRevision(TRACK_ID, REVISION_ID);

  const inserted = db.log.find((e) => e.op === "insert" && e.table === trackRevisions);
  assert.deepEqual(inserted.values.previous.lyrics, vandalised);
  assert.equal(inserted.values.previous.isVerified, true);
  assert.deepEqual(inserted.values.changed, ["revert", "lyrics", "ids"]);
  assert.equal(inserted.values.editorHash, "admin");

  const update = db.log.find((e) => e.op === "update" && e.table === tracks);
  assert.deepEqual(update.values.lyrics, original);
  assert.equal(update.values.lyricsProvider, "netease-yrc");
  assert.equal(update.values.lyricsType, "word");
  assert.equal(update.values.hasTranslation, true);
  assert.equal(update.values.isVerified, false);
  assert.equal(update.values.spotifyId, "4cOdK2wGLETKBW3PvgPWqT");
  assert.equal("youtubeId" in update.values, false);
  assert.ok(update.values.artwork, "the old Spotify ID's Canvas is dropped");
  assert.equal(saved.isVerified, false);

  // The vandal's Spotify ID stops resolving to this track; the old one resolves again
  assert.ok(db.log.some((e) => e.op === "insert" && e.table === trackRejectedPlatformIds));
  assert.ok(db.log.some((e) => e.op === "insert" && e.table === trackPlatformIds));
});

test("revert stores the restored lyrics as their own object when storage is set up", async () => {
  const db = revertDb({ track: vandalisedTrack(), revision });
  const saves = [];
  const storage = {
    isConfigured: () => true,
    getLyrics: async () => null,
    saveLyrics: async (key, payload) => {
      saves.push({ key, payload });
      return `lyrics/${key}.json`;
    },
  };
  await new TrackEditService(db, storage, {}, {}).revertToRevision(TRACK_ID, REVISION_ID);
  // Named after the revision saved with it
  const saved = db.log.find((e) => e.op === "insert" && e.table === trackRevisions);
  assert.deepEqual(saves, [{ key: `${TRACK_ID}_revert_${saved.values.id}`, payload: original }]);
  const update = db.log.find((e) => e.op === "update");
  assert.equal(update.values.lyrics, null);
  assert.equal(
    update.values.lyricsStoragePath,
    `lyrics/${TRACK_ID}_revert_${saved.values.id}.json`,
  );
});

test("a revert racing another save is refused and leaves nothing behind", async () => {
  const db = revertDb({ track: vandalisedTrack(), revision });
  db.updateMatches = false;
  const deleted = [];
  const storage = {
    isConfigured: () => true,
    getLyrics: async () => null,
    saveLyrics: async (key) => `lyrics/${key}.json`,
    deleteLyrics: async (path) => deleted.push(path),
  };
  await assert.rejects(
    new TrackEditService(db, storage, {}, {}).revertToRevision(TRACK_ID, REVISION_ID),
    (err) => err.getStatus() === 409 && /changed while it was being reverted/.test(err.message),
  );
  assert.deepEqual(db.log, []);
  const undone = db.rolledBack.find((e) => e.table === trackRevisions);
  assert.ok(undone, "the new revision was part of the transaction");
  assert.deepEqual(deleted, [`lyrics/${TRACK_ID}_revert_${undone.values.id}.json`]);
});

test("revert refuses a revision of another track", async () => {
  const db = revertDb({ track: vandalisedTrack(), revision: undefined });
  await assert.rejects(
    new TrackEditService(db, noStorage, {}, {}).revertToRevision(TRACK_ID, REVISION_ID),
    (err) => err.getStatus() === 404,
  );
  assert.equal(db.log.length, 0);
});
