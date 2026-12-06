import type { LyricsType } from "@repo/types";
import { globalProviderLimiter } from "@repo/music-resolver";
import { canFetchLyricify, fetchLyricifyLyrics } from "../fetchers/lyricify.js";
import { parseLyricifyLyrics } from "../parsers/lyricify.js";
import { timeSource } from "./time-source.js";
import type { ResolvedLyricsResult, ResolveLyricsContext } from "./types.js";

// Lyricify answers with one timing type, so it is fetched once per lookup and its
// result only counts in the tier of that type
export function createLyricifyTasks(
  context: ResolveLyricsContext,
  artist: string | undefined,
  metadata: { title: string; artist?: string },
) {
  const lyricifyQuery = {
    ...context,
    artists: context.artists?.length
      ? context.artists
      : artist
        ? [artist]
        : undefined,
  };
  let lyricifyPromise: Promise<ResolvedLyricsResult | null> | null = null;
  return (
    tasks: Promise<ResolvedLyricsResult | null>[],
    lyricsType: LyricsType,
  ) => {
    if (
      !canFetchLyricify(lyricifyQuery) ||
      !globalProviderLimiter.isAvailable("lyricify")
    ) return;
    const startedAt = Date.now();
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
    tasks.push(
      timeSource(
        context,
        "Lyricify",
        lyricsType,
        lyricifyPromise.then((candidate) =>
          candidate?.lyricsType === lyricsType ? candidate : null,
        ),
        startedAt,
      ),
    );
  };
}
