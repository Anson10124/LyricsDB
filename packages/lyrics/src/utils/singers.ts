import {
  SINGERS_LAYER_KIND,
  type CompactLyricLine,
  type CompactLyricWord,
  type LyricLayerLine,
  type LyricLayerSourceLine,
  type SyncedLyricsPayload,
  type VocalType,
} from "@repo/types";
import type { MusixmatchPerformerTagging } from "../fetchers/musixmatch.js";
import { comparableSimilarity, comparableText, comparisonTokens } from "./translation-matcher.js";

// Who sings each line, from Musixmatch's singer tagging, put onto lyrics from any
// provider: the duet side of each line (vocal types 1/2 against 3/4) and the
// singers' names (a "singers" layer).

// One line of Musixmatch's lyrics and who sings it: artist ids
// ("mxm:artist:123") and "misc:<kind>" for performers that aren't artists
export interface SingerLine {
  text: string;
  performers: string[];
}

// Musixmatch's lyrics split into lines, each with the performers of the piece
// that covers most of it. Null unless Musixmatch says the tagging is finished
// and has no "unknown" piece.
export function musixmatchSingerLines(
  tagging: MusixmatchPerformerTagging,
): SingerLine[] | null {
  if (!tagging.completed || tagging.hasUnknown) return null;
  const keysOf = (index: number): string[] => [
    ...new Set(
      (tagging.pieces[index]?.performers ?? []).map((p) =>
        p.type === "artist" && p.id ? p.id : `misc:${p.type}`,
      ),
    ),
  ];

  const lines: SingerLine[] = [];
  let text = "";
  const letters = new Map<number, number>();
  const flush = () => {
    const trimmed = text.trim();
    if (trimmed) {
      let best = -1;
      let most = 0;
      for (const [index, count] of letters) {
        if (count > most) [best, most] = [index, count];
      }
      lines.push({ text: trimmed, performers: best >= 0 ? keysOf(best) : [] });
    }
    text = "";
    letters.clear();
  };
  tagging.pieces.forEach((piece, index) => {
    for (const char of piece.text) {
      if (char === "\n") {
        flush();
        continue;
      }
      text += char;
      if (!/\s/.test(char)) letters.set(index, (letters.get(index) ?? 0) + 1);
    }
  });
  flush();
  return lines.length > 0 ? lines : null;
}

// A line's singer the way Apple's TTML names one (ttm:agent): a person, the
// group (everyone, Apple's v1000) or another kind of voice (Apple's "other")
export interface SingerAgent {
  key: string;
  type: "person" | "group" | "other";
}

const GROUP_KEY = "group";
const normalizeName = (name: string) =>
  name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

// The agent of each line. Lines sung by two artists or more, and lines with no
// performer, belong to the group. Musixmatch doesn't say which artist is a band:
// the song's main credited artist counts as one when it is tagged alongside
// artists the song doesn't credit (its members).
export function singerAgents(
  lines: SingerLine[],
  tagging: MusixmatchPerformerTagging,
  creditedArtists: readonly string[],
): SingerAgent[] {
  const credited = new Set(creditedArtists.map(normalizeName).filter(Boolean));
  const main = creditedArtists[0] ? normalizeName(creditedArtists[0]) : null;
  const tagged = new Set(
    lines.flatMap((line) => line.performers.filter((key) => !key.startsWith("misc:"))),
  );
  const nameOf = (id: string) => normalizeName(tagging.artists[id] ?? "");
  const mainId = main ? [...tagged].find((id) => nameOf(id) === main) : undefined;
  const hasMembers = [...tagged].some((id) => !credited.has(nameOf(id)));
  const bandId = mainId && hasMembers ? mainId : undefined;

  return lines.map((line) => {
    const artists = line.performers.filter((key) => !key.startsWith("misc:"));
    if (artists.length >= 2) return { key: GROUP_KEY, type: "group" };
    if (artists.length === 1) {
      return artists[0] === bandId
        ? { key: GROUP_KEY, type: "group" }
        : { key: artists[0]!, type: "person" };
    }
    const other = line.performers[0];
    return other ? { key: other, type: "other" } : { key: GROUP_KEY, type: "group" };
  });
}

