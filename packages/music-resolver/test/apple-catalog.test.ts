import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { AppleMusicAdapter } from "../src/adapters/apple-music.js";
import {
  APPLE_CATALOG_ISRC_BATCH,
  fetchAppleSongsByIsrc,
} from "../src/utils/apple-catalog.js";
import { globalProviderLimiter } from "../src/utils/provider-limiter.js";
import type { TrackMetadata } from "../src/types.js";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  globalProviderLimiter.resetAll();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const catalogSong = (id: string, name: string, isrc: string, extra: object = {}) => ({
  id,
  type: "songs",
  attributes: {
    name,
    artistName: "Orelsan",
    albumName: "Le chant des sirènes",
    durationInMillis: 200_000,
    isrc,
    url: `https://music.apple.com/us/album/x/1?i=${id}`,
    artwork: { url: "https://is1-ssl.mzstatic.com/a/{w}x{h}{c}.{f}" },
    ...extra,
  },
});

// Records every request; catalog and iTunes answers come from the handlers
function mockApple(handlers: {
  catalog?: (url: string, auth: string | null) => Response;
  itunes?: (url: string) => Response;
}) {
  const calls: Array<{ url: string; auth: string | null }> = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url, auth });
    if (url.includes("amp-api.music.apple.com") && handlers.catalog) {
      return handlers.catalog(url, auth);
    }
    if (url.includes("itunes.apple.com") && handlers.itunes) {
      return handlers.itunes(url);
    }
    return new Response("not mocked", { status: 500 });
  }) as typeof fetch;
  return calls;
}

const target: TrackMetadata = {
  id: "t",
  type: "song",
  title: "Pour Le Pire",
  artist: "Orelsan",
  durationMs: 200_000,
  isrc: "FR6F30900140",
};

const token = async () => "dev-token";

describe("AppleMusicAdapter ISRC lookup", () => {
  it("links through the catalog by ISRC without a keyword search", async () => {
    const calls = mockApple({
      catalog: () => json({ data: [catalogSong("111", "Pour Le Pire", "FR6F30900140")] }),
    });
    const adapter = new AppleMusicAdapter({ getToken: token });

    const link = await adapter.search("Orelsan Pour Le Pire", target);

    assert.equal(link?.id, "111");
    assert.equal(link?.matchReason, "isrc");
    assert.equal(link?.isVerified, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /\/v1\/catalog\/us\/songs\?filter\[isrc\]=FR6F30900140&include=artists$/);
    assert.equal(calls[0]!.auth, "Bearer dev-token");
  });

  it("picks the release whose title matches when an ISRC has several", async () => {
    mockApple({
      catalog: () =>
        json({
          data: [
            catalogSong("1", "Batom Na Camisa (Na Praia)", "BRUM71700826"),
            catalogSong("2", "Batom Na Camisa (Ao Vivo)", "BRUM71700826"),
          ],
        }),
    });
    const adapter = new AppleMusicAdapter({ getToken: token });

    const link = await adapter.search("q", {
      ...target,
      title: "Batom Na Camisa (Ao Vivo)",
      artist: "Matheus & Kauan",
      isrc: "BRUM71700826",
    });

    assert.equal(link?.id, "2");
  });

  it("leaves out a song that reuses the ISRC for another version", async () => {
    const calls = mockApple({
      catalog: () =>
        json({
          data: [
            catalogSong("1", "Pour Le Pire (Live)", "FR6F30900140"),
            catalogSong("2", "Pour Le Pire", "FR6F30900140", { durationInMillis: 260_000 }),
          ],
        }),
      itunes: () => json({ resultCount: 0, results: [] }),
    });
    const adapter = new AppleMusicAdapter({ getToken: token });

    assert.equal(await adapter.search("Orelsan Pour Le Pire", target), null);
    assert.ok(calls.some((c) => c.url.includes("itunes.apple.com")));
  });

  it("falls back to the keyword search, never sending the ISRC to iTunes", async () => {
    const calls = mockApple({
      catalog: () => json({ data: [] }),
      itunes: () =>
        json({
          resultCount: 1,
          results: [
            {
              trackId: 222,
              trackName: "Pour Le Pire",
              artistName: "Orelsan",
              trackTimeMillis: 200_000,
              trackViewUrl: "https://music.apple.com/us/album/x/1?i=222",
            },
          ],
        }),
    });
    const adapter = new AppleMusicAdapter({ getToken: token });

    const link = await adapter.search("Orelsan Pour Le Pire", target);

    assert.equal(link?.id, "222");
    const itunes = calls.filter((c) => c.url.includes("itunes.apple.com"));
    assert.equal(itunes.length, 1);
    assert.ok(!itunes[0]!.url.includes("FR6F30900140"));
  });

  it("still searches by keywords when the catalog fails", async () => {
    mockApple({
      catalog: () => new Response("nope", { status: 403 }),
      itunes: () => json({ resultCount: 0, results: [] }),
    });
    const adapter = new AppleMusicAdapter({ getToken: token });

    assert.equal(await adapter.search("Orelsan Pour Le Pire", target), null);
  });

  it("skips the catalog without a token", async () => {
    const calls = mockApple({
      itunes: () => json({ resultCount: 0, results: [] }),
    });
    const adapter = new AppleMusicAdapter();

    await adapter.search("Orelsan Pour Le Pire", target);

    assert.ok(calls.every((c) => !c.url.includes("amp-api")));
  });

  it("puts ISRC matches first among candidates", async () => {
    mockApple({
      catalog: () => json({ data: [catalogSong("111", "Pour Le Pire", "FR6F30900140")] }),
      itunes: () => json({ resultCount: 0, results: [] }),
    });
    const adapter = new AppleMusicAdapter({ getToken: token });

    const candidates = await adapter.searchCandidates("q", target);

    assert.equal(candidates[0]?.id, "111");
    assert.equal(candidates[0]?.isrc, "FR6F30900140");
  });
});

