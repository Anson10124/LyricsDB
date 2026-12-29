const assert = require("node:assert/strict");
const { beforeEach, mock, test } = require("node:test");
const { HttpException, HttpStatus } = require("@nestjs/common");
const { tracks } = require("@repo/database");
const { DeezerAdapter } = require("@repo/music-resolver");
const { createTracks } = require("../helpers/tracks.cjs");
const { connectTestDatabase, emptyTables, stubs } = require("./helpers/database.cjs");

// Lyrics lookups answered from the database, the way most requests are

const db = connectTestDatabase();
const { lyricsQuery } = createTracks(
  db,
  {},
  stubs.storageService,
  stubs.ipRateLimiter,
  stubs.activityService,
);

const SPOTIFY_ID = "A".repeat(22);
// Invented words
const lyrics = [[[1, 1000, 350, "Zorb "], [1, 1400, 350, "ul"]], [[1, 5000, 350, "Melo"]]];
const otherLyrics = [[[1, 2000, 350, "Quin "], [1, 2400, 350, "sala"]]];

async function storedTrack(values) {
  const [row] = await db
    .insert(tracks)
    .values({ artists: ["Aurora Vale"], durationMs: 200000, lyrics, lyricsType: "word", ...values })
    .returning();
  return row;
}

// A loose lookup asks Deezer when no stored song fits: it finds nothing here
mock.method(DeezerAdapter.prototype, "search", async () => null);
beforeEach(() => emptyTables(db));

test("the live stream answers a stored song at once, with its lyrics", async () => {
  const stored = await storedTrack({ title: "Northern Lights", spotifyId: SPOTIFY_ID });

  const events = [];
  await lyricsQuery.streamLyrics({ platform: "spotify", id: SPOTIFY_ID }, (event) =>
    events.push(event),
  );

  assert.deepEqual(events.map((event) => event.stage), ["init", "cache_hit", "done"]);
  const { data } = events.at(-1);
  assert.equal(data.track.id, stored.id);
  assert.equal(data.track.hasLyrics, true);
  assert.equal(data.format, "json");
  assert.deepEqual(data.lyrics, lyrics);
});

test("a lookup by title, artist and length finds the stored song", async () => {
  const stored = await storedTrack({ title: "Northern Lights" });
  const details = { title: "northern lights", artist: "Aurora Vale" };

  // The length may be in seconds or in milliseconds
  for (const duration of [200, 200_000]) {
    const found = await lyricsQuery.getLyricsByFuzzy({ ...details, duration });
    assert.equal(found.trackId, stored.id);
    assert.equal(found.cachedInDb, true);
    assert.deepEqual(found.result.content, lyrics);
  }
});

test("a lookup never answers with another song that shares the title", async () => {
  await storedTrack({ title: "Northern Lights" });

  await assert.rejects(
    lyricsQuery.getLyricsByFuzzy({ title: "Northern Lights", artist: "Low Tide", duration: 220 }),
    (err) => err.getStatus() === 404,
  );
});

test("the same live miss is looked up once, even for overlapping requests", async (t) => {
  let searches = 0;
  t.mock.method(DeezerAdapter.prototype, "search", async () => {
    searches += 1;
    await new Promise((resolve) => setTimeout(resolve, 40));
    return null;
  });
  const query = { title: "Glass Harbor", artist: "Nimbus" };

  const results = await Promise.allSettled([
    lyricsQuery.getLyricsByFuzzy(query),
    lyricsQuery.getLyricsByFuzzy(query),
    lyricsQuery.getLyricsByFuzzy(query),
  ]);

  assert.equal(searches, 1);
  assert.ok(results.every((result) => result.status === "rejected" && result.reason.getStatus() === 404));
});

test("a live miss is remembered, so the next identical lookup skips Deezer", async (t) => {
  let searches = 0;
  t.mock.method(DeezerAdapter.prototype, "search", async () => {
    searches += 1;
    return null;
  });
  const query = { title: "Paper Kites", artist: "Nimbus" };

  await assert.rejects(() => lyricsQuery.getLyricsByFuzzy(query), (err) => err.getStatus() === 404);
  await assert.rejects(() => lyricsQuery.getLyricsByFuzzy(query), (err) => err.getStatus() === 404);
  assert.equal(searches, 1);
});

test("when live lookups are spent, a close stored song is still returned", async (t) => {
  const stored = await storedTrack({ title: "Quiet Hours" });
  t.mock.method(stubs.ipRateLimiter, "tryConsume", () => false);
  t.mock.method(stubs.ipRateLimiter, "consume", (_ip, type) => {
    if (type === "uncached") {
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: "uncached" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  const found = await lyricsQuery.getLyricsByFuzzy({
    title: "Quiet Hours",
    artist: "Aurora Vale",
    duration: 245,
  });
  assert.equal(found.trackId, stored.id);
  assert.equal(found.cachedInDb, true);
});

test("when live lookups are spent and nothing stored is close, the lookup is refused", async (t) => {
  t.mock.method(stubs.ipRateLimiter, "tryConsume", () => false);
  t.mock.method(stubs.ipRateLimiter, "consume", (_ip, type) => {
    if (type === "uncached") {
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: "uncached" },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  });

  await assert.rejects(
    lyricsQuery.getLyricsByFuzzy({ title: "No Such Song Anywhere", artist: "Nobody" }),
    (err) => err.getStatus() === 429,
  );
});

test("a platform and ID name the song even when a search is sent along", async () => {
  const named = await storedTrack({ title: "Northern Lights", spotifyId: SPOTIFY_ID });
  const searched = await storedTrack({ title: "Quiet Room", lyrics: otherLyrics });

  const byId = await lyricsQuery.findLyrics({ q: "quiet room", platform: "spotify", id: SPOTIFY_ID });
  assert.equal(byId.trackId, named.id);
  assert.deepEqual(byId.content, lyrics);

  const bySearch = await lyricsQuery.findLyrics({ q: "quiet room" });
  assert.equal(bySearch.trackId, searched.id);
  assert.deepEqual(bySearch.content, otherLyrics);
});
