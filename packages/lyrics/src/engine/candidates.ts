import type { SyncedLyricsPayload, VocalType } from "@repo/types";
import type { CandidateEvaluation, ResolvedLyricsResult } from "./types.js";

// How far past the track's end the last sung word may start before the lyrics
// count as another version's: 5% of the track, but at least 4 seconds
export const LYRICS_OVERRUN_RATIO = 0.05;
export const LYRICS_OVERRUN_MIN_MS = 4000;

// Taken off the score of truncated lyrics, so that complete ones come first
const INCOMPLETE_PENALTY = 2000;

export function lyricsOverrunToleranceMs(trackDurationMs: number): number {
  return Math.max(LYRICS_OVERRUN_MIN_MS, trackDurationMs * LYRICS_OVERRUN_RATIO);
}

/** Completeness remains mandatory before provider preference is considered. */
export function compareLyricsCandidates(
  a: CandidateEvaluation,
  b: CandidateEvaluation,
): number {
  const rank = (candidate: ResolvedLyricsResult) => {
    if (candidate.provider === "Lyricify") return 3;
    if (candidate.lyricsType !== "word") return 0;
    if (candidate.provider === "amll-db" || candidate.provider === "amll") return 2;
    return candidate.provider === "apple-music" ? 1 : 0;
  };
  return (
    Number(b.isComplete) - Number(a.isComplete) ||
    rank(b.candidate) - rank(a.candidate) ||
    b.score - a.score
  );
}

export function evaluateLyricsCandidate(
  candidate: ResolvedLyricsResult,
  expectedDurationMs?: number,
): CandidateEvaluation {
  let isComplete = false;
  let lineCount = 0;
  let wordCount = 0;
  let spanMs = 0;
  let coverageRatio = 0;
  let overrunsTrack = false;
  const vocalTypes = new Set<VocalType>();

  if (Array.isArray(candidate.lyrics)) {
    const payload = candidate.lyrics as SyncedLyricsPayload;
    lineCount = payload.filter((l) => Array.isArray(l) && l.length > 0).length;

    let minStartMs = Number.POSITIVE_INFINITY;
    let maxEndMs = 0;
    // Start of the last word with text. Word lengths are not used for this:
    // providers often stretch the final word or line to an arbitrary end.
    let lastSungStartMs = 0;

    for (const line of payload) {
      if (!Array.isArray(line)) continue;
      for (const wordToken of line) {
        if (!wordToken || !Array.isArray(wordToken)) continue;
        const [vocalType, startMs, lengthMs, text] = wordToken;
        if (vocalType) vocalTypes.add(vocalType);
        wordCount++;
        if (startMs < minStartMs) minStartMs = startMs;
        const endMs = startMs + (lengthMs || 0);
        if (endMs > maxEndMs) maxEndMs = endMs;
        if (text?.trim() && startMs > lastSungStartMs) lastSungStartMs = startMs;
      }
    }

    if (minStartMs === Number.POSITIVE_INFINITY) minStartMs = 0;
    spanMs = Math.max(0, maxEndMs - minStartMs);

    if (expectedDurationMs && expectedDurationMs > 0) {
      overrunsTrack =
        lastSungStartMs >
        expectedDurationMs + lyricsOverrunToleranceMs(expectedDurationMs);
    }

    if (expectedDurationMs && expectedDurationMs >= 60000) {
      coverageRatio = maxEndMs / expectedDurationMs;
      // Complete if covers >= 55% of track duration and span >= 40s (or track is
      // under 90s) and lineCount >= 4, without running past the track's end
      isComplete =
        !overrunsTrack &&
        coverageRatio >= 0.55 &&
        (spanMs >= 40000 || expectedDurationMs < 90000) &&
        lineCount >= 4;
    } else if (overrunsTrack) {
      isComplete = false;
    } else {
      // Without durationMs, check minimum line count and span
      isComplete = lineCount >= 4 && spanMs >= 20000;
    }
  } else if (typeof candidate.lyrics === "string") {
    const lines = candidate.lyrics
      .split("\n")
      .map((l) => l.trim())
      .filter(
        (l) =>
          Boolean(l) && !l.includes("This Lyrics is NOT for Commercial use"),
      );
    lineCount = lines.length;
    wordCount = lines.reduce((acc, l) => acc + l.split(/\s+/).length, 0);
    isComplete = lineCount >= 4;
  }

  // Calculate detail score:
  // Base score by timing precision:
  // Word-by-word: 1000
  // Line-by-line: 500
  // Plain text: 100
  let score = 0;
  if (candidate.lyricsType === "word") score += 1000;
  else if (candidate.lyricsType === "line") score += 500;
  else score += 100;

  // Vocal types detail scoring:
  // VocalType 1: Main Lead (standard baseline)
  // VocalType 2: Main Background (+80)
  // VocalType 3: Secondary Lead / Duet (+120)
  // VocalType 4: Secondary Background / Duet BG (+150)
  if (vocalTypes.has(2)) score += 80;
  if (vocalTypes.has(3)) score += 120;
  if (vocalTypes.has(4)) score += 150;
  if (vocalTypes.size >= 2) score += (vocalTypes.size - 1) * 40;

  // Coverage bonus (up to 200 pts):
  if (coverageRatio > 0) {
    score += Math.min(200, Math.round(coverageRatio * 200));
  }

  // Word token density bonus (up to 100 pts):
  score += Math.min(100, Math.round(wordCount / 5));

  // AMLL TTML DB human-reviewed bonus:
  // AMLL TTML DB lyrics are curated and audited by the AMLL community with high precision,
  // rich vocal roles (background/duets), translations, and romaji.
  if (
    (candidate.provider === "amll-db" || candidate.provider === "amll") &&
    candidate.lyricsType === "word"
  ) {
    score += 150;
  }

  // Deezer word-by-word penalty:
  // Deezer word-by-word sync quality is less reliable than other word-by-word sources (QQ Music, Musixmatch, NetEase),
  // but still superior to line-by-line sync. Penalizing by 200 points ranks it lowest among word sources while keeping it above line sync.
  if (candidate.provider === "deezer" && candidate.lyricsType === "word") {
    score -= 200;
  }

  // If candidate is incomplete/truncated, penalize heavily
  if (!isComplete) {
    score -= INCOMPLETE_PENALTY;
  }

  return {
    candidate,
    isComplete,
    score,
    vocalTypes,
    lineCount,
    wordCount,
    spanMs,
    coverageRatio,
    overrunsTrack,
  };
}

