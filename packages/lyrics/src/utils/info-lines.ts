import type {
  CompactLyricLine,
  CompactLyricWord,
  SyncedLyricsPayload,
} from "@repo/types";

// Dictionary of keywords commonly found in credit / metadata lines at the start/end of lyrics
const CREDIT_KEYWORDS = [
  "作词",
  "作词人",
  "填词",
  "词作者",
  "作曲",
  "作曲人",
  "曲作者",
  "编曲",
  "编曲人",
  "歌名",
  "歌曲",
  "歌曲名",
  "曲名",
  "歌手",
  "演唱者",
  "原唱",
  "配唱",
  "伴唱",
  "演唱",
  "主唱",
  "合唱",
  "专辑",
  "专集",
  "唱片",
  "吉他",
  "贝斯",
  "鼓",
  "缩混",
  "录音",
  "录音室",
  "录音棚",
  "弦乐",
  "键盘",
  "钢琴",
  "出品",
  "出品人",
  "和声",
  "和音",
  "混音",
  "混音室",
  "混音棚",
  "混音师",
  "母带棚",
  "母带师",
  "封面",
  "发行",
  "发行人",
  "制作",
  "制作人",
  "监制",
  "策划",
  "企划",
  "推广",
  "母带",
  "文案",
  "编辑",
  "统筹",
  "总监",
  "鸣谢",
  "感谢",
  "设计",
  "视觉",
  "工程",
  "乐队",
  "调校",
  "伴奏",
  "校对",
  "商务",
  "合作",
  "指挥",
  "经纪",
  "团队",
  "顾问",
  "翻译",
  "厂牌",
  "分轨",
  "版权",
  "提供",
  "上传",
  "打字",
  "动态歌词",
  "滚动歌词",
  "歌词制作",
  "歌词编辑",
  "ISRC",
  "Title",
  "Artist",
  "Artists",
  "Album",
  "Singer",
  "Singers",
  "Lyricist",
  "Composer",
  "Arranger",
  "Producer",
  "Recorded",
  "Recording",
  "Mixed",
  "Mixer",
  "Mixing",
  "Mastered",
  "Mastering",
  "Publisher",
  "Copyright",
];

// A short credit label at the start of a line, followed by a colon. Matched as a
// whole label only: a keyword list would also catch lyrics such as "歌曲: ...".
const CREDIT_LABEL =
  /^(?:词|曲|词曲|编|编曲|唱|op|sp|lyrics?)(?:\s*by)?\s*:\s*\S/i;

export const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^暂无(歌词|滚动歌词|翻译|音译|lrc歌词)?([，,\s]*欢迎补充)?$/i,
  /^未收录歌词$/i,
  /^暂未收录歌词$/i,
  /^没有(歌词|填词)$/i,
  /^无歌词$/i,
  /^暂无$/i,
  /^(此歌曲|该歌曲)?为?(没有填词的)?纯音乐([，,\s]*请(您)?欣赏)?$/i,
  /^请欣赏纯音乐$/i,
  /^instrumental(\s*track)?$/i,
  /^pure\s*music$/i,
  /^no\s*lyrics(\s*available)?$/i,
  /^no\s*synced\s*lyrics$/i,
];

