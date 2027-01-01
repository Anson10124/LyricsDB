export const SUPPORTED_PLATFORMS = [
  "spotify",
  "deezer",
  "netease",
  "apple",
  "qq",
  "youtube",
  "isrc",
] as const;

export type SupportedPlatform = (typeof SUPPORTED_PLATFORMS)[number];

export const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  spotify: "Spotify",
  apple: "Apple Music",
  applemusic: "Apple Music",
  appleMusic: "Apple Music",
  deezer: "Deezer",
  netease: "NetEase",
  qq: "QQ Music",
  qqmusic: "QQ Music",
  youtube: "YouTube Music",
  musixmatch: "Musixmatch",
  genius: "Genius",
  lrclib: "LRCLIB",
  "apple-music": "Apple Music",
  // No longer searched; still on lyrics stored from it
  "lrc-red": "lrc.red",
  amlldb: "AMLL TTML DB",
  amll: "AMLL TTML DB",
  "amll-db": "AMLL TTML DB",
  isrc: "ISRC",
};


export const ALLOWED_STREAMING_DOMAINS = [
  "spotify.com",
  "open.spotify.com",
  "spotify.link",
  "spotify.app.link",
  "spoti.fi",
  "music.apple.com",
  "itunes.apple.com",
  "deezer.com",
  "www.deezer.com",
  "music.163.com",
  "163.com",
  "163cn.tv",
  "y.qq.com",
  "qqmusic.qq.com",
  "c.y.qq.com",
  "youtube.com",
  "youtu.be",
] as const;

/**
 * Returns human-readable platform/provider display name (e.g. "qqmusic" -> "QQ Music").
 */
export function formatPlatformName(key?: string): string {
  if (!key) return "";
  const lower = key.toLowerCase();
  return (
    PLATFORM_DISPLAY_NAMES[lower] ||
    key.charAt(0).toUpperCase() + key.slice(1)
  );
}

/**
 * Checks if a string looks like an HTTP(S) URL or Spotify URI.
 */
export function isStreamingUrl(text: string): boolean {
  if (!text || typeof text !== "string") return false;
  const trimmed = text.trim();
  return (
    /^(https?:\/\/|www\.)/i.test(trimmed) ||
    trimmed.startsWith("spotify:track:")
  );
}

// Hosts of the apps' share links that carry a code instead of the song's ID
const SHORT_LINK_HOSTS = new Set([
  "spotify.link",
  "spotify.app.link",
  "spoti.fi",
  "link.deezer.com",
  "163cn.tv",
]);

/**
 * Whether a link only leads to a song's own link (https://spotify.link/AbCdEf).
 * The code in it identifies nothing, so it must never be used as a track ID.
 */
export function isShortLink(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url.trim());
    return (
      SHORT_LINK_HOSTS.has(hostname) ||
      // QQ Music's: https://c6.y.qq.com/base/fcgi-bin/u?__=AbCdEf
      (hostname.endsWith("y.qq.com") && pathname === "/base/fcgi-bin/u")
    );
  } catch {
    return false;
  }
}

/**
 * Normalizes user or external platform string identifiers to canonical form.
 * e.g. "apple-music", "applemusic", "apple" -> "apple"
 *      "163", "netease" -> "netease"
 *      "qqmusic", "qq" -> "qq"
 *      "yt", "ytmusic", "youtubemusic" -> "youtube"
 */
export function normalizePlatform(platform: string): string {
  const p = platform.toLowerCase().replace(/[-_]/g, "");
  if (p === "applemusic" || p === "apple" || p === "itunes") return "apple";
  if (p === "163" || p === "netease" || p === "neteasemusic") return "netease";
  if (p === "qqmusic" || p === "qq") return "qq";
  if (p === "youtube" || p === "youtubemusic" || p === "ytmusic" || p === "yt") {
    return "youtube";
  }
  if (p === "spotify") return "spotify";
  if (p === "deezer") return "deezer";
  if (p === "isrc") return "isrc";
  return p;
}