describe("fetchAppleSongsByIsrc", () => {
  it("groups songs by ISRC and drops ones that weren't asked for", async () => {
    const calls = mockApple({
      catalog: () =>
        json({
          data: [
            catalogSong("1", "A", "USAAA2500001"),
            catalogSong("2", "A (Deluxe)", "USAAA2500001"),
            catalogSong("3", "B", "USAAA2500002"),
            catalogSong("4", "Stray", "USZZZ2500009"),
          ],
        }),
    });

    const found = await fetchAppleSongsByIsrc(
      ["usaaa2500001", "USAAA2500002", "USAAA2500003", "not-an-isrc"],
      { getToken: token, country: "fr" },
    );

    assert.deepEqual(
      found.get("USAAA2500001")?.map((s) => s.id),
      ["1", "2"],
    );
    assert.equal(found.get("USAAA2500002")?.[0]?.artworkUrl, "https://is1-ssl.mzstatic.com/a/400x400bb.jpg");
    assert.equal(found.has("USAAA2500003"), false);
    assert.equal(found.has("USZZZ2500009"), false);
    assert.match(
      calls[0]!.url,
      /\/catalog\/fr\/songs\?filter\[isrc\]=USAAA2500001,USAAA2500002,USAAA2500003&include=artists$/,
    );
  });

  it("refreshes an expired developer token once", async () => {
    const forced: boolean[] = [];
    const calls = mockApple({
      catalog: (_url, auth) =>
        auth === "Bearer fresh"
          ? json({ data: [catalogSong("1", "A", "USAAA2500001")] })
          : new Response("expired", { status: 401 }),
    });

    const found = await fetchAppleSongsByIsrc(["USAAA2500001"], {
      getToken: async (_options, forceRefresh) => {
        forced.push(Boolean(forceRefresh));
        return forceRefresh ? "fresh" : "stale";
      },
    });

    assert.deepEqual(forced, [false, true]);
    assert.equal(calls.length, 2);
    assert.equal(found.get("USAAA2500001")?.[0]?.id, "1");
  });

  it("throws when Apple can't be asked, so callers don't read it as 'not found'", async () => {
    mockApple({ catalog: () => new Response("down", { status: 503 }) });
    await assert.rejects(
      fetchAppleSongsByIsrc(["USAAA2500001"], { getToken: token, retries: 0 }),
    );
  });

  it(`refuses more than ${APPLE_CATALOG_ISRC_BATCH} ISRCs`, async () => {
    const isrcs = Array.from({ length: 26 }, (_, i) => `USAAA25${String(i).padStart(5, "0")}`);
    await assert.rejects(fetchAppleSongsByIsrc(isrcs, { getToken: token }), /At most 25/);
  });
});