export function isPlaceholderText(str: string): boolean {
  if (!str || typeof str !== "string") return true;
  const trimmed = str.trim();
  if (!trimmed) return true;

  const norm = trimmed
    .replace(/^[\s[\]()（）"'【】「」]+|[\s[\]()（）"'【】「」]+$/g, "")
    .trim();

  if (!norm) return true;

  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(norm));
}

// Opening lines of the generated gibberish Musixmatch serves as decoy lyrics
// ("Wob gopini den / Tefe woxica fero / ...")
const MUSIXMATCH_DECOY_LINES = [" wob gopini den ", " tefe woxica fero "];

// Detects Musixmatch's decoy lyrics in any format: LRC, plain text, or RichSync
// JSON (whose "x" field holds each full line). Compares whole words so that
// timestamps, JSON keys and punctuation in between do not matter.
export function isMusixmatchDecoyLyrics(rawText: string): boolean {
  if (!rawText || typeof rawText !== "string") return false;
  const words = ` ${(rawText.toLowerCase().match(/[a-z]+/g) ?? []).join(" ")} `;
  return MUSIXMATCH_DECOY_LINES.some((line) => words.includes(line));
}

export function isPlaceholderLyricText(
  rawText: string,
  metadata?: { title?: string; artist?: string },
): boolean {
  if (!rawText || typeof rawText !== "string") return true;

  const trimmed = rawText.trim();
  if (!trimmed) return true;

  if (isPlaceholderText(trimmed)) return true;
  if (isMusixmatchDecoyLyrics(trimmed)) return true;

  // Remove LRC timestamp tags: [00:00.00], [00:00.000], [00:00], etc.
  // Remove LRC word timestamp tags: <00:00.00>, <00:00.000>, <00:00>
  // Remove QRC/YRC timestamp tags: [0,0], [0,0,0], [0, 4689]
  // Remove QRC/YRC word timestamp tags: (0,0), (0,0,0), (0, 1042), (0, 1042, 0)
  // Remove standard LRC metadata tags: [ti:...], [ar:...], [al:...], [by:...], [offset:...], etc.
  // Remove YRC JSON structures: {"t":0,"c":[{"tx":"..."}]}
  const withoutTags = trimmed
    .replace(/\[\d+:\d+(?:\.\d+)?\]/g, "")
    .replace(/<\d+:\d+(?:\.\d+)?>/g, "")
    .replace(/\[\d+,\s*\d+(?:,\s*\d+)?\]/g, "")
    .replace(/\(\d+,\s*\d+(?:,\s*\d+)?\)/g, "")
    .replace(/<\d+,\s*\d+(?:,\s*\d+)?>/g, "")
    .replace(/\[[a-zA-Z]+:[^\]]*\]/g, "")
    .replace(/\{"t":\d+,"c":\[\{"tx":"([^"]+)"\}\]\}/g, "$1")
    .replace(/[\r\n]+/g, "\n")
    .trim();

  if (!withoutTags) return true;

  const lines = withoutTags
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return true;

  return lines.every(
    (line) =>
      isPlaceholderText(line) ||
      isCreditOrInfoLine(line, metadata?.title, metadata?.artist),
  );
}

function getLineText(line: CompactLyricLine): string {
  if (!Array.isArray(line)) return "";
  return line
    .filter((w): w is CompactLyricWord => Array.isArray(w))
    .map((w) => w[3] || "")
    .join("")
    .trim();
}

function normalizeStringForMatch(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "")
    .trim();
}

// The track as a lyric file may name it in a header line
export interface LyricsMetadata {
  title?: string;
  artist?: string;
  // The file's own [ti:] and [ar:] tags, which may spell the title differently
  // (another script, a version tag) than the track does
  fileTitle?: string;
  fileArtist?: string;
}

// Bracketed parts such as "(Explicit)", "(feat. X)" or an artist's name in
// another script; an unclosed one runs to the end, as in "[ti:Song(Explicit]"
const BRACKETED_PART = /[(（[【][^)）\]】]*(?:[)）\]】]|$)/g;
const ARTIST_SEPARATOR = /\s*(?:[/／,，、&＆]|\bfeat\.|\bft\.)\s*/i;
// " - " between title and artist; wide dashes need no spaces around them
const HEADER_DASH = /\s+-\s+|\s*[－–—]\s*/g;

function titleKeys(title: string): string[] {
  return [
    normalizeStringForMatch(title.replace(BRACKETED_PART, " ")),
    normalizeStringForMatch(title),
  ].filter(Boolean);
}

function artistKeys(artist: string): string[] {
  return [
    normalizeStringForMatch(artist.replace(BRACKETED_PART, " ")),
    ...artist
      .replace(BRACKETED_PART, " ")
      .split(ARTIST_SEPARATOR)
      .map(normalizeStringForMatch),
  ].filter(Boolean);
}

// "Title - Artist" or "Artist - Title", as QQ Music opens its QRC with:
// "Money (Explicit) - Aminé", "Song (Taylor's Version) - Taylor Swift (泰勒·斯威夫特)",
// "Song - Nas/Lake". The title may carry version tags the track's title lacks,
// and naming any one of the artists is enough.
export function isTrackHeaderLine(
  text: string,
  titles: Array<string | undefined>,
  artists: Array<string | undefined>,
): boolean {
  const knownTitles = new Set(
    titles.flatMap((t) => (t ? titleKeys(t) : [])),
  );
  const knownArtists = new Set(
    artists.flatMap((a) => (a ? artistKeys(a) : [])),
  );
  if (knownTitles.size === 0 || knownArtists.size === 0) return false;

  // A bare version tag stands in for a title an earlier cleanup took away:
  // "Explicit - Artist/Artist"
  const isTitle = (part: string) =>
    titleKeys(part).some((k) => knownTitles.has(k)) || isVersionTagLine(part);
  const isArtist = (part: string) => artistKeys(part).some((k) => knownArtists.has(k));

  for (const dash of text.matchAll(HEADER_DASH)) {
    const left = text.slice(0, dash.index);
    const right = text.slice(dash.index + dash[0].length);
    if ((isTitle(left) && isArtist(right)) || (isArtist(left) && isTitle(right))) {
      return true;
    }
  }
  return false;
}

