import { BadRequestException } from "@nestjs/common";
import type { NewTrack, PlatformIdKey, Track } from "@repo/database";
import type { RecordingInfo } from "@repo/music-resolver";
import type { PlatformIdKind } from "@repo/types";
import { refreshLockError } from "./refresh-lock";

// Shared with the resolver, which runs the same check on its own matches
export {
  isSameRecording,
  SAME_RECORDING_MAX_DURATION_DELTA_MS,
  type RecordingInfo,
} from "@repo/music-resolver";

// Only songs become tracks. People often paste an album link or an album's ID
// (an Apple album URL keeps the song's ID in "?i="), which would otherwise be
// stored as a track named after the album with no lyrics or duration.
export function assertResolvedSong(metadata: { type?: string }): void {
  const type = metadata.type ?? "song";
  if (type === "song") return;
  const what = /^[aeiou]/.test(type) ? `an ${type}` : `a ${type}`;
  throw new BadRequestException(
    `This link or ID is ${what}, not a song. Use the song's own link or ID` +
      ` (in an Apple Music album link, the song's ID is the number after "?i=").`,
  );
}

// A stored row as isSameRecording should see it. Imported rows still waiting for
// enrichment carry a placeholder duration, so only their title and album count;
// comparing it would split the real recording off into a duplicate row.
export function storedRecordingInfo(
  track: Pick<Track, "title" | "album" | "durationMs" | "needsEnrichment">,
): RecordingInfo {
  return {
    title: track.title,
    album: track.album,
    durationMs: track.needsEnrichment ? null : track.durationMs,
  };
}

export interface VerifiedPlatformIds {
  spotifyId?: string;
  deezerId?: string;
  neteaseId?: string;
  appleMusicId?: string;
  qqMusicId?: string;
  youtubeId?: string;
}

export interface PlatformIdRef {
  platform: PlatformIdKey;
  platformId: string;
  // Left out for the recording itself; see track_platform_ids
  kind?: PlatformIdKind;
  timingReliable?: boolean;
}

export type TrackIdField = keyof VerifiedPlatformIds | "isrc";

// Track field holding each platform's primary ID, in the order IDs are collected
export const PLATFORM_TRACK_FIELDS: Record<PlatformIdKey, TrackIdField> = {
  spotify: "spotifyId",
  apple: "appleMusicId",
  deezer: "deezerId",
  netease: "neteaseId",
  qq: "qqMusicId",
  youtube: "youtubeId",
  isrc: "isrc",
};

const TRACK_ID_FIELDS = Object.entries(PLATFORM_TRACK_FIELDS) as Array<
  [PlatformIdKey, TrackIdField]
>;

type TrackIds = Partial<Record<TrackIdField, string | null>>;

// Matches the track_platform_ids.platform_id column length
const MAX_PLATFORM_ID_LENGTH = 64;

export function platformIdKey(ref: PlatformIdRef): string {
  return `${ref.platform}:${ref.platformId}`;
}

// Every usable ID for a track: the resolver's high-confidence matches, the ISRC,
// and whatever the stored row already holds. Deduplicated, in a stable order.
export function collectPlatformIds(
  validIds: VerifiedPlatformIds,
  isrc?: string | null,
  track?: TrackIds | null,
): PlatformIdRef[] {
  const sources: TrackIds[] = [{ ...validIds, isrc }, track ?? {}];

  const seen = new Set<string>();
  const refs: PlatformIdRef[] = [];
  for (const source of sources) {
    for (const [platform, field] of TRACK_ID_FIELDS) {
      const platformId = source[field]?.trim();
      if (!platformId || platformId.length > MAX_PLATFORM_ID_LENGTH) continue;
      const ref = { platform, platformId };
      if (seen.has(platformIdKey(ref))) continue;
      seen.add(platformIdKey(ref));
      refs.push(ref);
    }
  }
  return refs;
}

export interface TrackMatch {
  track: Track;
  // How many of the looked-up IDs point at this track
  matchedIds: number;
  // Whether it owns the ID the request was made with
  ownsSource: boolean;
}

// Deterministic choice when a resolve's IDs point at more than one stored track:
// the track owning the requested ID, then a verified one, then the one most IDs
// agree on, then the oldest.
export function pickTrackMatch(matches: TrackMatch[]): Track | null {
  const ranked = [...matches].sort(
    (a, b) =>
      Number(b.ownsSource) - Number(a.ownsSource) ||
      Number(b.track.isVerified) - Number(a.track.isVerified) ||
      b.matchedIds - a.matchedIds ||
      new Date(a.track.createdAt).getTime() -
        new Date(b.track.createdAt).getTime(),
  );
  return ranked[0]?.track ?? null;
}

export type TrackDetails = Pick<
  NewTrack,
  "title" | "artists" | "album" | "durationMs" | "artwork"
>;

// Artwork that has an actual picture, not just a stored Spotify Canvas
function hasArtworkImage(artwork: Track["artwork"] | undefined): boolean {
  return Boolean(
    artwork && Object.keys(artwork).some((key) => key !== "canvas"),
  );
}

// The artwork to save, keeping the stored row's Canvas: re-resolving rewrites
// the artwork, but the Canvas belongs to the row's Spotify ID, which a re-resolve
// never changes (an existing row keeps its first-seen IDs)
function artworkKeepingCanvas(
  artwork: Track["artwork"] | undefined,
  existing: Track | null | undefined,
): Track["artwork"] {
  const canvas = existing?.spotifyId ? existing.artwork?.canvas : undefined;
  const picture = { ...(artwork ?? {}) };
  delete picture.canvas;
  if (canvas) return { ...picture, canvas };
  return hasArtworkImage(artwork) ? picture : null;
}

