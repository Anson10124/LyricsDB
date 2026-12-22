import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { MusicResolver } from "../src/resolver.js";
import type { MusicAdapter } from "../src/types.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const DEEZER_ID = 3135556;

// The platforms searched for a Deezer song when these are asked for
async function searched(targetPlatforms?: string[]): Promise<string[]> {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return url.hostname === "api.deezer.com"
      ? new Response(
          JSON.stringify({
            id: DEEZER_ID,
            title: "One More Time",
            duration: 320,
            artist: { id: 27, name: "Daft Punk" },
          }),
          { headers: { "content-type": "application/json" } },
        )
      : new Response("", { status: 404 });
  }) as typeof fetch;
  const resolver = new MusicResolver();
  const asked: string[] = [];
  for (const id of ["spotify", "appleMusic", "deezer", "netease", "qqMusic", "youtube"]) {
    const adapter = resolver.getAdapter(id) as MusicAdapter;
    adapter.search = async () => {
      asked.push(id);
      return null;
    };
  }
  await resolver.resolve(`https://www.deezer.com/track/${DEEZER_ID}`, targetPlatforms);
  return [...new Set(asked)].sort();
}

it("searches the platforms asked for, by the API's names for them", async () => {
  assert.deepEqual(await searched(["apple", "qq", "spotify"]), ["appleMusic", "qqMusic", "spotify"]);
  assert.deepEqual(await searched(["appleMusic", "qqMusic"]), ["appleMusic", "qqMusic"]);
  assert.deepEqual(await searched(["itunes", "QQMusic"]), await searched(["apple", "qq"]));
});

it("searches all of them by default and none for an empty list", async () => {
  assert.deepEqual(await searched(), ["appleMusic", "netease", "qqMusic", "spotify", "youtube"]);
  assert.deepEqual(await searched([]), []);
});
