import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ArtistIdOwners,
  chooseArtist,
  isSameArtist,
  matchArtistCredits,
} from "../dist/index.js";

const artist = (id, name, extra = {}) => ({ id, name, ...extra });

// Who holds which IDs, as { artist: [["deezer", "1"], ...] }
function owners(held) {
  const result = new ArtistIdOwners();
  for (const [artistId, ids] of Object.entries(held)) {
    for (const [platform, id] of ids) result.add(platform, id, artistId);
  }
  return result;
}

test("a song's names are paired with each platform's artists, in the song's order", () => {
  const credits = matchArtistCredits(["Martin Garrix", "Aitana"], {
    apple: [artist("430932944", "Martin Garrix"), artist("1302824608", "Aitana")],
    deezer: [
      artist("3968561", "Martin Garrix", { role: "main" }),
      artist("11928391", "AITANA", { role: "featured", imageUrl: "https://img/a.jpg" }),
    ],
  });
  assert.deepEqual(
    credits.map((c) => [c.name, c.position, c.role, c.ids]),
    [
      ["Martin Garrix", 0, "main", { deezer: "3968561", apple: "430932944" }],
      ["Aitana", 1, "featured", { deezer: "11928391", apple: "1302824608" }],
    ],
  );
  assert.equal(credits[1].imageUrl, "https://img/a.jpg");
  assert.equal(credits[1].spellings.deezer, "AITANA");
});

test("names that hold a separator stay whole", () => {
  const credits = matchArtistCredits(["Earth, Wind & Fire", "Tyler, The Creator"], {
    deezer: [artist("1", "Earth Wind and Fire"), artist("2", "Tyler, The Creator")],
    netease: [artist("3", "Tyler")],
  });
  assert.deepEqual(credits.map((c) => c.ids), [{ deezer: "1" }, { deezer: "2" }]);
});

test("an artist no platform credits by that name is left out", () => {
  const credits = matchArtistCredits(["周杰伦"], { deezer: [artist("1", "Jay Chou")] });
  assert.deepEqual(credits, []);
});

test("a platform crediting two artists of the same name on one song isn't believed", () => {
  const [credit] = matchArtistCredits(["Lisa"], {
    deezer: [artist("1", "Lisa")],
    apple: [artist("2", "LISA"), artist("3", "LiSA")],
  });
  assert.deepEqual(credit.ids, { deezer: "1" });
});

test("a name listed twice counts once, at its first place", () => {
  const credits = matchArtistCredits(["Drake", "drake"], { deezer: [artist("246791", "Drake")] });
  assert.equal(credits.length, 1);
  assert.equal(credits[0].position, 0);
});

test("the Deezer ID decides who it is, whatever the other platforms say", () => {
  const known = owners({
    a: [["deezer", "1"]],
    b: [["deezer", "2"], ["apple", "20"], ["netease", "30"]],
  });
  assert.equal(chooseArtist({ deezer: "1", apple: "20", netease: "30" }, known), "a");
});

test("a second Deezer page is the same artist when two other platforms say so", () => {
  const known = owners({
    aitana: [["deezer", "11928391"], ["apple", "1302824608"], ["netease", "12335198"], ["qq", "003xagzL2ss3fL"]],
  });
  assert.equal(
    chooseArtist(
      { deezer: "429285281", apple: "1302824608", netease: "12335198", qq: "003xagzL2ss3fL" },
      known,
    ),
    "aitana",
  );
  // One platform alone isn't enough
  assert.equal(chooseArtist({ deezer: "429285281", apple: "1302824608" }, known), null);
});

test("a new Deezer page is someone else when any platform tells them apart", () => {
  const known = owners({
    midland: [["deezer", "1"], ["apple", "10"], ["netease", "20"], ["qq", "30"]],
  });
  assert.equal(
    chooseArtist({ deezer: "2", apple: "11", netease: "20", qq: "30" }, known),
    null,
  );
});

test("a new Deezer page joins an artist only known from another platform", () => {
  assert.equal(
    chooseArtist({ deezer: "1", apple: "10" }, owners({ a: [["apple", "10"]] })),
    "a",
  );
});

test("without a Deezer ID the artist most platforms point to is chosen", () => {
  const known = owners({ a: [["spotify", "1"]], b: [["apple", "2"], ["qq", "3"]] });
  assert.equal(chooseArtist({ spotify: "1", apple: "2", qq: "3" }, known), "b");
  assert.equal(chooseArtist({ spotify: "1", apple: "2" }, known), "a");
  assert.equal(chooseArtist({ spotify: "9" }, known), null);
});

test("what counts as the same artist", () => {
  assert.equal(isSameArtist({ agree: 2, disagree: 0, bothOnDeezer: true }), true);
  assert.equal(isSameArtist({ agree: 1, disagree: 0, bothOnDeezer: true }), false);
  assert.equal(isSameArtist({ agree: 1, disagree: 0, bothOnDeezer: false }), true);
  assert.equal(isSameArtist({ agree: 3, disagree: 1, bothOnDeezer: true }), false);
  assert.equal(isSameArtist({ agree: 0, disagree: 0, bothOnDeezer: false }), false);
});
