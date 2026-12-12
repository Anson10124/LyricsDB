const assert = require("node:assert/strict");
const { test } = require("node:test");
const { BadRequestException } = require("@nestjs/common");
const { createTracks } = require("./helpers/tracks.cjs");

const limiter = { consume: () => {}, tryConsume: () => true };

// What the resolver returns for ROSÉ's album "rosie" requested as a song
const album = {
  sourceUrl: "https://music.apple.com/song/1771105914",
  sourcePlatform: "appleMusic",
  sourceId: "1771105914",
  metadata: { id: "1771105914", title: "rosie", artist: "ROSÉ", type: "album" },
  query: "rosie ROSÉ",
  links: {
    appleMusic: { platform: "appleMusic", id: "1771105914", isVerified: true },
  },
};

// A resolver returning `resolved`, with every path that would save a track tripped
function service(resolved) {
  const s = createTracks({}, { resolveUrl: async () => resolved }, {}, limiter, {});
  const saved = [];
  s.platformIds.findByPlatformId = async () => null;
  s.platformIds.findExistingTrackByPlatformLinks = async () => {
    throw new Error("looked up a track for an album");
  };
  s.sync.safeSaveTrack = async (data) => {
    saved.push(data);
    return data;
  };
  return { s, saved };
}

test("an album ID requested for lyrics is refused and nothing is saved", async () => {
  const { s, saved } = service(album);
  const events = [];
  await s.tracks.streamLyrics(
    { platform: "apple", id: "1771105914" },
    (e) => events.push(e),
    "203.0.113.7",
  );
  const error = events.find((e) => e.stage === "error");
  assert.ok(error, "an error event is sent");
  assert.match(error.data.error, /is an album, not a song/);
  assert.equal(events.at(-1).stage, "error");
  assert.equal(saved.length, 0);
});

test("a background sync of an album link is refused before anything is saved", async () => {
  const { s, saved } = service(album);
  await assert.rejects(
    s.sync.executeSyncAndStore("https://open.spotify.com/album/7kFyd5oyJdVX2pIi6P4iHE"),
    (err) => err instanceof BadRequestException && /album/.test(err.message),
  );
  assert.equal(saved.length, 0);
});

test("an artist link gets its own wording", async () => {
  const { s } = service({ ...album, metadata: { ...album.metadata, type: "artist" } });
  await assert.rejects(
    s.sync.executeSyncAndStore("https://music.apple.com/artist/1"),
    /is an artist, not a song/,
  );
});
