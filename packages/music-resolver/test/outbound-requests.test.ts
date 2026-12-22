import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { detectProviderFromUrl, HttpClient, HttpError } from "../src/utils/http.js";
import { globalProviderLimiter } from "../src/utils/provider-limiter.js";
import { isSafeUrl } from "../src/utils/ssrf-guard.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  globalProviderLimiter.resetAll();
});

// An address instead of a name, so nothing is looked up
const SERVER = "https://93.184.216.34";

function stubFetch(answer: (url: string, init: RequestInit) => Promise<Response> | Response) {
  const fetchMock = mock.fn(async (url: string, init: RequestInit) => answer(url, init));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("requests to other services", () => {
  it("count against the budget of the provider they go to", () => {
    for (const [url, provider] of [
      ["https://open.spotify.com/track/1", "spotify"],
      ["https://api.deezer.com/track/1", "deezer"],
      ["https://itunes.apple.com/lookup?id=1", "applemusic"],
      ["https://amp-api.music.apple.com/v1/catalog", "applemusic"],
      ["https://music.163.com/api/song", "netease"],
      ["https://u.y.qq.com/cgi-bin/musics.fcg", "qqmusic"],
      ["https://amp.shazam.com/discovery/v5", "shazam"],
      ["https://apic-desktop.musixmatch.com/ws/1.1/", "musixmatch"],
      ["https://lrclib.net/api/get", "lrclib"],
    ] as const) {
      assert.equal(
        globalProviderLimiter.getLimiter(detectProviderFromUrl(url) ?? "none").provider,
        provider,
        url,
      );
    }
  });

  it("a 429 is asked once, and its Retry-After decides the cooldown", async () => {
    const fetchMock = stubFetch(
      () => new Response("", { status: 429, headers: { "Retry-After": "300" } }),
    );
    await assert.rejects(
      HttpClient.get(`${SERVER}/track/1`, { provider: "deezer" }),
      (err: unknown) => err instanceof HttpError && err.status === 429,
    );
    assert.equal(fetchMock.mock.callCount(), 1);
    const left = globalProviderLimiter.getLimiter("deezer").getMetrics().remainingCooldownSeconds!;
    assert.ok(left > 290 && left <= 300, `${left}s`);
  });

  it("a server that never answers is given up on", { timeout: 5_000 }, async () => {
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    );
    await assert.rejects(HttpClient.get(`${SERVER}/slow`, { timeout: 20, retries: 0 }));
  });

  it("a short link is followed to its song, but not to a private address", async () => {
    stubFetch((url) =>
      url === `${SERVER}/short`
        ? new Response(null, { status: 302, headers: { Location: `${SERVER}/song` } })
        : new Response(null, { status: 200 }),
    );
    assert.equal(await HttpClient.resolveRedirect(`${SERVER}/short`), `${SERVER}/song`);

    stubFetch(() => new Response(null, { status: 302, headers: { Location: "http://10.0.0.8/" } }));
    assert.equal(await HttpClient.resolveRedirect(`${SERVER}/short`, 1), `${SERVER}/short`);
  });

  it("only go to public web addresses", () => {
    for (const url of ["https://example.com/", "http://172.32.0.1/", "https://example.com:443/"]) {
      assert.equal(isSafeUrl(url), true, url);
    }
    for (const url of [
      "ftp://example.com/",
      "https://example.com:5432/",
      "http://localhost/",
      "http://api.localhost/",
      "http://nas.local/",
      "http://metadata.google.internal/",
      "http://0.0.0.0/",
      "http://172.16.0.1/",
      "http://172.31.255.255/",
      "http://100.64.0.1/",
      "http://2130706433/",
      "http://[fe80::1]/",
      "http://[fd00::1]/",
      "not a url",
    ]) {
      assert.equal(isSafeUrl(url), false, url);
    }
  });
});
