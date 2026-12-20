import type { LyricLayerRequest } from "./layers.js";
import type { LyricsType, SyncedLyricsPayload } from "./lyrics.js";

export interface ArtworkMetadata {
  url?: string;
  templateUrl?: string;
  width?: number;
  height?: number;
  bgColor?: string;
  textColor1?: string;
  textColor2?: string;
  textColor3?: string;
  textColor4?: string;
  hasP3?: boolean;
  squareVideoUrl?: string;
  tallVideoUrl?: string;
  squareHlsUrl?: string;
  tallHlsUrl?: string;
  previewFrameUrl?: string;
  // Spotify Canvas, as stored. Only the track API sends it, as TrackCanvas.
  canvas?: StoredSpotifyCanvas;
}

// A Spotify Canvas lookup result kept in tracks.artwork. url null means
// "checked, this track has no Canvas"; checkedAt (ISO) says when to re-check.
export interface StoredSpotifyCanvas {
  url: string | null;
  type?: "video" | "image";
  checkedAt: string;
}

export type AnimatedArtworkPayload = ArtworkMetadata;

export interface TrackRecord {
  id: string;
  isrc?: string | null;
  spotifyId?: string | null;
  appleMusicId?: string | null;
  deezerId?: string | null;
  neteaseId?: string | null;
  qqMusicId?: string | null;
  youtubeId?: string | null;
  title: string;
  artists: string[];
  album?: string | null;
  durationMs: number;
  artwork?: ArtworkMetadata | null;
  lyricsType?: LyricsType | null;
  lyrics?: SyncedLyricsPayload | string | null;
  lyricsStoragePath?: string | null;
  lyricsProvider?: string | null;
  hasTranslation?: boolean;
  hasRomaji?: boolean;
  isVerified: boolean;
  createdAt: Date | string;
  updatedAt: Date | string;
}

// What a platform ID stands for: the recording itself, or an official music video of it
export type PlatformIdKind = "song" | "omv";

// The ID a request was made with, and how it relates to the track it led to
export interface TrackSource {
  platform: string;
  id: string;
  kind: PlatformIdKind;
  // False when the lyric times may not fit what that ID plays (music videos)
  timingReliable: boolean;
}

export interface GetOrSyncTrackOptions {
  platform?: string;
  id?: string;
  url?: string;
}

export interface GetLyricsOptions extends GetOrSyncTrackOptions {
  trackId?: string;
  format?: string;
  // Translation and pronunciation languages; left out, the stored text is sent
  layers?: LyricLayerRequest;
}

// A track's Spotify Canvas: the short looping video (or still image) Spotify
// shows instead of the cover art. URLs are public and don't expire.
export interface TrackCanvas {
  url: string;
  type: "video" | "image";
}

// The search columns (search_title, search_text) and the Deezer rank's check
// time are the database's own and never sent
export type SanitizedTrack<T extends { lyrics?: unknown }> = Omit<
  T,
  "lyrics" | "searchTitle" | "searchText" | "deezerRankCheckedAt"
> & {
  hasLyrics: boolean;
  hasTranslation?: boolean;
  hasRomaji?: boolean;
};

// Platforms the editor can search for a missing ID (names as in track_platform_ids)
export const SEARCHABLE_PLATFORMS = [
  "spotify",
  "apple",
  "deezer",
  "netease",
  "qq",
  "youtube",
] as const;

export type SearchablePlatform = (typeof SEARCHABLE_PLATFORMS)[number];

// One catalog entry a platform search found, scored against the stored track
export interface PlatformSearchResult {
  id: string;
  url: string;
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  isrc?: string;
  artworkUrl?: string;
  // 0-1 similarity to the stored track
  score: number;
  // High enough to be the same recording without a second look
  confident: boolean;
  // Set when the ID already belongs to another track, so it can't be used here
  takenByTrackId?: string;
}

// One source's lyrics for a stored track, for the editor to offer
export interface LyricsCandidate {
  // Unique within the response: the source's name
  id: string;
  provider: string;
  lyricsType: LyricsType;
  // 1-100, the best is listed first
  score: number;
  // False when the lyrics stop well before the song does
  isComplete: boolean;
  lineCount: number;
  hasTranslation: boolean;
  hasRomaji: boolean;
  lyrics: SyncedLyricsPayload;
}

export interface LyricsCandidatesResponse {
  // Best rated first
  candidates: LyricsCandidate[];
}

// An earlier version of a track's lyrics, as it was before an edit replaced it
export interface TrackVersionSummary {
  // The revision that holds it
  id: string;
  // When the edit that replaced it was saved
  replacedAt: string;
  // What that edit changed: lyrics, ids, and revert for an admin revert
  changed: string[];
  lyricsProvider: string | null;
  lyricsType: LyricsType | null;
  // 0 when the version had no synced lyrics
  lineCount: number;
  hasTranslation: boolean;
  hasRomaji: boolean;
  // Its lyrics match the version that replaced it (the edit changed only platform IDs)
  sameLyricsAsNewer: boolean;
  // Included for the 20 newest versions whose lyrics differ from the next one;
  // null for the others, and when it had none
  lyrics: SyncedLyricsPayload | null;
}

export interface TrackVersionsResponse {
  // Newest first
  versions: TrackVersionSummary[];
}

export interface TrackVersion {
  id: string;
  replacedAt: string;
  lyricsProvider: string | null;
  lyricsType: LyricsType | null;
  hasTranslation: boolean;
  hasRomaji: boolean;
  // Null when the version had no synced lyrics
  lyrics: SyncedLyricsPayload | null;
}

export interface PlatformSearchResponse {
  platform: SearchablePlatform;
  // Best match first
  results: PlatformSearchResult[];
}
