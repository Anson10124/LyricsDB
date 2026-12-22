import type {
  CompactLyricLine,
  CompactLyricWord,
  SyncedLyricsPayload,
} from "@repo/types";
import { detectLyricsLanguage } from "./language.js";

// The scripts that start a sentence with a capital (Georgian has capitals, but not
// for that), so "CANCIÓN" is one word in capitals, not "CANCI" and "N"
const CASED = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}]/u;

function isUpper(ch: string): boolean {
  return /\p{Lu}/u.test(ch) && CASED.test(ch);
}

function isLower(ch: string): boolean {
  return /\p{Ll}/u.test(ch) && CASED.test(ch);
}

// The other case of a letter, unless that takes more characters ("ß" -> "SS"):
// the words are cut out of the line again by position
function recase(ch: string, upper: boolean): string {
  const changed = upper ? ch.toUpperCase() : ch.toLowerCase();
  return changed.length === ch.length ? changed : ch;
}

function toSentenceCase(text: string, english: boolean): string {
  if (!text || text.length === 0) return text;

  let firstLetterSeen = false;
  const chars = Array.from(text);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (isUpper(ch) || isLower(ch)) {
      chars[i] = recase(ch, !firstLetterSeen);
      firstLetterSeen = true;
    }
  }

  const result = chars.join("");
  if (!english) return result;
  // The English pronoun, also in "I'm" and "I'll". In Polish and Italian "i" is
  // "and" and "the", and it ends many Vietnamese words ("người").
  return result.replace(/(?<![\p{L}\p{N}])i(?=$|[^\p{L}\p{N}])/gu, "I");
}

// Whether an "i" on its own is the English pronoun. In a song in another script
// (Korean, Japanese, Russian...) Latin lines are English ones. Otherwise told from
// the song's words, or from plain letters when it is too short for that.
function hasEnglishI(payload: SyncedLyricsPayload): boolean {
  const { language, script } = detectLyricsLanguage(payload);
  if (script && script !== "Latn") return true;
  if (language) return language === "en";
  const text = payload.flat().map((item) => (Array.isArray(item) ? item[3] : "")).join(" ");
  return (
    script === "Latn" &&
    !/[^\P{L}a-z]/iu.test(text) &&
    /\b(?:i'(?:m|ll|ve|d)|the|you|my|and|it|is|me)\b/i.test(text.replace(/[’`]/g, "'"))
  );
}

export function normalizeCapitalization(
  payload: SyncedLyricsPayload,
): SyncedLyricsPayload {
  if (!Array.isArray(payload) || payload.length === 0) return payload;

  let lowerCount = 0;
  let upperCount = 0;
  let totalLetterLines = 0;

  for (const line of payload) {
    if (!Array.isArray(line)) continue;
    const words = line.filter((w): w is CompactLyricWord => Array.isArray(w));
    const text = words.map((w) => w[3] || "").join("");
    let lineUpper = 0;
    let lineLower = 0;

    for (const ch of text) {
      if (isUpper(ch)) lineUpper++;
      else if (isLower(ch)) lineLower++;
    }

    if (lineUpper > 0 || lineLower > 0) {
      totalLetterLines++;
      if (lineUpper > 0 && lineLower === 0) upperCount++;
      if (lineLower > 0 && lineUpper === 0) lowerCount++;
    }
  }

  if (totalLetterLines === 0) return payload;

  const upperRatio = upperCount / totalLetterLines;
  const lowerRatio = lowerCount / totalLetterLines;

  // Only normalize if >= 80% of letter lines are uniformly ALL-UPPERCASE or ALL-lowercase
  if (upperRatio < 0.8 && lowerRatio < 0.8) {
    return payload;
  }

  const english = hasEnglishI(payload);
  return payload.map((line: CompactLyricLine) => {
    if (!Array.isArray(line) || line.length === 0) return line;

    const words = line.filter((w): w is CompactLyricWord => Array.isArray(w));
    const stringTokens = line.filter((w): w is string => typeof w === "string");

    if (words.length === 0) return line;

    const fullLineText = words.map((w) => w[3] || "").join("");
    const sentenceCasedText = toSentenceCase(fullLineText, english);

    // Map new sentence-cased characters back to original word tokens
    let charPos = 0;
    const newWords = words.map((wordToken: CompactLyricWord) => {
      const [type, startMs, lengthMs, oldText] = wordToken;
      const len = oldText.length;

      if (len === 0 || charPos + len > sentenceCasedText.length) {
        return wordToken;
      }

      const newText = sentenceCasedText.substring(charPos, charPos + len);
      charPos += len;

      return [type, startMs, lengthMs, newText] as CompactLyricWord;
    });

    return [...newWords, ...stringTokens];
  });
}
