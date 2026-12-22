import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { MusicResolver } from "../src/resolver.js";
import { derivePlatformAndIdFromUrl, isShortLink } from "../src/utils/platforms.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const SPOTIFY_ID = "35ovElsgyAtQwYPYnZJECg";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
const redirectTo = (location: string) =>
  new Response(null, { status: 307, headers: { location } });

// Answers by host + path; anything else is a 404
function stubFetch(answers: Record<string, () => Response>) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    return (
      answers[`${url.hostname}${url.pathname}`]?.() ??
      new Response("", { status: 404 })
    );
  }) as typeof fetch;
}

describe("short links", () => {
  it("stores the song's Spotify ID, not the short link's code", async () => {
    const entity = {
      type: "track",
      name: "Lift Me Up",
      artists: [{ name: "Rihanna" }],
      duration: 196520,
    };
    const data = { props: { pageProps: { state: { data: { entity } } } } };
    stubFetch({
      "spotify.link/AbCdEfGhIj": () =>
        redirectTo(`https://open.spotify.com/track/${SPOTIFY_ID}?si=x`),
      [`open.spotify.com/track/${SPOTIFY_ID}`]: () => new Response(""),
      [`open.spotify.com/embed/track/${SPOTIFY_ID}`]: () =>
        new Response(
          `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`,
        ),
    });

    const link = "https://spotify.link/AbCdEfGhIj";
    const result = await new MusicResolver().resolve(link, []);

    assert.equal(result.sourceUrl, link);
    assert.equal(result.sourceId, SPOTIFY_ID);
    assert.equal(result.links.spotify?.id, SPOTIFY_ID);
    assert.equal(result.metadata.title, "Lift Me Up");
  });

  it("stores the song's Deezer ID, not the short link's code", async () => {
    stubFetch({
      "link.deezer.com/s/30xYzAbC": () =>
        redirectTo("https://www.deezer.com/track/3135556?utm_source=x"),
      "www.deezer.com/track/3135556": () => new Response(""),
      "api.deezer.com/track/3135556": () =>
        json({
          id: 3135556,
          title: "Harder, Better, Faster, Stronger",
          artist: { id: 27, name: "Daft Punk" },
          duration: 226,
        }),
    });

    const result = await new MusicResolver().resolve(
      "https://link.deezer.com/s/30xYzAbC",
      [],
    );

    assert.equal(result.links.deezer?.id, "3135556");
  });

  it("refuses a short link that leads nowhere", async () => {
    stubFetch({});
    await assert.rejects(
      new MusicResolver().resolve("https://spotify.link/AbCdEfGhIj", []),
      /short link couldn't be opened/,
    );
  });

  it("never reads an ID from the short link itself", () => {
    for (const url of [
      "https://spotify.link/AbCdEfGhIj",
      "https://spotify.app.link/AbCdEfGhIj",
      "https://spoti.fi/3xAmPlE",
      "https://link.deezer.com/s/30xYzAbC",
      "https://163cn.tv/AbCdEf",
      "https://c6.y.qq.com/base/fcgi-bin/u?__=AbCdEf",
    ]) {
      assert.equal(isShortLink(url), true, url);
      assert.equal(derivePlatformAndIdFromUrl(url), null, url);
    }
    assert.equal(isShortLink(`https://open.spotify.com/track/${SPOTIFY_ID}`), false);
    assert.equal(isShortLink("https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV"), false);
  });
});
