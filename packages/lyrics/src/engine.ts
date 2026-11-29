import type {
  FormattedLyricsResult,
  LyricsType,
  SyncedLyricsPayload,
} from "@repo/types";
import { globalProviderLimiter, throwIfAborted } from "@repo/music-resolver";
import { canFetchLyricify, fetchLyricifyLyrics } from "./fetchers/lyricify.js";
import { parseLyricifyLyrics } from "./parsers/lyricify.js";
import {
  fetchDeezerLyrics,
  type DeezerLyricsResponse,
} from "./fetchers/deezer.js";
import { fetchLrclibLyrics } from "./fetchers/lrclib.js";
import { fetchLrcRedTtml } from "./fetchers/lrc-red.js";
import {
  fetchMusixmatchLyrics,
  type MusixmatchLyricsResponse,
} from "./fetchers/musixmatch.js";
import {
  fetchNeteaseLyrics,
  type NeteaseLyricsResponse,
} from "./fetchers/netease.js";
import {
  fetchQQMusicFullLrc,
  fetchQQMusicLyrics,
  type QQMusicLyricsResponse,
} from "./fetchers/qq-music.js";
import {
  fetchAmllDbLyrics,
  type AmllDbLyricsResponse,
} from "./fetchers/amll-db.js";
import {
  parseDeezerSyncedLines,
  parseDeezerWordLyrics,
} from "./parsers/deezer.js";
import { parseLrc } from "./parsers/lrc.js";
import {
  parseMusixmatchRichSync,
  parseMusixmatchSubtitles,
} from "./parsers/musixmatch.js";
import { parseQrc } from "./parsers/qrc.js";
import { parseYrc } from "./parsers/yrc.js";
import { parseTtml } from "./parsers/ttml.js";
import { formatLyricsPayload } from "./utils/converter.js";
import { isPlaceholderLyricText } from "./utils/info-lines.js";
import {
  compareLyricsCandidates,
  evaluateLyricsCandidates,
  hasWordTiming,
} from "./engine/candidates.js";
import { enrichCandidateWithTranslationsAndRomaji } from "./engine/enrich.js";
import type { ResolvedLyricsResult, ResolveLyricsContext } from "./engine/types.js";
import { unmaskCandidate } from "./engine/unmask.js";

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

