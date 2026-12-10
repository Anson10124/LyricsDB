import type {
  CompactLyricLine,
  CompactLyricWord,
  SyncedLyricsPayload,
} from "@repo/types";
import type { NeteaseLyricsResponse } from "../fetchers/netease.js";
import type { QQMusicLyricsResponse } from "../fetchers/qq-music.js";
import { convertCompactToAmllLines } from "../utils/amll-lines.js";
import { readLyricFileTags, stripInfoLines } from "../utils/info-lines.js";
import {
  alignTranslationsAndRomaji,
  parseRomajiSource,
  parseTimestampedLines,
} from "../utils/translation-matcher.js";
import { type AnnotationSources, chooseAnnotationSources } from "./enrich.js";

// Providers whose own files can carry translations or romaji (TTML, Deezer's
// lineTranslated, Lyricify's translation lines). Lyrics from any other provider
// only ever got their translations and romaji from NetEase or QQ Music.
const NATIVE_ANNOTATION_PROVIDERS = new Set([
  "apple-music",
  "amll-db",
  "deezer",
  "Lyricify",
]);

// Below this share of NetEase/QQ-traceable lines, Apple Music translations are
// taken to be Apple's own
const APPLE_TRACEABLE_SHARE = 0.5;

// Shorter strings appear inside other lines by chance, so they must match whole
const MIN_PIECE_LENGTH = 3;

export interface RealignStoredLyricsOptions {
  provider: string | null;
  metadata: { title: string; artist?: string };
  netease?: NeteaseLyricsResponse | null;
  qq?: QQMusicLyricsResponse | null;
}

export interface RealignStoredLyricsResult {
  lyrics: SyncedLyricsPayload;
  // Index in the stored payload of every line the cleanup removed
  removedLines: number[];
  sources: AnnotationSources;
  // Apple Music lyrics whose translations are Apple's own, left exactly as stored
  keepsTranslation: boolean;
  // Stored strings left in place: the provider's own, or ones with no NetEase/QQ
  // file to realign them from
  keptStored: { translation: number; romaji: number };
  hasTranslation: boolean;
  hasRomaji: boolean;
}

function lineWords(line: CompactLyricLine): CompactLyricWord[] {
  return line.filter((item): item is CompactLyricWord => Array.isArray(item));
}

function lineAnnotations(line: CompactLyricLine): [string, string] {
  const strings = line.filter((item): item is string => typeof item === "string");
  return [strings[0] ?? "", strings[1] ?? ""];
}

// Same shape convertAmllLinesToCompact writes: the strings only when one is set
function withAnnotations(
  words: CompactLyricWord[],
  translation: string,
  romaji: string,
): CompactLyricLine {
  return translation || romaji ? [...words, translation, romaji] : [...words];
}

const squash = (text: string) => text.replace(/\s+/g, "");

// Whether a stored string is a NetEase/QQ line, or a piece of one that bracket
// splitting or distributeMultiLineTranslations cut out of it
function isTraceable(text: string, sourceTexts: string[]): boolean {
  const target = squash(text);
  if (!target) return false;
  return sourceTexts.some((source) => {
    const candidate = squash(source);
    return (
      candidate === target ||
      (target.length >= MIN_PIECE_LENGTH && candidate.includes(target))
    );
  });
}

function translationTexts(
  netease: NeteaseLyricsResponse | null,
  qq: QQMusicLyricsResponse | null,
  metadata: RealignStoredLyricsOptions["metadata"],
): string[] {
  return [netease?.tlyric?.lyric, qq?.tlyric]
    .filter((text): text is string => Boolean(text))
    .flatMap((text) => parseTimestampedLines(text, metadata).map((l) => l.text));
}

function romajiTexts(
  netease: NeteaseLyricsResponse | null,
  qq: QQMusicLyricsResponse | null,
  metadata: RealignStoredLyricsOptions["metadata"],
): string[] {
  return [netease?.romalrc?.lyric, qq?.romaQrc]
    .filter((text): text is string => Boolean(text))
    .flatMap((text) => parseRomajiSource(text, metadata).map((l) => l.text));
}

// The lyric file the stored lines came from, for its [ti:]/[ar:] tags
function providerFileTags(
  provider: string | null,
  netease: NeteaseLyricsResponse | null,
  qq: QQMusicLyricsResponse | null,
) {
  if (provider === "qqmusic") return readLyricFileTags(qq?.qrc || qq?.lrc || "");
  if (provider === "netease") return readLyricFileTags(netease?.lrc?.lyric || "");
  return {};
}