// What a curated or licensed source counts on top of its score, so that one number
// can rank every candidate of a song
const PROVIDER_PREFERENCE: Record<string, number> = {
  Lyricify: 600,
  "amll-db": 400,
  amll: 400,
  "apple-music": 200,
};

/**
 * Rates a candidate from 1 to 100, for showing every source's lyrics in one ranked
 * list. Complete lyrics always rate above incomplete ones, and word-by-word above
 * comparable line-by-line ones.
 */
export function rateLyricsCandidate({
  candidate,
  isComplete,
  score,
}: CandidateEvaluation): number {
  const preference = PROVIDER_PREFERENCE[candidate.provider] ?? 0;
  const points =
    (isComplete ? score : score + INCOMPLETE_PENALTY) +
    // Kept small for line timing, so it doesn't outweigh word timing
    (candidate.lyricsType === "word" ? preference : preference / 3);
  const rating = Math.min(100, Math.max(4, points / 20));
  return isComplete ? rating : rating / 4;
}

// Evaluates fetched candidates, dropping lyrics timed for a longer version: they
// would be out of sync with this recording, so they are neither picked nor used
// as references for unmasking.
export function evaluateLyricsCandidates(
  results: Array<PromiseSettledResult<ResolvedLyricsResult | null>>,
  expectedDurationMs?: number,
): CandidateEvaluation[] {
  const evaluations: CandidateEvaluation[] = [];
  for (const result of results) {
    if (result.status !== "fulfilled" || !result.value) continue;
    const evaluation = evaluateLyricsCandidate(result.value, expectedDurationMs);
    if (!evaluation.overrunsTrack) evaluations.push(evaluation);
  }
  return evaluations;
}
