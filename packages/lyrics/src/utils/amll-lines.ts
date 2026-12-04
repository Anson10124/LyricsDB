import type { LyricLine, LyricWord } from "@applemusic-like-lyrics/lyric";
import type { CompactLyricWord, SyncedLyricsPayload } from "@repo/types";

// Kept apart from converter.ts so a player can turn stored lyrics into AMLL
// lines without bundling the TTML/XML formatters (@repo/lyrics/amll-lines).

// Converts our compact tuple payload back to AMLL LyricLine array
export function convertCompactToAmllLines(
  payload: SyncedLyricsPayload,
): LyricLine[] {
  if (!payload || !Array.isArray(payload)) {
    return [];
  }

  const amllLines: LyricLine[] = [];

  for (const line of payload) {
    if (!Array.isArray(line) || line.length === 0) continue;

    const wordsOnly = line.filter((item): item is CompactLyricWord =>
      Array.isArray(item),
    );
    const stringTokens = line.filter(
      (item): item is string => typeof item === "string",
    );

    if (wordsOnly.length === 0) continue;

    const firstWord = wordsOnly[0]!;
    const vocalType = firstWord[0];
    const isBG = vocalType === 2 || vocalType === 4;
    const isDuet = vocalType === 3 || vocalType === 4;

    const lineTranslation = stringTokens[0] || "";
    const lineRomaji = stringTokens[1] || "";

    const words: LyricWord[] = wordsOnly.map((w: CompactLyricWord) => {
      const startTime = w[1];
      const endTime = w[1] + (w[2] || 0);
      const word = w[3] || "";

      return {
        startTime,
        endTime,
        word,
      };
    });

    const lineStartTime = words[0]?.startTime ?? 0;
    const lineEndTime = words[words.length - 1]?.endTime ?? lineStartTime;

    amllLines.push({
      words,
      startTime: lineStartTime,
      endTime: lineEndTime,
      translatedLyric: lineTranslation,
      romanLyric: lineRomaji,
      isBG,
      isDuet,
    });
  }

  // A main line's window covers its attached background line, the same way a
  // TTML <p> spans its x-bg span. Word timings are left as they are.
  for (let i = 0; i < amllLines.length - 1; i++) {
    const line = amllLines[i]!;
    const next = amllLines[i + 1]!;
    if (line.isBG || !next.isBG) continue;
    line.startTime = Math.min(line.startTime, next.startTime);
    line.endTime = Math.max(line.endTime, next.endTime);
  }

  return amllLines;
}
