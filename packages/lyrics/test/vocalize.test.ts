import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isVocalizeText } from "../src/utils/translation-matcher.js";

describe("isVocalizeText", () => {
  it("tells ad-libs from words", () => {
    for (const text of [
      "Ohh",
      "Oh-oh, oh-oh-oh",
      "Ooooh, aaah",
      "La la la",
      "Yeah yeah",
      "(Woo! Whoa)",
      "Mm-mm, hmm",
      "Hey, ha ha, eh",
    ]) {
      assert.equal(isVocalizeText(text), true, text);
    }
    for (const text of ["Ooh baby", "Wo", "M", "Hold on", "Yeah right", "Lady"]) {
      assert.equal(isVocalizeText(text), false, text);
    }
  });

  // A pattern that can match one word in several ways tries every combination
  // before giving up: fourteen words took eight seconds, twenty would take hours
  it("answers at once for a long line of ad-libs that ends in a word", () => {
    for (const word of ["oh", "ooooh", "ahhhh", "uhhh", "wooo", "mmmm", "yeeaah", "hmmm"]) {
      const line = `${Array(14).fill(word).join(" ")} baby`;
      const startedAt = performance.now();
      assert.equal(isVocalizeText(line), false);
      const ms = performance.now() - startedAt;
      assert.ok(ms < 500, `"${word}" took ${Math.round(ms)} ms`);
    }
  });
});
