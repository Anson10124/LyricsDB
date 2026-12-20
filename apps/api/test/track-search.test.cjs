const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  askedVersion,
  versionPenalty,
} = require("../dist/tracks/track-search.js");

const penalty = (query, title) => versionPenalty(askedVersion(query), title);

test("the original version isn't penalized", () => {
  assert.equal(penalty("love story", "Love Story"), 0);
  assert.equal(penalty("love story", "Love Story (Taylor's Version)"), 0);
});

test("versions the search didn't ask for drop, karaoke and covers most", () => {
  const karaoke = penalty("love story", "Love Story (Karaoke Version)");
  const live = penalty("love story", "Love Story (Live at Wembley)");
  const remix = penalty("despacito", "Despacito (Remix)");
  assert.ok(karaoke > live && live > 0, `${karaoke} > ${live} > 0`);
  assert.ok(remix > 0);
});

test("a version the search asks for isn't penalized", () => {
  assert.equal(penalty("despacito remix", "Despacito (Remix)"), 0);
  assert.equal(penalty("love story live", "Love Story (Live at Wembley)"), 0);
  assert.equal(penalty("love story karaoke", "Love Story (Karaoke Version)"), 0);
});
