// Cleans a search query by removing problematic typographic characters
// while preserving valid content
export function cleanSearchQuery(query: string): string {
  if (!query) return "";
  return (
    query
      // Normalize NFKD unicode characters
      .normalize("NFKD")
      // Remove diacritics/accents (e.g. é -> e, ñ -> n, ü -> u, ø -> o)
      .replace(/[\u0300-\u036f]/g, "")
      // Remove special quotation marks (German „", French «», Asian 『』, etc.)
      .replace(
        /[\u201E\u201C\u201D\u00AB\u00BB\u2039\u203A\u300E\u300F\u300C\u300D\uFF02]/g,
        "",
      )
      // Normalize fancy apostrophes to standard apostrophe
      .replace(/[\u2018\u2019\u201A\u201B\uFF07]/g, "'")
      // Normalize middle dots (Western & CJK)
      .replace(/[\u00B7\u30FB\u2022\u2219]/g, " ")
      // Normalize dash types to standard hyphen
      .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212\uFF0D]/g, "-")
      // Replace CJK full-width parentheses with standard
      .replace(/\uFF08/g, "(")
      .replace(/\uFF09/g, ")")
      // Replace CJK corner/lenticular brackets with standard brackets
      .replace(/[\u3010\u3008]/g, "[")
      .replace(/[\u3011\u3009]/g, "]")
      // Remove zero-width characters
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      // Collapse multiple spaces and trim
      .replace(/\s+/g, " ")
      .trim()
  );
}

export interface TitleNormalizationResult {
  cleanTitle: string;
  rawNormalized: string;
  extraArtists: string[];
  isLive: boolean;
  isAcoustic: boolean;
  isRemix: boolean;
  isInstrumental: boolean;
  isKaraoke: boolean;
  isCover: boolean;
  isTribute: boolean;
}

export function normalizeSongTitle(rawTitle: string): TitleNormalizationResult {
  const cleanedRaw = cleanSearchQuery(rawTitle);
  let title = cleanedRaw;

  const extraArtists: string[] = [];

  const isLive = /\b(live(\s+(at|in|from|version))?)\b/i.test(title);
  const isAcoustic = /\b(acoustic(\s+version)?|unplugged)\b/i.test(title);
  const isRemix = /\b(remix|vip|club\s+mix|extended\s+mix|dub\s+mix)\b/i.test(
    title,
  );
  const isInstrumental =
    /\b(instrumental|karaoke\s+version|backing\s+track)\b/i.test(title);
  const isKaraoke = /\b(karaoke|sing-along|in\s+the\s+style\s+of)\b/i.test(
    title,
  );
  const isCover =
    /\b(tribute\s+band|cover\s+version|tribute\s+to|originally\s+performed\s+by)\b/i.test(
      title,
    );
  const isTribute = /\b(tribute\s+to|tribute\s+band|tribute\s+version)\b/i.test(
    title,
  );

  // 1. Extract and remove featuring artists from title:
  // e.g. "(feat. Artist)", "[feat. Artist]", "feat. Artist", "(ft. Artist)", "(with Artist)".
  // "with" only counts in brackets, and the rest only as words of their own: they are
  // also part of song names ("Stay With Me", "Lift Me Up", "Left Behind")
  title = title.replace(
    /(?:[([{](?:feat\.?|ft\.?|featuring|with|prod\.?\s+by)|(?<![\p{L}\p{N}])(?:feat\.?|ft\.?|featuring|prod\.?\s+by))\s+([^)}\]]+)[)}\]]?/giu,
    (_, artists) => {
      const split = splitArtists(artists);
      extraArtists.push(...split);
      return "";
    },
  );

  // 2. Remove common noisy version tags:
  // - Remastered info: (Remastered 2011), (2021 Remaster), (2009 Digital Remaster), - Remastered
  title = title.replace(
    /[([](?:(?:digital\s+)?remaster(?:ed)?(?:\s+\d{4})?|\d{4}\s+(?:digital\s+)?remaster(?:ed)?|remastered|remaster)[)\]]/gi,
    "",
  );

  // - Editions: (Deluxe Edition), [Deluxe], (Super Deluxe), (Bonus Track), (Anniversary Edition), (Expanded Edition)
  title = title.replace(
    /[([](?:(?:super\s+)?deluxe(?:\s+edition)?|bonus\s+track(?:\s+version)?|anniversary\s+edition|expanded\s+edition|special\s+edition|collector'?s?\s+edition)[)\]]/gi,
    "",
  );

  // - Mix / Version tags (keep remix info if not noise, but clean generic tags)
  title = title.replace(
    /[([](?:radio\s+edit|single\s+version|album\s+version|original\s+version|original\s+mix|stereo|mono|explicit|clean|explicit\s+version|clean\s+version)[)\]]/gi,
    "",
  );

  // - Video / Audio / Web tags: (Official Music Video), (Official Audio), (Audio), (Lyric Video)
  title = title.replace(
    /[([](?:official\s+music\s+video|official\s+video|official\s+audio|audio|lyric\s+video|visualizer|hd|4k)[)\]]/gi,
    "",
  );

  // - Soundtrack tags: (From "Movie Title" Soundtrack), (From Movie Title),
  // - From "Movie Title". Not where it says the recording is another one, such as
  // (From the Casa Nova Sessions)
  title = title.replace(
    /[([]\s*(?:from\b(?![^)\]]*\b(?:live|sessions?|concert|unplugged)\b)[^)\]]*|original\s+motion\s+picture\s+soundtrack|ost)[)\]]/gi,
    "",
  );
  title = title.replace(
    /\s+-\s+from\b(?!.*\b(?:live|sessions?|concert|unplugged)\b).*$/i,
    "",
  );

  // 3. Remove trailing dash metadata: " - Remastered 2011", " - Single", " - Stereo"
  title = title.replace(
    /\s*-\s*(?:(?:digital\s+)?remaster(?:ed)?(?:\s+\d{4})?|\d{4}\s+remaster|single|stereo|mono|radio\s+edit|explicit|clean)$/i,
    "",
  );

  // 4. Remove empty brackets remaining e.g. " ()", " []"
  title = title.replace(/[([{]\s*[)}\]]/g, "");

  // 5. Trim, normalize spacing
  const cleanTitle = title.replace(/\s+/g, " ").trim();

  return {
    cleanTitle: cleanTitle || cleanedRaw,
    rawNormalized: cleanedRaw,
    extraArtists: Array.from(new Set(extraArtists.filter(Boolean))),
    isLive,
    isAcoustic,
    isRemix,
    isInstrumental,
    isKaraoke,
    isCover,
    isTribute,
  };
}

