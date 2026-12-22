import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { MusicResolver } from "../src/resolver.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const APPLE_ID = 1467239563;
const LENGTH_S = 214;

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });

// One song: Apple Music credits it in one text, Deezer artist by artist
async function artistsOf(appleCredit: string, deezerNames: string[]) {
  const credits = deezerNames.map((name, i) => ({ id: i + 1, name, role: "Main" }));
  const deezerTrack = {
    id: 3135556,
    title: "September",
    duration: LENGTH_S,
    artist: credits[0],
    contributors: credits,
  };
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "itunes.apple.com" && url.pathname === "/lookup") {
      return json({
        resultCount: 1,
        results: [
          {
            wrapperType: "track",
            kind: "song",
            artistName: appleCredit,
            artistId: 1,
            trackName: "September",
            trackId: APPLE_ID,
            trackTimeMillis: LENGTH_S * 1000,
          },
        ],
      });
    }
    if (url.hostname === "api.deezer.com") {
      return json(
        url.pathname.startsWith("/search") ? { data: [deezerTrack] } : deezerTrack,
      );
    }
    return new Response("", { status: 404 });
  }) as typeof fetch;

  const { metadata, links } = await new MusicResolver().resolve(
    `https://music.apple.com/us/song/september/${APPLE_ID}`,
    ["deezer"],
  );
  assert.equal(links.deezer?.isVerified, true, "Deezer has the same song");
  return metadata.artists;
}

describe("band names with a comma or an ampersand", () => {
  it("stay whole when another platform has the credit as one artist", async () => {
    for (const band of ["Earth, Wind & Fire", "Tyler, The Creator", "AC/DC"]) {
      assert.deepEqual(await artistsOf(band, [band]), [band]);
    }
  });

  it("are told apart from the other artists of the song", async () => {
    assert.deepEqual(
      await artistsOf("Tyler, The Creator & Kali Uchis", ["Tyler, The Creator", "Kali Uchis"]),
      ["Tyler, The Creator", "Kali Uchis"],
    );
  });

  it("leave a real list of artists split", async () => {
    assert.deepEqual(
      await artistsOf("Lady Gaga & Bruno Mars", ["Lady Gaga", "Bruno Mars"]),
      ["Lady Gaga", "Bruno Mars"],
    );
    // Deezer's search names the main artist only: not the whole credit
    assert.deepEqual(
      await artistsOf("Lady Gaga & Bruno Mars", ["Lady Gaga"]),
      ["Lady Gaga", "Bruno Mars"],
    );
  });
});
