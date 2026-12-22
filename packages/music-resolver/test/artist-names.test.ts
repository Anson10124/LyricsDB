import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { MusicResolver } from "../src/resolver.js";
import { splitArtists } from "../src/utils/query.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const APPLE_ID = 1467239563;

// iTunes knows one song, by the given artist credit
function stubItunes(artistName: string) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname !== "itunes.apple.com" || url.pathname !== "/lookup") {
      return new Response("", { status: 404 });
    }
    return new Response(
      JSON.stringify({
        resultCount: 1,
        results: [
          {
            wrapperType: "track",
            kind: "song",
            artistName,
            artistId: 1,
            trackName: "Song",
            collectionName: "Album",
            trackId: APPLE_ID,
            trackTimeMillis: 180000,
          },
        ],
      }),
      { headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
}

describe("artist names from a credit given as one text", () => {
  it("keeps an Apple Music artist's own spelling", async () => {
    for (const name of [
      "Beyoncé",
      "아이유",
      "ずっと真夜中でいいのに。",
      "Sigur Rós",
      "Молчат Дома",
      "Guns N’ Roses",
    ]) {
      stubItunes(name);
      const { metadata } = await new MusicResolver().resolve(
        `https://music.apple.com/us/song/song/${APPLE_ID}`,
        [],
      );
      // Same characters, not just the same look: "é" as one code point
      assert.deepEqual(metadata.artists, [name]);
    }
  });

  it("still splits several artists", () => {
    const cases: Array<[string, string[]]> = [
      ["Lady Gaga & Bruno Mars", ["Lady Gaga", "Bruno Mars"]],
      ["Rosalía, Beyoncé", ["Rosalía", "Beyoncé"]],
      ["Beyoncé feat. JAŸ-Z", ["Beyoncé", "JAŸ-Z"]],
      ["KAROL G x Shakira", ["KAROL G", "Shakira"]],
      ["KAROL G X Shakira", ["KAROL G", "Shakira"]],
      ["周杰倫、蔡依林", ["周杰倫", "蔡依林"]],
      ["周杰倫，蔡依林", ["周杰倫", "蔡依林"]],
      ["周杰倫＆蔡依林", ["周杰倫", "蔡依林"]],
      ["  A  B ; C / D ", ["A B", "C", "D"]],
    ];
    for (const [credit, names] of cases) {
      assert.deepEqual(splitArtists(credit), names, credit);
    }
  });
});