// The names in a credit given as one text, spelled as they are there: they are
// stored and shown, not only compared ("Beyoncé", not "Beyonce")
export function splitArtists(artistStr?: string): string[] {
  if (!artistStr) return [];
  return artistStr
    .split(
      /(?:\s*[,，、;；&＆/／]\s*|\s+feat\.?\s+|\s+ft\.?\s+|\s+featuring\s+|\s+with\s+|\s+x\s+|\s+and\s+)/i,
    )
    .map((a) => a.replace(/\s+/g, " ").trim())
    .filter((a) => a.length > 0);
}

export function normalizeArtistName(artist: string): string {
  if (!artist) return "";
  return cleanSearchQuery(artist)
    .toLowerCase()
    .replace(/^the\s+/i, "")
    .replace(/[^a-z0-9\u4e00-\u9fa5\u3040-\u30ff]/g, "")
    .trim();
}

// Kinds of recording that share a song's name but not its audio (and so not its
// lyric timing). Remasters and edition labels are not here: they keep the recording.
export type VersionTag =
  | "live"
  | "acoustic"
  | "remix"
  | "instrumental"
  | "karaoke"
  | "cover"
  | "sped-up"
  | "slowed"
  | "demo"
  | "re-recording";

const VERSION_TAG_PATTERNS: Array<[VersionTag, RegExp]> = [
  ["live", /\blive\b|现场|現場|ライブ/i],
  ["acoustic", /\b(acoustic|unplugged)\b|不插电|アコースティック/i],
  [
    "remix",
    /\b(re-?mix(es|ed)?|rmx|club\s+mix|extended\s+mix|dub\s+mix|vip\s+mix|bootleg|rework)\b|混音|リミックス/i,
  ],
  ["instrumental", /\b(instrumental|inst\.?|off\s*vocal|backing\s+track)\b|伴奏|インスト/i],
  ["karaoke", /\b(karaoke|sing-?along|in\s+the\s+style\s+of)\b|カラオケ/i],
  [
    "cover",
    /\b(cover(\s+version)?|tribute|originally\s+performed\s+by)\b|翻唱|翻自|カバー/i,
  ],
  ["sped-up", /\b(sped\s*up|speed\s*up|nightcore)\b/i],
  ["slowed", /\b(slowed|reverb)\b/i],
  ["demo", /\bdemo\b/i],
  ["re-recording", /\b(taylor'?s\s+version|re-?recorded|re-?recording)\b/i],
];

// The parts of a title that describe its version: "(...)", "[...]" and " - ..."
function versionDecorations(text: string): string[] {
  const parts = [...text.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1] ?? "");
  const dash = text.replace(/[([][^)\]]*[)\]]/g, "").match(/\s-\s(.+)$/);
  if (dash?.[1]) parts.push(dash[1]);
  return parts;
}