/**
 * Builds the canonical public streaming URL for a given platform and track ID.
 */
export function buildPlatformUrl(platform: string, id: string): string {
  const norm = normalizePlatform(platform);
  switch (norm) {
    case "spotify":
      return `https://open.spotify.com/track/${id}`;
    case "deezer":
      return `https://www.deezer.com/track/${id}`;
    case "netease":
      return `https://music.163.com/#/song?id=${id}`;
    case "apple":
      return `https://music.apple.com/song/${id}`;
    case "qq":
      return `https://y.qq.com/n/ryqq/songDetail/${id}`;
    case "youtube":
      return `https://music.youtube.com/watch?v=${id}`;
    default:
      throw new Error(`Cannot build URL for platform: ${platform}`);
  }
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

export const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

function parseYouTubeUrl(url: string): URL | null {
  const trimmed = url.trim();
  try {
    const parsed = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
    return YOUTUBE_HOSTS.has(parsed.hostname) ? parsed : null;
  } catch {
    return null;
  }
}

export function isYouTubeUrl(url: string): boolean {
  return parseYouTubeUrl(url) !== null;
}

/**
 * Reads the video ID from any YouTube or YouTube Music link to a video. Playlist,
 * timestamp and tracking parameters are ignored.
 */
export function extractYouTubeId(url: string): string | null {
  const parsed = parseYouTubeUrl(url);
  if (!parsed) return null;
  const [first, second] = parsed.pathname.split("/").filter(Boolean);

  let id: string | null | undefined;
  if (parsed.hostname.endsWith("youtu.be")) id = first;
  else if (first === "watch") id = parsed.searchParams.get("v");
  else if (first && ["shorts", "embed", "live", "v"].includes(first)) id = second;
  return id && YOUTUBE_ID_REGEX.test(id) ? id : null;
}

/**
 * Derives the streaming platform name and track ID from an arbitrary streaming service URL.
 * Null for a short link, which has to be opened to learn its song.
 */
export function derivePlatformAndIdFromUrl(
  url: string,
): { platform: string; id: string } | null {
  const trimmed = url.trim();
  if (isShortLink(trimmed)) return null;

  // Spotify
  if (trimmed.startsWith("spotify:track:")) {
    const id = trimmed.split(":")[2]?.split("?")[0];
    if (id) return { platform: "spotify", id };
  }
  if (trimmed.includes("spotify.com")) {
    const match = trimmed.match(/track\/([a-zA-Z0-9]+)/);
    if (match?.[1]) return { platform: "spotify", id: match[1] };
  }

  // Deezer
  if (trimmed.includes("deezer.com")) {
    const match = trimmed.match(/track\/(\d+)/);
    if (match?.[1]) return { platform: "deezer", id: match[1] };
  }

  // NetEase
  if (trimmed.includes("163.com") || trimmed.includes("163cn.tv")) {
    const match = trimmed.match(/[?&]id=(\d+)/);
    if (match?.[1]) return { platform: "netease", id: match[1] };
  }

  // Apple Music
  if (
    trimmed.includes("music.apple.com") ||
    trimmed.includes("itunes.apple.com")
  ) {
    const match = trimmed.match(/i=(\d+)/) || trimmed.match(/\/(\d+)(?:\?|$)/);
    if (match?.[1]) return { platform: "apple", id: match[1] };
  }

  // QQ Music
  if (
    trimmed.includes("y.qq.com") ||
    trimmed.includes("qqmusic.qq.com") ||
    trimmed.includes("c.y.qq.com")
  ) {
    const match =
      trimmed.match(/songDetail\/([a-zA-Z0-9]+)/) ||
      trimmed.match(/song\/([a-zA-Z0-9]+)/);
    if (match?.[1]) return { platform: "qq", id: match[1] };
  }

  // YouTube
  const youtubeId = extractYouTubeId(trimmed);
  if (youtubeId) return { platform: "youtube", id: youtubeId };

  return null;
}
