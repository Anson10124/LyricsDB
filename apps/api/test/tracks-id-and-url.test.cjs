const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createTracks } = require("./helpers/tracks.cjs");

const ASKED = "4cOdK2wGLETKBW3PvgPWqT";
const OTHER_URL = "https://www.deezer.com/track/7654321";

function setup() {
  const resolved = [];
  const s = createTracks(
    {},
    {
      resolveUrl: async (url) => {
        resolved.push(url);
        throw new Error("stop here");
      },
    },
    {},
    { consume() {}, tryConsume: () => true },
    {},
  );
  s.platformIds.findByPlatformId = async () => null;
  return { s, resolved };
}
const query = { platform: "spotify", id: ASKED, url: OTHER_URL };

test("an ID sent with another song's url is not answered with that song", async () => {
  const { s, resolved } = setup();
  // Someone asks for the ID alone while the mixed request is running, and shares
  // its result
  await Promise.allSettled([
    s.tracks.getOrSyncTrack(query),
    s.tracks.getOrSyncTrack({ platform: "spotify", id: ASKED }),
  ]);
  assert.deepEqual(resolved, [`https://open.spotify.com/track/${ASKED}`]);
});

test("nor is it in the stream", async () => {
  const { s, resolved } = setup();
  await s.tracks.streamLyrics(query, () => {});
  assert.deepEqual(resolved, [`https://open.spotify.com/track/${ASKED}`]);
});

test("an ISRC still comes with the url to resolve", async () => {
  const { s, resolved } = setup();
  await Promise.allSettled([
    s.tracks.getOrSyncTrack({ platform: "isrc", id: "GBARL0600786", url: OTHER_URL }),
  ]);
  assert.deepEqual(resolved, [OTHER_URL]);
});
