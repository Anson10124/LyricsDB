import assert from "node:assert/strict";
import { it } from "node:test";
import type { SyncedLyricsPayload } from "@repo/types";
import { enrichCandidateWithTranslationsAndRomaji } from "../src/engine/enrich.js";
import { inlineLayerCandidates, projectLayer } from "../src/utils/layers.js";

const START_MS = 10_000;
const LINE_MS = 4_000;
const lyricsOf = (texts: string[]): SyncedLyricsPayload =>
  texts.map((text, i) => [[1, START_MS + i * LINE_MS, 3000, `${text} `]]);
const translationsOf = (lyrics: SyncedLyricsPayload) =>
  lyrics.map((line) => line.find((item): item is string => typeof item === "string") ?? "");

const K_POP = ["오늘 밤 너와 함께 있고 싶어", "Baby I love you", "시간이 멈췄으면 좋겠어", "Oh my darling", "다시 만날 때까지"];

// A translation written line by line, stored as a layer and put back on the same lyrics
it("keeps a translation layer's blank lines blank", () => {
  const translation = ["I want to be with you tonight", "", "I wish time would stand still", "", "Until we meet again"];
  const written = lyricsOf(K_POP).map((line, i) =>
    translation[i] ? [...line, translation[i]!] : line,
  );
  const [layer] = inlineLayerCandidates(written, "community", "ko");

  const { lines } = projectLayer(lyricsOf(K_POP), layer!);
  assert.deepEqual(lines, translation.map((text) => text || null));
});

async function enriched(texts: string[], translations: string[]) {
  const lrc = (lines: string[]) =>
    lines
      .map((text, i) => (text ? `[00:${START_MS / 1000 + (i * LINE_MS) / 1000}.00]${text}` : ""))
      .join("\n");
  const { lyrics } = await enrichCandidateWithTranslationsAndRomaji(
    { lyricsType: "line", lyrics: lyricsOf(texts), provider: "lrclib", source: "lrclib" },
    { title: "Song" },
    {
      getNeteaseLyrics: async () => ({
        code: 200,
        lrc: { lyric: lrc(texts) },
        tlyric: { lyric: lrc(translations) },
      }),
      getQQLyrics: async () => null,
    },
  );
  return translationsOf(lyrics as SyncedLyricsPayload);
}

it("doesn't cut a NetEase translation in two for an untranslated line", async () => {
  const translation = ["今晚 想和你在一起", "", "希望时间停止", "", "直到再次相见"];
  assert.deepEqual(await enriched(K_POP, translation), translation);
});

it("keeps a line's own translation when the one before it ends in a note", async () => {
  const texts = ["I will always love you", "Walking down the empty street", "Nothing left to say tonight"];
  const [first, second, third] = await enriched(texts, [
    "我会永远爱你（真的）",
    "走在空荡的街上",
    "今晚无话可说",
  ]);
  assert.match(first!, /^我会永远爱你/);
  assert.deepEqual([second, third], ["走在空荡的街上", "今晚无话可说"]);
});
