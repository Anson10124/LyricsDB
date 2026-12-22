const assert = require("node:assert/strict");
const { after, test } = require("node:test");
const { currentAbortSignal, rejectOnAbort } = require("@repo/music-resolver");
const { createTracks } = require("./helpers/tracks.cjs");

// AbortSignal.timeout's timer doesn't keep the test process alive
const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const SPOTIFY_ID = "4cOdK2wGLETKBW3PvgPWqT";
const WITHOUT_LYRICS = {
  id: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  title: "Northern Lights",
  artists: ["Aurora Vale"],
  spotifyId: SPOTIFY_ID,
  lyrics: null,
  lyricsStoragePath: null,
  updatedAt: new Date(Date.now() - 2 * 3_600_000),
};

// Streams a song whose lyrics are searched again, with a resolver that only ends
// when the request does. Returns the tracks marked as searched.
async function searchedAfter({ timeoutMs, leave, fail }) {
  const touched = [];
  const s = createTracks(
    {},
    {
      resolveUrl: async () => {
        if (fail) throw new Error("Spotify is down");
        leave?.();
        return rejectOnAbort(currentAbortSignal());
      },
    },
    {},
    { consume() {}, tryConsume: () => true },
    {},
  );
  s.sync.syncTimeoutMs = timeoutMs;
  s.platformIds.findByPlatformId = async () => WITHOUT_LYRICS;
  s.sync.touchTrack = async (id) => void touched.push(id);
  const visitor = new AbortController();
  if (leave) leave = () => visitor.abort();
  await s.tracks.streamLyrics({ platform: "spotify", id: SPOTIFY_ID }, () => {}, "203.0.113.7", visitor.signal);
  // The lookup itself ends a moment after the stream does
  await new Promise((resolve) => setTimeout(resolve, 20));
  return touched;
}

test("a visitor who leaves doesn't put the song's next lyrics search off", async () => {
  assert.deepEqual(await searchedAfter({ timeoutMs: 10_000, leave: () => {} }), []);
});

test("a search that fails or takes too long does", async () => {
  assert.deepEqual(await searchedAfter({ timeoutMs: 10_000, fail: true }), [WITHOUT_LYRICS.id]);
  assert.deepEqual(await searchedAfter({ timeoutMs: 30 }), [WITHOUT_LYRICS.id]);
});
