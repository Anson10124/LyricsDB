import type { SyncedLyricsPayload } from "@repo/types";
import { globalProviderLimiter } from "@repo/music-resolver";
import type { AmllDbLyricsResponse } from "../fetchers/amll-db.js";
import type { DeezerLyricsResponse } from "../fetchers/deezer.js";
import { fetchLrclibLyrics } from "../fetchers/lrclib.js";
import type { MusixmatchLyricsResponse } from "../fetchers/musixmatch.js";
import type { NeteaseLyricsResponse } from "../fetchers/netease.js";
import type { QQMusicLyricsResponse } from "../fetchers/qq-music.js";
import { optimizeLyricsPayload } from "../utils/converter.js";
import { containsMaskedTokens, fixExplicitText } from "../utils/explicit.js";
import { alignAndUnmaskLyrics } from "../utils/matcher.js";
import type { ResolvedLyricsResult, ResolveLyricsContext } from "./types.js";

// Fills censored words from the other candidates, then the providers' other lyrics,
// then LRCLIB
export async function unmaskCandidate(
  candidate: ResolvedLyricsResult,
  availableReferences: Array<SyncedLyricsPayload | string | null | undefined>,
  context: ResolveLyricsContext,
  metadata: { title: string; artist?: string },
  getters: {
    getMusixmatchLyrics: () => Promise<MusixmatchLyricsResponse | null>;
    getDeezerLyrics: () => Promise<DeezerLyricsResponse | null>;
    getNeteaseLyrics: () => Promise<NeteaseLyricsResponse | null>;
    getQQLyrics: () => Promise<QQMusicLyricsResponse | null>;
    getAmllDbLyrics?: () => Promise<AmllDbLyricsResponse | null>;
  },
  // Pass false when LRCLIB's lyrics are already among the references
  { askLrclib = true }: { askLrclib?: boolean } = {},
): Promise<ResolvedLyricsResult> {
  if (!containsMaskedTokens(candidate.lyrics)) {
    return candidate;
  }

  const references: Array<SyncedLyricsPayload | string | null | undefined> = [
    ...availableReferences,
  ];

  // Check cached provider responses for plain/synced text references
  try {
    const [mmRes, dzRes, neRes, qqRes, amllRes] = await Promise.allSettled([
      getters.getMusixmatchLyrics(),
      getters.getDeezerLyrics(),
      getters.getNeteaseLyrics(),
      getters.getQQLyrics(),
      getters.getAmllDbLyrics ? getters.getAmllDbLyrics() : Promise.resolve(null),
    ]);

    if (mmRes.status === "fulfilled" && mmRes.value) {
      if (mmRes.value.plainLyrics) references.push(mmRes.value.plainLyrics);
      if (mmRes.value.subtitles) references.push(mmRes.value.subtitles);
      if (mmRes.value.richsync) references.push(mmRes.value.richsync);
    }
    if (dzRes.status === "fulfilled" && dzRes.value) {
      if (dzRes.value.text) references.push(dzRes.value.text);
      if (dzRes.value.synchronizedLines) {
        references.push(
          dzRes.value.synchronizedLines.map((l) => l.line).join("\n"),
        );
      }
    }
    if (neRes.status === "fulfilled" && neRes.value) {
      if (neRes.value.lrc?.lyric) references.push(neRes.value.lrc.lyric);
      if (neRes.value.yrc?.lyric) references.push(neRes.value.yrc.lyric);
    }
    if (qqRes.status === "fulfilled" && qqRes.value) {
      if (qqRes.value.lrc) references.push(qqRes.value.lrc);
    }
    if (amllRes?.status === "fulfilled" && amllRes.value?.ttml) {
      references.push(amllRes.value.ttml);
    }
  } catch {
    // Ignore error collecting background cached responses
  }

  let unmasked = alignAndUnmaskLyrics(candidate.lyrics, references);
  let lyricsResult = unmasked.lyrics;

  // If still has masked tokens and LRCLIB is available, fetch LRCLIB for clean text
  if (
    askLrclib &&
    containsMaskedTokens(lyricsResult) &&
    context.title &&
    globalProviderLimiter.isAvailable("lrclib")
  ) {
    try {
      const lrclibRes = await globalProviderLimiter.schedule("lrclib", () =>
        fetchLrclibLyrics({
          title: context.title,
          artist: context.artist || context.artists?.[0],
          album: context.album,
          durationMs: context.durationMs,
          isrc: context.isrc,
        }),
      );
      if (lrclibRes?.syncedLyrics) references.push(lrclibRes.syncedLyrics);
      if (lrclibRes?.plainLyrics) references.push(lrclibRes.plainLyrics);

      unmasked = alignAndUnmaskLyrics(lyricsResult, references);
      lyricsResult = unmasked.lyrics;
    } catch {
      // Ignore LRCLIB fallback error
    }
  }

  if (Array.isArray(lyricsResult)) {
    lyricsResult = optimizeLyricsPayload(
      lyricsResult as SyncedLyricsPayload,
      metadata,
      undefined,
      undefined,
      candidate.provider === "Lyricify",
    );
  } else if (typeof lyricsResult === "string") {
    lyricsResult = fixExplicitText(lyricsResult);
  }

  return {
    ...candidate,
    lyrics: lyricsResult,
  };
}
