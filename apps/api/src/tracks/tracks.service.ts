import { Injectable } from "@nestjs/common";
import { Track } from "@repo/database";
import type {
  GetLyricsOptions,
  GetOrSyncTrackOptions,
  ProgressLogEvent,
  SanitizedTrack,
  StreamLyricsOptions,
  SyncedLyricsPayload,
  TrackSource,
} from "@repo/types";

import type { TrackPreviewAudio } from "./preview.service";
import { PreviewService } from "./preview.service";
import { PlatformIdService } from "./platform-id.service";
import { TrackLyricsService } from "./track-lyrics.service";
import { TrackSyncService } from "./track-sync.service";
import { TrackLookupService } from "./track-lookup.service";
import { LyricsQueryService, type TrackLyricsResult } from "./lyrics-query.service";
import { CanvasService, type PresentedTrack } from "./canvas.service";

export type {
  GetOrSyncTrackOptions,
  GetLyricsOptions,
  StreamLyricsOptions,
  ProgressLogEvent,
};

export type { TrackPreviewAudio } from "./preview.service";

// Entry point to the track services for controllers and other modules
@Injectable()
export class TracksService {
  constructor(
    private readonly previewService: PreviewService,
    private readonly platformIds: PlatformIdService,
    private readonly trackLyrics: TrackLyricsService,
    private readonly trackSync: TrackSyncService,
    private readonly trackLookup: TrackLookupService,
    private readonly lyricsQuery: LyricsQueryService,
    private readonly canvas: CanvasService,
  ) {}

  getOrSyncTrack(
    options: GetOrSyncTrackOptions,
    clientIp?: string,
  ): Promise<Track> {
    return this.trackSync.getOrSyncTrack(options, clientIp);
  }

  findById(
    id: string,
    clientIp?: string,
    options?: { withLyrics?: boolean },
  ): Promise<Track> {
    return this.trackLookup.findById(id, clientIp, options);
  }

  findNeighbors(
    id: string,
    clientIp?: string,
  ): Promise<{ prev: string | null; next: string | null }> {
    return this.trackLookup.findNeighbors(id, clientIp);
  }

  getPreviewAudio(id: string): Promise<TrackPreviewAudio | null> {
    return this.previewService.getPreviewAudio(id);
  }

  setVerified(id: string, isVerified: boolean): Promise<Track> {
    return this.trackLookup.setVerified(id, isVerified);
  }

  findByPlatformId(platform: string, id: string): Promise<Track | null> {
    return this.platformIds.findByPlatformId(platform, id);
  }

  sanitizeTrack<T extends Track>(track: T): SanitizedTrack<T> {
    return this.trackLyrics.sanitizeTrack(track);
  }

  // A track as the track API sends it: sanitized, with its stored Spotify Canvas
  // in artwork.canvas (null when none is stored). Never asks Spotify.
  presentTrack<T extends Track>(track: T): PresentedTrack<T> {
    return this.canvas.present(this.trackLyrics.sanitizeTrack(track), track);
  }

  describeSource(
    options: GetOrSyncTrackOptions,
    track: Track,
  ): Promise<TrackSource | null> {
    return this.platformIds.describeSource(options, track);
  }

  resolveTrackLyrics(
    track: Track,
  ): Promise<SyncedLyricsPayload | string | Record<string, unknown> | null> {
    return this.trackLyrics.resolveTrackLyrics(track);
  }

  getLyrics(
    options: GetLyricsOptions,
    clientIp?: string,
  ): Promise<TrackLyricsResult> {
    return this.lyricsQuery.getLyrics(options, clientIp);
  }

  getLyricsByFuzzy(
    ...args: Parameters<LyricsQueryService["getLyricsByFuzzy"]>
  ): ReturnType<LyricsQueryService["getLyricsByFuzzy"]> {
    return this.lyricsQuery.getLyricsByFuzzy(...args);
  }

  getLyricsBySearch(
    ...args: Parameters<LyricsQueryService["getLyricsBySearch"]>
  ): Promise<TrackLyricsResult> {
    return this.lyricsQuery.getLyricsBySearch(...args);
  }

  // Which of these platform IDs are stored: database id and whether lyrics exist
  findExistingIds(
    refs: Array<{ platform: string; id: string }>,
    clientIp?: string,
  ) {
    return this.trackLookup.findExistingIds(refs, clientIp);
  }

  // Search results carry their stored Canvas
  async search(
    query: string,
    limit?: number,
    clientIp?: string,
  ): Promise<Array<PresentedTrack<Track>>> {
    const rows = await this.trackLookup.searchRows(query, limit, clientIp);
    return rows.map((t) => this.presentTrack(t));
  }

  streamLyrics(
    options: StreamLyricsOptions,
    emitEvent: (event: ProgressLogEvent) => void,
    clientIp?: string,
    signal?: AbortSignal,
  ): Promise<void> {
    return this.lyricsQuery.streamLyrics(options, emitEvent, clientIp, signal);
  }
}
