import type { LyricLine } from "@applemusic-like-lyrics/lyric";
import type { SyncedLyricsPayload } from "@repo/types";
import type { NeteaseLyricsResponse } from "../fetchers/netease.js";
import type { QQMusicLyricsResponse } from "../fetchers/qq-music.js";
import {
  convertAmllLinesToCompact,
  convertCompactToAmllLines,
} from "../utils/converter.js";
import { detectLyricsLanguage } from "../utils/language.js";
import { annotationLayerCandidates, type LyricLayerCandidate } from "../utils/layers.js";
import { alignTranslationsAndRomaji } from "../utils/translation-matcher.js";
import type { ResolvedLyricsResult } from "./types.js";

// How many more lines QQ's translation must fill before it replaces NetEase's
const QQ_SWITCH_MIN_LINES = 2;
const QQ_SWITCH_MIN_SHARE = 0.1;

function lyricFeatureFlags(lyrics: SyncedLyricsPayload) {
  const annotations = lyrics.map((line) =>
    line.filter((item): item is string => typeof item === "string"),
  );
  return {
    hasTranslation: annotations.some((strings) => Boolean(strings[0])),
    hasRomaji: annotations.some((strings) => Boolean(strings[1])),
  };
}

export interface AnnotationSources {
  translation: string | null;
  translationProvider: "netease" | "qqmusic" | null;
  romaji: string | null;
  romajiProvider: "netease" | "qqmusic" | null;
  // The original-language lyrics the translation/romaji lines were written for
  referenceLrc: string | null;
}

// Picks the translation and romaji files, NetEase's first (its translations are
// mostly written by people; QQ's are often machine-made), then QQ's. keepsTranslation
// leaves the translation out, for lyrics that bring their own.
export function pickAnnotationSources(
  netease: NeteaseLyricsResponse | null | undefined,
  qq: QQMusicLyricsResponse | null | undefined,
  keepsTranslation: boolean,
  first: "netease" | "qqmusic" = "netease",
): AnnotationSources {
  const sources: AnnotationSources = {
    translation: null,
    translationProvider: null,
    romaji: null,
    romajiProvider: null,
    referenceLrc: null,
  };

  const neteaseFiles = netease && {
    provider: "netease" as const,
    translation: netease.tlyric?.lyric,
    romaji: netease.romalrc?.lyric,
    reference: netease.lrc?.lyric || netease.yrc?.lyric || null,
  };
  const qqFiles = qq && {
    provider: "qqmusic" as const,
    translation: qq.tlyric,
    romaji: qq.romaQrc,
    reference: qq.lrc || qq.qrc || null,
  };
  const order = first === "qqmusic" ? [qqFiles, neteaseFiles] : [neteaseFiles, qqFiles];

  for (const files of order) {
    if (!files) continue;
    if (files.translation && !sources.translation && !keepsTranslation) {
      sources.translation = files.translation;
      sources.translationProvider = files.provider;
      sources.referenceLrc = files.reference;
    }
    if (files.romaji && !sources.romaji) {
      sources.romaji = files.romaji;
      sources.romajiProvider = files.provider;
      sources.referenceLrc ??= files.reference;
    }
  }

  return sources;
}

const translatedCount = (lines: LyricLine[]) =>
  lines.filter((line) => line.translatedLyric).length;

// pickAnnotationSources, except that QQ's translation replaces NetEase's when it
// fills clearly more of these lines: NetEase's own lyrics sometimes merge or drop
// lines, and its translation then has nothing for them.
export function chooseAnnotationSources(
  lines: LyricLine[],
  netease: NeteaseLyricsResponse | null | undefined,
  qq: QQMusicLyricsResponse | null | undefined,
  keepsTranslation: boolean,
  metadata: { title: string; artist?: string },
): AnnotationSources {
  const preferred = pickAnnotationSources(netease, qq, keepsTranslation);
  const other = pickAnnotationSources(netease, qq, keepsTranslation, "qqmusic");
  if (
    !preferred.translation ||
    !other.translation ||
    preferred.translationProvider === other.translationProvider
  ) {
    return preferred;
  }

  const filled = (sources: AnnotationSources) =>
    translatedCount(
      alignTranslationsAndRomaji(lines, {
        translation: sources.translation,
        referenceLrc: sources.referenceLrc,
        metadata,
      }),
    );
  const margin = Math.max(
    QQ_SWITCH_MIN_LINES,
    Math.ceil(lines.length * QQ_SWITCH_MIN_SHARE),
  );
  // QQ first throughout, so romaji and the reference lyrics come from the same
  // provider whenever QQ has romaji
  return filled(other) >= filled(preferred) + margin ? other : preferred;
}

// Adds translations and romaji from NetEase or QQ Music (see pickAnnotationSources).
// Apple Music's own translations belong to its lines, so a song that has them
// keeps exactly those.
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

  const keepsTranslation =
    candidate.provider === "apple-music" &&
    lyricFeatureFlags(candidate.lyrics).hasTranslation;

  const amllLines = convertCompactToAmllLines(
    candidate.lyrics as SyncedLyricsPayload,
  );
  let sources: AnnotationSources = {
    translation: null,
    translationProvider: null,
    romaji: null,
    romajiProvider: null,
    referenceLrc: null,
  };
  // Every file either provider sent, as layers, including the ones not picked
  // for the inline strings below
  let layers: LyricLayerCandidate[] = [];

  try {
    const [neRes, qqRes] = await Promise.allSettled([
      getters.getNeteaseLyrics(),
      getters.getQQLyrics(),
    ]);
    const netease = neRes.status === "fulfilled" ? neRes.value : null;
    const qq = qqRes.status === "fulfilled" ? qqRes.value : null;
    sources = chooseAnnotationSources(
      amllLines,
      netease,
      qq,
      keepsTranslation,
      metadata,
    );
    layers = annotationLayerCandidates(
      netease,
      qq,
      detectLyricsLanguage(candidate.lyrics).language,
      metadata,
    );
  } catch {
    // Ignore error collecting translation sources
  }

  const {
    translation: translationSource,
    romaji: romajiSource,
    referenceLrc,
  } = sources;

  if (!translationSource && !romajiSource) {
    return {
      ...candidate,
      ...lyricFeatureFlags(candidate.lyrics),
      layers,
    };
  }

  const enrichedLines = alignTranslationsAndRomaji(amllLines, {
    translation: translationSource,
    romaji: romajiSource,
    referenceLrc,
    metadata,
  });

  if (keepsTranslation) {
    // Aligning romaji also spreads translations over lines without one
    enrichedLines.forEach((line, i) => {
      line.translatedLyric = amllLines[i]!.translatedLyric;
    });
  }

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
    layers,
  };
}
