import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MatchCandidate, TrackMetadata } from "@repo/types";
import { findBestMatch } from "../src/utils/string-similarity.js";

// Which search result is taken for a song. A wrong one gives the song another
// recording's IDs and lyrics.

const song: TrackMetadata = {
  id: "source",
  title: "Northern Lights",
  artist: "Aurora Vale",
  album: "Polar Nights",
  durationMs: 200_000,
  type: "song",
};
const result = (id: string, values: Partial<MatchCandidate> = {}): MatchCandidate => ({
  id,
  url: `https://example.com/${id}`,
  title: "Northern Lights",
  artist: "Aurora Vale",
  durationMs: 200_000,
  ...values,
});
const best = (...candidates: MatchCandidate[]) =>
  findBestMatch(candidates, song, "deezer").bestMatch;

describe("findBestMatch", () => {
  it("trusts the same title, artist and length", () => {
    const match = best(result("other", { title: "Quiet Room" }), result("same"));
    assert.equal(match?.id, "same");
    assert.equal(match?.isVerified, true);
    assert.equal(match?.platform, "deezer");
  });

  it("trusts the same ISRC whatever the title says", () => {
    const { bestMatch } = findBestMatch(
      [result("same"), result("isrc", { title: "北极光", isrc: "usrc17607839" })],
      { ...song, durationMs: 260_000, isrc: "USRC17607839" },
      "deezer",
    );
    assert.equal(bestMatch?.id, "isrc");
    assert.equal(bestMatch?.matchReason, "isrc");
  });

  it("doesn't trust a recording that is something else", () => {
    for (const [what, values] of [
      ["karaoke", { title: "Northern Lights (Karaoke Version)" }],
      ["live", { title: "Northern Lights (Live)" }],
      ["acoustic", { title: "Northern Lights (Acoustic)" }],
      ["instrumental", { title: "Northern Lights (Instrumental)" }],
      ["45 seconds longer", { durationMs: 245_000 }],
      ["two minutes longer", { durationMs: 320_000 }],
      // Shares even the album's name and the length
      ["another artist's", { artist: "Low Tide", album: "Polar Nights" }],
      ["another title", { title: "Quiet Room", album: "Polar Nights" }],
    ] as const) {
      assert.notEqual(best(result("wrong", values))?.isVerified, true, what);
    }
  });
});
