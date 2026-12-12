import type { LibraryPlatform, RequestClient } from "@repo/types";

export const SYNC_TYPES = [
  { key: "word", label: "Word-synced", color: "var(--sync-word)" },
  { key: "line", label: "Line-synced", color: "var(--sync-line)" },
  { key: "plain", label: "Plain", color: "var(--sync-plain)" },
  { key: "none", label: "No lyrics", color: "var(--sync-none)" },
] as const;

export type SyncTypeKey = (typeof SYNC_TYPES)[number]["key"];

const PROVIDER_LABELS: Record<string, string> = {
  "amll-db": "AMLL DB",
  "apple-music": "Apple Music",
  // No longer searched; still on lyrics stored from it
  "lrc-red": "LRC Red",
  deezer: "Deezer",
  lrclib: "LRCLIB",
  lyricify: "Lyricify",
  musixmatch: "Musixmatch",
  netease: "NetEase",
  qqmusic: "QQ Music",
  unknown: "Unknown",
};

export const PLATFORM_LABELS: Record<LibraryPlatform, string> = {
  spotify: "Spotify",
  appleMusic: "Apple Music",
  deezer: "Deezer",
  netease: "NetEase",
  qqMusic: "QQ Music",
  youtube: "YouTube",
};

export const REQUEST_CLIENTS: Record<RequestClient, { label: string; color: string }> = {
  web: { label: "Web app", color: "var(--client-web)" },
  api: { label: "API", color: "var(--client-api)" },
  extension: { label: "Browser extension", color: "var(--client-extension)" },
};

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider.toLowerCase()] ?? provider;
}

export function ratio(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0;
}

export function formatPercent(part: number, whole: number): string {
  const value = ratio(part, whole) * 100;
  if (value > 0 && value < 1) return "<1%";
  return `${Math.round(value)}%`;
}

export const formatCount = (value: number) => value.toLocaleString("en-US");

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const scriptNames = new Intl.DisplayNames(["en"], { type: "script" });

// A BCP 47 tag in English: "zh-Hans" is "Simplified Chinese"
export function languageLabel(code: string): string {
  if (code === "und") return "Not detected";
  try {
    return languageNames.of(code) ?? code;
  } catch {
    return code;
  }
}

const WRITING_SYSTEM_LABELS: Record<string, string> = {
  Latn: "Romanization",
  "Latn-pinyin": "Pinyin",
  "Latn-jyutping": "Jyutping",
};

// A pronunciation's writing system: "Hang" is "Hangul"
export function writingSystemLabel(code: string): string {
  if (WRITING_SYSTEM_LABELS[code]) return WRITING_SYSTEM_LABELS[code];
  try {
    return scriptNames.of(code.split("-")[0]!) ?? code;
  } catch {
    return code;
  }
}
