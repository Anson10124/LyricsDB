import type { ArtworkMetadata } from "@repo/types";

/**
 * The sizes a cover link can be asked for. Apple Music sends a template URL
 * for this; the other platforms write the size into the link itself, each in
 * its own way, so it is read from the stored link instead. Nothing extra has
 * to be stored.
 */
export interface ArtworkSizing {
  // The platform the link is from, for labels
  source: string;
  // Square sizes it serves: listed when the platform has a fixed set,
  // otherwise null, and any size up to maxSize can be asked for
  fixedSizes: readonly number[] | null;
  maxSize: number;
  // The link for one size. A fixed-size platform gives its smallest size at
  // least this big (or its biggest), so a cover never looks blurrier than asked.
  resize: (size: number) => string;
  // The largest version the platform has, and its width when that is known
  // (it is the original upload on some platforms, and varies)
  largest: string;
  largestSize: number | null;
}

function hostIs(url: URL, domain: string): boolean {
  return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
}

function anySize(
  source: string,
  maxSize: number,
  at: (size: number) => string,
  largest: string,
  largestSize: number | null,
): ArtworkSizing {
  return {
    source,
    fixedSizes: null,
    maxSize,
    resize: (size) => at(Math.max(1, Math.min(Math.round(size), maxSize))),
    largest,
    largestSize,
  };
}

function fixedSizes(
  source: string,
  sizes: readonly number[],
  at: (size: number) => string,
  largest: string,
  largestSize: number | null,
): ArtworkSizing {
  const biggest = sizes[sizes.length - 1]!;
  return {
    source,
    fixedSizes: sizes,
    maxSize: biggest,
    resize: (size) => at(sizes.find((s) => s >= size) ?? biggest),
    largest,
    largestSize,
  };
}

// Deezer: .../images/cover/<hash>/1000x1000-000000-80-0-0.jpg takes any size.
// Larger than 1000 (what Deezer calls "XL") isn't served for every cover.
function deezer(url: URL): ArtworkSizing | null {
  if (!hostIs(url, "dzcdn.net")) return null;
  const match = url.pathname.match(/^(.*\/)\d+x\d+(-[^/]*)?(\.\w+)$/);
  if (!match) return null;
  const [, dir, options = "", ext] = match;
  const at = (size: number) =>
    `${url.origin}${dir}${size}x${size}${options}${ext}${url.search}`;
  return anySize("Deezer", 1000, at, at(1000), 1000);
}

// Spotify: /image/<size code><24 hex>, with one code per size. 82c1 is the
// original upload (1000 to 2000 wide), which isn't one fixed size.
const SPOTIFY_SIZE_CODES: Record<number, string> = {
  64: "ab67616d00004851",
  300: "ab67616d00001e02",
  640: "ab67616d0000b273",
};
const SPOTIFY_ORIGINAL_CODE = "ab67616d000082c1";

function spotify(url: URL): ArtworkSizing | null {
  if (url.hostname !== "i.scdn.co" && !hostIs(url, "spotifycdn.com")) {
    return null;
  }
  const match = url.pathname.match(/^\/image\/ab67616d0000[0-9a-f]{4}([0-9a-f]{24})$/i);
  if (!match) return null;
  const id = match[1];
  const withCode = (code: string) => `${url.origin}/image/${code}${id}`;
  return fixedSizes(
    "Spotify",
    [64, 300, 640],
    (size) => withCode(SPOTIFY_SIZE_CODES[size]!),
    withCode(SPOTIFY_ORIGINAL_CODE),
    null,
  );
}

// NetEase: the stored link is the original upload (any shape); ?param=WyH
// gives a square of any size
function netease(url: URL): ArtworkSizing | null {
  if (!hostIs(url, "music.126.net")) return null;
  if (!/\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return null;
  const original = `${url.origin}${url.pathname}`;
  return anySize(
    "NetEase",
    1000,
    (size) => `${original}?param=${size}y${size}`,
    original,
    null,
  );
}

// QQ Music: .../T002R300x300M000<album mid>.jpg, in a few fixed sizes
function qqMusic(url: URL): ArtworkSizing | null {
  if (url.hostname !== "y.gtimg.cn") return null;
  const match = url.pathname.match(/^(.*\/T00\d)R\d+x\d+(M000[^/]+)$/);
  if (!match) return null;
  const [, prefix, rest] = match;
  const at = (size: number) =>
    `${url.origin}${prefix}R${size}x${size}${rest}${url.search}`;
  return fixedSizes("QQ Music", [90, 150, 300, 500, 800], at, at(800), 800);
}

// YouTube Music: ...=w1200-h1200-l90-rj (or =s1200...) takes any size, up to
// the original's
const YOUTUBE_IMAGE_HOSTS = new Set([
  "lh3.googleusercontent.com",
  "yt3.googleusercontent.com",
  "yt3.ggpht.com",
]);

function youtube(url: URL): ArtworkSizing | null {
  if (!YOUTUBE_IMAGE_HOSTS.has(url.hostname)) return null;
  const match = url.pathname.match(/^(.*)=(?:w\d+-h\d+|s\d+)(-[^/=]*)?$/);
  if (!match) return null;
  const [, base, options = ""] = match;
  const at = (size: number) =>
    `${url.origin}${base}=w${size}-h${size}${options}${url.search}`;
  return anySize("YouTube Music", 1200, at, at(1200), null);
}

const PLATFORMS = [deezer, spotify, netease, qqMusic, youtube];

/**
 * How to get other sizes of a cover from its link, for Deezer, Spotify,
 * NetEase, QQ Music and YouTube Music links. Null for a link it doesn't
 * recognise (and for Apple Music, which has its template URL).
 */
export function artworkSizing(url?: string | null): ArtworkSizing | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  for (const platform of PLATFORMS) {
    const sizing = platform(parsed);
    if (sizing) return sizing;
  }
  return null;
}

function fillTemplate(template: string, size: number): string {
  return template
    .replace("{w}", String(size))
    .replace("{h}", String(size))
    .replace("{c}", "bb")
    .replace("{f}", "jpg");
}

// A cover link at about this size: resized when the platform allows it,
// otherwise as it is
function sizedLink(url: string, size: number): string | undefined {
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  return artworkSizing(trimmed)?.resize(size) ?? trimmed;
}

/**
 * Resolves a displayable artwork image URL from an ArtworkMetadata object or
 * URL string, at about `size` pixels square. Apple Music's templateUrl gives
 * any size; links from Deezer, Spotify, NetEase, QQ Music and YouTube Music
 * are resized the way each platform allows (see artworkSizing). Any other
 * link is returned as it is.
 */
export function formatArtworkUrl(
  artwork?: ArtworkMetadata | string | null,
  size: number = 600,
): string | undefined {
  if (!artwork) return undefined;

  if (typeof artwork === "string") {
    if (artwork.includes("{w}") || artwork.includes("{h}")) {
      return fillTemplate(artwork, size);
    }
    return sizedLink(artwork, size);
  }

  if (artwork.templateUrl) {
    return fillTemplate(artwork.templateUrl, size);
  }

  return artwork.url ? sizedLink(artwork.url, size) : undefined;
}