// A version tag left on a line of its own, e.g. "Explicit" split off a header
function isVersionTagLine(text: string): boolean {
  const trimmed = text.trim();
  return (
    /^[(（[【]?\s*(?:explicit(?:\s+(?:version|content))?|clean\s+version)\s*[)）\]】]?$/i.test(trimmed) ||
    /^[(（[【]\s*clean\s*[)）\]】]$/i.test(trimmed)
  );
}

// A background line holding a bracketed part of the title or artist, such as
// "feat. X" or an artist's name in another script: what an older engine made of
// a header's brackets before the header itself was removed
function isHeaderBracketLine(line: CompactLyricLine, metadata?: LyricsMetadata): boolean {
  const role = line.find((w): w is CompactLyricWord => Array.isArray(w))?.[0];
  if (role !== 2 && role !== 4) return false;
  return isTitleBracketText(getLineText(line), metadata);
}

// The [ti:] and [ar:] tags of an LRC or QRC file
export function readLyricFileTags(text: string): {
  fileTitle?: string;
  fileArtist?: string;
} {
  const tag = (name: string) =>
    text.match(new RegExp(`^\\s*\\[${name}:([^\\]\\r\\n]*)\\]`, "im"))?.[1]?.trim() ||
    undefined;
  return { fileTitle: tag("ti"), fileArtist: tag("ar") };
}

