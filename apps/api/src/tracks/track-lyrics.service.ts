import { Inject, Injectable, Optional } from "@nestjs/common";
import {
  DatabaseClient,
  eq,
  isLyricsOmitted,
  Track,
  tracks,
} from "@repo/database";
import type { SanitizedTrack, SyncedLyricsPayload } from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { StorageService } from "../storage/storage.service";
import { artworkWithoutCanvas } from "./canvas.service";

// Lyrics stored with a track, inline or in object storage
@Injectable()
export class TrackLyricsService {
  constructor(
    private readonly storageService: StorageService,
    @Optional()
    @Inject(DATABASE_CONNECTION)
    private readonly db?: DatabaseClient,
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

  // Strip raw lyrics (and bookkeeping columns) from track object for API responses. The stored Spotify
  // Canvas is taken out of artwork too: only the track API sends it (see
  // TracksService.presentTrack).
  public sanitizeTrack<T extends Track>(track: T): SanitizedTrack<T> {
    const { lyrics, ...rest } = track;
    // The database's own bookkeeping: the search columns and when the
    // Deezer rank was last asked for
    const sent: Record<string, unknown> = { ...rest };
    delete sent.searchTitle;
    delete sent.searchText;
    delete sent.deezerRankCheckedAt;
    return {
      ...(sent as Omit<
        T,
        "lyrics" | "searchTitle" | "searchText" | "deezerRankCheckedAt"
      >),
      artwork: artworkWithoutCanvas(track.artwork),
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
    // A row read without its lyrics (trackColumnsWithoutLyrics): fetch them now
    if (isLyricsOmitted(track.lyrics)) {
      return this.loadOmittedLyrics(track);
    }
    if (track.lyrics) {
      return track.lyrics;
    }
    if (track.lyricsStoragePath) {
      return this.storageService.getLyrics(track.lyricsStoragePath);
    }
    return null;
  }

  private async loadOmittedLyrics(
    track: Track,
  ): Promise<SyncedLyricsPayload | string | Record<string, unknown> | null> {
    if (!this.db) {
      throw new Error("Lyrics were left out of this track and can't be loaded.");
    }
    const [row] = await this.db
      .select({ lyrics: tracks.lyrics })
      .from(tracks)
      .where(eq(tracks.id, track.id))
      .limit(1);
    return this.resolveTrackLyrics({
      ...track,
      lyrics: isLyricsOmitted(row?.lyrics) ? null : (row?.lyrics ?? null),
    });
  }
}
