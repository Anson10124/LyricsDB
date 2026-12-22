const assert = require("node:assert/strict");
const { test } = require("node:test");
const { BadRequestException, GatewayTimeoutException, HttpException } = require("@nestjs/common");
const { encodeShazamSignature } = require("@repo/audio-fingerprint");
const { MatchService } = require("../dist/match/match.service.js");

// A clip Shazam and NetEase both recognise. Shazam's song can't be loaded.
const STORED = {
  id: "89de8b58-f846-444d-8973-48a14052cc97",
  title: "Northern Lights",
  artists: ["Aurora Vale"],
  durationMs: 200000,
  isrc: "USLS52081705",
  neteaseId: "111",
  lyrics: [[[1, 1000, 1500, "Hello"]]],
};
const DTO = {
  fingerprint: "AAAA",
  duration: 3,
  shazamSignature: `data:audio/vnd.shazam.sig;base64,${Buffer.from(
    encodeShazamSignature({
      sampleCount: 80_000,
      bands: new Map([[1, [{ pass: 10, magnitude: 9000, bin: 4000 }]]]),
    }),
  ).toString("base64")}`,
};

function matching(failure) {
  const rows = { from: () => rows, where: () => rows, orderBy: () => rows, limit: async () => [STORED] };
  const tracksService = {
    sanitizeTrack: ({ lyrics, ...rest }) => ({ ...rest, hasLyrics: Boolean(lyrics) }),
    findByPlatformId: async () => null,
    getLyrics: async () => ({ content: STORED.lyrics }),
    getOrSyncTrack: async () => {
      throw failure;
    },
  };
  return new MatchService({ select: () => rows }, tracksService, {
    matchShazam: async () => ({
      match: {
        shazamKey: "1",
        title: "Northern Lights",
        artist: "Aurora Vale",
        album: null,
        isrc: null,
        appleMusicId: "1544390331",
        offsetMs: 52_000,
      },
    }),
    matchAudio: async () => ({
      candidates: [
        { neteaseId: "111", title: "Northern Lights", artists: ["Aurora Vale"], album: null, durationMs: 200000, offsetMs: 52_000 },
      ],
    }),
    searchDeezer: async () => null,
  });
}

for (const [name, failure] of [
  // What ResolverService answers for every failure to resolve a link
  ["isn't on Apple Music", new BadRequestException("Failed to fetch Apple Music metadata")],
  ["takes too long to load", new GatewayTimeoutException("Timed out")],
]) {
  test(`NetEase still answers when Shazam's song ${name}`, async () => {
    const res = await matching(failure).match(DTO, "1.2.3.4");
    assert.equal(res.provider, "netease");
    assert.equal(res.track.id, STORED.id);
  });
}

test("a spent rate limit is still reported", async () => {
  await assert.rejects(
    matching(new HttpException("slow down", 429)).match(DTO, "1.2.3.4"),
    (err) => err.getStatus() === 429,
  );
});