export class LyricsEngine {
  // Resolves lyrics using a Tiered Concurrent Strategy to minimize latency and prevent rate limits:
  // Tier 1: Word-by-Word Sources (AMLL TTML DB, lrc.red TTML, QQ Music QRC, Deezer Word-by-Word, NetEase YRC, Musixmatch RichSync)
  //         -> If valid complete result found, returns immediately (Tiers 2 & 3 skipped).
  // Tier 2: Line-by-Line / LRC Sources (QQ Music Full LRC, NetEase LRC, Deezer Synced, Musixmatch Subtitles, LRCLIB)
  //         -> If valid complete result found, returns immediately (Tier 3 skipped).
  // Tier 3: Plain text Sources (Deezer Plain, Musixmatch Plain, LRCLIB Plain)
  async resolveLyrics(
    context: ResolveLyricsContext,
  ): Promise<ResolvedLyricsResult | null> {
    const artist = context.artist || context.artists?.[0];
    const metadata = { title: context.title, artist };

    const lyricifyQuery = {
      ...context,
      artists: context.artists?.length
        ? context.artists
        : artist
          ? [artist]
          : undefined,
    };
    let lyricifyPromise: Promise<ResolvedLyricsResult | null> | null = null;
    const addLyricifyTask = (
      tasks: Promise<ResolvedLyricsResult | null>[],
      lyricsType: LyricsType,
    ) => {
      if (
        !canFetchLyricify(lyricifyQuery) ||
        !globalProviderLimiter.isAvailable("lyricify")
      ) return;
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "Lyricify",
        lyricsType,
        status: "searching",
      });
      if (!lyricifyPromise) {
        lyricifyPromise = globalProviderLimiter
          .schedule("lyricify", async () => {
            const response = await fetchLyricifyLyrics(lyricifyQuery);
            const parsed = response && parseLyricifyLyrics(response, {
              ...metadata,
              durationMs: context.durationMs,
            });
            if (!parsed) return null;
            const { format, ...candidate } = parsed;
            return {
              ...candidate,
              provider: "Lyricify",
              source: `lyricify-${format}`,
            };
          })
          .catch(() => null);
      }
      tasks.push(lyricifyPromise.then((candidate) =>
        candidate?.lyricsType === lyricsType ? candidate : null,
      ));
    };

    // Shared response caches across tiers to avoid duplicate network fetches
    let qqLyricsPromise: Promise<QQMusicLyricsResponse | null> | null = null;
    let deezerLyricsPromise: Promise<DeezerLyricsResponse | null> | null = null;
    let neteaseLyricsPromise: Promise<NeteaseLyricsResponse | null> | null =
      null;
    let musixmatchLyricsPromise: Promise<MusixmatchLyricsResponse | null> | null =
      null;

    const getQQLyrics = () => {
      if (!globalProviderLimiter.isAvailable("qqmusic")) {
        return Promise.resolve(null);
      }
      if (!qqLyricsPromise && context.qqMusicId) {
        qqLyricsPromise = globalProviderLimiter.schedule("qqmusic", () =>
          fetchQQMusicLyrics({ qqMusicId: context.qqMusicId }),
        );
      }
      return qqLyricsPromise || Promise.resolve(null);
    };

    const getDeezerLyrics = () => {
      if (!globalProviderLimiter.isAvailable("deezer")) {
        return Promise.resolve(null);
      }
      if (!deezerLyricsPromise && context.deezerId) {
        deezerLyricsPromise = globalProviderLimiter.schedule("deezer", () =>
          fetchDeezerLyrics({ deezerId: context.deezerId }),
        );
      }
      return deezerLyricsPromise || Promise.resolve(null);
    };

    const getNeteaseLyrics = () => {
      if (!globalProviderLimiter.isAvailable("netease")) {
        return Promise.resolve(null);
      }
      if (!neteaseLyricsPromise && context.neteaseId) {
        neteaseLyricsPromise = globalProviderLimiter.schedule("netease", () =>
          fetchNeteaseLyrics({
            neteaseId: context.neteaseId,
            title: context.title,
            artist,
          }),
        );
      }
      return neteaseLyricsPromise || Promise.resolve(null);
    };

    const getMusixmatchLyrics = () => {
      if (!globalProviderLimiter.isAvailable("musixmatch")) {
        return Promise.resolve(null);
      }
      if (
        !musixmatchLyricsPromise &&
        (context.spotifyId ||
          context.isrc ||
          context.appleMusicId ||
          context.musixmatchId ||
          context.title)
      ) {
        musixmatchLyricsPromise = globalProviderLimiter.schedule("musixmatch", () =>
          fetchMusixmatchLyrics({
            spotifyId: context.spotifyId,
            isrc: context.isrc,
            appleMusicId: context.appleMusicId,
            musixmatchId: context.musixmatchId,
            title: context.title,
            artist,
            artists: context.artists,
            durationMs: context.durationMs,
          }),
        );
      }
      return musixmatchLyricsPromise || Promise.resolve(null);
    };

    let amllDbLyricsPromise: Promise<AmllDbLyricsResponse | null> | null = null;
    const getAmllDbLyrics = () => {
      if (!globalProviderLimiter.isAvailable("amlldb")) {
        return Promise.resolve(null);
      }
      if (
        !amllDbLyricsPromise &&
        (context.neteaseId ||
          context.appleMusicId ||
          context.qqMusicId ||
          context.spotifyId)
      ) {
        amllDbLyricsPromise = globalProviderLimiter.schedule("amlldb", () =>
          fetchAmllDbLyrics({
            neteaseId: context.neteaseId,
            appleMusicId: context.appleMusicId,
            qqMusicId: context.qqMusicId,
            spotifyId: context.spotifyId,
            title: context.title,
            artist,
            artists: context.artists,
            durationMs: context.durationMs,
          }),
        );
      }
      return amllDbLyricsPromise || Promise.resolve(null);
    };

    // ==========================================
    // TIER 1: Word-by-Word Sources (Parallel)
    // ==========================================
    const tier1Tasks: Promise<ResolvedLyricsResult | null>[] = [];
    addLyricifyTask(tier1Tasks, "word");

    // 1. AMLL TTML DB (Hand-curated Word-by-Word TTML)
    if (
      context.neteaseId ||
      context.appleMusicId ||
      context.qqMusicId ||
      context.spotifyId
    ) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "amll-db",
        lyricsType: "word",
        status: "searching",
      });
      tier1Tasks.push(
        (async () => {
          try {
            const res = await getAmllDbLyrics();
            if (res?.ttml) {
              const parsed = parseTtml(res.ttml, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "word",
                  lyrics: parsed,
                  source: "amll-ttml",
                  provider: "amll-db",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 2. lrc.red TTML (ISRC lookup; word timing only)
    if (context.isrc && globalProviderLimiter.isAvailable("lrcred")) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "lrc-red",
        lyricsType: "word",
        status: "searching",
      });
      tier1Tasks.push(
        (async () => {
          try {
            const ttml = await globalProviderLimiter.schedule("lrcred", () =>
              fetchLrcRedTtml(context.isrc!),
            );
            if (ttml) {
              const parsed = parseTtml(ttml, metadata);
              if (hasWordTiming(parsed)) {
                return {
                  lyricsType: "word",
                  lyrics: parsed,
                  source: "lrc-red-ttml",
                  provider: "lrc-red",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 3. QQ Music QRC
    if (context.qqMusicId) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "qqmusic",
        lyricsType: "word",
        status: "searching",
      });
      tier1Tasks.push(
        (async () => {
          try {
            const res = await getQQLyrics();
            if (res?.qrc) {
              const parsed = parseQrc(res.qrc, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "word",
                  lyrics: parsed,
                  source: "qq-qrc",
                  provider: "qqmusic",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 2. Deezer Word-by-Word
    if (context.deezerId) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "deezer",
        lyricsType: "word",
        status: "searching",
      });
      tier1Tasks.push(
        (async () => {
          try {
            const res = await getDeezerLyrics();
            if (
              res?.synchronizedWordByWordLines &&
              res.synchronizedWordByWordLines.length > 0
            ) {
              const parsed = parseDeezerWordLyrics(
                res.synchronizedWordByWordLines,
                metadata,
              );
              if (parsed.length > 0) {
                return {
                  lyricsType: "word",
                  lyrics: parsed,
                  source: "deezer-word",
                  provider: "deezer",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 3. NetEase YRC
    if (context.neteaseId) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "netease",
        lyricsType: "word",
        status: "searching",
      });
      tier1Tasks.push(
        (async () => {
          try {
            const res = await getNeteaseLyrics();
            if (res?.yrc?.lyric) {
              const parsed = parseYrc(res.yrc.lyric, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "word",
                  lyrics: parsed,
                  source: "netease-yrc",
                  provider: "netease",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 4. Musixmatch RichSync
    if (
      context.spotifyId ||
      context.isrc ||
      context.appleMusicId ||
      context.musixmatchId ||
      context.title
    ) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "musixmatch",
        lyricsType: "word",
        status: "searching",
      });
      tier1Tasks.push(
        (async () => {
          try {
            const res = await getMusixmatchLyrics();
            if (res?.richsync) {
              const parsed = parseMusixmatchRichSync(res.richsync, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "word",
                  lyrics: parsed,
                  source: "musixmatch-richsync",
                  provider: "musixmatch",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    if (tier1Tasks.length > 0) {
      const tier1Results = await Promise.allSettled(tier1Tasks);
      // Stop here if the caller hit its deadline or disconnected, rather than
      // returning (and caching) a partial or empty result
      throwIfAborted();
      const tier1Candidates = evaluateLyricsCandidates(
        tier1Results,
        context.durationMs,
      );

      const completeTier1 = tier1Candidates.filter((c) => c.isComplete);
      if (completeTier1.length > 0) {
        completeTier1.sort(compareLyricsCandidates);
        let best = completeTier1[0]!.candidate;

        const otherRefs = tier1Candidates
          .map((c) => c.candidate.lyrics)
          .filter((l) => l !== best.lyrics);

        best = await unmaskCandidate(best, otherRefs, context, metadata, {
          getMusixmatchLyrics,
          getDeezerLyrics,
          getNeteaseLyrics,
          getQQLyrics,
          getAmllDbLyrics,
        });

        best = await enrichCandidateWithTranslationsAndRomaji(best, metadata, {
          getNeteaseLyrics,
          getQQLyrics,
        });

        context.onProgress?.({
          stage: "lyrics_found",
          provider: best.provider,
          lyricsType: best.lyricsType,
          status: "found",
        });
        return best;
      }
    }

    // ==========================================
    // TIER 2: Line-by-Line / LRC Sources (Parallel)
    // ==========================================
    const tier2Tasks: Promise<ResolvedLyricsResult | null>[] = [];
    addLyricifyTask(tier2Tasks, "line");

    // 1. QQ Music Full LRC (Checked via cached response or fcg_query_lyric_new.fcg)
    if (context.qqMusicId) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "qqmusic",
        lyricsType: "line",
        status: "searching",
      });
      tier2Tasks.push(
        (async () => {
          try {
            const cachedRes = await getQQLyrics();
            if (cachedRes?.lrc) {
              const parsed = parseLrc(cachedRes.lrc, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "line",
                  lyrics: parsed,
                  source: "qq-lrc",
                  provider: "qqmusic",
                };
              }
            }
            const fullLrc = await globalProviderLimiter.schedule(
              "qqmusic",
              () => fetchQQMusicFullLrc(context.qqMusicId!),
            );
            if (fullLrc) {
              const parsed = parseLrc(fullLrc, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "line",
                  lyrics: parsed,
                  source: "qq-full-lrc",
                  provider: "qqmusic",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 2. Deezer Synced Lines
    if (context.deezerId) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "deezer",
        lyricsType: "line",
        status: "searching",
      });
      tier2Tasks.push(
        (async () => {
          try {
            const res = await getDeezerLyrics();
            if (res?.synchronizedLines && res.synchronizedLines.length > 0) {
              const parsed = parseDeezerSyncedLines(
                res.synchronizedLines,
                metadata,
              );
              if (parsed.length > 0) {
                return {
                  lyricsType: "line",
                  lyrics: parsed,
                  source: "deezer-synced",
                  provider: "deezer",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 3. NetEase LRC
    if (context.neteaseId) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "netease",
        lyricsType: "line",
        status: "searching",
      });
      tier2Tasks.push(
        (async () => {
          try {
            const res = await getNeteaseLyrics();
            if (res?.lrc?.lyric) {
              const parsed = parseLrc(res.lrc.lyric, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "line",
                  lyrics: parsed,
                  source: "netease-lrc",
                  provider: "netease",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 4. Musixmatch Subtitles
    if (
      context.spotifyId ||
      context.isrc ||
      context.appleMusicId ||
      context.musixmatchId ||
      context.title
    ) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "musixmatch",
        lyricsType: "line",
        status: "searching",
      });
      tier2Tasks.push(
        (async () => {
          try {
            const res = await getMusixmatchLyrics();
            if (res?.subtitles) {
              const parsed = parseMusixmatchSubtitles(res.subtitles, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "line",
                  lyrics: parsed,
                  source: "musixmatch-subtitles",
                  provider: "musixmatch",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 5. LRCLIB Synced LRC
    if (context.title && globalProviderLimiter.isAvailable("lrclib")) {
      context.onProgress?.({
        stage: "lyrics_searching",
        provider: "lrclib",
        lyricsType: "line",
        status: "searching",
      });
      tier2Tasks.push(
        (async () => {
          try {
            const res = await globalProviderLimiter.schedule("lrclib", () =>
              fetchLrclibLyrics({
                title: context.title,
                artist,
                album: context.album,
                durationMs: context.durationMs,
                isrc: context.isrc,
              }),
            );
            if (res?.syncedLyrics) {
              const parsed = parseLrc(res.syncedLyrics, metadata);
              if (parsed.length > 0) {
                return {
                  lyricsType: "line",
                  lyrics: parsed,
                  source: "lrclib",
                  provider: "lrclib",
                };
              }
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    if (tier2Tasks.length > 0) {
      const tier2Results = await Promise.allSettled(tier2Tasks);
      throwIfAborted();
      const tier2Candidates = evaluateLyricsCandidates(
        tier2Results,
        context.durationMs,
      );

      const completeTier2 = tier2Candidates.filter((c) => c.isComplete);
      if (completeTier2.length > 0) {
        completeTier2.sort(compareLyricsCandidates);
        let best = completeTier2[0]!.candidate;

        const otherRefs = tier2Candidates
          .map((c) => c.candidate.lyrics)
          .filter((l) => l !== best.lyrics);

        best = await unmaskCandidate(best, otherRefs, context, metadata, {
          getMusixmatchLyrics,
          getDeezerLyrics,
          getNeteaseLyrics,
          getQQLyrics,
          getAmllDbLyrics,
        });

        best = await enrichCandidateWithTranslationsAndRomaji(best, metadata, {
          getNeteaseLyrics,
          getQQLyrics,
        });

        context.onProgress?.({
          stage: "lyrics_found",
          provider: best.provider,
          lyricsType: best.lyricsType,
          status: "found",
        });
        return best;
      }
    }

    // ==========================================
    // TIER 3: Plain Text Sources (Parallel)
    // ==========================================
    const tier3Tasks: Promise<ResolvedLyricsResult | null>[] = [];
    addLyricifyTask(tier3Tasks, "plain");

    // 1. Deezer Plain
    if (context.deezerId) {
      tier3Tasks.push(
        (async () => {
          try {
            const res = await getDeezerLyrics();
            if (res?.text && !isPlaceholderLyricText(res.text, metadata)) {
              return {
                lyricsType: "plain",
                lyrics: res.text,
                source: "deezer-plain",
                provider: "deezer",
              };
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 2. Musixmatch Plain
    if (
      context.spotifyId ||
      context.isrc ||
      context.appleMusicId ||
      context.musixmatchId ||
      context.title
    ) {
      tier3Tasks.push(
        (async () => {
          try {
            const res = await getMusixmatchLyrics();
            if (
              res?.plainLyrics &&
              !res.track?.instrumental &&
              !isPlaceholderLyricText(res.plainLyrics, metadata)
            ) {
              return {
                lyricsType: "plain",
                lyrics: res.plainLyrics,
                source: "musixmatch-plain",
                provider: "musixmatch",
              };
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    // 3. LRCLIB Plain
    if (context.title && globalProviderLimiter.isAvailable("lrclib")) {
      tier3Tasks.push(
        (async () => {
          try {
            const res = await globalProviderLimiter.schedule("lrclib", () =>
              fetchLrclibLyrics({
                title: context.title,
                artist,
                album: context.album,
                durationMs: context.durationMs,
                isrc: context.isrc,
              }),
            );
            if (
              res?.plainLyrics &&
              !res.instrumental &&
              !isPlaceholderLyricText(res.plainLyrics, metadata)
            ) {
              return {
                lyricsType: "plain",
                lyrics: res.plainLyrics,
                source: "lrclib-plain",
                provider: "lrclib",
              };
            }
          } catch {
            // Ignore error and continue fallback search
          }
          return null;
        })(),
      );
    }

    if (tier3Tasks.length > 0) {
      const tier3Results = await Promise.allSettled(tier3Tasks);
      throwIfAborted();
      const tier3Candidates = evaluateLyricsCandidates(
        tier3Results,
        context.durationMs,
      );

      if (tier3Candidates.length > 0) {
        tier3Candidates.sort(compareLyricsCandidates);
        let best = tier3Candidates[0]!.candidate;

        const otherRefs = tier3Candidates
          .map((c) => c.candidate.lyrics)
          .filter((l) => l !== best.lyrics);

        best = await unmaskCandidate(best, otherRefs, context, metadata, {
          getMusixmatchLyrics,
          getDeezerLyrics,
          getNeteaseLyrics,
          getQQLyrics,
          getAmllDbLyrics,
        });

        best = await enrichCandidateWithTranslationsAndRomaji(best, metadata, {
          getNeteaseLyrics,
          getQQLyrics,
        });

        context.onProgress?.({
          stage: "lyrics_found",
          provider: best.provider,
          lyricsType: best.lyricsType,
          status: "found",
        });
        return best;
      }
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
