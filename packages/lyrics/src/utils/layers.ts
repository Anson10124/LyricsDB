import type { LyricLine } from "@applemusic-like-lyrics/lyric";
import {
  layerLanguageTag,
  type CompactLyricWord,
  type LyricLayerAuthorship,
  type LyricLayerKind,
  SINGERS_LAYER_KIND,
  type StoredLyricLayerKind,
  type LyricLayerLine,
  type LyricLayerMeta,
  type LyricLayerSourceLine,
  type SyncedLyricsPayload,
} from "@repo/types";
import type { NeteaseLyricsResponse } from "../fetchers/netease.js";
import type { QQMusicLyricsResponse } from "../fetchers/qq-music.js";
import { parseTtmlLayers } from "../parsers/ttml-layers.js";
import { convertCompactToAmllLines } from "./amll-lines.js";
import { chineseScript, detectLyricsLanguage, detectTextLanguage } from "./language.js";
import type { SelectableLayer } from "./layer-select.js";
import { projectSingersLayer } from "./singers.js";
import {
  alignTranslationsAndRomaji,
  parseRomajiSource,
  parseTimestampedLines,
  type RomajiLineMatch,
  type TimestampedLine,
} from "./translation-matcher.js";

// Translations and pronunciations as layers (see @repo/types layers): what each
// source gave, kept whole, and its projection onto a track's lyrics.

// A layer before it is stored: one language from one source
export interface LyricLayerCandidate<
  Kind extends StoredLyricLayerKind = StoredLyricLayerKind,
> {
  // "singers" holds who sings each line (see utils/singers)
  kind: Kind;
  lang: string;
  sourceLang: string | null;
  source: string;
  authorship: LyricLayerAuthorship;
  sourceLines: LyricLayerSourceLine[];
  meta: LyricLayerMeta;
}

export interface LayerProjection {
  // One entry per line of the lyrics
  lines: LyricLayerLine[];
  // Share of the lyrics' lines that got text, 0 to 1 (see layerCoverage)
  coverage: number;
}

type Metadata = { title?: string; artist?: string };

// The stored tag of a translation, from its own text: Chinese by its script
// ("zh-Hans" / "zh-Hant"), anything else by detectTextLanguage; "und" if unclear
function translationLanguage(lines: LyricLayerSourceLine[]): string {
  const text = lines.map((l) => l.text).join("\n");
  const detected = detectTextLanguage(text);
  if (detected.language === "zh" || detected.script === "Hani") {
    return `zh-${chineseScript(text) ?? "Hans"}`;
  }
  return detected.language ?? "und";
}

// A pronunciation is tagged by the language it reads and its script: romaji of
// Japanese lyrics is "ja-Latn". Pinyin and Jyutping get their variant once the
// lyrics' language tells them apart, so Chinese stays plain "zh-Latn" here.
function pronunciationLanguage(lyricsLanguage: string | null | undefined): string {
  return `${lyricsLanguage || "und"}-Latn`;
}

// Lyrics already in Latin script have no use for a Latin pronunciation: what
// NetEase and QQ send for them is the lyrics again, or stray lines
const LATIN_LANGUAGES = new Set(["en", "es", "fr", "de", "it", "pt"]);
const needsPronunciation = (lyricsLanguage: string | null | undefined) =>
  !lyricsLanguage || !LATIN_LANGUAGES.has(lyricsLanguage);

const fromTimestamped = (lines: TimestampedLine[]): LyricLayerSourceLine[] =>
  lines.map((l) => ({
    startMs: l.startTime,
    text: l.text,
    ...(l.originalText ? { originalText: l.originalText } : {}),
  }));

const fromRomaji = (lines: RomajiLineMatch[]): LyricLayerSourceLine[] =>
  lines.map((l) => ({
    startMs: l.startTime,
    text: l.text,
    ...(l.originalText ? { originalText: l.originalText } : {}),
    ...(l.words?.length
      ? {
          words: l.words.map((w) => ({
            startMs: w.startTime,
            endMs: w.endTime,
            text: w.word,
          })),
        }
      : {}),
  }));

interface AnnotationFiles {
  source: "netease" | "qqmusic";
  translation: string | null | undefined;
  translationAuthorship: LyricLayerAuthorship;
  romaji: string | null | undefined;
  // The original-language lyrics both were written for
  reference: string | null | undefined;
}

