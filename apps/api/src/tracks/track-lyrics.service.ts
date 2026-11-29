import { Injectable } from "@nestjs/common";
import { Track } from "@repo/database";
import type { SanitizedTrack, SyncedLyricsPayload } from "@repo/types";

import { StorageService } from "../storage/storage.service";

// Lyrics stored with a track, inline or in object storage
@Injectable()
export class TrackLyricsService {
  constructor(
    private readonly storageService: StorageService,
  ) {}

  hasLyrics(
    track: Pick<Track, "lyrics" | "lyricsStoragePath">,
  ): boolean {
    const { lyrics, lyricsStoragePath } = track;
    return Boolean(
      (lyricsStoragePath && lyricsStoragePath.trim().length > 0) ||
      (lyrics &&
        (Array.isArray(lyrics)
          ? lyrics.length > 0
          : typeof lyrics === "string"
            ? lyrics.trim().length > 0
            : true)),
    );
  }

  // Strip raw lyrics from track object for API responses
  public sanitizeTrack<T extends Track>(track: T): SanitizedTrack<T> {
    const { lyrics, ...rest } = track;
    return {
      ...rest,
      hasLyrics: this.hasLyrics({
        lyrics,
        lyricsStoragePath: track.lyricsStoragePath,
      }),
    };
  }

  // Resolve lyrics payload from PostgreSQL or Object Storage (Supabase/R2/S3)
  public async resolveTrackLyrics(
    track: Track,
  ): Promise<SyncedLyricsPayload | string | Record<string, unknown> | null> {
    if (track.lyrics) {
      return track.lyrics;
    }
    if (track.lyricsStoragePath) {
      return this.storageService.getLyrics(track.lyricsStoragePath);
    }
    return null;
  }
}
