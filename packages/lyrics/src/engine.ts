import type { FormattedLyricsResult, SyncedLyricsPayload } from "@repo/types";
import { throwIfAborted } from "@repo/music-resolver";
import { evaluateLyricsCandidates } from "./engine/candidates.js";
import { finishLyrics, pickBestCandidate } from "./engine/finish.js";
import { startGeniusFallback } from "./engine/genius-sources.js";
import { startLineSources } from "./engine/line-sources.js";
import { listCandidates } from "./engine/list-candidates.js";
import { startPlainSources } from "./engine/plain-sources.js";
import { createLyricsSearch } from "./engine/search.js";
import type {
  ListedLyricsCandidate,
  ResolvedLyricsResult,
  ResolveLyricsContext,
} from "./engine/types.js";
import { startWordSources } from "./engine/word-sources.js";
import type { LyricsTokenProviders } from "./tokens.js";
import { formatLyricsPayload, type ExportLanguages } from "./utils/converter.js";

export {
  compareLyricsCandidates,
  evaluateLyricsCandidate,
  evaluateLyricsCandidates,
  LYRICS_OVERRUN_MIN_MS,
  LYRICS_OVERRUN_RATIO,
  lyricsOverrunToleranceMs,
  rateLyricsCandidate,
} from "./engine/candidates.js";
export type {
  CandidateEvaluation,
  ListedLyricsCandidate,
  ResolvedLyricsResult,
  ResolveLyricsContext,
} from "./engine/types.js";

// Searched one after another until one has usable lyrics. Plain text is the last
// resort, so it is taken even when incomplete. Genius is asked only when every
// other source came back empty.
const TIERS = [
  { startSources: startWordSources, needsComplete: true },
  { startSources: startLineSources, needsComplete: true },
  { startSources: startPlainSources, needsComplete: false },
  { startSources: startGeniusFallback, needsComplete: false },
];

export class LyricsEngine {
  private readonly tokens: LyricsTokenProviders;

  // `tokens` lets the engine ask the providers that need an access token
  // (Deezer, Musixmatch, Apple Music); without them those are skipped
  constructor(options: { tokens?: LyricsTokenProviders } = {}) {
    this.tokens = options.tokens ?? {};
  }

  // Resolves lyrics using a Tiered Concurrent Strategy to minimize latency and prevent rate limits:
  // Tier 1: Word-by-Word Sources (AMLL TTML DB, Apple Music TTML, QQ Music QRC, Deezer Word-by-Word, NetEase YRC, Musixmatch RichSync)
  //         -> If valid complete result found, returns immediately (Tiers 2 & 3 skipped).
  // Tier 2: Line-by-Line / LRC Sources (Apple Music Line TTML, QQ Music Full LRC, Deezer Synced, NetEase LRC, Musixmatch Subtitles, LRCLIB)
  //         -> If valid complete result found, returns immediately (Tier 3 skipped).
  // Tier 3: Plain text Sources (Deezer, Musixmatch, LRCLIB, then the untimed text of Apple Music, NetEase and QQ Music)
  //         -> If any plain text is found, Genius is not asked.
  // Tier 4: Genius, only when every earlier source was empty. Untimed text, kept
  //         to a low request rate so the server's address stays welcome.
  async resolveLyrics(
    context: ResolveLyricsContext,
  ): Promise<ResolvedLyricsResult | null> {
    const search = createLyricsSearch(context, this.tokens);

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

  // Every source's synced lyrics at once, best rated first, for a person to choose from
  listCandidates(
    context: ResolveLyricsContext,
  ): Promise<ListedLyricsCandidate[]> {
    return listCandidates(createLyricsSearch(context, this.tokens));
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
    languages: ExportLanguages = {},
  ): FormattedLyricsResult {
    return formatLyricsPayload(lyrics, format, metadata, languages);
  }

}
