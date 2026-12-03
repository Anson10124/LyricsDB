import assert from "node:assert/strict";
import { describe, it } from "node:test";
import process from "node:process";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  CANVAS_FOUND_MAX_AGE_MS,
  CANVAS_NONE_MAX_AGE_MS,
  canvasFromArtwork,
  getSpotifyCanvas,
  isCanvasFresh,
  saveSpotifyCanvases,
  toStoredCanvas,
} from "../dist/spotify-canvas.js";

const VIDEO_URL = "https://canvaz.scdn.co/upload/licensor/x/video/y.cnvs.mp4";
const ago = (ms) => new Date(Date.now() - ms).toISOString();

// Captures the statements saveSpotifyCanvases sends, rendered to SQL
function fakeDb() {
  const queries = [];
  return {
    queries,
    execute: async (statement) => {
      queries.push(new PgDialect().sqlToQuery(statement));
      return [];
    },
  };
}

describe("Canvas stored in tracks.artwork", () => {
  it("stores a found Canvas and a 'checked, none' result with the check time", () => {
    const at = new Date("2026-12-03T22:00:00.000Z");
    assert.deepEqual(toStoredCanvas({ url: VIDEO_URL, type: "video" }, at), {
      url: VIDEO_URL,
      type: "video",
      checkedAt: "2026-12-03T22:00:00.000Z",
    });
    assert.deepEqual(toStoredCanvas(null, at), {
      url: null,
      checkedAt: "2026-12-03T22:00:00.000Z",
    });
  });

  it("re-checks found Canvases after 30 days and 'none' after 14", () => {
    const day = 24 * 60 * 60 * 1000;
    assert.equal(CANVAS_FOUND_MAX_AGE_MS, 30 * day);
    assert.equal(CANVAS_NONE_MAX_AGE_MS, 14 * day);
    assert.equal(isCanvasFresh({ url: VIDEO_URL, checkedAt: ago(20 * day) }), true);
    assert.equal(isCanvasFresh({ url: VIDEO_URL, checkedAt: ago(31 * day) }), false);
    assert.equal(isCanvasFresh({ url: null, checkedAt: ago(10 * day) }), true);
    assert.equal(isCanvasFresh({ url: null, checkedAt: ago(15 * day) }), false);
    assert.equal(isCanvasFresh(undefined), false);
    assert.equal(isCanvasFresh({ url: null, checkedAt: "not a date" }), false);
  });

  it("reads the Canvas out of artwork, defaulting the type to video", () => {
    assert.deepEqual(
      canvasFromArtwork({ url: "cover.jpg", canvas: { url: VIDEO_URL, checkedAt: ago(0) } }),
      { url: VIDEO_URL, type: "video" },
    );
    assert.equal(canvasFromArtwork({ canvas: { url: null, checkedAt: ago(0) } }), null);
    assert.equal(canvasFromArtwork(null), null);
  });

  it("saves only the canvas key, by Spotify ID, in one statement, without touching updated_at", async () => {
    const db = fakeDb();
    await saveSpotifyCanvases(
      new Map([
        ["3OHfY25tqY28d16oZczHc8", { url: VIDEO_URL, type: "video" }],
        ["0VjIjW4GlUZAMYd2vXMi3b", null],
      ]),
      db,
    );
    assert.equal(db.queries.length, 1);
    const [{ sql, params }] = db.queries;
    assert.match(sql, /UPDATE tracks/);
    assert.match(sql, /jsonb_set\(COALESCE\(t\.artwork, '\{\}'::jsonb\), '\{canvas\}', v\.canvas\)/);
    assert.match(sql, /WHERE t\.spotify_id = v\.spotify_id/);
    assert.doesNotMatch(sql, /updated_at/);
    assert.equal(params[0], "3OHfY25tqY28d16oZczHc8");
    assert.equal(JSON.parse(params[1]).url, VIDEO_URL);
    assert.equal(params[2], "0VjIjW4GlUZAMYd2vXMi3b");
    assert.equal(JSON.parse(params[3]).url, null);

    const empty = fakeDb();
    await saveSpotifyCanvases(new Map(), empty);
    assert.equal(empty.queries.length, 0);
  });

  it("returns a fresh stored Canvas without asking Spotify or the database", async () => {
    const db = fakeDb();
    const canvas = await getSpotifyCanvas(
      {
        spotifyId: "3OHfY25tqY28d16oZczHc8",
        artwork: { canvas: { url: VIDEO_URL, type: "video", checkedAt: ago(0) } },
      },
      { db },
    );
    assert.deepEqual(canvas, { url: VIDEO_URL, type: "video" });
    assert.equal(db.queries.length, 0);
  });

  it("returns what is stored when SPOTIFY_SP_DC isn't set", async () => {
    const saved = process.env.SPOTIFY_SP_DC;
    delete process.env.SPOTIFY_SP_DC;
    try {
      const db = fakeDb();
      const stale = { url: VIDEO_URL, type: "video", checkedAt: ago(40 * 24 * 60 * 60 * 1000) };
      assert.deepEqual(
        await getSpotifyCanvas({ spotifyId: "3OHfY25tqY28d16oZczHc8", artwork: { canvas: stale } }, { db }),
        { url: VIDEO_URL, type: "video" },
      );
      assert.equal(await getSpotifyCanvas({ spotifyId: "3OHfY25tqY28d16oZczHc8" }, { db }), null);
      assert.equal(db.queries.length, 0);
    } finally {
      if (saved !== undefined) process.env.SPOTIFY_SP_DC = saved;
    }
  });
});

// Last in the file: the pause is process-wide and stays on
describe("Canvas lookups after Spotify refuses one", () => {
  it("drops queued and later lookups, returning what is stored", async (t) => {
    const saved = process.env.SPOTIFY_SP_DC;
    process.env.SPOTIFY_SP_DC = "test-cookie";
    const fetchMock = t.mock.method(globalThis, "fetch", async () =>
      new globalThis.Response("", { status: 429, headers: { "retry-after": "600" } }),
    );
    t.mock.method(globalThis.console, "warn", () => {});
    // A stored, unexpired token, so no login request is made
    const row = { token: "test-token", expireAt: new Date(Date.now() + 3600_000) };
    const db = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => [row] }) }) }),
      execute: async () => [],
    };
    try {
      const ask = (spotifyId) => getSpotifyCanvas({ spotifyId }, { db });
      const results = await Promise.all([
        ask("3OHfY25tqY28d16oZczHc8"),
        ask("7qiZfU4dY1lWllzX7mPBI3"),
      ]);
      assert.deepEqual(results, [null, null]);
      assert.equal(await ask("0VjIjW4GlUZAMYd2vXMi3b"), null);
      assert.equal(fetchMock.mock.callCount(), 1);
    } finally {
      if (saved === undefined) delete process.env.SPOTIFY_SP_DC;
      else process.env.SPOTIFY_SP_DC = saved;
    }
  });
});
