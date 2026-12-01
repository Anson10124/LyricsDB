import type { SyncedLyricsPayload } from "@repo/types";
import { currentAbortSignal, rejectOnAbort } from "@repo/music-resolver";
import { fromEditableLines, toEditableLines } from "../utils/editor.js";
import { evaluateLyricsCandidates, rateLyricsCandidate } from "./candidates.js";
import { enrichCandidateWithTranslationsAndRomaji } from "./enrich.js";
import { startLineSources } from "./line-sources.js";
import type { LyricsSearch } from "./search.js";
import type { CandidateEvaluation, ListedLyricsCandidate } from "./types.js";
import { unmaskCandidate } from "./unmask.js";
import { startWordSources } from "./word-sources.js";

type UntilAborted = <T>(pending: Promise<T>) => Promise<T>;

// Gives up on a provider once the ambient abort signal fires. A response that
// already arrived is still used. One listener on the signal serves a whole listing.
function createUntilAborted(): UntilAborted {
  const signal = currentAbortSignal();
  if (!signal) return (pending) => pending;
  const aborted = rejectOnAbort(signal);
  aborted.catch(() => {});
  return (pending) => Promise.race([pending, aborted]);
}

/**
 * Asks every word-by-word and line-by-line source at once and returns all usable
 * lyrics, best rated first. Plain text is left out: it has no timing to compare.
 * When the ambient abort signal fires, the sources that answered so far are listed.
 */
export async function listCandidates(
  search: LyricsSearch,
): Promise<ListedLyricsCandidate[]> {
  const untilAborted = createUntilAborted();
  const tasks = [...startWordSources(search), ...startLineSources(search)];
  const results = await Promise.allSettled(tasks.map((task) => untilAborted(task)));
  const evaluations = evaluateLyricsCandidates(
    results,
    search.context.durationMs,
  );

  const listed = await Promise.all(
    evaluations.map((evaluation) =>
      prepareCandidate(evaluation, evaluations, search, untilAborted),
    ),
  );

  // Sources that share lyrics are listed once, as the better rated one
  const seen = new Set<string>();
  return listed
    .sort((a, b) => b.rating - a.rating)
    .filter(({ lyrics }) => {
      const key = JSON.stringify(lyrics);
      if (lyrics.length === 0 || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

// Unmasks and enriches one candidate, like the lyrics resolveLyrics() picks
async function prepareCandidate(
  evaluation: CandidateEvaluation,
  evaluations: CandidateEvaluation[],
  { context, metadata, responses }: LyricsSearch,
  untilAborted: UntilAborted,
): Promise<ListedLyricsCandidate> {
  const getters = {
    getQQLyrics: () => untilAborted(responses.getQQLyrics()),
    getDeezerLyrics: () => untilAborted(responses.getDeezerLyrics()),
    getNeteaseLyrics: () => untilAborted(responses.getNeteaseLyrics()),
    getMusixmatchLyrics: () => untilAborted(responses.getMusixmatchLyrics()),
    getAmllDbLyrics: () => untilAborted(responses.getAmllDbLyrics()),
  };
  const others = evaluations
    .map((other) => other.candidate.lyrics)
    .filter((lyrics) => lyrics !== evaluation.candidate.lyrics);

  const unmasked = await unmaskCandidate(
    evaluation.candidate,
    others,
    context,
    metadata,
    getters,
    // LRCLIB is one of the sources above, so its lyrics are already in `others`
    { askLrclib: false },
  );
  const candidate = await enrichCandidateWithTranslationsAndRomaji(
    unmasked,
    metadata,
    getters,
  );

  return {
    ...candidate,
    // Exactly what the editor would save: whole milliseconds, one vocal type per line
    lyrics: fromEditableLines(
      toEditableLines(candidate.lyrics as SyncedLyricsPayload),
    ),
    isComplete: evaluation.isComplete,
    lineCount: evaluation.lineCount,
    rating: rateLyricsCandidate(evaluation),
  };
}