// Which lines go on the second side, the way Apple Music lays out TTML agents
// (and AMLL's toAmllLyrics with it): group lines stay on the first side without
// moving the turn; the first person takes the first side (another kind of voice
// the second); the same person keeps their side, and each change of person
// switches sides. So with three singers or more the sides alternate at every
// change of singer.
export function appleDuetSides(agents: readonly SingerAgent[]): boolean[] {
  let lastKey: string | null = null;
  let lastIsDuet = false;
  return agents.map((agent) => {
    if (agent.type === "group") return false;
    if (lastKey === null) {
      lastKey = agent.key;
      lastIsDuet = agent.type === "other";
    } else if (agent.key !== lastKey) {
      lastKey = agent.key;
      lastIsDuet = !lastIsDuet;
    }
    return lastIsDuet;
  });
}

// Lines this similar or more count as the same line
const MIN_LINE_SIMILARITY = 0.5;
// Share of the lyrics' main lines that must find their Musixmatch line, and of
// Musixmatch's lines that must be found, before anything is changed
export const MIN_SINGER_MATCH_SHARE = 0.8;
// A line left out of the pairing joins a nearby Musixmatch line holding this
// share of its words or more: Musixmatch often writes two lines as one
const MIN_CONTAINED_SHARE = 0.8;
// How far from its paired neighbours such a Musixmatch line may be
const CONTAINED_WINDOW = 2;

// Share of `part`'s words (counting repeats) that `whole` has
function containedShare(part: string, whole: string): number {
  const partTokens = comparisonTokens(part);
  if (partTokens.length === 0) return 0;
  const remaining = new Map<string, number>();
  for (const token of comparisonTokens(whole)) {
    remaining.set(token, (remaining.get(token) ?? 0) + 1);
  }
  let found = 0;
  for (const token of partTokens) {
    const count = remaining.get(token) ?? 0;
    if (count > 0) {
      found++;
      remaining.set(token, count - 1);
    }
  }
  return found / partTokens.length;
}

// Pairs lyric lines with Musixmatch lines (alignLinesByText), then lets each
// unpaired lyric line join a Musixmatch line between its paired neighbours (or
// just past them) that contains it. Several lyric lines may share one.
export function matchLinesToSingerLines(
  lyricTexts: readonly string[],
  singerTexts: readonly string[],
): Array<number | null> {
  const paired = alignLinesByText(lyricTexts, singerTexts);
  return paired.map((match, i) => {
    if (match !== null) return match;
    let before: number | null = null;
    for (let k = i - 1; k >= 0 && before === null; k--) before = paired[k]!;
    let after: number | null = null;
    for (let k = i + 1; k < paired.length && after === null; k++) after = paired[k]!;
    const from = Math.max(0, (before ?? (after ?? 0) - CONTAINED_WINDOW));
    const to = Math.min(singerTexts.length - 1, after ?? (before ?? 0) + CONTAINED_WINDOW);
    let best: number | null = null;
    let bestShare = MIN_CONTAINED_SHARE;
    for (let j = from; j <= to; j++) {
      const share = containedShare(lyricTexts[i]!, singerTexts[j]!);
      if (share >= bestShare) [best, bestShare] = [j, share];
    }
    return best;
  });
}