function addTags(tags: Set<VersionTag>, text: string): void {
  for (const [tag, pattern] of VERSION_TAG_PATTERNS) {
    if (pattern.test(text)) tags.add(tag);
  }
}

// Version tags read from a track's title and album. Only the title's decorations
// count, so "Live Forever" is not a live recording but "Live Forever (Live)" is.
// Albums are named more freely, so only clear version names count there.
export function getVersionTags(
  title?: string | null,
  album?: string | null,
): VersionTag[] {
  const tags = new Set<VersionTag>();

  if (title) {
    for (const part of versionDecorations(cleanSearchQuery(title))) {
      addTags(tags, part);
    }
  }

  if (album) {
    const cleanAlbum = cleanSearchQuery(album);
    for (const part of versionDecorations(cleanAlbum)) addTags(tags, part);
    if (
      /^live$|\blive\s+(at|in|from|on)\b|现场|現場|演唱会|演唱會|音乐会|音樂會|ライブ|コンサート/i.test(
        cleanAlbum,
      )
    ) {
      tags.add("live");
    }
    if (/\b(unplugged|acoustic)\b/i.test(cleanAlbum)) tags.add("acoustic");
    if (/\bremix(es|ed)?\b/i.test(cleanAlbum)) tags.add("remix");
    if (/\bkaraoke\b|カラオケ/i.test(cleanAlbum)) tags.add("karaoke");
    if (/\btribute\s+to\b/i.test(cleanAlbum)) tags.add("cover");
  }

  return [...tags].sort();
}

export function sameVersionTags(a: VersionTag[], b: VersionTag[]): boolean {
  return a.length === b.length && a.every((tag, i) => tag === b[i]);
}

// Appends the labels that name a version (live, remix, ...) to a title as
// decorations, for catalogs that keep them apart from the name. Other labels,
// such as translations or theme-song credits, are left out.
export function withVersionLabels(
  title: string,
  labels?: Array<string | null | undefined> | null,
): string {
  const titleTags = new Set(getVersionTags(title));
  const versionLabels = (labels ?? [])
    .map((label) => label?.trim())
    .filter((label): label is string => Boolean(label))
    .filter((label) => {
      // Skip labels the title already carries, but not ones that only share a
      // word with the song's name ("Live Forever" + "Live" is a live take)
      const tags = getVersionTags(`x (${label})`);
      return tags.length > 0 && tags.some((tag) => !titleTags.has(tag));
    });
  if (versionLabels.length === 0) return title;
  return `${title} ${versionLabels.map((label) => `(${label})`).join(" ")}`;
}

// Two catalog entries of one recording can differ by a few seconds of silence;
// radio edits, extended mixes and live takes differ by far more
export const SAME_RECORDING_MAX_DURATION_DELTA_MS = 7000;

export interface RecordingInfo {
  title?: string | null;
  album?: string | null;
  durationMs?: number | null;
}

// Whether two entries carry the same version tags (live, acoustic, remix, ...),
// whatever their lengths
export function isSameVersion(a: RecordingInfo, b: RecordingInfo): boolean {
  return sameVersionTags(
    getVersionTags(a.title, a.album),
    getVersionTags(b.title, b.album),
  );
}

// Whether two entries are plausibly the same recording: durations agree (when both
// are known) and both carry the same version tags (live, acoustic, remix, ...).
// A similar title alone is not enough, since every version shares it.
export function isSameRecording(a: RecordingInfo, b: RecordingInfo): boolean {
  const aMs = a.durationMs ?? 0;
  const bMs = b.durationMs ?? 0;
  if (
    aMs > 0 &&
    bMs > 0 &&
    Math.abs(aMs - bMs) > SAME_RECORDING_MAX_DURATION_DELTA_MS
  ) {
    return false;
  }
  return isSameVersion(a, b);
}
