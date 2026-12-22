import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SpotifyParser } from "../src/parsers/spotify.js";
import { normalizeSongTitle } from "../src/utils/query.js";
import { scoreCandidate } from "../src/utils/string-similarity.js";

describe("normalizeSongTitle", () => {
  it("keeps names that contain with, ft or feat", () => {
    for (const title of [
      "Stay With Me",
      "Die With A Smile",
      "Rock with You",
      "Lift Me Up",
      "Left Behind",
      "Drift Away",
      "Defeat the Low",
    ]) {
      const { cleanTitle, extraArtists } = normalizeSongTitle(title);
      assert.equal(cleanTitle, title);
      assert.deepEqual(extraArtists, []);
    }
  });

  it("takes featured artists out of the title", () => {
    for (const title of [
      "Sunflower (feat. Swae Lee)",
      "Sunflower [ft. Swae Lee]",
      "Sunflower feat. Swae Lee",
      "Sunflower ft Swae Lee",
      "Sunflower featuring Swae Lee",
      "Sunflower (with Swae Lee)",
      "Sunflower (prod. by Swae Lee)",
    ]) {
      const { cleanTitle, extraArtists } = normalizeSongTitle(title);
      assert.equal(cleanTitle, "Sunflower", title);
      assert.deepEqual(extraArtists, ["Swae Lee"], title);
    }
    assert.equal(
      normalizeSongTitle("Stay With Me (feat. Someone)").cleanTitle,
      "Stay With Me",
    );
  });
});

describe("matching songs named with, ft or feat", () => {
  const song = (title: string, artist: string) => ({
    title,
    artist,
    artists: [artist],
    durationMs: 172000,
  });
  const verified = (wanted: [string, string], found: [string, string]) =>
    scoreCandidate(
      { ...song(...found), id: "1", url: "https://example.com/1" },
      { ...song(...wanted), id: "2", type: "song" },
    ).isVerified;

  it("doesn't take another song, let alone another artist, for the same one", () => {
    assert.equal(
      verified(["Stay With Me", "Sam Smith"], ["Stay", "James Arthur"]),
      false,
    );
    assert.equal(
      verified(["Rock with You", "Michael Jackson"], ["Rock", "Young Thug"]),
      false,
    );
    assert.equal(
      verified(["Left Behind", "Anastacia"], ["Left Outside Alone", "Anastacia"]),
      false,
    );
  });

  it("still takes the song itself, credited either way", () => {
    assert.equal(
      verified(["Stay With Me", "Sam Smith"], ["Stay With Me", "Sam Smith"]),
      true,
    );
    assert.equal(
      verified(
        ["Sunflower", "Post Malone"],
        ["Sunflower (with Swae Lee)", "Post Malone"],
      ),
      true,
    );
  });

  it("searches other platforms for the whole name", () => {
    assert.equal(
      new SpotifyParser().buildSearchQuery({
        id: "1",
        type: "song",
        title: "Lift Me Up",
        artist: "Rihanna",
      }),
      "Lift Me Up Rihanna",
    );
  });
});
