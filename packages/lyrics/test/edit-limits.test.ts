import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EDIT_LIMITS, validateEditedLyrics } from "../src/utils/editor.js";

// Anybody can send an edit, so its size is limited, not only its shape

const word = (text = "Zorb ", start = 1000): unknown[] => [1, start, 350, text];
const many = <T>(count: number, item: T): T[] => Array.from({ length: count }, () => item);

describe("the size of an edit", () => {
  const limits: Array<[string, number, (size: number) => unknown, RegExp]> = [
    ["lines", 2000, (n) => many(n, [word()]), /at most 2000 lines/],
    ["words in a line", 500, (n) => [many(n, word())], /too many words/],
    [
      "words in a song",
      10_000,
      (n) => Array.from({ length: Math.ceil(n / 400) }, (_, i) => many(Math.min(400, n - i * 400), word())),
      /at most 10000 words/,
    ],
    [
      "characters in a song",
      100_000,
      // 99 lines of 1,000 characters, and one that makes up the rest
      (n) => [...many(99, [word("a"), "b".repeat(999)]), [word("a"), "b".repeat(500), "c".repeat(n - 99_501)]],
      /at most 100000 characters/,
    ],
    ["characters in a word", 500, (n) => [[word("a".repeat(n))]], /invalid text/],
    ["characters in a translation", 1000, (n) => [[word(), "a".repeat(n)]], /too long/],
    ["milliseconds into the song", 7_200_000, (n) => [[word("Zorb ", n)]], /invalid time/],
  ];
  for (const [what, limit, payload, message] of limits) {
    it(`at most ${limit} ${what}`, () => {
      assert.ok(Object.values(EDIT_LIMITS).includes(limit as never));
      assert.equal(validateEditedLyrics(payload(limit)), null);
      assert.match(validateEditedLyrics(payload(limit + 1)) ?? "accepted", message);
    });
  }
});
