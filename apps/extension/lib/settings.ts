import { storage } from "#imports";
import type { HostMessageBody } from "@repo/embed-protocol";
import type { SiteKey } from "./sites";

export const DEFAULT_SERVER_URL = "https://lyricsdb.kollod.dev";

export interface Settings {
  // Where the lyrics come from: the public site, or a self-hosted copy
  serverUrl: string;
  sites: Record<SiteKey, boolean>;
  // Added to every position, for audio that runs ahead of or behind the lyrics
  offsetMs: number;
  // Show translated and romanized lines where a song's lyrics have them
  translation: boolean;
  romanization: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  serverUrl: DEFAULT_SERVER_URL,
  sites: { appleMusic: true, spotify: true, youtubeMusic: true },
  offsetMs: 0,
  translation: false,
  romanization: false,
};

export const settingsItem = storage.defineItem<Settings>("sync:settings", {
  fallback: DEFAULT_SETTINGS,
});

// Stored settings with anything missing (from an older version) filled in
export function withDefaults(stored: Partial<Settings> | null | undefined): Settings {
  // Older versions stored a background choice; the player is now always
  // transparent, so it is dropped rather than saved back
  const rest: Partial<Settings> & { background?: unknown } = { ...stored };
  delete rest.background;
  return {
    ...DEFAULT_SETTINGS,
    ...rest,
    sites: { ...DEFAULT_SETTINGS.sites, ...rest.sites },
  };
}

// The config message for the embed. The background is always transparent so
// the site's own lyrics backdrop shows through.
export function embedConfig(settings: Settings): HostMessageBody {
  return {
    type: "config",
    offsetMs: settings.offsetMs,
    background: "transparent",
    translation: settings.translation,
    romanization: settings.romanization,
  };
}

export async function loadSettings(): Promise<Settings> {
  return withDefaults(await settingsItem.getValue());
}

export function watchSettings(callback: (settings: Settings) => void): () => void {
  return settingsItem.watch((value) => callback(withDefaults(value)));
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// HTTPS only, so nobody on the network can read or change the lyrics player.
// Plain HTTP is allowed for a server on this computer, for development.
export function isAllowedServerUrl(url: URL): boolean {
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
}

// The server's origin, or the default one when the stored URL isn't usable
export function serverOrigin(settings: Settings): string {
  try {
    const url = new URL(settings.serverUrl);
    if (isAllowedServerUrl(url)) return url.origin;
  } catch {
    // Fall through to the default
  }
  return new URL(DEFAULT_SERVER_URL).origin;
}
