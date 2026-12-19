// Translations and pronunciations stored apart from the lyrics, one layer per
// language and source (table track_lyric_layers). A layer keeps its source's
// own timed lines and a projection onto the track's current lyrics, which is
// rebuilt whenever the lyrics change.

export const LYRIC_LAYER_KINDS = ["translation", "pronunciation"] as const;
export type LyricLayerKind = (typeof LYRIC_LAYER_KINDS)[number];

// Who sings each line (artist names), stored in the same table so it follows the
// lyrics when they change. Not a translation or pronunciation: requests can't
// ask for it and it isn't listed with them.
export const SINGERS_LAYER_KIND = "singers";
export type StoredLyricLayerKind = LyricLayerKind | typeof SINGERS_LAYER_KIND;

// Where a layer came from. Provider names match tracks.lyrics_provider.
// Stored as a free string, so new sources need no migration.
export const LYRIC_LAYER_SOURCES = [
  "apple-music",
  "netease",
  "qqmusic",
  "deezer",
  "Lyricify",
  "amll-db",
  "musixmatch",
  // A person's edit
  "community",
  // Converted from another layer (Simplified to Traditional Chinese)
  "opencc",
  // Copied from the lyrics' inline strings, written before layers existed
  "legacy",
] as const;
export type LyricLayerSource = (typeof LYRIC_LAYER_SOURCES)[number];

// Who wrote it: a person, a machine (Apple's automaticallyCreated), or unknown
export type LyricLayerAuthorship = "human" | "machine" | "unknown";

// "absent" rows record that a source was asked and has none, so it isn't asked
// again until checkedAt is old enough
export type LyricLayerStatus = "ok" | "absent";

export interface LyricLayerWord {
  startMs: number;
  endMs: number;
  // With a trailing space when a space follows it, as in compact word tokens
  text: string;
}

// One line as the source gave it
export interface LyricLayerSourceLine {
  startMs: number;
  endMs?: number;
  text: string;
  // The original-language line the text was written for, when the source has it
  originalText?: string;
  // The text belongs to background vocals
  background?: boolean;
  // Syllable timing, for word-timed pronunciations
  words?: LyricLayerWord[];
  // The source's own line ID (Apple's itunes:key)
  key?: string;
}

// The layer's text for one line of the lyrics, by index: plain text, text with
// the pronunciation of each word, or null when the source has nothing there
export type LyricLayerLine = string | { text: string; words: string[] } | null;

export interface LyricLayerMeta {
  // Apple's <translation type>: "subtitle" or "replacement"
  appleType?: string;
  storefront?: string;
  // How Apple's line keys were matched (see parseTtmlLayers)
  keyMapping?: "key" | "order";
  // A converted layer (OpenCC): a hash of the layer it was converted from, to
  // tell when that changes
  convertedFrom?: string;
  [key: string]: unknown;
}

// Canonical form of a language tag (case, subtags), or null if it isn't one
export function canonicalLanguageTag(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag.trim().replace(/_/g, "-"))[0] ?? null;
  } catch {
    return null;
  }
}

const TRADITIONAL_REGIONS = new Set(["TW", "HK", "MO"]);

// The tag a layer is stored under. Sources write regions that don't matter for
// lyrics (Apple's "es-MX", "ja-JP"), so they're dropped. Chinese keeps its
// script, taken from the region when missing ("zh-TW" is "zh-Hant"). A
// pronunciation keeps the language it reads and its script and variant
// ("ja-Latn", "zh-Latn-pinyin").
export function layerLanguageTag(tag: string): string | null {
  const canonical = canonicalLanguageTag(tag);
  if (!canonical) return null;
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(canonical);
  } catch {
    return null;
  }
  const language = locale.language;
  let script = locale.script;
  if (!script && language === "zh" && locale.region) {
    script = TRADITIONAL_REGIONS.has(locale.region) ? "Hant" : "Hans";
  }
  // Variants and extensions after the region, e.g. "pinyin"
  const rest = canonical
    .split("-")
    .slice(1)
    .filter((part) => part !== locale.script && part !== locale.region);
  return [language, script, ...rest].filter(Boolean).join("-");
}

// A Chinese tag without a script is read in its region's script first:
// "zh-HK" and "zh-TW" as Traditional, "zh-CN" and plain "zh" as Simplified,
// then as it is (so "zh" still finds either). Cantonese ("yue") falls back to
// Traditional Chinese.
function withChineseScript(preference: string): string[] {
  try {
    const locale = new Intl.Locale(preference.trim().replace(/_/g, "-"));
    if (locale.script || (locale.language !== "zh" && locale.language !== "yue")) {
      return [preference];
    }
    const script = locale.maximize().script ?? "Hans";
    const region = locale.region ? `-${locale.region}` : "";
    return locale.language === "zh"
      ? [`zh-${script}${region}`, preference]
      : [preference, `zh-${script}`];
  } catch {
    return [preference];
  }
}

// The first of `available` that a preference list asks for. Each preference,
// in order, matches exactly, then any tag it is a prefix of ("zh" matches
// "zh-Hans"), then the same after dropping its last subtag ("zh-Hant-TW" falls
// back to "zh-Hant"). A script is never dropped: "zh-Hant" doesn't fall back
// to Simplified, nor "ko-Latn" to Katakana.
export function matchLanguageTag(
  preferences: readonly string[],
  available: readonly string[],
): string | null {
  const tags = available.map((tag) => ({ tag, key: (canonicalLanguageTag(tag) ?? tag).toLowerCase() }));
  for (const preference of preferences.flatMap(withChineseScript)) {
    let wanted = (canonicalLanguageTag(preference) ?? "").toLowerCase();
    while (wanted) {
      const exact = tags.find((t) => t.key === wanted);
      if (exact) return exact.tag;
      const prefixed = tags.find((t) => t.key.startsWith(`${wanted}-`));
      if (prefixed) return prefixed.tag;
      const last = wanted.slice(wanted.lastIndexOf("-") + 1);
      if (!wanted.includes("-") || /^[a-z]{4}$/.test(last)) break;
      wanted = wanted.slice(0, wanted.lastIndexOf("-"));
    }
  }
  return null;
}

// Shortest share of a track's lines a layer must fill to be chosen when a
// request asks for its language; thinner layers are still listed
export const LYRIC_LAYER_MIN_COVERAGE = 0.5;

// What a lyrics request asks for (query parameters translation, pronunciation
// and layer). A kind left out keeps the lyrics' own inline text, as stored.
export interface LyricLayerRequest {
  // Language preferences, first available wins; ["none"] leaves it empty
  translation?: string[];
  pronunciation?: string[];
  // Exact layers by ID (at most one per kind); they win over the preferences
  layerIds?: string[];
}

// The layer a request got for one kind, for the X-Lyrics-Translation /
// X-Lyrics-Pronunciation headers and the SSE "done" event
export interface LyricLayerChoice {
  kind: LyricLayerKind;
  // "unavailable" when nothing matched the request, "off" when it asked for "none"
  status: "ok" | "unavailable" | "off";
  lang?: string;
  source?: string;
  authorship?: LyricLayerAuthorship;
  // Null for the inline text of tracks saved before layers existed
  layerId?: string | null;
}
