import type { CompactLyricLine, SyncedLyricsPayload } from "@repo/types";

// The language lyrics are written in, from their own words (never the
// translation and romaji strings after them). Non-Latin scripts decide it
// directly: Hangul is Korean, kana is Japanese, Han without kana is Chinese.
// Latin lyrics are told apart by their most common words, for the languages
// Apple translates (English, Spanish, French) and their neighbours. Used to
// pick which translations are worth asking for; null when unclear.

export interface DetectedLanguage {
  // BCP-47 language ('en', 'ja', 'zh'), or null when unclear
  language: string | null;
  // The main script ('Latn', 'Hang', 'Jpan', 'Hani', ...), or null without letters
  script: string | null;
  // 0 to 1: the main script's share of letters, times the word-list margin for Latin
  confidence: number;
}

// Languages per script group, for scripts that settle the language alone
const SCRIPT_LANGUAGES: ReadonlyArray<[script: string, language: string, pattern: RegExp]> = [
  ["Hang", "ko", /\p{Script=Hangul}/u],
  ["Deva", "hi", /\p{Script=Devanagari}/u],
  ["Guru", "pa", /\p{Script=Gurmukhi}/u],
  ["Arab", "ar", /\p{Script=Arabic}/u],
  ["Thai", "th", /\p{Script=Thai}/u],
  ["Cyrl", "ru", /\p{Script=Cyrillic}/u],
];
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HAN = /\p{Script=Han}/u;
const LATIN = /\p{Script=Latin}/u;

// A share of non-Latin letters this high outweighs English choruses
const NON_LATIN_SHARE = 0.15;
// Japanese uses kana throughout; Chinese has none (a stray one is a quote)
const KANA_SHARE_OF_CJK = 0.1;

// Frequent words that are rare in the other languages listed
const LATIN_WORDS: Record<string, readonly string[]> = {
  en: ["the", "and", "you", "i", "i'm", "to", "me", "my", "it", "is", "in", "of", "that", "your", "on", "for", "we", "don't", "be", "with", "what", "just", "all", "can't", "it's", "know", "love"],
  es: ["el", "que", "y", "en", "los", "las", "por", "con", "una", "yo", "mi", "es", "se", "pero", "como", "más", "qué", "porque", "tú", "corazón", "quiero", "amor"],
  fr: ["le", "les", "je", "et", "pas", "est", "une", "des", "mon", "moi", "toi", "dans", "pour", "qui", "ce", "nous", "vous", "j'ai", "c'est", "suis", "plus", "mais"],
  de: ["ich", "du", "und", "die", "der", "das", "nicht", "ist", "ein", "eine", "mich", "dich", "mein", "wir", "zu", "mit", "auf", "auch", "noch", "bin"],
  it: ["il", "che", "di", "non", "sono", "per", "ma", "io", "con", "come", "della", "nel", "più", "cuore", "sei", "questo", "ancora", "perché"],
  pt: ["não", "eu", "você", "meu", "minha", "um", "uma", "com", "do", "da", "isso", "coração", "tudo", "vou", "pra", "tá", "tô", "é", "ele", "ela", "vai", "agora", "também", "então", "muito", "aqui", "gente", "nós", "foi", "sem"],
};
const WORD_LANGUAGE = new Map<string, string[]>();
for (const [language, words] of Object.entries(LATIN_WORDS)) {
  for (const word of words) WORD_LANGUAGE.set(word, [...(WORD_LANGUAGE.get(word) ?? []), language]);
}
// The winner needs this many hits and this lead over the runner-up
const MIN_WORD_HITS = 5;
const MIN_WORD_LEAD = 1.5;

const lyricText = (line: CompactLyricLine): string =>
  line.map((item) => (Array.isArray(item) ? item[3] : "")).join("");

function detectLatin(text: string): { language: string | null; margin: number } {
  const scores = new Map<string, number>();
  const words = text.toLowerCase().replace(/[’`]/g, "'").match(/[\p{L}']+/gu) ?? [];
  for (const word of words) {
    for (const language of WORD_LANGUAGE.get(word.replace(/^'+|'+$/g, "")) ?? []) {
      scores.set(language, (scores.get(language) ?? 0) + 1);
    }
  }
  const [first, second] = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] < MIN_WORD_HITS) return { language: null, margin: 0 };
  const lead = first[1] / Math.max(second?.[1] ?? 0, 1);
  if (second && lead < MIN_WORD_LEAD) return { language: null, margin: 0 };
  return { language: first[0], margin: Math.min(1, first[1] / (first[1] + (second?.[1] ?? 0))) };
}

export function detectLyricsLanguage(lyrics: SyncedLyricsPayload | null | undefined): DetectedLanguage {
  if (!Array.isArray(lyrics)) return { language: null, script: null, confidence: 0 };
  return detectTextLanguage(
    lyrics.map((line) => (Array.isArray(line) ? lyricText(line) : "")).join("\n"),
  );
}

// Characters written one way in Simplified Chinese and another in Traditional,
// among the most frequent in lyrics
const SIMPLIFIED_ONLY = new Set("们个这来说时会为爱后里无点开还与过对没让听梦见动给吗么头样谁觉远边两应该从现发经变实问种乐声风东车门书长话难愿怀亲丽");
const TRADITIONAL_ONLY = new Set("們個這來說時會為愛後裡無點開還與過對沒讓聽夢見動給嗎麼頭樣誰覺遠邊兩應該從現發經變實問種樂聲風東車門書長話難願懷親麗");

// "Hans" or "Hant" when the text's Chinese characters say which, else null
export function chineseScript(text: string): "Hans" | "Hant" | null {
  let simplified = 0;
  let traditional = 0;
  for (const char of text) {
    if (SIMPLIFIED_ONLY.has(char)) simplified++;
    else if (TRADITIONAL_ONLY.has(char)) traditional++;
  }
  if (simplified === traditional) return null;
  return simplified > traditional ? "Hans" : "Hant";
}

// detectLyricsLanguage for any text, such as a translation
export function detectTextLanguage(text: string): DetectedLanguage {
  const unclear: DetectedLanguage = { language: null, script: null, confidence: 0 };
  let letters = 0;
  let latin = 0;
  let kana = 0;
  let han = 0;
  const other = new Map<string, number>();
  for (const char of text) {
    if (!/\p{L}/u.test(char)) continue;
    letters++;
    if (LATIN.test(char)) latin++;
    else if (KANA.test(char)) kana++;
    else if (HAN.test(char)) han++;
    else {
      const match = SCRIPT_LANGUAGES.find(([, , pattern]) => pattern.test(char));
      if (match) other.set(match[0], (other.get(match[0]) ?? 0) + 1);
    }
  }
  if (letters === 0) return unclear;

  // The biggest non-Latin group, if it's big enough to be the song's language
  const groups: Array<[script: string, language: string, count: number]> = [
    ...SCRIPT_LANGUAGES.map(([script, language]) => [script, language, other.get(script) ?? 0] as [string, string, number]),
    kana >= KANA_SHARE_OF_CJK * (kana + han)
      ? ["Jpan", "ja", kana + han]
      : ["Hani", "zh", kana + han],
  ];
  const [script, language, count] = groups.sort((a, b) => b[2] - a[2])[0]!;
  if (count > 0 && count / letters >= NON_LATIN_SHARE) {
    return { language, script, confidence: Math.min(1, count / (count + latin)) };
  }

  if (latin / letters < 0.5) return unclear;
  const detected = detectLatin(text);
  return {
    language: detected.language,
    script: "Latn",
    confidence: detected.language ? (latin / letters) * detected.margin : 0,
  };
}
