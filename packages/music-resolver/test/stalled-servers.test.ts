import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { HttpClient } from "../src/utils/http.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

// An address instead of a name, so nothing is looked up
const SERVER = "https://93.184.216.34";

// Rejects when the request is given up on, like the real fetch
const givenUp = (signal?: AbortSignal | null) =>
  new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(signal.reason));
  });

describe("a server that stops answering", () => {
  it("is given up on in the middle of an answer", { timeout: 5_000 }, async () => {
    globalThis.fetch = (async (_url: string, init: RequestInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"title":'));
            givenUp(init.signal).catch((reason) => controller.error(reason));
          },
        }),
      )) as unknown as typeof fetch;
    await assert.rejects(
      HttpClient.get(`${SERVER}/song`, { timeout: 30, retries: 0, bypassLimiter: true }),
    );
  });

  it("is given up on when a short link leads there", { timeout: 5_000 }, async () => {
    globalThis.fetch = ((_url: string, init: RequestInit) =>
      givenUp(init.signal)) as unknown as typeof fetch;
    const link = `${SERVER}/short`;
    assert.equal(await HttpClient.resolveRedirect(link, 5, 30), link);
  });
});
