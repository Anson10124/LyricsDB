import type { LyricsType } from "./lyrics.js";
import type { ArtworkMetadata } from "./track.js";
import type { ActivityTrackSummary } from "./activity.js";

export interface LibraryStatsTotals {
  tracks: number;
  withLyrics: number;
  word: number;
  line: number;
  plain: number;
  none: number;
  translation: number;
  romaji: number;
  verified: number;
}

export interface LibraryProviderStats {
  provider: string;
  total: number;
  word: number;
  line: number;
  plain: number;
}

export type LibraryPlatform =
  | "spotify"
  | "appleMusic"
  | "deezer"
  | "netease"
  | "qqMusic"
  | "youtube";

export interface LibraryPlatformStats {
  platform: LibraryPlatform;
  count: number;
}

export interface LibraryDailyStats {
  // UTC day, YYYY-MM-DD
  date: string;
  count: number;
}

export interface LibraryRecentTrack {
  id: string;
  title: string;
  artists: string[];
  album: string | null;
  lyricsType: LyricsType | null;
  artwork: ArtworkMetadata | null;
  // UNIX milliseconds
  createdAt: number;
}

// Where an API request came from: the LyricsDB website, the browser
// extension, or anything else calling the API directly
export type RequestClient = "web" | "api" | "extension";

export interface RequestClientStats {
  client: RequestClient;
  count: number;
}

export interface LibraryRequestStats {
  total: number;
  // Always all three clients, in the order web, api, extension
  clients: RequestClientStats[];
}

export interface LibraryStats {
  generatedAt: number;
  totals: LibraryStatsTotals;
  providers: LibraryProviderStats[];
  platforms: LibraryPlatformStats[];
  dailyAdded: LibraryDailyStats[];
  recentlyAdded: LibraryRecentTrack[];
  requests: LibraryRequestStats;
}

// Messages on the live stats stream (/api/stats/stream). "stats" is a whole
// snapshot: the first one when the stream opens, then a fresh one shortly after
// tracks are added. "added" names a new track as soon as it is saved.
export type StatsStreamEvent =
  | { type: "stats"; stats: LibraryStats }
  | {
      type: "added";
      id: string;
      track: ActivityTrackSummary;
      timestamp: number;
    }
  | { type: "heartbeat"; timestamp: number };
