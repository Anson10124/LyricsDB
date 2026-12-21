import type { PlatformArtist } from "@repo/types";
import { normalizePlatform } from "./platforms.js";

// Credits that name nobody in particular. Platforms give them IDs like any
// artist, so linking them would tie unrelated songs together.
const NOBODY = new Set([
  "various artists",
  "various",
  "unknown artist",
  "群星",
  "未知歌手",
]);

/**
 * An artist name reduced to what platforms agree on: no case, accents,
 * apostrophes or punctuation, "&" as "and". Two credits of the same song with
 * the same key are the same artist; across songs, names alone prove nothing
 * (there are several artists called "Lisa").
 */
export function artistNameKey(name: string): string {
  const text = name.normalize("NFKC").trim().toLowerCase();
  const key = text
    .normalize("NFD")
    // Latin accents only: in Japanese the same kind of mark changes the letter
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/['’‘`´]/g, "")
    .replace(/[&+]/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  // A name that is all punctuation ("!!!") is its own key
  return key || text;
}

interface RawArtist {
  id?: string | number | null;
  name?: string | null;
  role?: string | null;
  imageUrl?: string | null;
}

/**
 * The artists a platform credits on a song, keeping only those that really
 * identify someone. NetEase sends ID 0 and QQ Music an empty ID for artists
 * they have no page for; those would otherwise all look like one artist.
 */
export function toPlatformArtists(
  artists: readonly RawArtist[] | null | undefined,
): PlatformArtist[] | undefined {
  const found: PlatformArtist[] = [];
  for (const artist of artists ?? []) {
    const id = String(artist.id ?? "").trim();
    const name = artist.name?.trim();
    if (!id || /^0+$/.test(id) || !name) continue;
    if (NOBODY.has(name.toLowerCase())) continue;
    if (found.some((other) => other.id === id)) continue;
    const role = artist.role?.toLowerCase();
    found.push({
      id,
      name,
      ...(role === "main" || role === "featured" ? { role } : {}),
      ...(artist.imageUrl ? { imageUrl: artist.imageUrl } : {}),
    });
  }
  return found.length > 0 ? found : undefined;
}

// Spotify names artists by URI ("spotify:artist:<id>")
export function spotifyArtistId(uri?: string | null): string | undefined {
  return /^spotify:artist:([A-Za-z0-9]+)$/.exec(uri ?? "")?.[1];
}

/** The canonical public page of an artist on a platform (normalizePlatform names). */
export function buildArtistUrl(platform: string, id: string): string {
  switch (normalizePlatform(platform)) {
    case "spotify":
      return `https://open.spotify.com/artist/${id}`;
    case "deezer":
      return `https://www.deezer.com/artist/${id}`;
    case "apple":
      return `https://music.apple.com/artist/${id}`;
    case "netease":
      return `https://music.163.com/#/artist?id=${id}`;
    case "qq":
      return `https://y.qq.com/n/ryqq/singer/${id}`;
    default:
      throw new Error(`Cannot build an artist URL for platform: ${platform}`);
  }
}

/** Reads the platform and artist ID from a link to an artist's page. */
export function parseArtistUrl(
  url: string,
): { platform: string; id: string } | null {
  const text = url.trim();
  const uri = spotifyArtistId(text);
  if (uri) return { platform: "spotify", id: uri };

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  const path = parsed.pathname;
  const read = (platform: string, id: string | null | undefined) =>
    id ? { platform, id } : null;

  if (on("spotify.com")) {
    return read("spotify", /\/artist\/([A-Za-z0-9]{22})(?:\/|$)/.exec(path)?.[1]);
  }
  if (on("deezer.com")) {
    return read("deezer", /\/artist\/(\d+)(?:\/|$)/.exec(path)?.[1]);
  }
  if (on("apple.com")) {
    return read(
      "apple",
      /\/artist\/(?:[^/]+\/)?(?:id)?(\d+)(?:\/|$)/.exec(path)?.[1],
    );
  }
  if (on("163.com")) {
    // The web player keeps its route after the "#"
    const route = `${path}${parsed.search}${parsed.hash}`;
    return read("netease", /\/artist\?(?:.*&)?id=(\d+)/.exec(route)?.[1]);
  }
  if (on("qq.com")) {
    return read(
      "qq",
      /\/singer(?:Detail)?\/([A-Za-z0-9]+)(?:\.html)?(?:\/|$)/.exec(path)?.[1],
    );
  }
  return null;
}

// Deezer's picture URLs hold the picture's MD5. An artist without one gets an
// empty hash or the MD5 of nothing, both a blank silhouette.
const NO_DEEZER_PICTURE = /\/artist\/(?:d41d8cd98f00b204e9800998ecf8427e)?\//;

interface DeezerCredit {
  id?: number;
  name?: string;
  role?: string;
  picture_xl?: string;
  picture_big?: string;
}

/**
 * A Deezer track's credits. `contributors` (only in a track looked up by ID or
 * ISRC) lists everyone, with a Main or Featured role; a search result has just
 * the main artist.
 */
export function deezerPlatformArtists(track: {
  artist?: DeezerCredit;
  contributors?: DeezerCredit[];
}): PlatformArtist[] | undefined {
  const credits = track.contributors?.length
    ? track.contributors
    : track.artist
      ? [{ ...track.artist, role: "Main" }]
      : [];
  return toPlatformArtists(
    credits.map((credit) => {
      const image = credit.picture_xl || credit.picture_big;
      return {
        id: credit.id,
        name: credit.name,
        role: credit.role,
        imageUrl: image && !NO_DEEZER_PICTURE.test(image) ? image : undefined,
      };
    }),
  );
}
