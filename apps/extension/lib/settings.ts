import { storage } from "#imports";
import type { EmbedBackground } from "@repo/embed-protocol";
import type { SiteKey } from "./sites";

export const DEFAULT_SERVER_URL = "https://lyricsdb.kollod.dev";

export interface Settings {
  // Where the lyrics come from: the public site, or a self-hosted copy
  serverUrl: string;
  sites: Record<SiteKey, boolean>;
  // Added to every position, for audio that runs ahead of or behind the lyrics
  offsetMs: number;
  background: EmbedBackground;
}

export const DEFAULT_SETTINGS: Settings = {
  serverUrl: DEFAULT_SERVER_URL,
  sites: { appleMusic: true, spotify: true, youtubeMusic: true },
  offsetMs: 0,
  background: "cover",
};

export const settingsItem = storage.defineItem<Settings>("sync:settings", {
  fallback: DEFAULT_SETTINGS,
});

// Stored settings with anything missing (from an older version) filled in
export function withDefaults(stored: Partial<Settings> | null | undefined): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    sites: { ...DEFAULT_SETTINGS.sites, ...stored?.sites },
  };
}

export async function loadSettings(): Promise<Settings> {
  return withDefaults(await settingsItem.getValue());
}

export function watchSettings(callback: (settings: Settings) => void): () => void {
  return settingsItem.watch((value) => callback(withDefaults(value)));
}

// The server's origin, or the default one when the stored URL isn't usable
export function serverOrigin(settings: Settings): string {
  try {
    const url = new URL(settings.serverUrl);
    if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
  } catch {
    // Fall through to the default
  }
  return new URL(DEFAULT_SERVER_URL).origin;
}