// Every translation and romaji file NetEase and QQ Music sent, one layer each,
// each read against its own provider's lyrics. NetEase's translations are
// mostly written by people; QQ's are often machine-made.
export function annotationLayerCandidates(
  netease: NeteaseLyricsResponse | null | undefined,
  qq: QQMusicLyricsResponse | null | undefined,
  lyricsLanguage: string | null | undefined,
  metadata: Metadata,
): LyricLayerCandidate[] {
  const files: AnnotationFiles[] = [];
  if (netease) {
    files.push({
      source: "netease",
      translation: netease.tlyric?.lyric,
      translationAuthorship: "human",
      romaji: netease.romalrc?.lyric,
      reference: netease.lrc?.lyric || netease.yrc?.lyric,
    });
  }
  if (qq) {
    files.push({
      source: "qqmusic",
      translation: qq.tlyric,
      translationAuthorship: "unknown",
      romaji: qq.romaQrc,
      reference: qq.lrc || qq.qrc,
    });
  }

  const candidates: LyricLayerCandidate[] = [];
  for (const file of files) {
    const reference = file.reference || undefined;
    if (file.translation) {
      const sourceLines = fromTimestamped(
        parseTimestampedLines(file.translation, metadata, reference),
      );
      if (sourceLines.length > 0) {
        candidates.push({
          kind: "translation",
          lang: translationLanguage(sourceLines),
          sourceLang: null,
          source: file.source,
          authorship: file.translationAuthorship,
          sourceLines,
          meta: {},
        });
      }
    }
    if (file.romaji && needsPronunciation(lyricsLanguage)) {
      const sourceLines = fromRomaji(parseRomajiSource(file.romaji, metadata, reference));
      if (sourceLines.length > 0) {
        candidates.push({
          kind: "pronunciation",
          lang: pronunciationLanguage(lyricsLanguage),
          sourceLang: null,
          source: file.source,
          authorship: "unknown",
          sourceLines,
          meta: {},
        });
      }
    }
  }
  return candidates;
}

// Every translation and transliteration in a TTML file (Apple Music, AMLL TTML
// DB). Apple's "replacement" entries are the same lyrics in another script, not
// a translation, and are left out.
export function ttmlLayerCandidates(
  ttml: string,
  source: string,
  lyricsLanguage: string | null | undefined,
): LyricLayerCandidate[] {
  const candidates: LyricLayerCandidate[] = [];
  for (const layer of parseTtmlLayers(ttml).layers) {
    if (layer.type === "replacement" || layer.lines.length === 0) continue;
    const sourceLines: LyricLayerSourceLine[] = layer.lines.map((line) => ({
      startMs: line.startMs,
      endMs: line.endMs,
      text: line.text,
      originalText: line.originalText,
      key: line.key,
      ...(line.background ? { background: true } : {}),
      ...(line.words ? { words: line.words } : {}),
    }));
    const lang =
      (layer.lang && layerLanguageTag(layer.lang)) ||
      (layer.kind === "translation"
        ? translationLanguage(sourceLines)
        : pronunciationLanguage(lyricsLanguage));
    const meta: LyricLayerMeta = {};
    if (layer.type) meta.appleType = layer.type;
    if (layer.keyMapping !== "key") meta.keyMapping = layer.keyMapping;
    candidates.push({
      kind: layer.kind,
      lang,
      sourceLang: layer.lang,
      source,
      authorship: layer.automatic ? "machine" : source === "apple-music" ? "human" : "unknown",
      sourceLines,
      meta,
    });
  }
  return candidates;
}

const lineWords = (line: SyncedLyricsPayload[number]): CompactLyricWord[] =>
  Array.isArray(line) ? line.filter((item): item is CompactLyricWord => Array.isArray(item)) : [];

// The translation and romaji a source wrote into its own lines (Lyricify,
// Deezer), as layers. They already sit on the right lines, so each source line
// carries that line's start and text.
export function inlineLayerCandidates(
  lyrics: SyncedLyricsPayload,
  source: string,
  lyricsLanguage: string | null | undefined,
): LyricLayerCandidate<LyricLayerKind>[] {
  const byKind: Record<LyricLayerKind, LyricLayerSourceLine[]> = {
    translation: [],
    pronunciation: [],
  };
  for (const line of lyrics) {
    const words = lineWords(line);
    if (words.length === 0) continue;
    const strings = line.filter((item): item is string => typeof item === "string");
    const base = {
      startMs: words[0]![1],
      originalText: words.map((w) => w[3]).join("").trim(),
      ...(words[0]![0] === 2 || words[0]![0] === 4 ? { background: true } : {}),
    };
    if (strings[0]?.trim()) byKind.translation.push({ ...base, text: strings[0].trim() });
    if (strings[1]?.trim()) byKind.pronunciation.push({ ...base, text: strings[1].trim() });
  }
  const candidates: LyricLayerCandidate<LyricLayerKind>[] = [];
  for (const kind of ["translation", "pronunciation"] as const) {
    const sourceLines = byKind[kind];
    if (sourceLines.length === 0) continue;
    if (kind === "pronunciation" && !needsPronunciation(lyricsLanguage)) continue;
    candidates.push({
      kind,
      lang:
        kind === "translation"
          ? translationLanguage(sourceLines)
          : pronunciationLanguage(lyricsLanguage),
      sourceLang: null,
      source,
      authorship: "unknown",
      sourceLines,
      meta: {},
    });
  }
  return candidates;
}