// Pairs lines of two versions of the same lyrics, keeping their order: the most
// similar set of pairs (by wordSimilarity) where no pair crosses another. For
// each line of `a`, the index of its line in `b`, or null.
export function alignLinesByText(
  a: readonly string[],
  b: readonly string[],
): Array<number | null> {
  const rows = a.length;
  const cols = b.length;
  const score = Array.from({ length: rows + 1 }, () => new Float64Array(cols + 1));
  const sims = Array.from({ length: rows }, () => new Float64Array(cols));
  const linesA = a.map(comparableText);
  const linesB = b.map(comparableText);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) sims[i]![j] = comparableSimilarity(linesA[i]!, linesB[j]!);
  }
  for (let i = 1; i <= rows; i++) {
    for (let j = 1; j <= cols; j++) {
      const sim = sims[i - 1]![j - 1]!;
      score[i]![j] = Math.max(
        score[i - 1]![j]!,
        score[i]![j - 1]!,
        sim >= MIN_LINE_SIMILARITY ? score[i - 1]![j - 1]! + sim : -Infinity,
      );
    }
  }
  const matches: Array<number | null> = a.map(() => null);
  let i = rows;
  let j = cols;
  while (i > 0 && j > 0) {
    const sim = sims[i - 1]![j - 1]!;
    if (sim >= MIN_LINE_SIMILARITY && score[i]![j] === score[i - 1]![j - 1]! + sim) {
      matches[i - 1] = j - 1;
      i--;
      j--;
    } else if (score[i]![j] === score[i - 1]![j]) {
      i--;
    } else {
      j--;
    }
  }
  return matches;
}

const lineWords = (line: CompactLyricLine): CompactLyricWord[] =>
  line.filter((item): item is CompactLyricWord => Array.isArray(item));
const isBackground = (type: VocalType | undefined) => type === 2 || type === 4;
const lineText = (line: CompactLyricLine) =>
  lineWords(line)
    .map((w) => w[3])
    .join("")
    .trim();

// The lyrics' lines that carry words and aren't background vocals, by index
function mainLineIndexes(lyrics: SyncedLyricsPayload): number[] {
  return lyrics.flatMap((line, index) => {
    const words = lineWords(line);
    return words.length > 0 && !isBackground(words[0]![0]) ? [index] : [];
  });
}

export function hasDuetVocals(lyrics: SyncedLyricsPayload): boolean {
  return lyrics.some((line) => lineWords(line).some((w) => w[0] === 3 || w[0] === 4));
}

// A performer's display name: the artist's, or Musixmatch's label for the kind
export function performerName(key: string, tagging: MusixmatchPerformerTagging): string {
  if (key.startsWith("misc:")) {
    const kind = key.slice(5);
    return tagging.performerLabels[kind] ?? kind;
  }
  return tagging.artists[key] ?? key;
}

export interface MusixmatchSingers {
  // The lyrics with each line's duet side set; null when they stay as they are
  // (they have duet sides of their own, the song isn't a duet, or `keepSides`)
  lyrics: SyncedLyricsPayload | null;
  // The singers' names, one source line per Musixmatch line, for a "singers" layer
  sourceLines: LyricLayerSourceLine[];
  // The smaller of: share of the lyrics' main lines matched to a Musixmatch
  // line, and share of Musixmatch's lines matched
  matchedShare: number;
}

