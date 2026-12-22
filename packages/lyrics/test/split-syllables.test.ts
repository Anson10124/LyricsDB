import assert from "node:assert/strict";
import { it } from "node:test";
import type { CompactLyricWord, SyncedLyricsPayload } from "@repo/types";
import { optimizeLyricsPayload } from "../src/utils/converter.js";
import { alignAndUnmaskLyrics } from "../src/utils/matcher.js";

// One line, one token per syllable, as word-synced sources send it
const line = (...syllables: string[]): SyncedLyricsPayload => [
  syllables.map((text, i): CompactLyricWord => [1, 1000 + i * 300, 300, text]),
];
const textOf = (lyrics: SyncedLyricsPayload) =>
  lyrics.map((l) => l.map((w) => (Array.isArray(w) ? w[3] : "")).join("").trim()).join("\n");

it("doesn't put a space inside a word that starts like a swear word", () => {
  for (const [syllables, text] of [
    [["You're ", "sex", "y ", "tonight "], "You're sexy tonight"],
    [["A ", "cock", "tail ", "bar "], "A cocktail bar"],
    [["Charles ", "Dick", "ens "], "Charles Dickens"],
    [["We ", "ass", "em", "ble "], "We assemble"],
    [["Keep ", "fuck", "ing ", "going "], "Keep fucking going"],
    [["This ", "shit", "ty ", "town "], "This shitty town"],
  ] as Array<[string[], string]>) {
    assert.equal(textOf(optimizeLyricsPayload(line(...syllables))), text);
    // Apple Music, AMLL and Lyricify keep their own structure
    assert.equal(
      textOf(optimizeLyricsPayload(line(...syllables), undefined, undefined, undefined, true)),
      text,
    );
  }
});

it("doesn't put one after an uncensored first syllable either", () => {
  assert.equal(textOf(optimizeLyricsPayload(line("Keep ", "f***", "ing ", "going "))), "Keep fucking going");
  const { lyrics } = alignAndUnmaskLyrics(line("Keep ", "f**k", "ing ", "going "), []);
  assert.equal(textOf(lyrics as SyncedLyricsPayload), "Keep fucking going");
});

it("still adds the space a whole word lacks", () => {
  assert.equal(textOf(optimizeLyricsPayload(line("I ", "fuck", "with ", "you "))), "I fuck with you");
  assert.equal(textOf(optimizeLyricsPayload(line("Talk ", "s**t", "get ", "hit "))), "Talk shit get hit");
});
