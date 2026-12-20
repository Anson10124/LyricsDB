const assert = require("node:assert/strict");
const { test } = require("node:test");
const { deezerRankOf } = require("../dist/tracks/track-sync.service.js");

const resolved = (overrides = {}) => ({
  sourcePlatform: "spotify",
  metadata: { id: "sp1", title: "Hello", type: "song" },
  links: {},
  ...overrides,
});

test("a Deezer source gives its own rank", () => {
  const r = resolved({
    sourcePlatform: "deezer",
    metadata: { id: "123", title: "Hello", type: "song", deezerRank: 896464 },
  });
  assert.equal(deezerRankOf(r, "123"), 896464);
});

test("another source takes the rank of the Deezer match", () => {
  const r = resolved({
    links: { deezer: { platform: "deezer", url: "u", id: "123", raw: { rank: 512000.4 } } },
  });
  assert.equal(deezerRankOf(r, "123"), 512000);
});

test("no rank when the saved Deezer ID isn't the one the resolve read", () => {
  const r = resolved({
    links: { deezer: { platform: "deezer", url: "u", id: "999", raw: { rank: 512000 } } },
  });
  assert.equal(deezerRankOf(r, "123"), undefined);
  assert.equal(deezerRankOf(r, null), undefined);
});

test("no rank when Deezer didn't send one", () => {
  const r = resolved({
    links: { deezer: { platform: "deezer", url: "u", id: "123", raw: { album: "25" } } },
  });
  assert.equal(deezerRankOf(r, "123"), undefined);
});
