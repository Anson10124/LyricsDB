import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchDeezerLyrics } from "../src/fetchers/deezer.js";
import { fetchMusixmatchLyrics } from "../src/fetchers/musixmatch.js";
import type { LyricsTokenGetter } from "../src/tokens.js";

// Tokens come only from the getter the app passes in; the fetchers never reach
// for a database or a token endpoint of their own

test("Deezer and Musixmatch aren't asked without a way to get a token", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("no request expected");
  });
  assert.equal(await fetchDeezerLyrics("3135556"), null);
  assert.equal(await fetchMusixmatchLyrics({ title: "Example", artist: "Artist" }), null);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("a refused Deezer token is replaced once through the getter", async (t) => {
  const asked: Array<boolean | undefined> = [];
  const getToken: LyricsTokenGetter = async (_options, forceRefresh) => {
    asked.push(forceRefresh);
    return forceRefresh ? "fresh" : "stale";
  };
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const auth = new Headers(init.headers).get("Authorization") ?? "";
    sent.push(auth);
    if (auth === "Bearer stale") return new Response("", { status: 401 });
    return Response.json({
      data: { track: { id: "3135556", lyrics: { id: "1", text: "Hello" } } },
    });
  });

  const lyrics = await fetchDeezerLyrics("3135556", { getToken });

  assert.equal(lyrics?.text, "Hello");
  assert.deepEqual(asked, [undefined, true]);
  assert.deepEqual(sent, ["Bearer stale", "Bearer fresh"]);
});
