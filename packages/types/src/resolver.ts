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

export type PlatformId =
  | "spotify"
  | "appleMusic"
  | "deezer"
  | "netease"
  | "qqMusic"
  | "youtube";

export const PLATFORM_DISPLAY_NAMES: Record<string, string> = {
  lyricify: "Lyricify",
  Lyricify: "Lyricify",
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

export type MetadataType =
  | "song"
  | "album"
  | "playlist"
  | "artist"
  | "podcast"
  | "show";

import type { ArtworkMetadata, PlatformIdKind, TrackSource } from "./track.js";


// An artist credited on a song, as one platform knows them
export interface PlatformArtist {
  id: string;
  name: string;
  // Only from platforms that say (Deezer)
  role?: "main" | "featured";
  imageUrl?: string;
}

export interface ResolverTrackMetadata {
  id: string;
  title: string;
  cleanTitle?: string;
  artist?: string;
  artists?: string[];
  extraArtists?: string[];
  album?: string;
  albumArtist?: string;
  description?: string;
  type: MetadataType;
  image?: string;
  audio?: string;
  durationMs?: number;
  isrc?: string;
  artwork?: ArtworkMetadata;
  // "omv" when this describes an official music video rather than the song itself
  kind?: PlatformIdKind;
  // Deezer's track rank (popularity), when this was read from Deezer
  deezerRank?: number;
  // The song's artists with their IDs on the platform this was read from. A
  // resolve moves them to that platform's link.
  platformArtists?: PlatformArtist[];
}

// Alias for resolver-specific metadata
export type TrackMetadata = ResolverTrackMetadata;

export interface MatchCandidate {
  title: string;
  artist?: string;
  artists?: string[];
  album?: string;
  durationMs?: number;
  isrc?: string;
  aliases?: string[];
  url: string;
  id?: string;
  // Cover art for showing the candidate to a person; not used for scoring
  artworkUrl?: string;
  // Its artists with their IDs on this platform; not used for scoring
  platformArtists?: PlatformArtist[];
  raw?: Record<string, unknown>;
}

export interface ScoreBreakdown {
  titleScore: number;
  artistScore: number;
  durationScore: number;
  bonusScore: number;
  penaltyScore: number;
  finalScore: number;
}

export interface ResolvedLink {
  platform: string;
  url: string;
  id?: string;
  isVerified?: boolean;
  notAvailable?: boolean;
  score?: number;
  matchReason?: "isrc" | "fuzzy" | "direct";
  breakdown?: ScoreBreakdown;
  // The catalog entry a search matched, so callers can check it is the same recording
  matched?: MatchedRecording;
  // The song's artists with their IDs on this platform. For linking a saved
  // track to its artists; the public resolver API leaves them out.
  platformArtists?: PlatformArtist[];
  raw?: Record<string, unknown>;
}

export interface MatchedRecording {
  title: string;
  album?: string;
  durationMs?: number;
}

export interface ResolveResult {
  sourceUrl: string;
  sourcePlatform: string;
  sourceId: string;
  // Set when the source is not the recording itself (a music video of it). Its ID is
  // then in none of the links, which only hold the song.
  source?: TrackSource;
  metadata: ResolverTrackMetadata;
  query: string;
  links: Record<string, ResolvedLink | null>;
}

export interface ResolveOptions {
  timeout?: number;
  retries?: number;
  threshold?: number;
  minInclusionThreshold?: number;
  preferredCountry?: string;
  customHeaders?: Record<string, string>;
  // Queue priority at the provider limiter: higher runs first, default 0.
  // Background work such as editor searches runs below 0 so it never delays resolves.
  priority?: number;
  onProgress?: (event: {
    stage: string;
    step?: string;
    platform?: string;
    id?: string;
    score?: number;
    data?: Record<string, unknown>;
  }) => void;
}

// A song found for a music video
export interface SongMatch {
  candidate: MatchCandidate;
  link: ResolvedLink;
}

export interface MusicAdapter {
  readonly id: string;
  readonly name: string;
  search(
    query: string,
    metadata: ResolverTrackMetadata,
    options?: ResolveOptions,
  ): Promise<ResolvedLink | null>;
  // Every catalog entry the search turned up, unscored. Unlike search(), upstream
  // failures throw, so callers can tell "no results" from "the platform failed".
  searchCandidates?(
    query: string,
    metadata: ResolverTrackMetadata,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]>;
  // The song a music video is of. Only for platforms that have both.
  findSong?(
    video: ResolverTrackMetadata,
    options?: ResolveOptions,
  ): Promise<SongMatch | null>;
}

export interface MusicParser {
  readonly id: string;
  readonly name: string;
  match(url: string): boolean;
  parse(url: string): { id: string; type?: MetadataType };
  fetchMetadata(
    id: string,
    url: string,
    options?: ResolveOptions,
  ): Promise<ResolverTrackMetadata>;
  buildSearchQuery(metadata: ResolverTrackMetadata): string;
}

export interface EnrichedMusixmatchMetadata {
  // What the lookup was keyed by; a title search is a fuzzy match
  matchedBy?: "spotify" | "apple" | "isrc" | "title";
  isrc?: string;
  spotifyId?: string;
  spotifyIds?: string[];
  appleMusicId?: string;
  appleMusicIds?: string[];
  musixmatchId?: string;
  title?: string;
  artist?: string;
  album?: string;
  durationMs?: number;
  raw?: Record<string, unknown>;
}

export interface ResolverConfig {
  spotify?: {
    apiUrl?: string;
    baseUrl?: string;
    getToken?: (
      options?: ResolveOptions,
      forceRefresh?: boolean,
    ) => Promise<string>;
  };
  musixmatch?: {
    apiUrl?: string;
    getToken?: (
      options?: ResolveOptions,
      forceRefresh?: boolean,
    ) => Promise<string>;
  };
  deezer?: {
    apiUrl?: string;
  };
  netease?: {
    apiUrl?: string;
  };
  appleMusic?: {
    apiUrl?: string;
    lookupUrl?: string;
    country?: string;
    getToken?: (
      options?: ResolveOptions,
      forceRefresh?: boolean,
    ) => Promise<string>;
  };
  qqMusic?: {
    apiUrl?: string;
  };
}
