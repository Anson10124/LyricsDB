import {
  LYRIC_LAYER_MIN_COVERAGE,
  matchLanguageTag,
  type CompactLyricLine,
  type CompactLyricWord,
  type LyricLayerAuthorship,
  type LyricLayerKind,
  type LyricLayerLine,
  type SyncedLyricsPayload,
} from "@repo/types";

// Choosing which stored layer a request gets, and writing it into the lyrics'
// inline slots (the translation and romaji strings after each line's words).

// A layer as far as choosing it goes. Layers read from the database have an
// id; the inline text of a track saved before layers existed has none.
export interface SelectableLayer {
  id: string | null;
  kind: LyricLayerKind;
  lang: string;
  source: string;
  authorship: LyricLayerAuthorship;
  status?: string;
  coverage: number | null;
  // Projected onto the lyrics being served, one entry per line
  lines: LyricLayerLine[];
}

// Lyrics databases whose translations people write and check line by line
const VERIFIED_SOURCES = new Set(["amll-db", "Lyricify"]);
// Sources whose text a person wrote, or that copy one who did
const HUMAN_SOURCES = new Set(["netease", "qqmusic", "deezer", ...VERIFIED_SOURCES]);

const isChineseTranslation = (layer: Pick<SelectableLayer, "kind" | "lang">): boolean =>
  layer.kind === "translation" && /^zh(-|$)/i.test(layer.lang);

// Lower is better: a person's edit, then text a person wrote, then a converted
// variant, then the rest (machine-made, unknown, legacy). Among text a person
// wrote, the verified lyrics databases come first. Then, for Chinese, NetEase
// and QQ Music before Apple, whose Chinese is looser and sometimes censored;
// for other languages, Apple before NetEase.
function layerRank(
  layer: Pick<SelectableLayer, "kind" | "lang" | "source" | "authorship">,
): [number, number] {
  if (layer.source === "community") return [0, 0];
  if (layer.authorship === "machine") return [3, 0];
  if (VERIFIED_SOURCES.has(layer.source)) return [1, 0];
  const apple = layer.source === "apple-music" && layer.authorship === "human";
  if (isChineseTranslation(layer)) {
    if (layer.source === "netease") return [1, 1];
    if (layer.source === "qqmusic") return [1, 2];
    if (apple) return [1, 4];
  } else {
    if (apple) return [1, 1];
    if (layer.source === "netease") return [1, 2];
  }
  if (HUMAN_SOURCES.has(layer.source) || layer.authorship === "human") return [1, 3];
  if (layer.source === "opencc") return [2, 0];
  return [3, 0];
}

// Whether a layer can be chosen for a request: it has text and fills enough
// lines. Inline text of a track without layers ("legacy") is what the track
// shows by default, so it can always be chosen.
export function isSelectableLayer(
  layer: Pick<SelectableLayer, "status" | "coverage" | "source">,
): boolean {
  return (
    (layer.status ?? "ok") === "ok" &&
    (layer.source === "legacy" ||
      (layer.coverage ?? 0) >= LYRIC_LAYER_MIN_COVERAGE)
  );
}

// Best first, by rank, then by the share of lines filled
export function compareLayers(a: SelectableLayer, b: SelectableLayer): number {
  const [aStep, aOrder] = layerRank(a);
  const [bStep, bOrder] = layerRank(b);
  return aStep - bStep || aOrder - bOrder || (b.coverage ?? 0) - (a.coverage ?? 0);
}

// The languages a track has for one kind, each language's best layer first
export function bestLayerPerLanguage<T extends SelectableLayer>(
  layers: readonly T[],
  kind: LyricLayerKind,
): Map<string, T> {
  const best = new Map<string, T>();
  for (const layer of [...layers].sort(compareLayers)) {
    if (layer.kind !== kind || !isSelectableLayer(layer)) continue;
    if (!best.has(layer.lang)) best.set(layer.lang, layer);
  }
  return best;
}

