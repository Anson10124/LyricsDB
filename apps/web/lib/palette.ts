import type { ArtworkMetadata } from "@repo/types";

// Apple Music's artwork palette: the cover's average colour and four text
// colours made to be read on it

export const COLOUR_KEYS = [
  "bgColor",
  "textColor1",
  "textColor2",
  "textColor3",
  "textColor4",
] as const;
export type ColourKey = (typeof COLOUR_KEYS)[number];

// Used when a track has artwork but no palette (e.g. not from Apple Music)
export const FALLBACK_COLOURS: Record<ColourKey, string> = {
  bgColor: "#18181d",
  textColor1: "#ffffff",
  textColor2: "#d0d0d5",
  textColor3: "#a0a0a8",
  textColor4: "#707078",
};

/** "#abcdef" from "abcdef" or "#abcdef"; null for anything else */
export function normalizeHex(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

export function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]) {
  return `#${[r, g, b]
    .map((v) => Math.round(v).toString(16).padStart(2, "0"))
    .join("")}`;
}

export function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21 */
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

/** The palette with every colour filled in, and whether it came from the track */
export function resolvePalette(artwork: ArtworkMetadata) {
  const fromTrack = COLOUR_KEYS.every((key) => normalizeHex(artwork[key]));
  const palette = Object.fromEntries(
    COLOUR_KEYS.map((key) => [
      key,
      normalizeHex(artwork[key]) ?? FALLBACK_COLOURS[key],
    ]),
  ) as Record<ColourKey, string>;
  return { palette, fromTrack };
}

// ---------- the track page's colours ----------

// The site's background, which the track page keeps
const PAGE_BG = "#111111";

/** `hex` mixed towards white until it reads on the page at `min` contrast */
function readable(hex: string, min: number) {
  const [r, g, b] = rgb(hex);
  for (let mix = 0; mix <= 1; mix += 0.04) {
    const candidate = toHex([
      r + (255 - r) * mix,
      g + (255 - g) * mix,
      b + (255 - b) * mix,
    ]);
    if (contrast(candidate, PAGE_BG) >= min) return candidate;
  }
  return "#ffffff";
}

export interface TrackTheme {
  /** Titles, the line being sung, the play button */
  lit: string;
  /** Artists, translations, small print */
  soft: string;
}

/**
 * The cover's palette as two colours that read on the site's dark background,
 * or null when the track has no palette (the site's own colours are kept).
 * Apple's text colours are made for bgColor: on a dark cover they are light,
 * so they work here as they are. A bright cover has dark text colours and a
 * light bgColor, so its bgColor leads instead.
 */
export function trackTheme(artwork?: ArtworkMetadata | null): TrackTheme | null {
  if (!artwork) return null;
  const { palette, fromTrack } = resolvePalette(artwork);
  if (!fromTrack) return null;
  const brightCover =
    luminance(palette.bgColor) > luminance(palette.textColor1);
  return brightCover
    ? {
        lit: readable(palette.bgColor, 8),
        soft: readable(palette.textColor2, 4.5),
      }
    : {
        lit: readable(palette.textColor1, 8),
        soft: readable(palette.textColor2, 4.5),
      };
}