// Whether artwork has Apple Music's animated cover
function hasAnimatedArtwork(artwork: Track["artwork"] | undefined): boolean {
  return Boolean(
    artwork?.squareVideoUrl ||
      artwork?.tallVideoUrl ||
      artwork?.squareHlsUrl ||
      artwork?.tallHlsUrl,
  );
}

// A stored row keeps the title, artists, album, duration and artwork it was first
// saved with, so resolving it from another release doesn't flip what it shows.
// Imported rows still waiting for platform metadata take the fresh values. One
// exception: fresh artwork with Apple's animated cover replaces stored artwork
// without one, as a track first found without Apple Music would otherwise keep
// a still cover while the rest of its album moves.
export function keepStoredDetails(
  existing: Track | null | undefined,
  fresh: TrackDetails,
): TrackDetails {
  const kept = existing && !existing.needsEnrichment ? existing : null;
  const upgrade =
    hasAnimatedArtwork(fresh.artwork) && !hasAnimatedArtwork(kept?.artwork);
  return {
    title: kept?.title || fresh.title,
    artists: kept?.artists?.length ? kept.artists : fresh.artists,
    album: kept ? (kept.album ?? fresh.album) : fresh.album,
    durationMs: kept?.durationMs || fresh.durationMs || 0,
    artwork: artworkKeepingCanvas(
      upgrade
        ? fresh.artwork
        : [kept?.artwork, fresh.artwork, existing?.artwork].find(hasArtworkImage),
      existing,
    ),
  };
}

type LyricsFields = Pick<NewTrack, "lyrics" | "lyricsStoragePath">;

export function hasStoredLyrics(track: LyricsFields): boolean {
  const { lyrics, lyricsStoragePath } = track;
  if (lyricsStoragePath?.trim()) return true;
  if (Array.isArray(lyrics)) return lyrics.length > 0;
  if (typeof lyrics === "string") return lyrics.trim().length > 0;
  return Boolean(lyrics);
}

// The lyrics fields always move together: mixing them could pair one source's
// lyrics with another's type, language or storage path
function lyricsBundle(track: NewTrack) {
  return {
    lyrics: track.lyrics ?? null,
    lyricsType: track.lyricsType ?? null,
    lyricsProvider: track.lyricsProvider ?? null,
    lyricsStoragePath: track.lyricsStoragePath ?? null,
    lyricsLanguage: track.lyricsLanguage ?? null,
    hasTranslation: track.hasTranslation ?? false,
    hasRomaji: track.hasRomaji ?? false,
  };
}

// What a sync may write over a stored row that changed while it searched for
// lyrics, which takes seconds. `read` is the row the sync started from and
// `current` the row now. IDs and lyrics someone changed in between are kept, and
// so are locked lyrics (community-edited or verified), as for a refresh.
export function keepChangesSince(
  read: Track,
  current: Track,
  fresh: NewTrack,
): NewTrack {
  if (current.updatedAt.getTime() === read.updatedAt.getTime()) return fresh;

  // A sync that kept the stored lyrics carries the very values it read
  const foundLyrics =
    (fresh.lyrics ?? null) !== read.lyrics ||
    (fresh.lyricsStoragePath ?? null) !== read.lyricsStoragePath;
  const lyricsFrom = foundLyrics && !refreshLockError(current) ? fresh : current;
  const merged: NewTrack = {
    ...fresh,
    ...lyricsBundle(lyricsFrom),
    isVerified: current.isVerified,
  };
  for (const [, field] of TRACK_ID_FIELDS) {
    if (current[field] !== read[field]) merged[field] = current[field];
  }
  return merged;
}

// Folds a save into a stored row of the same recording, as when two requests
// insert one new track at once. The row keeps its details and IDs (fresh IDs only
// fill its empty columns), and the lyrics move as one bundle: the row's own if it
// has any, otherwise the fresh ones. Mixing the fields could pair one source's
// lyrics with another's type or storage path.
export function mergeIntoStoredTrack(existing: Track, fresh: NewTrack): NewTrack {
  const lyricsFrom =
    hasStoredLyrics(existing) || !hasStoredLyrics(fresh) ? existing : fresh;

  const merged: NewTrack = {
    ...fresh,
    id: existing.id,
    ...keepStoredDetails(existing, fresh),
    lyrics: lyricsFrom.lyrics ?? null,
    lyricsType: lyricsFrom.lyricsType ?? null,
    lyricsProvider: lyricsFrom.lyricsProvider ?? null,
    lyricsStoragePath: lyricsFrom.lyricsStoragePath ?? null,
    hasTranslation: lyricsFrom.hasTranslation ?? false,
    hasRomaji: lyricsFrom.hasRomaji ?? false,
    lyricsLanguage: lyricsFrom.lyricsLanguage ?? null,
    isVerified: existing.isVerified || Boolean(fresh.isVerified),
    needsEnrichment: existing.needsEnrichment && Boolean(fresh.needsEnrichment),
  };
  for (const [, field] of TRACK_ID_FIELDS) {
    merged[field] = existing[field] || fresh[field] || null;
  }
  return merged;
}
