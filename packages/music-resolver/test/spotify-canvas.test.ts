import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import {
  SpotifyCanvasError,
  canvasTypeFromUrl,
  decodeCanvasResponse,
  encodeCanvasRequest,
  fetchCanvasViaPathfinder,
  fetchCanvasesBatch,
} from "../src/utils/spotify-canvas.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ID_A = "3OHfY25tqY28d16oZczHc8";
const ID_B = "0VjIjW4GlUZAMYd2vXMi3b";
const URL_A =
  "https://canvaz.scdn.co/upload/licensor/5bSw7fRotCnRCcO9br14W5/video/60e9129aa6d14c5ea2ccb3626a692bb1.cnvs.mp4";

// Builds a CanvasResponse the way Spotify sends it, with extra fields mixed in
function field(num: number, value: Uint8Array | string): number[] {
  const bytes =
    typeof value === "string" ? new TextEncoder().encode(value) : value;
  const out = [(num << 3) | 2];
  let len = bytes.length;
  while (len > 0x7f) {
    out.push((len & 0x7f) | 0x80);
    len >>>= 7;
  }
  out.push(len, ...bytes);
  return out;
}

function canvasResponse(
  entries: Array<{ trackUri: string; url: string }>,
): Uint8Array {
  const out: number[] = [];
  for (const e of entries) {
    const canvas = [
      ...field(1, "canvas-id"),
      ...field(2, e.url),
      ...[0x18, 0x01], // field 3 varint, unknown to us
      ...field(5, e.trackUri),
      ...field(6, Uint8Array.from(field(2, "Artist"))),
      ...field(11, "spotify:canvas:abc"),
    ];
    out.push(...field(1, Uint8Array.from(canvas)));
  }
  return Uint8Array.from(out);
}

describe("Spotify Canvas protobuf", () => {
  it("encodes one Track message per URI", () => {
    const bytes = encodeCanvasRequest([`spotify:track:${ID_A}`]);
    // tracks=1 (len 38) { track_uri=1 (len 36) "spotify:track:..." }
    assert.deepEqual([...bytes.slice(0, 4)], [0x0a, 38, 0x0a, 36]);
    assert.equal(
      new TextDecoder().decode(bytes.slice(4)),
      `spotify:track:${ID_A}`,
    );
  });

  it("decodes canvases and skips fields it doesn't know", () => {
    const decoded = decodeCanvasResponse(
      canvasResponse([{ trackUri: `spotify:track:${ID_A}`, url: URL_A }]),
    );
    assert.deepEqual(decoded, [
      {
        trackUri: `spotify:track:${ID_A}`,
        url: URL_A,
        canvasUri: "spotify:canvas:abc",
      },
    ]);
  });

  it("tells still-image canvases from videos", () => {
    assert.equal(canvasTypeFromUrl(URL_A), "video");
    assert.equal(canvasTypeFromUrl("https://canvaz.scdn.co/x/y.cnvs.jpg"), "image");
  });
});

describe("fetchCanvasesBatch", () => {
  it("returns only tracks that have a Canvas", async () => {
    let sentBody: Uint8Array | undefined;
    globalThis.fetch = mock.fn(async (_url: unknown, init?: RequestInit) => {
      sentBody = new Uint8Array(init!.body as Buffer);
      return new Response(
        Buffer.from(
          canvasResponse([{ trackUri: `spotify:track:${ID_A}`, url: URL_A }]),
        ),
      );
    }) as typeof fetch;

    const found = await fetchCanvasesBatch("token", [ID_A, ID_B, "not-an-id"]);
    assert.equal(found.size, 1);
    assert.equal(found.get(ID_A)?.url, URL_A);
    assert.equal(found.has(ID_B), false);
    // The invalid ID isn't sent
    assert.equal(decodeCanvasResponse(sentBody!).length, 0);
    assert.equal(sentBody!.length, 2 * 40);
  });

  it("throws an auth error on 401", async () => {
    globalThis.fetch = mock.fn(
      async () => new Response("", { status: 401 }),
    ) as typeof fetch;
    await assert.rejects(
      fetchCanvasesBatch("token", [ID_A]),
      (err: unknown) => err instanceof SpotifyCanvasError && err.isAuthError,
    );
  });

  it("passes Retry-After through on 429", async () => {
    globalThis.fetch = mock.fn(
      async () =>
        new Response("", { status: 429, headers: { "retry-after": "30" } }),
    ) as typeof fetch;
    await assert.rejects(
      fetchCanvasesBatch("token", [ID_A]),
      (err: unknown) =>
        err instanceof SpotifyCanvasError && err.retryAfterMs === 30_000,
    );
  });
});

describe("fetchCanvasViaPathfinder", () => {
  it("reads trackUnion.canvas and treats null as no Canvas", async () => {
    globalThis.fetch = mock.fn(async () =>
      Response.json({ data: { trackUnion: { canvas: { url: URL_A } } } }),
    ) as typeof fetch;
    assert.equal((await fetchCanvasViaPathfinder("t", ID_A))?.url, URL_A);

    globalThis.fetch = mock.fn(async () =>
      Response.json({ data: { trackUnion: { canvas: null } } }),
    ) as typeof fetch;
    assert.equal(await fetchCanvasViaPathfinder("t", ID_B), null);
  });

  it("throws on a GraphQL error, such as a stale hash", async () => {
    globalThis.fetch = mock.fn(async () =>
      Response.json({ errors: [{ message: "PersistedQueryNotFound" }] }),
    ) as typeof fetch;
    await assert.rejects(fetchCanvasViaPathfinder("t", ID_A), /PersistedQuery/);
  });
});
