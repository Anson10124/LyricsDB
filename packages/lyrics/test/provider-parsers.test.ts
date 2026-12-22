import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseDeezerSyncedLines } from "../src/parsers/deezer.js";
import { parseMusixmatchRichSync } from "../src/parsers/musixmatch.js";

// Invented words, in the shape each provider sends

describe("provider parsers", () => {
  it("Musixmatch: a word lasts until the next one starts, the last until its line ends", () => {
    const lyrics = parseMusixmatchRichSync(
      JSON.stringify([
        {
          ts: 10,
          te: 13,
          l: [
            { c: "Zorb", o: 0 },
            { c: " ", o: 0.9 },
            { c: "melo", o: 1 },
            { c: " ", o: 1.9 },
            { c: "tavi", o: 2 },
          ],
          x: "Zorb melo tavi",
        },
      ]),
    );
    assert.deepEqual(lyrics, [
      [
        [1, 10_000, 1000, "Zorb "],
        [1, 11_000, 1000, "melo "],
        [1, 12_000, 1000, "tavi "],
      ],
    ]);
  });

  it("Deezer: a line's own translation is kept beside it", () => {
    const lyrics = parseDeezerSyncedLines([
      { line: "Zorb melo", lineTranslated: "one two", milliseconds: 1000, duration: 2000 },
      { line: "Quin sala", lineTranslated: null, milliseconds: 5000, duration: 2000 },
    ]);
    assert.equal(lyrics[0]!.find((item) => typeof item === "string"), "one two");
    assert.equal(lyrics[1]!.some((item) => typeof item === "string" && item), false);
  });
});