// The layer a preference list gets: the first language it asks for that the
// track has ("zh" matches "zh-Hans"), then that language's best layer. Null
// when none matches, or the list asks for "none".
// Every language a request's preference list matches, best first: one layer a
// language, each preference matched once ("en,zh" gives English, then Chinese)
export function chooseLayers<T extends SelectableLayer>(
  layers: readonly T[],
  kind: LyricLayerKind,
  preferences: readonly string[],
): T[] {
  const best = bestLayerPerLanguage(layers, kind);
  // "none" ends the list: "en,none" is English or nothing
  const end = preferences.findIndex((p) => p.toLowerCase() === "none");
  const wanted = end === -1 ? preferences : preferences.slice(0, end);
  const chosen: T[] = [];
  for (const preference of wanted) {
    // Sorted, so "zh" picks "zh-Hans" before "zh-Hant" every time
    const available = [...best.keys()].sort();
    const lang = matchLanguageTag([preference], available);
    if (!lang) continue;
    chosen.push(best.get(lang)!);
    best.delete(lang);
  }
  return chosen;
}

// The best layer for a request's preference list, or null
export function chooseLayer<T extends SelectableLayer>(
  layers: readonly T[],
  kind: LyricLayerKind,
  preferences: readonly string[],
): T | null {
  return chooseLayers(layers, kind, preferences)[0] ?? null;
}

const lineWords = (line: CompactLyricLine): CompactLyricWord[] =>
  Array.isArray(line)
    ? line.filter((item): item is CompactLyricWord => Array.isArray(item))
    : [];

const lineStrings = (line: CompactLyricLine): string[] =>
  Array.isArray(line) ? line.filter((item): item is string => typeof item === "string") : [];

const layerText = (line: LyricLayerLine | undefined): string =>
  !line ? "" : typeof line === "string" ? line : line.text;

// Replaces the inline translation and/or romaji of each line. `undefined`
// keeps a kind as stored, `null` empties it, and an array (one entry per line,
// as a layer's projection) fills it. A line keeps the two-string form
// [...words, translation, romaji] only while either string has text.
export function applyLayersToLyrics(
  lyrics: SyncedLyricsPayload,
  layers: {
    translation?: readonly LyricLayerLine[] | null;
    pronunciation?: readonly LyricLayerLine[] | null;
  },
): SyncedLyricsPayload {
  return lyrics.map((line, i) => {
    if (!Array.isArray(line)) return line;
    const words = lineWords(line);
    if (words.length === 0) return line;
    const [storedTranslation = "", storedRomaji = ""] = lineStrings(line);
    const translation =
      layers.translation === undefined
        ? storedTranslation
        : layerText(layers.translation?.[i] ?? null);
    const romaji =
      layers.pronunciation === undefined
        ? storedRomaji
        : layerText(layers.pronunciation?.[i] ?? null);
    return translation || romaji ? [...words, translation, romaji] : words;
  }) as SyncedLyricsPayload;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

// [mm:ss.xx], as the LRC output elsewhere writes it
function lrcTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms / 10));
  const minutes = Math.floor(total / 6000);
  const seconds = Math.floor((total % 6000) / 100);
  return `[${pad(minutes)}:${pad(seconds)}.${pad(total % 100)}]`;
}

// One layer alone as LRC, each line timed by the lyrics line it belongs to
// (like NetEase's separate translation file). Lines without text are left out.
export function layerToLrc(
  lyrics: SyncedLyricsPayload,
  lines: readonly LyricLayerLine[],
): string {
  const out: string[] = [];
  lyrics.forEach((line, i) => {
    const words = lineWords(line);
    const text = layerText(lines[i]).replace(/\s+/g, " ").trim();
    if (words.length === 0 || !text) return;
    out.push(`${lrcTimestamp(words[0]![1])}${text}`);
  });
  return out.join("\n");
}
