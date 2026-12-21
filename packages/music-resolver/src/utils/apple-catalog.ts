import type { PlatformArtist, ResolveOptions } from "../types.js";
import { HttpClient, HttpError } from "./http.js";
import { toPlatformArtists } from "./platform-artists.js";

// A song as the Apple Music catalog API describes it
export interface AppleCatalogSong {
  id: string;
  name: string;
  artistName?: string;
  albumName?: string;
  durationMs?: number;
  isrc?: string;
  url?: string;
  artworkUrl?: string;
  artists?: PlatformArtist[];
}

interface AmpSongsResponse {
  data?: Array<{
    id: string;
    type?: string;
    attributes?: {
      name?: string;
      artistName?: string;
      albumName?: string;
      durationInMillis?: number;
      isrc?: string;
      url?: string;
      artwork?: { url?: string };
    };
    relationships?: {
      artists?: {
        data?: Array<{ id?: string; attributes?: { name?: string } }>;
      };
    };
  }>;
}

export type AppleCatalogTokenGetter = (
  options?: ResolveOptions,
  forceRefresh?: boolean,
) => Promise<string>;

export interface AppleCatalogOptions extends ResolveOptions {
  getToken: AppleCatalogTokenGetter;
  apiUrl?: string;
  country?: string;
}

// The catalog's filter[isrc] takes at most 25 ISRCs per request
export const APPLE_CATALOG_ISRC_BATCH = 25;

const ISRC_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

function normalizeIsrc(isrc: string): string | null {
  const value = isrc.trim().toUpperCase();
  return ISRC_PATTERN.test(value) ? value : null;
}

function toSong(item: NonNullable<AmpSongsResponse["data"]>[number]): AppleCatalogSong | null {
  const attributes = item.attributes;
  if (!item.id || !/^\d+$/.test(item.id) || !attributes?.name) return null;
  return {
    id: item.id,
    name: attributes.name,
    artistName: attributes.artistName,
    albumName: attributes.albumName,
    durationMs: attributes.durationInMillis,
    isrc: attributes.isrc?.trim().toUpperCase(),
    url: attributes.url,
    artworkUrl: attributes.artwork?.url
      ?.replace("{w}", "400")
      .replace("{h}", "400")
      .replace("{c}", "bb")
      .replace("{f}", "jpg"),
    artists: toPlatformArtists(
      item.relationships?.artists?.data?.map((artist) => ({
        id: artist.id,
        name: artist.attributes?.name,
      })),
    ),
  };
}

// Looks songs up in the Apple Music catalog by ISRC (the public iTunes Search
// API can't: it treats an ISRC as keywords and finds nothing). Returns every
// catalog song per ISRC; one ISRC often has several (album, single, deluxe).
// ISRCs with no song are left out. Throws when Apple refuses or fails, so a
// caller can tell "not on Apple Music" from "couldn't ask".
export async function fetchAppleSongsByIsrc(
  isrcs: readonly string[],
  options: AppleCatalogOptions,
): Promise<Map<string, AppleCatalogSong[]>> {
  const wanted = [
    ...new Set(isrcs.map(normalizeIsrc).filter((v): v is string => Boolean(v))),
  ];
  if (wanted.length > APPLE_CATALOG_ISRC_BATCH) {
    throw new Error(
      `At most ${APPLE_CATALOG_ISRC_BATCH} ISRCs per catalog request (got ${wanted.length})`,
    );
  }
  const found = new Map<string, AppleCatalogSong[]>();
  if (wanted.length === 0) return found;

  const country = options.preferredCountry || options.country || "us";
  const baseUrl = options.apiUrl || "https://amp-api.music.apple.com";
  const url =
    `${baseUrl}/v1/catalog/${encodeURIComponent(country)}/songs` +
    `?filter[isrc]=${wanted.map(encodeURIComponent).join(",")}` +
    // Without this the artists come as bare IDs, with no names to match by
    "&include=artists";

  const get = async (token: string) =>
    HttpClient.get<AmpSongsResponse>(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: "https://music.apple.com",
        Referer: "https://music.apple.com/",
      },
      timeout: options.timeout ?? 8000,
      retries: options.retries ?? 1,
      priority: options.priority,
    });

  let response: AmpSongsResponse;
  try {
    response = await get(await options.getToken(options));
  } catch (error) {
    // An expired developer token: fetch a fresh one and ask once more
    if (!(error instanceof HttpError) || error.status !== 401) throw error;
    response = await get(await options.getToken(options, true));
  }

  const wantedSet = new Set(wanted);
  for (const item of response?.data ?? []) {
    const song = toSong(item);
    if (!song?.isrc || !wantedSet.has(song.isrc)) continue;
    const list = found.get(song.isrc) ?? [];
    if (!list.some((s) => s.id === song.id)) list.push(song);
    found.set(song.isrc, list);
  }
  return found;
}