// An English credit is a label before the colon, a few capitalised words with the
// keyword among them: "Vocal Producer: X", "Mixed and Mastered by: X". Not a sung
// sentence with the word in it: "I told the producer: turn it up".
function isEnglishCredit(str: string, keyword: string): boolean {
  const label = str.slice(0, Math.max(0, str.indexOf(":"))).trim();
  const words = label.match(/[\p{L}\p{N}.'’]+/gu) ?? [];
  if (words.length === 0 || words.length > 6) return false;
  if (!words.some((word) => word.toLowerCase().replace(/s$/, "") === keyword.replace(/s$/, ""))) return false;
  return (
    words.length === 1 ||
    words.every((word) => /^(?:\p{Lu}|\p{Lo}|\d|(?:by|and|at|of|the|in|for)$)/u.test(word))
  );
}

export function isCreditOrInfoLine(
  text: string,
  title?: string,
  artist?: string,
  bodyPass = false,
): boolean {
  if (!text || text.trim().length === 0) return false;

  // "Written by ：X" and "Written by: X" read the same
  const str = text.replace(/\s*[：:]\s*/g, ": ").trim();
  const lowerStr = str.toLowerCase();

  // Check placeholder texts (e.g. "暂无歌词", "纯音乐，请欣赏", "Instrumental")
  if (isPlaceholderText(str)) {
    return true;
  }

  // Check copyright / platform claiming sentences
  if (
    (lowerStr.includes("未经") || lowerStr.includes("未经许可")) &&
    (lowerStr.includes("不得") ||
      lowerStr.includes("请勿") ||
      lowerStr.includes("使用") ||
      lowerStr.includes("授权") ||
      lowerStr.includes("翻唱"))
  ) {
    return true;
  }

  if (
    (lowerStr.includes("腾讯") ||
      lowerStr.includes("tme") ||
      lowerStr.includes("qq音乐") ||
      lowerStr.includes("网易云") ||
      lowerStr.includes("网易音乐") ||
      lowerStr.includes("酷狗")) &&
    (lowerStr.includes("享有") ||
      lowerStr.includes("权") ||
      lowerStr.includes("独家") ||
      lowerStr.includes("出品") ||
      lowerStr.includes("提供") ||
      lowerStr.includes("制作"))
  ) {
    return true;
  }

  if (
    lowerStr.startsWith("lyrics by:") ||
    lowerStr.startsWith("written by:") ||
    lowerStr.startsWith("composed by:") ||
    lowerStr.startsWith("produced by:") ||
    lowerStr.startsWith("arranged by:") ||
    lowerStr.startsWith("performed by:") ||
    lowerStr.startsWith("artist:") ||
    lowerStr.startsWith("album:") ||
    lowerStr.startsWith("title:") ||
    lowerStr.startsWith("track:") ||
    lowerStr.startsWith("singer:") ||
    lowerStr.startsWith("by:")
  ) {
    return true;
  }

  // Short labels opening a credit line, as Chinese platforms write them:
  // "词：X", "曲：X", "OP：X" (original publisher), "Lyrics：X"
  if (CREDIT_LABEL.test(str)) {
    return true;
  }

  const hasColon = str.includes(":");
  const hitKeyword = CREDIT_KEYWORDS.some((kw) => {
    const lkw = kw.toLowerCase();
    if (/^[a-z]/.test(lkw)) return isEnglishCredit(str, lkw);
    return lowerStr.includes(lkw);
  });

  if (hitKeyword && hasColon) {
    // Make sure it's not speaker label in duet lyrics (e.g. "Artist:")
    if (artist && lowerStr.startsWith(`${artist.toLowerCase()}:`)) {
      return false;
    }
    return true;
  }

  // Title / artist header checks.
  // In bodyPass mode (mid-body lines) we skip these entirely to avoid stripping
  // genuine lyric lines that happen to share words with the title or artist name.
  if (!bodyPass) {
    const normLine = normalizeStringForMatch(str);
    const normTitle = title ? normalizeStringForMatch(title) : "";
    const normArtist = artist ? normalizeStringForMatch(artist) : "";

    // Exact match: line IS the title or artist
    if (normTitle && normLine === normTitle) return true;
    if (normArtist && normLine === normArtist) return true;

    // Exact combined match: "Title - Artist" / "Artist - Title" style header lines
    // (all non-alphanumeric are stripped by normalizeStringForMatch, so they collapse to a concat)
    if (normTitle && normArtist) {
      const combined1 = normTitle + normArtist;
      const combined2 = normArtist + normTitle;
      if (normLine === combined1 || normLine === combined2) return true;
    }

    if (isTrackHeaderLine(str, [title], [artist])) return true;
    if (isVersionTagLine(str)) return true;
  }

  return false;
}

// A heading or closing line that names the track, by its title or the file's tags
function isHeadingInfoLine(text: string, metadata?: LyricsMetadata): boolean {
  return (
    isCreditOrInfoLine(text, metadata?.title, metadata?.artist) ||
    isTrackHeaderLine(
      text,
      [metadata?.title, metadata?.fileTitle],
      [metadata?.artist, metadata?.fileArtist],
    )
  );
}

export function stripInfoLines(
  payload: SyncedLyricsPayload,
  metadata?: LyricsMetadata,
): SyncedLyricsPayload {
  if (!Array.isArray(payload) || payload.length === 0) return payload;

  const sliced = trimInfoLines(payload, metadata, getLineText, (line) =>
    isHeaderBracketLine(line, metadata),
  );

  // Filter out any standalone placeholder or credit lines in the remaining body.
  return sliced.filter((line) => !isBodyInfoLine(getLineText(line), metadata));
}

// A placeholder or credit line amid the lyrics. Title and artist are not matched
// here, so genuine lines containing title words (e.g. "Sweet dreams are made of
// this") are never removed.
export function isBodyInfoLine(text: string, metadata?: LyricsMetadata): boolean {
  return (
    isPlaceholderText(text) ||
    isCreditOrInfoLine(text, metadata?.title, metadata?.artist, true)
  );
}

// The lines between the heading and closing info lines: credits, a "Title - Artist"
// header and the like. `isHeaderExtra` names other heading lines a format has.
// Lines without text are passed over in both directions.
export function trimInfoLines<T>(
  lines: T[],
  metadata: LyricsMetadata | undefined,
  textOf: (line: T) => string,
  isHeaderExtra: (line: T) => boolean = () => false,
): T[] {
  let startIdx = 0;
  let endIdx = lines.length;

  // Trim heading credit lines (up to first 8 lines)
  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const text = textOf(lines[i]!);
    if (isHeadingInfoLine(text, metadata) || isHeaderExtra(lines[i]!)) {
      startIdx = i + 1;
    } else if (text.length > 0) {
      break;
    }
  }

  // Trim ending credit lines (up to last 5 lines). A bare title there is far more
  // often the song ending on its name than a header, so it stays.
  const normTitle = metadata?.title ? normalizeStringForMatch(metadata.title) : "";
  for (let i = lines.length - 1; i >= Math.max(startIdx, lines.length - 5); i--) {
    const text = textOf(lines[i]!);
    const isBareTitle = Boolean(normTitle) && normalizeStringForMatch(text) === normTitle;
    if (!isBareTitle && isHeadingInfoLine(text, metadata)) {
      endIdx = i;
    } else if (text.length > 0) {
      break;
    }
  }

  return startIdx >= endIdx ? [] : lines.slice(startIdx, endIdx);
}

// A bracketed part of the title or artist on a line of its own, as some lyric
// files open with: "(feat. X)", or an artist's name in another script
export function isTitleBracketText(text: string, metadata?: LyricsMetadata): boolean {
  const normalized = normalizeStringForMatch(text.replace(/[()（）[\]【】]/g, " "));
  if (!normalized) return false;
  return [metadata?.title, metadata?.fileTitle, metadata?.artist, metadata?.fileArtist]
    .flatMap((name) => name?.match(BRACKETED_PART) ?? [])
    .some((part) => normalizeStringForMatch(part.replace(/[()（）[\]【】]/g, " ")) === normalized);
}
