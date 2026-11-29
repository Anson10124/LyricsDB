import { compareLyricsCandidates } from "./candidates.js";
import { enrichCandidateWithTranslationsAndRomaji } from "./enrich.js";
import type { LyricsSearch } from "./search.js";
import type { CandidateEvaluation, ResolvedLyricsResult } from "./types.js";
import { unmaskCandidate } from "./unmask.js";

// The best candidate, or null when none qualifies. When incomplete ones are allowed
// this sorts `candidates` itself, so unmasking then tries the best references first;
// otherwise references stay in source order.
export function pickBestCandidate(
  candidates: CandidateEvaluation[],
  needsComplete: boolean,
): ResolvedLyricsResult | null {
  const eligible = needsComplete
    ? candidates.filter((c) => c.isComplete)
    : candidates;
  eligible.sort(compareLyricsCandidates);
  return eligible[0]?.candidate ?? null;
}

// Unmasks and enriches the picked lyrics, then reports them as found
export async function finishLyrics(
  picked: ResolvedLyricsResult,
  candidates: CandidateEvaluation[],
  { context, metadata, responses }: LyricsSearch,
): Promise<ResolvedLyricsResult> {
  const otherRefs = candidates
    .map((c) => c.candidate.lyrics)
    .filter((l) => l !== picked.lyrics);

  let best = await unmaskCandidate(
    picked,
    otherRefs,
    context,
    metadata,
    responses,
  );

  best = await enrichCandidateWithTranslationsAndRomaji(
    best,
    metadata,
    responses,
  );

  context.onProgress?.({
    stage: "lyrics_found",
    provider: best.provider,
    lyricsType: best.lyricsType,
    status: "found",
  });
  return best;
}