// Re-runs the info-line cleanup and translation/romaji alignment on lyrics that
// were stored by an older engine, given fresh NetEase and QQ Music responses.
// Every kept line keeps its stored words exactly: only lines are removed and the
// translation and romaji strings change. It repairs, never adds: lyrics without
// translations (or romaji) get none, strings with no NetEase/QQ file to realign
// them from stay as stored, and so do strings the provider brought itself.
export function realignStoredLyrics(
  payload: SyncedLyricsPayload,
  options: RealignStoredLyricsOptions,
): RealignStoredLyricsResult {
  const { provider, metadata } = options;
  const netease = options.netease ?? null;
  const qq = options.qq ?? null;

  const cleaned = stripInfoLines(payload, {
    ...metadata,
    ...providerFileTags(provider, netease, qq),
  });
  const keptIndexes = cleaned.map((line) => payload.indexOf(line));
  if (keptIndexes.some((index) => index < 0)) {
    throw new Error("Info-line cleanup changed a line instead of removing it");
  }
  const kept = new Set(keptIndexes);
  const removedLines = payload.flatMap((_, i) => (kept.has(i) ? [] : [i]));

  const words = cleaned.map(lineWords);
  const stored = cleaned.map(lineAnnotations);
  const native = NATIVE_ANNOTATION_PROVIDERS.has(provider ?? "");

  // Which stored strings a NetEase/QQ file explains. A provider without its own
  // translations or romaji got every one of them from NetEase/QQ.
  const traceAgainst = (texts: string[], pick: (a: [string, string]) => string) =>
    native ? stored.map((a) => isTraceable(pick(a), texts)) : stored.map(() => true);
  const sourceTranslations = translationTexts(netease, qq, metadata);
  const sourceRomaji = romajiTexts(netease, qq, metadata);
  const translationTraced = traceAgainst(sourceTranslations, ([t]) => t);
  const romajiTraced = traceAgainst(sourceRomaji, ([, r]) => r);

  // Apple's own translations rule out NetEase/QQ ones (see enrich.ts). Lines a
  // NetEase/QQ file explains mean Apple had none and the engine added them.
  const translated = stored.filter(([t]) => t).length;
  const traced = stored.filter(([t], i) => t && translationTraced[i]).length;
  const keepsTranslation =
    provider === "apple-music" &&
    translated > 0 &&
    traced / translated < APPLE_TRACEABLE_SHARE;

  // The strings each line starts with when a file replaces them: a provider's own
  // strings stay (all of Apple's, when keepsTranslation), the rest are realigned
  const replaceableTranslation = stored.map(([t], i) =>
    t && !keepsTranslation && (provider === "apple-music" || translationTraced[i]) ? "" : t,
  );
  const replaceableRomaji = stored.map(([, r], i) => (romajiTraced[i] ? "" : r));

  // Lyrics that had no translation keep having none, so leave the file out
  const sources = chooseAnnotationSources(
    convertCompactToAmllLines(
      words.map((w, i) => withAnnotations(w, replaceableTranslation[i]!, "")),
    ),
    netease,
    qq,
    keepsTranslation || translated === 0,
    metadata,
  );
  if (!stored.some(([, r]) => r)) sources.romaji = null;
  if (!sources.translation) sources.translationProvider = null;
  if (!sources.romaji) sources.romajiProvider = null;

  // The strings each line starts with; alignment only fills the empty ones
  const startTranslation = sources.translation
    ? replaceableTranslation
    : stored.map(([t]) => t);
  const startRomaji = sources.romaji ? replaceableRomaji : stored.map(([, r]) => r);

  const amllLines = convertCompactToAmllLines(
    words.map((w, i) => withAnnotations(w, startTranslation[i]!, startRomaji[i]!)),
  );
  if (amllLines.length !== cleaned.length) {
    throw new Error("A stored line has no words");
  }

  const aligned =
    sources.translation || sources.romaji
      ? alignTranslationsAndRomaji(amllLines, {
          translation: sources.translation,
          romaji: sources.romaji,
          referenceLrc: sources.referenceLrc,
          metadata,
        })
      : amllLines;

  // A kept string stays on its line even where alignment spread another over it.
  // Next to kept strings, an empty line only takes a string that comes from the
  // NetEase/QQ file, not a piece split off a kept one. Without a file, the stored
  // strings stay.
  const keepsSomeTranslation = startTranslation.some(Boolean);
  const keepsSomeRomaji = startRomaji.some(Boolean);
  const realigned = (
    file: string | null,
    start: string,
    storedText: string,
    alignedText: string | undefined,
    sourceTexts: string[] | null,
  ) => {
    if (!file) return storedText;
    if (start) return start;
    if (!alignedText) return "";
    return !sourceTexts || isTraceable(alignedText, sourceTexts) ? alignedText : "";
  };
  const lyrics = words.map((w, i) =>
    withAnnotations(
      w,
      realigned(
        sources.translation,
        startTranslation[i]!,
        stored[i]![0],
        aligned[i]!.translatedLyric,
        keepsSomeTranslation ? sourceTranslations : null,
      ),
      realigned(
        sources.romaji,
        startRomaji[i]!,
        stored[i]![1],
        aligned[i]!.romanLyric,
        keepsSomeRomaji ? sourceRomaji : null,
      ),
    ),
  );

  return {
    lyrics,
    removedLines,
    sources,
    keepsTranslation,
    keptStored: {
      translation: sources.translation
        ? startTranslation.filter(Boolean).length
        : translated,
      romaji: sources.romaji
        ? startRomaji.filter(Boolean).length
        : stored.filter(([, r]) => r).length,
    },
    hasTranslation: lyrics.some((line) => Boolean(lineAnnotations(line)[0])),
    hasRomaji: lyrics.some((line) => Boolean(lineAnnotations(line)[1])),
  };
}
