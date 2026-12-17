import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { QQMusicAdapter, qqMusicSign } from "../src/adapters/qq-music.js";
import { globalProviderLimiter } from "../src/utils/provider-limiter.js";
import type { TrackMetadata } from "../src/types.js";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  globalProviderLimiter.resetAll();
});

const song: TrackMetadata = {
  id: "t",
  type: "song",
  title: "Running Up That Hill (A Deal With God)",
  artist: "Kate Bush",
  durationMs: 298_000,
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

interface Call {
  url: string;
  method: string;
  body?: string;
}

// Answers the signed search with `signed` and the legacy one with `legacy`
function mockQQ(signed: () => Response, legacy: () => Response) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    if (url.startsWith("https://u.y.qq.com/cgi-bin/musics.fcg")) return signed();
    if (url.startsWith("https://shc.y.qq.com/")) return legacy();
    return new Response("not mocked", { status: 404 });
  }) as typeof fetch;
  return calls;
}

const signedSongs = (list: unknown[]) =>
  json({ code: 0, req: { code: 0, data: { body: { song: { list } } } } });

const soundtrackCopy = {
  mid: "004NQoQa1L4lTL",
  name: "Running Up That Hill (A Deal with God)",
  interval: 298,
  singer: [{ name: "Kate Bush" }],
  album: { mid: "004QITpA0xagoc", name: "Stranger Things: Soundtrack from the Netflix Series, Season 4" },
  grp: [
    {
      mid: "002zCVo50fCwzV",
      name: "Running Up That Hill (A Deal With God)",
      interval: 298,
      singer: [{ name: "Kate Bush" }],
      album: { mid: "003fVIiy0OOSmP", name: "Hounds Of Love" },
    },
  ],
};

describe("qqMusicSign", () => {
  it("signs a body the way y.qq.com does", () => {
    // Pinned from the version QQ accepted on 2026-12-17, so an accidental
    // change to the algorithm shows up here
    assert.equal(
      qqMusicSign('{"comm":{"ct":11}}'),
      "zzc59fd0a5v8pablerq2e9axkocuvf4gymq5s0e895b63",
    );
  });
});

describe("QQMusicAdapter", () => {
  it("searches the signed endpoint and keeps the versions nested in grp", async () => {
    const calls = mockQQ(
      () => signedSongs([soundtrackCopy]),
      () => new Response("", { status: 500 }),
    );
    const candidates = await new QQMusicAdapter().searchCandidates(
      "Running Up That Hill Kate Bush",
      song,
    );

    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(call!.method, "POST");
    assert.equal(new URL(call!.url).searchParams.get("sign"), qqMusicSign(call!.body!));
    assert.equal(JSON.parse(call!.body!).req.param.search_type, 0);

    assert.deepEqual(
      candidates.map((c) => [c.id, c.album]),
      [
        ["004NQoQa1L4lTL", "Stranger Things: Soundtrack from the Netflix Series, Season 4"],
        ["002zCVo50fCwzV", "Hounds Of Love"],
      ],
    );
    assert.equal(candidates[1]!.url, "https://y.qq.com/n/ryqq/songDetail/002zCVo50fCwzV");
    assert.equal(
      candidates[1]!.artworkUrl,
      "https://y.gtimg.cn/music/photo_new/T002R300x300M000003fVIiy0OOSmP.jpg",
    );
    assert.equal(candidates[1]!.durationMs, 298_000);
  });

  it("uses the signed search's own numbers for album and artist searches", async () => {
    const calls = mockQQ(
      () =>
        json({
          code: 0,
          req: {
            code: 0,
            data: {
              body: {
                album: {
                  list: [{ albumID: 1, albumMID: "003fVIiy0OOSmP", albumName: "Hounds Of Love", singerName: "Kate Bush" }],
                },
                singer: {
                  list: [{ singerID: 8577, singerMID: "002Tzwog0VLd0n", singerName: "Kate Bush" }],
                },
              },
            },
          },
        }),
      () => new Response("", { status: 500 }),
    );
    const adapter = new QQMusicAdapter();
    const albums = await adapter.searchCandidates("Hounds of Love", { ...song, type: "album" });
    const singers = await adapter.searchCandidates("Kate Bush", { ...song, type: "artist" });

    assert.deepEqual(
      calls.map((c) => JSON.parse(c.body!).req.param.search_type),
      [2, 1],
    );
    assert.equal(albums[0]!.url, "https://y.qq.com/n/ryqq/albumDetail/003fVIiy0OOSmP");
    assert.equal(singers[0]!.url, "https://y.qq.com/n/ryqq/singer/002Tzwog0VLd0n");
  });

  it("falls back to the legacy search when the signed one is refused", async () => {
    const calls = mockQQ(
      () => json({ code: 0, req: { code: 2001, data: { body: { song: { list: [] } } } } }),
      () =>
        json({
          code: 0,
          data: {
            song: {
              list: [
                {
                  songid: 1,
                  songmid: "0021G1m43fx2nm",
                  songname: "Running Up That Hill (A Deal With God)",
                  albumname: "Hounds Of Love (2018 Remaster)",
                  albummid: "000abc",
                  interval: 300,
                  singer: [{ name: "Kate Bush" }],
                },
              ],
            },
          },
        }),
    );
    const candidates = await new QQMusicAdapter().searchCandidates("q", song);

    assert.equal(calls.length, 2);
    const legacy = new URL(calls[1]!.url);
    assert.equal(legacy.host, "shc.y.qq.com");
    assert.equal(legacy.searchParams.get("t"), "0");
    assert.equal(candidates[0]!.id, "0021G1m43fx2nm");
    assert.equal(candidates[0]!.album, "Hounds Of Love (2018 Remaster)");
  });

  it("tries each search once on a 500 and then fails, rather than retrying", async () => {
    const calls = mockQQ(
      () => new Response("", { status: 500 }),
      () => new Response("", { status: 500 }),
    );
    await assert.rejects(new QQMusicAdapter().search("q", song));
    assert.equal(calls.length, 2);
  });
});
