import type { SyncedLyricsPayload } from "@repo/types";
import type { NeteaseLyricsResponse } from "../fetchers/netease.js";
import type { QQMusicLyricsResponse } from "../fetchers/qq-music.js";
import {
  convertAmllLinesToCompact,
  convertCompactToAmllLines,
} from "../utils/converter.js";
import { alignTranslationsAndRomaji } from "../utils/translation-matcher.js";
import type { ResolvedLyricsResult } from "./types.js";

function lyricFeatureFlags(lyrics: SyncedLyricsPayload) {
  const annotations = lyrics.map((line) =>
    line.filter((item): item is string => typeof item === "string"),
  );
  return {
    hasTranslation: annotations.some((strings) => Boolean(strings[0])),
    hasRomaji: annotations.some((strings) => Boolean(strings[1])),
  };
}

// Adds translations and romaji from NetEase, then QQ Music
export async function enrichCandidateWithTranslationsAndRomaji(
  candidate: ResolvedLyricsResult,
  metadata: { title: string; artist?: string },
  getters: {
    getNeteaseLyrics: () => Promise<NeteaseLyricsResponse | null>;
    getQQLyrics: () => Promise<QQMusicLyricsResponse | null>;
  },
): Promise<ResolvedLyricsResult> {
  if (!Array.isArray(candidate.lyrics)) {
    return candidate;
  }

  let translationSource: string | null = null;
  let romajiSource: string | null = null;
  let referenceLrc: string | null = null;

  try {
    const [neRes, qqRes] = await Promise.allSettled([
      getters.getNeteaseLyrics(),
      getters.getQQLyrics(),
    ]);

    // 1. Check NetEase for tlyric and romalrc (NetEase translations often have exact line matching with its lrc)
    if (neRes.status === "fulfilled" && neRes.value) {
      if (neRes.value.tlyric?.lyric && !translationSource) {
        translationSource = neRes.value.tlyric.lyric;
        referenceLrc = neRes.value.lrc?.lyric || neRes.value.yrc?.lyric || null;
      }
      if (neRes.value.romalrc?.lyric && !romajiSource) {
        romajiSource = neRes.value.romalrc.lyric;
        if (!referenceLrc) {
          referenceLrc = neRes.value.lrc?.lyric || neRes.value.yrc?.lyric || null;
        }
      }
    }

    // 2. Check QQ Music for tlyric and romaQrc
    if (qqRes.status === "fulfilled" && qqRes.value) {
      if (qqRes.value.tlyric && !translationSource) {
        translationSource = qqRes.value.tlyric;
        referenceLrc = qqRes.value.lrc || qqRes.value.qrc || null;
      }
      if (qqRes.value.romaQrc && !romajiSource) {
        romajiSource = qqRes.value.romaQrc;
        if (!referenceLrc) {
          referenceLrc = qqRes.value.lrc || qqRes.value.qrc || null;
        }
      }
    }
  } catch {
    // Ignore error collecting translation sources
  }

  if (!translationSource && !romajiSource) {
    return {
      ...candidate,
      ...lyricFeatureFlags(candidate.lyrics),
    };
  }

  const amllLines = convertCompactToAmllLines(
    candidate.lyrics as SyncedLyricsPayload,
  );
  const enrichedLines = alignTranslationsAndRomaji(amllLines, {
    translation: translationSource,
    romaji: romajiSource,
    referenceLrc,
    metadata,
  });

  const compactPayload = convertAmllLinesToCompact(
    enrichedLines,
    metadata,
    candidate.provider === "Lyricify",
  );

  const { hasTranslation, hasRomaji } = lyricFeatureFlags(compactPayload);

  return {
    ...candidate,
    lyrics: compactPayload,
    hasTranslation,
    hasRomaji,
  };
}
