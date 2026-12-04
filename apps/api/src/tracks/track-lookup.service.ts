import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  and,
  asc,
  DatabaseClient,
  desc,
  eq,
  getTableColumns,
  ilike,
  inArray,
  or,
  sql,
  Track,
  trackColumnsWithoutLyrics,
  tracks,
} from "@repo/database";
import type { SanitizedTrack } from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { TrackLyricsService } from "./track-lyrics.service";
import { TrackSyncService } from "./track-sync.service";

// Reads and flags tracks that are already stored
@Injectable()
export class TrackLookupService {
  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
    private readonly ipRateLimiter: IpRateLimiterService,
    private readonly trackLyrics: TrackLyricsService,
    private readonly trackSync: TrackSyncService,
  ) {}

  // Find a track by internal database UUID (fast cache -> 60 RPM per IP).
  // Without `withLyrics` the lyrics are left out (see trackColumnsWithoutLyrics);
  // TrackLyricsService.resolveTrackLyrics() still loads them when asked.
  async findById(
    id: string,
    clientIp = "127.0.0.1",
    { withLyrics = true }: { withLyrics?: boolean } = {},
  ): Promise<Track> {
    this.ipRateLimiter.consume(clientIp, "cached");

    const result = await this.db
      .select(withLyrics ? getTableColumns(tracks) : trackColumnsWithoutLyrics)
      .from(tracks)
      .where(eq(tracks.id, id))
      .limit(1);

    if (result.length === 0 || !result[0]) {
      throw new NotFoundException(`Track with id ${id} not found.`);
    }

    this.trackSync.enrichInBackground(result[0], clientIp);
    return result[0];
  }

  // The synced-lyrics tracks added just before and after this one. Ordered by
  // (createdAt, id) because bulk imports share one timestamp, and compared
  // inside SQL since a JS Date would drop Postgres' microseconds.
  async findNeighbors(
    id: string,
    clientIp = "127.0.0.1",
  ): Promise<{ prev: string | null; next: string | null }> {
    this.ipRateLimiter.consume(clientIp, "cached");

    const exists = await this.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(eq(tracks.id, id))
      .limit(1);
    if (exists.length === 0) {
      throw new NotFoundException(`Track with id ${id} not found.`);
    }

    const position = sql`(select ${tracks.createdAt}, ${tracks.id} from ${tracks} where ${tracks.id} = ${id})`;
    const synced = inArray(tracks.lyricsType, ["word", "line"]);

    const [prev, next] = await Promise.all([
      this.db
        .select({ id: tracks.id })
        .from(tracks)
        .where(
          and(synced, sql`(${tracks.createdAt}, ${tracks.id}) < ${position}`),
        )
        .orderBy(desc(tracks.createdAt), desc(tracks.id))
        .limit(1),
      this.db
        .select({ id: tracks.id })
        .from(tracks)
        .where(
          and(synced, sql`(${tracks.createdAt}, ${tracks.id}) > ${position}`),
        )
        .orderBy(asc(tracks.createdAt), asc(tracks.id))
        .limit(1),
    ]);

    return { prev: prev[0]?.id ?? null, next: next[0]?.id ?? null };
  }

  // Search tracks by title or artist in database (fast cache -> 60 RPM per IP)
  async search(
    query: string,
    limit = 20,
    clientIp = "127.0.0.1",
  ): Promise<Array<SanitizedTrack<Track>>> {
    const results = await this.searchRows(query, limit, clientIp);
    return results.map((t) => this.trackLyrics.sanitizeTrack(t));
  }

  // The stored rows behind search()
  async searchRows(
    query: string,
    limit = 20,
    clientIp = "127.0.0.1",
  ): Promise<Track[]> {
    if (!query || query.trim().length === 0) {
      return [];
    }

    this.ipRateLimiter.consume(clientIp, "cached");
    // Each search scans the table, so a caller can't ask for a huge page
    const pageSize = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);

    // Escape SQL LIKE wildcards (%, _, \) to prevent pattern injection and excessive table scans
    const escapedQuery = query.trim().replace(/[%_\\]/g, "\\$&");
    const searchTerm = `%${escapedQuery}%`;
    // Served by the trigram indexes (idx_tracks_*_trgm). Results never carry
    // their lyrics, so those aren't fetched.
    return this.db
      .select(trackColumnsWithoutLyrics)
      .from(tracks)
      .where(
        or(
          ilike(tracks.title, searchTerm),
          sql`${tracks.artists}::text ILIKE ${searchTerm}`,
          ilike(tracks.album, searchTerm),
        ),
      )
      .limit(pageSize);
  }

  // Flag a track's metadata and lyrics as confirmed correct (admin only), or
  // take the flag off again so the track can be edited and refreshed
  async setVerified(id: string, isVerified: boolean): Promise<Track> {
    const result = await this.db
      .update(tracks)
      .set({ isVerified, updatedAt: new Date() })
      .where(eq(tracks.id, id))
      .returning();

    if (result.length === 0 || !result[0]) {
      throw new NotFoundException(`Track with id ${id} not found.`);
    }

    return result[0];
  }
}
