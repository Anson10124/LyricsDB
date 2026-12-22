import {
  isBodyInfoLine,
  isPlaceholderLyricText,
  isTitleBracketText,
  readLyricFileTags,
  trimInfoLines,
  type LyricsMetadata,
} from "./info-lines.js";

// Fewer lyric lines than this is a credit or a note, not a song's lyrics
const MIN_LYRIC_LINES = 3;

// "[ti:Song]", "[offset:0]", "[by:someone]"
const FILE_TAG_LINE = /^\[[a-z#]+:[^\]]*\]$/i;
// "[00:12.34]" or "[00:12]", any number of them before a line
const LINE_TIMESTAMPS = /^(?:\[\d+:\d+(?:[.:]\d+)?\])+/;
// NetEase writes its credits as JSON lines: {"t":0,"c":[{"tx":"作词: "},{"tx":"X"}]}
const JSON_INFO_LINE = /^\{\s*"(?:t|c)"\s*:/;

const ENTITIES: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: " ",
};

// QQ Music sends text with HTML entities: "Don&apos;t", "&#39;"
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] === "#") {
      const code =
        name[1] === "x" || name[1] === "X"
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : entity;
    }
    return ENTITIES[name.toLowerCase()] ?? entity;
  });
}

/**
 * The lyrics of a provider's untimed text, as plain text: one line per sung line,
 * stanzas apart by one blank line. Chinese platforms wrap such text in metadata,
 * which is all removed: LRC tags, NetEase's JSON credit lines, credit lines ("作词:
 * X", "词：X", "OP：X"), a "Title - Artist" header, a lone "(feat. X)", and
 * copyright notices.
 *
 * Null when the text is timed (that is a job for the LRC parser), a placeholder
 * ("纯音乐，请欣赏"), or too short to be lyrics once the metadata is gone.
 */
export function cleanUntimedLyrics(
  rawText: string | null | undefined,
  metadata: { title?: string; artist?: string } = {},
): string | null {
  if (!rawText || typeof rawText !== "string") return null;
  const text = decodeEntities(rawText.replace(/\r\n?/g, "\n"));
  if (isPlaceholderLyricText(text, metadata)) return null;

  const info: LyricsMetadata = { ...metadata, ...readLyricFileTags(text) };

  let timed = 0;
  let untimed = 0;
  const lines: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (FILE_TAG_LINE.test(line) || JSON_INFO_LINE.test(line)) continue;
    const stamps = line.match(LINE_TIMESTAMPS)?.[0];
    const words = (stamps ? line.slice(stamps.length) : line).trim();
    if (words) {
      if (stamps) timed++;
      else untimed++;
    }
    lines.push(words);
  }
  // Timed lyrics, perhaps with an untimed line or two
  if (timed >= untimed) return null;

  const body = trimInfoLines(lines, info, (line) => line, (line) =>
    isTitleBracketText(line, info),
  ).filter((line) => !line || !isBodyInfoLine(line, info));

  // One blank line between stanzas, none at either end
  const result: string[] = [];
  for (const line of body) {
    if (line || (result.length > 0 && result.at(-1) !== "")) result.push(line);
  }
  while (result.at(-1) === "") result.pop();

  const lyricLines = result.filter(Boolean).length;
  return lyricLines >= MIN_LYRIC_LINES ? result.join("\n") : null;
}
