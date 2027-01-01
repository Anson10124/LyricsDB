import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { HttpError } from "../src/utils/http.js";
import {
  ProviderProtectionManager,
  ProviderQueueFullError,
  ProviderQueueTimeoutError,
  ProviderRateLimitedError,
} from "../src/utils/provider-limiter.js";

// What keeps the accounts the server uses, and its address, from being blocked

// Cooldowns and queue waits last minutes
beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

const never = () => new Promise<never>(() => {});
const nothing = async () => {};
const tooMany = (retryAfter?: string) =>
  new HttpError("HTTP 429: Too Many Requests", 429, "Too Many Requests", "https://x", retryAfter);

describe("provider budgets", () => {
  // One subscriber's account, one Musixmatch token, and an endpoint that
  // refuses an address after a handful of requests
  for (const [provider, atOnce, perMinute] of [
    ["applemusiclyrics", 2, 30],
    ["musixmatch", 2, 30],
    ["shazam", 2, 10],
    ["genius", 1, 4],
  ] as const) {
    it(`${provider}: ${atOnce} requests at once, ${perMinute} a minute`, async () => {
      const busy = new ProviderProtectionManager();
      for (let i = 0; i < atOnce + 3; i++) busy.schedule(provider, never).catch(() => {});
      const metrics = busy.getLimiter(provider).getMetrics();
      assert.equal(metrics.activeCount, atOnce);
      assert.equal(metrics.queueLength, 3);

      const manager = new ProviderProtectionManager();
      for (let i = 0; i < perMinute; i++) await manager.schedule(provider, nothing);
      const task = mock.fn(nothing);
      const waiting = manager.schedule(provider, task);
      assert.equal(manager.getLimiter(provider).getMetrics().queueLength, 1);
      // Nobody waits a whole minute: the request gives up first
      mock.timers.tick(15_000);
      await assert.rejects(waiting, ProviderQueueTimeoutError);
      assert.equal(task.mock.callCount(), 0);

      mock.timers.tick(45_001);
      await manager.schedule(provider, task);
      assert.equal(task.mock.callCount(), 1);
    });
  }

  it("refuses more work once the queue is full", async () => {
    const manager = new ProviderProtectionManager();
    for (let i = 0; i < 2 + 10; i++) manager.schedule("shazam", never).catch(() => {});
    await assert.rejects(manager.schedule("shazam", never), ProviderQueueFullError);
  });

  it("a visitor's request goes before queued background work", async () => {
    const manager = new ProviderProtectionManager();
    const started: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const first = [1, 2].map(() => manager.schedule("shazam", () => held));
    const rest = [
      manager.schedule("shazam", async () => void started.push("background"), -1),
      manager.schedule("shazam", async () => void started.push("visitor")),
    ];
    release();
    await Promise.all([...first, ...rest]);
    assert.deepEqual(started, ["visitor", "background"]);
  });

  it("requests waiting when a cooldown starts are refused at once", async () => {
    const manager = new ProviderProtectionManager();
    for (let i = 0; i < 2; i++) manager.schedule("shazam", never).catch(() => {});
    const waiting = manager.schedule("shazam", nothing);
    manager.triggerCooldown("shazam", 60, "test");
    await assert.rejects(waiting, ProviderRateLimitedError);
  });

  it("waits as long as a 429 asks, up to the provider's maximum", () => {
    for (const [retryAfter, seconds] of [["300", 300], ["86400", 600], ["1", 60]] as const) {
      const manager = new ProviderProtectionManager();
      manager.recordFailure("deezer", tooMany(retryAfter));
      const left = manager.getLimiter("deezer").getMetrics().remainingCooldownSeconds!;
      assert.equal(left, seconds, `Retry-After ${retryAfter}`);
    }
  });

  it("a captcha is a cooldown too", () => {
    const manager = new ProviderProtectionManager();
    manager.recordFailure("musixmatch", new Error("Musixmatch answered with a captcha"));
    assert.equal(manager.getState("musixmatch"), "COOLDOWN");
  });
});
