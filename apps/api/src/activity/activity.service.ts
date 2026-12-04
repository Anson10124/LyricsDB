import { randomUUID } from "node:crypto";
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  MessageEvent,
} from "@nestjs/common";
import { count, DatabaseClient, Track, tracks } from "@repo/database";
import type {
  ActivityEvent,
  ActivityTrackSummary,
} from "@repo/types";
import { formatArtworkUrl } from "@repo/music-resolver";

import { concat, finalize, from, interval, map, merge, Observable, Subject } from "rxjs";
import { DATABASE_CONNECTION } from "../database/database.constants";

// Live activity streams one client may hold open at once, and all clients together
export const MAX_STREAMS_PER_CLIENT = 4;
export const MAX_STREAMS_TOTAL = 1_000;
// How long the track count is reused before the table is counted again
const TOTAL_TRACKS_TTL_MS = 30_000;

@Injectable()
export class ActivityService {
  private readonly activitySubject = new Subject<ActivityEvent>();
  private readonly recentAddedIds = new Set<string>();
  private readonly openStreams = new Map<string, number>();
  private openStreamsTotal = 0;
  private totalTracksCache: { at: number; value: Promise<number> } | null = null;

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  // The number of tracks, counted at most every 30 s however many clients ask
  public getTotalTracks(): Promise<number> {
    const now = Date.now();
    if (this.totalTracksCache && now - this.totalTracksCache.at < TOTAL_TRACKS_TTL_MS) {
      return this.totalTracksCache.value;
    }
    const value = this.countTracks();
    this.totalTracksCache = { at: now, value };
    return value;
  }

  private async countTracks(): Promise<number> {
    try {
      const result = await this.db.select({ value: count() }).from(tracks);
      return Number(result[0]?.value || 0);
    } catch (err) {
      console.warn("[ActivityService] Failed to count total tracks:", err);
      return 0;
    }
  }

  public formatTrackSummary(track: Partial<Track>): ActivityTrackSummary {
    const artist =
      Array.isArray(track.artists) && track.artists.length > 0
        ? track.artists.join(", ")
        : (track as { artist?: string }).artist || "Unknown Artist";

    return {
      id: track.id || "",
      title: track.title || "Unknown Title",
      artist,
      artworkUrl: formatArtworkUrl(track.artwork, 600) || null,
    };
  }


  public recordTrackAdded(track: Partial<Track>): ActivityEvent | null {
    if (!track || !track.title) {
      return null;
    }

    const summary = this.formatTrackSummary(track);
    if (summary.id && this.recentAddedIds.has(summary.id)) {
      return null;
    }

    if (summary.id) {
      this.recentAddedIds.add(summary.id);
      setTimeout(() => {
        this.recentAddedIds.delete(summary.id);
      }, 10000);
    }

    const event: ActivityEvent = {
      id: randomUUID(),
      type: "added",
      track: summary,
      timestamp: Date.now(),
    };

    // Broadcast to live SSE subscribers
    this.activitySubject.next(event);
    return event;
  }

  /**
   * The activity stream for one client, counted against the per-client and
   * total limits until it closes. Throws HTTP 429 when either is reached.
   */
  public openActivityStream(clientKey: string): Observable<MessageEvent> {
    const held = this.openStreams.get(clientKey) ?? 0;
    if (held >= MAX_STREAMS_PER_CLIENT || this.openStreamsTotal >= MAX_STREAMS_TOTAL) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: "Too many open activity streams. Close one and try again.",
          error: "Too Many Requests",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.openStreams.set(clientKey, held + 1);
    this.openStreamsTotal++;

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.openStreamsTotal--;
      const left = (this.openStreams.get(clientKey) ?? 1) - 1;
      if (left > 0) this.openStreams.set(clientKey, left);
      else this.openStreams.delete(clientKey);
    };
    return this.getActivityStream().pipe(finalize(release));
  }

  public getActivityStream(): Observable<MessageEvent> {
    // 1. Initial snapshot sending total number of songs in database
    const initial$: Observable<MessageEvent> = from(this.getTotalTracks()).pipe(
      map((totalTracks) => ({
        data: {
          type: "init",
          totalTracks,
          timestamp: Date.now(),
        },
      } as MessageEvent)),
    );

    // 2. Real-time stream of newly added tracks
    const live$: Observable<MessageEvent> = this.activitySubject.pipe(
      map((event) => ({
        data: {
          type: "added",
          id: event.id,
          track: event.track,
          timestamp: event.timestamp,
        },
      } as MessageEvent)),
    );

    // 3. Keep-alive heartbeat every 25 seconds
    const heartbeat$: Observable<MessageEvent> = interval(25000).pipe(
      map(() => ({
        data: {
          type: "heartbeat",
          timestamp: Date.now(),
        },
      } as MessageEvent)),
    );

    return concat(initial$, merge(live$, heartbeat$));
  }
}
