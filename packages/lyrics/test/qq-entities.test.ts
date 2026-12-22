import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { LyricsEngine } from "../src/engine.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

it("stores QQ Music's timed lyrics without HTML entities", async () => {
  const lines = ["Don&apos;t let it go", "Rock &amp; roll &#39;til dawn", "She said &quot;stay&quot;", "And I stayed", "Until the end"];
  const lyric = lines.map((line, i) => `[00:${10 + i * 10}.00]${line}`).join("\n");
  // QQ's full LRC is the only thing any provider answers
  globalThis.fetch = (async (input: string | URL | Request) =>
    String(input instanceof Request ? input.url : input).includes("fcg_query_lyric_new")
      ? new Response(JSON.stringify({ lyric }))
      : new Response("", { status: 404 })) as typeof fetch;

  const found = await new LyricsEngine().resolveLyrics({
    title: "A Song",
    artist: "A Singer",
    qqMusicId: "0039MnYb0qxYhV",
  });

  assert.equal(found?.source, "qq-full-lrc");
  assert.deepEqual(
    (found!.lyrics as unknown[][]).map((line) => String((line[0] as unknown[])[3]).trim()),
    ["Don't let it go", "Rock & roll 'til dawn", 'She said "stay"', "And I stayed", "Until the end"],
  );
});