// The inline translation and romaji of a track that has no layers of that
// kind yet (saved before layers existed), as layers to choose from. They sit
// on their lines already; the language is read from the text, and the source
// is unknown ("legacy").
export function inlineLegacyLayers(
  lyrics: SyncedLyricsPayload,
  lyricsLanguage: string | null | undefined,
): SelectableLayer[] {
  const slots = { translation: [] as LyricLayerLine[], pronunciation: [] as LyricLayerLine[] };
  const texts = { translation: [] as LyricLayerSourceLine[], pronunciation: [] as LyricLayerSourceLine[] };
  let wordLines = 0;
  for (const line of lyrics) {
    const words = lineWords(line);
    const strings = line.filter((item): item is string => typeof item === "string");
    if (words.length > 0) wordLines++;
    const translation = words.length > 0 ? strings[0]?.trim() || null : null;
    const romaji = words.length > 0 ? strings[1]?.trim() || null : null;
    slots.translation.push(translation);
    slots.pronunciation.push(romaji);
    if (translation) texts.translation.push({ startMs: words[0]![1], text: translation });
    if (romaji) texts.pronunciation.push({ startMs: words[0]![1], text: romaji });
  }

  const layers: SelectableLayer[] = [];
  for (const kind of ["translation", "pronunciation"] as const) {
    if (texts[kind].length === 0 || wordLines === 0) continue;
    layers.push({
      id: null,
      kind,
      lang:
        kind === "translation"
          ? translationLanguage(texts[kind])
          : pronunciationLanguage(lyricsLanguage ?? detectLyricsLanguage(lyrics).language),
      source: "legacy",
      authorship: "unknown",
      status: "ok",
      coverage: texts[kind].length / wordLines,
      lines: slots[kind],
    });
  }
  return layers;
}

const lyricLineText = (line: SyncedLyricsPayload[number]): string =>
  lineWords(line)
    .map((w) => w[3])
    .join("");

// Share of the lyrics' lines a layer fills, 0 to 1. In a song in another script,
// lines in Latin letters (the English lines of a K-pop song) usually have no
// translation or pronunciation on purpose, so an empty one of those isn't missing.
export function layerCoverage(
  lyrics: SyncedLyricsPayload,
  lines: readonly LyricLayerLine[],
): number {
  const { script } = detectLyricsLanguage(lyrics);
  const latinSong = !script || script === "Latn";
  let filled = 0;
  let missing = 0;
  lyrics.forEach((line, i) => {
    if (lineWords(line).length === 0) return;
    if (lines[i]) filled++;
    else if (latinSong || /[^\P{L}\p{Script=Latin}]/u.test(lyricLineText(line))) missing++;
  });
  return filled > 0 ? filled / (filled + missing) : 0;
}

// Projects a layer onto lyrics with the matcher that fills the inline
// translation and romaji (time, text against originalText, ad-libs, background
// lines), so a layer lands where the inline strings would.
export function projectLayer(
  lyrics: SyncedLyricsPayload,
  layer: Pick<LyricLayerCandidate, "kind" | "sourceLines">,
  metadata: Metadata = {},
): LayerProjection {
  if (layer.kind === SINGERS_LAYER_KIND) return projectSingersLayer(lyrics, layer.sourceLines);
  const lines: LyricLayerLine[] = lyrics.map(() => null);
  // convertCompactToAmllLines skips lines without words: remember which are kept
  const kept = lyrics.flatMap((line, i) => (lineWords(line).length > 0 ? [i] : []));
  const amllLines: LyricLine[] = convertCompactToAmllLines(lyrics).map((line) => ({
    ...line,
    translatedLyric: "",
    romanLyric: "",
    words: line.words.map((w) => ({ ...w, romanWord: "" })),
  }));
  if (amllLines.length === 0 || amllLines.length !== kept.length || layer.sourceLines.length === 0) {
    return { lines, coverage: 0 };
  }

  const aligned =
    layer.kind === "translation"
      ? alignTranslationsAndRomaji(amllLines, {
          translationLines: layer.sourceLines.map((l) => ({
            startTime: l.startMs,
            text: l.text,
            ...(l.originalText ? { originalText: l.originalText } : {}),
          })),
          metadata,
        })
      : alignTranslationsAndRomaji(amllLines, {
          romajiLines: layer.sourceLines.map((l) => ({
            startTime: l.startMs,
            text: l.text,
            ...(l.originalText ? { originalText: l.originalText } : {}),
            ...(l.words
              ? { words: l.words.map((w) => ({ startTime: w.startMs, endTime: w.endMs, word: w.text })) }
              : {}),
          })),
          metadata,
        });

  aligned.forEach((line, i) => {
    const text = (layer.kind === "translation" ? line.translatedLyric : line.romanLyric)?.trim();
    if (!text) return;
    lines[kept[i]!] = text;
  });
  return { lines, coverage: layerCoverage(lyrics, lines) };
}

// Postgres can't store U+0000 in jsonb or text, and a few NetEase files end a
// line with one: drop it from every string of a layer before it is written
export function withoutNul<T>(value: T): T {
  if (typeof value === "string") {
    return (value.includes("\u0000") ? value.replaceAll("\u0000", "").trim() : value) as T;
  }
  if (Array.isArray(value)) return value.map(withoutNul) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutNul(v)])) as T;
  }
  return value;
}