// Puts Musixmatch's singers onto lyrics. Null when the tagging can't be used or
// too few lines match. Sides are only set on lyrics without duet sides of their
// own, and only when some line ends up on the second side.
export function applyMusixmatchSingers(
  lyrics: SyncedLyricsPayload,
  tagging: MusixmatchPerformerTagging,
  creditedArtists: readonly string[],
  { keepSides = false }: { keepSides?: boolean } = {},
): MusixmatchSingers | null {
  const singerLines = musixmatchSingerLines(tagging);
  if (!singerLines) return null;
  const mainLines = mainLineIndexes(lyrics);
  if (mainLines.length === 0) return null;

  const matches = matchLinesToSingerLines(
    mainLines.map((index) => lineText(lyrics[index]!)),
    singerLines.map((line) => line.text),
  );
  // Both ways: most lyric lines found a Musixmatch line, and most Musixmatch
  // lines were found (several lyric lines can share one)
  const lyricShare = matches.filter((m) => m !== null).length / mainLines.length;
  const singerShare = new Set(matches.filter((m) => m !== null)).size / singerLines.length;
  const matchedShare = Math.min(lyricShare, singerShare);
  if (matchedShare < MIN_SINGER_MATCH_SHARE) return null;

  // Names: each Musixmatch line, timed by the lyric line it matched (or the last
  // one before it), so the layer can be matched again when the lyrics change
  const startOf = (index: number) => lineWords(lyrics[index]!)[0]?.[1] ?? 0;
  const lyricLineOf = new Map<number, number>();
  matches.forEach((m, i) => {
    if (m !== null && !lyricLineOf.has(m)) lyricLineOf.set(m, mainLines[i]!);
  });
  let lastStart = 0;
  const sourceLines: LyricLayerSourceLine[] = singerLines.map((line, j) => {
    const lyricLine = lyricLineOf.get(j);
    if (lyricLine !== undefined) lastStart = startOf(lyricLine);
    return {
      startMs: lastStart,
      text: line.performers.map((key) => performerName(key, tagging)).join(", "),
      originalText: line.text,
    };
  });

  const sides = appleDuetSides(singerAgents(singerLines, tagging, creditedArtists));
  if (keepSides || hasDuetVocals(lyrics) || !sides.some(Boolean)) {
    return { lyrics: null, sourceLines, matchedShare };
  }

  // A line Musixmatch has no match for takes its neighbours' side when they agree
  const sideOfMain = matches.map((m) => (m === null ? null : sides[m]!));
  const resolved = sideOfMain.map((side, i) => {
    if (side !== null) return side;
    let before: boolean | null = null;
    for (let k = i - 1; k >= 0 && before === null; k--) before = sideOfMain[k]!;
    let after: boolean | null = null;
    for (let k = i + 1; k < sideOfMain.length && after === null; k++) after = sideOfMain[k]!;
    return before !== null && before === after ? before : false;
  });
  const duetByLine = new Map<number, boolean>();
  mainLines.forEach((index, i) => duetByLine.set(index, resolved[i]!));

  // Background lines follow the main line before them
  let current = false;
  const next = lyrics.map((line, index) => {
    const words = lineWords(line);
    if (words.length === 0) return line;
    if (duetByLine.has(index)) current = duetByLine.get(index)!;
    return line.map((item) => {
      if (!Array.isArray(item)) return item;
      const background = isBackground(item[0]);
      const type: VocalType = current ? (background ? 4 : 3) : background ? 2 : 1;
      return [type, item[1], item[2], item[3]] as CompactLyricWord;
    });
  });
  return { lyrics: next, sourceLines, matchedShare };
}

// Projects a singers layer onto lyrics: each main line gets the names of the
// Musixmatch line it matches (by text, against originalText)
export function projectSingersLayer(
  lyrics: SyncedLyricsPayload,
  sourceLines: readonly LyricLayerSourceLine[],
): { lines: LyricLayerLine[]; coverage: number } {
  const lines: LyricLayerLine[] = lyrics.map(() => null);
  const mainLines = mainLineIndexes(lyrics);
  if (mainLines.length === 0 || sourceLines.length === 0) return { lines, coverage: 0 };
  const matches = matchLinesToSingerLines(
    mainLines.map((index) => lineText(lyrics[index]!)),
    sourceLines.map((line) => line.originalText ?? ""),
  );
  let filled = 0;
  matches.forEach((m, i) => {
    const text = m === null ? "" : sourceLines[m]!.text;
    if (!text) return;
    lines[mainLines[i]!] = text;
    filled++;
  });
  const withWords = lyrics.filter((line) => lineWords(line).length > 0).length;
  return { lines, coverage: withWords ? filled / withWords : 0 };
}

export const SINGERS_LAYER_SOURCE = "musixmatch";
export { SINGERS_LAYER_KIND };
