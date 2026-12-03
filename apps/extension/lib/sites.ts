// The music sites the extension runs on, keyed by the setting that switches it off

export type SiteKey = "appleMusic" | "spotify" | "youtubeMusic";

export const SITE_MATCHES: Record<SiteKey, string[]> = {
  appleMusic: ["https://music.apple.com/*", "https://beta.music.apple.com/*"],
  spotify: ["https://open.spotify.com/*"],
  youtubeMusic: ["https://music.youtube.com/*"],
};

export const SITE_NAMES: Record<SiteKey, string> = {
  appleMusic: "Apple Music",
  spotify: "Spotify",
  youtubeMusic: "YouTube Music",
};
