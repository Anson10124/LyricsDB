import assert from "node:assert/strict";
import { it } from "node:test";
import { parseLrc } from "../src/parsers/lrc.js";

function keeps(line: string): boolean {
  const lines = ["Walking down the street", "Another day alone", line, "And then I ran away", "Back to where I came"];
  const lrc = lines.map((text, i) => `[00:${10 + i * 4}.00]${text}`).join("\n");
  return parseLrc(lrc).length === lines.length;
}

it("keeps a sung line with a credit word and a colon in it", () => {
  for (const line of [
    "I told the producer: turn it up",
    "She asked the singer: what's your name",
    "I'm mixed: black and white",
    "My artistic side: chaos",
    "They wrote it on the album: forever",
  ]) {
    assert.equal(keeps(line), true, line);
  }
});

it("still removes English credits", () => {
  for (const line of [
    "Producer: Bob Smith",
    "producer: Bob Smith",
    "Vocal Producer: Bob Smith",
    "Mixed and Mastered by: Bob Smith",
    "Mixed By：Bob Smith",
    "Recording Engineer : Bob Smith",
    "Recorded at: Abbey Road",
    "Producers: Bob Smith, Jane Doe",
    "Executive Producers: Bob Smith",
    "Composers: Bob Smith",
    "Lyricists：Bob Smith",
    "ISRC: GBARL0600786",
    "制作人 Producer：Bob",
  ]) {
    assert.equal(keeps(line), false, line);
  }
});
