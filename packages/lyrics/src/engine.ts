import type { FormattedLyricsResult, SyncedLyricsPayload } from "@repo/types";
import { throwIfAborted } from "@repo/music-resolver";
import { evaluateLyricsCandidates } from "./engine/candidates.js";
import { finishLyrics, pickBestCandidate } from "./engine/finish.js";
import { startLineSources } from "./engine/line-sources.js";
import { startPlainSources } from "./engine/plain-sources.js";
import { createLyricsSearch } from "./engine/search.js";
import type { ResolvedLyricsResult, ResolveLyricsContext } from "./engine/types.js";
import { startWordSources } from "./engine/word-sources.js";
import { formatLyricsPayload } from "./utils/converter.js";

export {
  compareLyricsCandidates,
  evaluateLyricsCandidate,
  evaluateLyricsCandidates,
  hasWordTiming,
  LYRICS_OVERRUN_MIN_MS,
  LYRICS_OVERRUN_RATIO,
  lyricsOverrunToleranceMs,
} from "./engine/candidates.js";
export type {
  CandidateEvaluation,
  ResolvedLyricsResult,
  ResolveLyricsContext,
} from "./engine/types.js";

// Searched one after another until one has usable lyrics. Plain text is the last
// resort, so it is taken even when incomplete.
const TIERS = [
  { startSources: startWordSources, needsComplete: true },
  { startSources: startLineSources, needsComplete: true },
  { startSources: startPlainSources, needsComplete: false },
];

export class LyricsEngine {
  // Resolves lyrics using a Tiered Concurrent Strategy to minimize latency and prevent rate limits:
  // Tier 1: Word-by-Word Sources (AMLL TTML DB, Apple Music TTML, QQ Music QRC, Deezer Word-by-Word, NetEase YRC, Musixmatch RichSync)
  //         -> If valid complete result found, returns immediately (Tiers 2 & 3 skipped).
  // Tier 2: Line-by-Line / LRC Sources (QQ Music Full LRC, NetEase LRC, Deezer Synced, Musixmatch Subtitles, LRCLIB)
  //         -> If valid complete result found, returns immediately (Tier 3 skipped).
  // Tier 3: Plain text Sources (Deezer Plain, Musixmatch Plain, LRCLIB Plain)
  async resolveLyrics(
    context: ResolveLyricsContext,
  ): Promise<ResolvedLyricsResult | null> {
    const search = createLyricsSearch(context);

    for (const { startSources, needsComplete } of TIERS) {
      const tasks = startSources(search);
      if (tasks.length === 0) continue;

      const results = await Promise.allSettled(tasks);
      // Stop here if the caller hit its deadline or disconnected, rather than
      // returning (and caching) a partial or empty result
      throwIfAborted();

      const candidates = evaluateLyricsCandidates(results, context.durationMs);
      const picked = pickBestCandidate(candidates, needsComplete);
      if (picked) return finishLyrics(picked, candidates, search);
    }

    throwIfAborted();
    return null;
  }

  formatLyrics(
    lyrics:
      | SyncedLyricsPayload
      | string
      | Record<string, unknown>
      | null
      | undefined,
    format: string = "json",
    metadata: { title?: string; artist?: string; album?: string } = {},
  ): FormattedLyricsResult {
    return formatLyricsPayload(lyrics, format, metadata);
  }

}

export const defaultLyricsEngine = new LyricsEngine();
