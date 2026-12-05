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
// Every visitor's activity stream starts with the track count; count(*) scans
// the whole table, so one result is shared for this long
const TOTAL_TRACKS_TTL_MS = 60_000;

@Injectable()
export class ActivityService {
  private readonly activitySubject = new Subject<ActivityEvent>();
  // Every track added to the database, for other services that react to it
  public readonly trackAdded$: Observable<ActivityEvent> =
    this.activitySubject.asObservable();
  private readonly recentAddedIds = new Set<string>();
  private readonly openStreams = new Map<string, number>();
  private openStreamsTotal = 0;
  private totalTracks: { value: number; expiresAt: number } | null = null;
  private totalTracksInFlight: Promise<number> | null = null;

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  public async getTotalTracks(): Promise<number> {
    if (this.totalTracks && this.totalTracks.expiresAt > Date.now()) {
      return this.totalTracks.value;
    }
    this.totalTracksInFlight ??= this.countTracks().finally(() => {
      this.totalTracksInFlight = null;
    });
    return this.totalTracksInFlight;
  }

  private async countTracks(): Promise<number> {
    try {
      const result = await this.db.select({ value: count() }).from(tracks);
      const value = Number(result[0]?.value || 0);
      this.totalTracks = { value, expiresAt: Date.now() + TOTAL_TRACKS_TTL_MS };
      return value;
    } catch (err) {
      console.warn("[ActivityService] Failed to count total tracks:", err);
      return this.totalTracks?.value ?? 0;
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

    // Keep the shared count in step with the new track
    if (this.totalTracks) this.totalTracks.value++;

    // Broadcast to live SSE subscribers
    this.activitySubject.next(event);
    return event;
  }

  /**
   * The activity stream for one client, counted against the per-client and
   * total limits until it closes. Throws HTTP 429 when either is reached.
   */
  public openActivityStream(clientKey: string): Observable<MessageEvent> {
    return this.openLiveStream(clientKey, this.getActivityStream());
  }

  /**
   * Counts a live stream (activity, stats) against the per-client and total
   * limits until it closes. The limits are shared, so a client can't hold more
   * by spreading its streams over several endpoints. Throws HTTP 429 when
   * either limit is reached.
   */
  public openLiveStream<T>(clientKey: string, stream: Observable<T>): Observable<T> {
    const held = this.openStreams.get(clientKey) ?? 0;
    if (held >= MAX_STREAMS_PER_CLIENT || this.openStreamsTotal >= MAX_STREAMS_TOTAL) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: "Too many open live streams. Close one and try again.",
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
    return stream.pipe(finalize(release));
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
