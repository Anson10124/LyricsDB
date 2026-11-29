import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  and,
  asc,
  DatabaseClient,
  desc,
  eq,
  ilike,
  inArray,
  or,
  sql,
  Track,
  tracks,
} from "@repo/database";
import {
  buildPlatformUrl,
  DeezerAdapter,
  derivePlatformAndIdFromUrl,
  findBestMatch,
  normalizePlatform,
  normalizeSongTitle,
  currentAbortSignal,
  rejectOnAbort,
  runWithAbortSignal,
  type ResolveResult,
} from "@repo/music-resolver";
import { LyricsEngine } from "@repo/lyrics";
import type {
  FormattedLyricsResult,
  GetLyricsOptions,
  GetOrSyncTrackOptions,
  ProgressLogEvent,
  ResolverTrackMetadata,
  SanitizedTrack,
  StreamEventStage,
  StreamLyricsOptions,
  SyncedLyricsPayload,
} from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { ResolverService } from "../resolver/resolver.service";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { refreshLockError } from "./refresh-lock";
import type { TrackPreviewAudio } from "./preview.service";
import { PreviewService } from "./preview.service";
import { PlatformIdService } from "./platform-id.service";
import { TrackLyricsService } from "./track-lyrics.service";
import { SYNC_TIMEOUT_MESSAGE, TrackSyncService } from "./track-sync.service";

export type {
  GetOrSyncTrackOptions,
  GetLyricsOptions,
  StreamLyricsOptions,
  ProgressLogEvent,
};

export type { TrackPreviewAudio } from "./preview.service";

@Injectable()
export class TracksService {
  private lyricsEngine = new LyricsEngine();

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
    private readonly resolverService: ResolverService,
    private readonly ipRateLimiter: IpRateLimiterService,
    private readonly previewService: PreviewService,
    private readonly platformIds: PlatformIdService,
    private readonly trackLyrics: TrackLyricsService,
    private readonly trackSync: TrackSyncService,
  ) {}

  // Find a track by internal database UUID (fast cache -> 60 RPM per IP)
  async findById(id: string, clientIp = "127.0.0.1"): Promise<Track> {
    this.ipRateLimiter.consume(clientIp, "cached");

    const result = await this.db
      .select()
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

  // Flag a track's metadata and lyrics as confirmed correct by a human
  async markVerified(id: string, clientIp = "127.0.0.1"): Promise<Track> {
    this.ipRateLimiter.consume(clientIp, "cached");

    const result = await this.db
      .update(tracks)
      .set({ isVerified: true, updatedAt: new Date() })
      .where(eq(tracks.id, id))
      .returning();

    if (result.length === 0 || !result[0]) {
      throw new NotFoundException(`Track with id ${id} not found.`);
    }

    return result[0];
  }

  // Get formatted lyrics for a track
  async getLyrics(
    options: GetLyricsOptions,
    clientIp = "127.0.0.1",
  ): Promise<FormattedLyricsResult> {
    let track: Track | null = null;

    if (options.trackId) {
      track = await this.trackSync.retryMissingLyrics(
        await this.findById(options.trackId, clientIp),
        clientIp,
      );
    } else {
      track = await this.trackSync.getOrSyncTrack(options, clientIp);
    }

    return this.formatTrackLyrics(track, options.format || "json");
  }

  private async formatTrackLyrics(
    track: Track,
    format: string,
  ): Promise<FormattedLyricsResult> {
    const rawLyrics = await this.trackLyrics.resolveTrackLyrics(track);

    if (
      !rawLyrics ||
      (Array.isArray(rawLyrics) && rawLyrics.length === 0) ||
      (typeof rawLyrics === "string" && !rawLyrics.trim())
    ) {
      throw new NotFoundException("Lyrics not available for this track.");
    }

    return this.lyricsEngine.formatLyrics(rawLyrics, format);
  }

  // Fuzzy lyrics lookup from loose metadata:
  // 1. best-scoring indexed track that has lyrics (cached rate limit)
  // 2. otherwise the best Deezer match, synced into the DB like any other track (uncached rate limit)
  async getLyricsByFuzzy(
    query: {
      title: string;
      artist?: string;
      album?: string;
      // seconds, or milliseconds when 10000 or more
      duration?: number;
      format?: string;
    },
    clientIp = "127.0.0.1",
  ): Promise<{
    result: FormattedLyricsResult;
    score: number;
    trackId: string;
    // false when the track had to be fetched and saved by this request
    cachedInDb: boolean;
  }> {
    const format = query.format || "json";
    const durationMs =
      query.duration && query.duration > 0
        ? Math.round(query.duration >= 10_000 ? query.duration : query.duration * 1000)
        : undefined;
    const metadata: ResolverTrackMetadata = {
      id: "fuzzy",
      title: query.title,
      artist: query.artist,
      artists: query.artist ? [query.artist] : undefined,
      album: query.album,
      durationMs,
      type: "song",
    };

    // Step 1: indexed tracks
    this.ipRateLimiter.consume(clientIp, "cached");
    const titleKey = normalizeSongTitle(query.title).cleanTitle || query.title;
    const escaped = titleKey.trim().replace(/[%_\\]/g, "\\$&");
    const rows = await this.db
      .select()
      .from(tracks)
      .where(ilike(tracks.title, `%${escaped}%`))
      .limit(50);
    const withLyrics = rows.filter((t) => this.trackLyrics.hasLyrics(t));
    const byId = new Map(withLyrics.map((t) => [t.id, t]));
    const { bestMatch: dbMatch } = findBestMatch(
      withLyrics.map((t) => ({
        title: t.title,
        artist: t.artists[0],
        artists: t.artists,
        album: t.album ?? undefined,
        durationMs: t.durationMs,
        url: "",
        id: t.id,
      })),
      metadata,
      "db",
    );
    const dbTrack = dbMatch?.id ? byId.get(dbMatch.id) : undefined;
    if (dbTrack && dbMatch?.isVerified && !dbMatch.notAvailable) {
      return {
        result: await this.formatTrackLyrics(dbTrack, format),
        score: dbMatch.score ?? 0,
        trackId: dbTrack.id,
        cachedInDb: true,
      };
    }

    // Step 2: Deezer lookup, then normal sync + cache
    this.ipRateLimiter.consume(clientIp, "uncached");
    const link = await new DeezerAdapter().search(
      [query.artist, query.title].filter(Boolean).join(" "),
      metadata,
      { timeout: 8000, retries: 1 },
    );
    if (!link?.id || !link.isVerified || link.notAvailable) {
      throw new NotFoundException(
        "No matching track found for this title, artist, and duration.",
      );
    }

    let track = await this.platformIds.findByPlatformId("deezer", link.id);
    const cachedInDb = Boolean(track);
    if (track) {
      track = await this.trackSync.retryMissingLyrics(track, clientIp);
    } else {
      track = await this.trackSync.syncDeduped(
        `deezer:${link.id}`,
        buildPlatformUrl("deezer", link.id),
      );
    }
    return {
      result: await this.formatTrackLyrics(track, format),
      score: link.score ?? 0,
      trackId: track.id,
      cachedInDb,
    };
  }

  // Get formatted lyrics for the best search match that has lyrics
  async getLyricsBySearch(
    query: string,
    format = "json",
    clientIp = "127.0.0.1",
  ): Promise<FormattedLyricsResult> {
    const matches = await this.search(query, 20, clientIp);
    const match = matches.find((t) => t.hasLyrics);
    if (!match) {
      throw new NotFoundException(`No lyrics found for search "${query}".`);
    }
    return this.getLyrics({ trackId: match.id, format }, clientIp);
  }

  // Search tracks by title or artist in database (fast cache -> 60 RPM per IP)
  async search(
    query: string,
    limit = 20,
    clientIp = "127.0.0.1",
  ): Promise<Array<SanitizedTrack<Track>>> {
    if (!query || query.trim().length === 0) {
      return [];
    }

    this.ipRateLimiter.consume(clientIp, "cached");

    // Escape SQL LIKE wildcards (%, _, \) to prevent pattern injection and excessive table scans
    const escapedQuery = query.trim().replace(/[%_\\]/g, "\\$&");
    const searchTerm = `%${escapedQuery}%`;
    const results = await this.db
      .select()
      .from(tracks)
      .where(
        or(
          ilike(tracks.title, searchTerm),
          sql`${tracks.artists}::text ILIKE ${searchTerm}`,
          ilike(tracks.album, searchTerm),
        ),
      )
      .limit(limit);

    return results.map((t) => this.trackLyrics.sanitizeTrack(t));
  }

  // Real-time EventStream (SSE) live track and lyrics resolution
  // `signal` aborts when the SSE client disconnects; the sync deadline applies on top.
  async streamLyrics(
    options: StreamLyricsOptions,
    emitEvent: (event: ProgressLogEvent) => void,
    clientIp = "127.0.0.1",
    signal?: AbortSignal,
  ): Promise<void> {
    const deadline = this.trackSync.syncDeadline(signal);
    try {
      await Promise.race([
        runWithAbortSignal(deadline, () =>
          this.runLyricsStream(options, emitEvent, clientIp),
        ),
        rejectOnAbort(deadline),
      ]);
    } catch (err) {
      if (!deadline.aborted) throw err;
      // Nobody is listening after a disconnect; only report a timeout
      if (!signal?.aborted) {
        emitEvent({
          stage: "error",
          data: { error: SYNC_TIMEOUT_MESSAGE },
          timestamp: Date.now(),
        });
      }
    }
  }

  private async runLyricsStream(
    options: StreamLyricsOptions,
    emitEvent: (event: ProgressLogEvent) => void,
    clientIp: string,
  ): Promise<void> {
    const format = options.format || "json";
    const { platform, id, url, forceRefresh } = options;

    let targetPlatform = platform ? normalizePlatform(platform) : undefined;
    let targetId = id?.trim();
    let targetUrl = url?.trim();

    emitEvent({
      stage: "init",
      data: { platform: targetPlatform, id: targetId, url: targetUrl, format },
      timestamp: Date.now(),
    });

    // Step 1: Derive platform and id if needed
    if (targetUrl && (!targetPlatform || !targetId)) {
      const derived = derivePlatformAndIdFromUrl(targetUrl);
      if (derived) {
        targetPlatform = derived.platform;
        targetId = derived.id;
      }
    }

    // Step 2: Check Database Cache (unless forceRefresh)
    let cachedTrack: Track | null = null;
    if (!forceRefresh && targetPlatform && targetId) {
      cachedTrack = await this.platformIds.findByPlatformId(targetPlatform, targetId);
    }

    // Verified and community-edited tracks are locked; reject before spending any upstream budget
    if (forceRefresh && targetPlatform && targetId) {
      this.ipRateLimiter.consume(clientIp, "cached");
      const lockedTrack = await this.platformIds.findByPlatformId(targetPlatform, targetId);
      const lockError = refreshLockError(lockedTrack);
      if (lockedTrack && lockError) {
        emitEvent({
          stage: "error",
          data: { error: lockError, trackId: lockedTrack.id },
          timestamp: Date.now(),
        });
        return;
      }
    }

    // A cached row without lyrics whose last attempt is stale gets a live re-sync,
    // if the client still has uncached budget; otherwise it is served from cache.
    let retryingTrack: Track | null = null;
    if (
      cachedTrack &&
      this.trackSync.shouldRetryLyrics(cachedTrack) &&
      this.ipRateLimiter.tryConsume(clientIp, "uncached")
    ) {
      retryingTrack = cachedTrack;
      cachedTrack = null;
    }

    if (cachedTrack) {
      // Consume from 60 RPM cached bucket
      this.ipRateLimiter.consume(clientIp, "cached");
      this.trackSync.enrichInBackground(cachedTrack, clientIp);

      const sanitized = this.trackLyrics.sanitizeTrack(cachedTrack);
      let formattedLyrics: FormattedLyricsResult | undefined;
      const rawLyrics = await this.trackLyrics.resolveTrackLyrics(cachedTrack);
      if (rawLyrics) {
        formattedLyrics = this.lyricsEngine.formatLyrics(rawLyrics, format);
      }

      emitEvent({
        stage: "cache_hit",
        data: {
          id: cachedTrack.id,
          title: cachedTrack.title,
          artists: cachedTrack.artists,
          isrc: cachedTrack.isrc,
          spotifyId: cachedTrack.spotifyId,
          appleMusicId: cachedTrack.appleMusicId,
          deezerId: cachedTrack.deezerId,
          neteaseId: cachedTrack.neteaseId,
          qqMusicId: cachedTrack.qqMusicId,
          lyricsType: cachedTrack.lyricsType,
          lyricsProvider: cachedTrack.lyricsProvider,
        },
        timestamp: Date.now(),
      });

      emitEvent({
        stage: "done",
        data: {
          track: sanitized,
          lyrics: formattedLyrics?.content,
          format,
          contentType: formattedLyrics?.contentType,
        },
        timestamp: Date.now(),
      });
      return;
    }

    // Cache Miss -> Consume from 6 RPM uncached live resolution bucket
    if (!retryingTrack) {
      this.ipRateLimiter.consume(clientIp, "uncached");
    }

    if (!forceRefresh) {
      emitEvent({
        stage: "cache_miss",
        data: { platform: targetPlatform, id: targetId, url: targetUrl },
        timestamp: Date.now(),
      });
    }

    // Step 3: Build target URL if not provided
    if (!targetUrl && targetPlatform && targetId) {
      try {
        targetUrl = buildPlatformUrl(targetPlatform, targetId);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Invalid platform/id";
        emitEvent({
          stage: "error",
          data: { error: message },
          timestamp: Date.now(),
        });
        return;
      }
    }

    if (!targetUrl) {
      emitEvent({
        stage: "error",
        data: {
          error:
            'Could not determine streaming URL to resolve. Please provide "url" or both "platform" and "id".',
        },
        timestamp: Date.now(),
      });
      return;
    }

    // Step 4: Live Resolution with onProgress
    try {
      const resolved: ResolveResult = await this.resolverService.resolveUrl(
        targetUrl,
        undefined,
        {
          onProgress: (pEvent) => {
            emitEvent({
              stage: pEvent.stage as StreamEventStage,
              data: {
                step: pEvent.step,
                platform: pEvent.platform,
                id: pEvent.id,
                score: pEvent.score,
                ...pEvent.data,
              },
              timestamp: Date.now(),
            });
          },
        },
      );

      const existingTrack = await this.platformIds.findExistingTrackByPlatformLinks(
        resolved.links,
        resolved.metadata,
      );

      // The refresh may reach a locked track through another platform's link
      const lockError = forceRefresh ? refreshLockError(existingTrack) : null;
      if (existingTrack && lockError) {
        emitEvent({
          stage: "error",
          data: { error: lockError, trackId: existingTrack.id },
          timestamp: Date.now(),
        });
        return;
      }

      const { meta, validIds } = await this.platformIds.withoutRejectedIds(
        resolved.metadata,
        this.platformIds.extractHighConfidencePlatformIds(
          resolved.links,
          resolved.metadata,
        ),
        existingTrack,
      );

      // Step 5: Live Lyrics Fetching with onProgress
      const lyricsData = await this.trackSync.resolveAndStoreLyrics(
        meta,
        validIds,
        existingTrack,
        (lEvent) => {
          emitEvent({
            stage: lEvent.stage,
            data: {
              provider: lEvent.provider,
              lyricsType: lEvent.lyricsType,
              status: lEvent.status,
            },
            timestamp: Date.now(),
          });
        },
        Boolean(forceRefresh),
      );

      if (
        !lyricsData.resolvedRawLyrics &&
        !existingTrack?.lyrics &&
        !existingTrack?.lyricsStoragePath
      ) {
        emitEvent({
          stage: "lyrics_searching",
          data: { status: "not_found" },
          timestamp: Date.now(),
        });
      } else if (existingTrack?.lyrics || existingTrack?.lyricsStoragePath) {
        emitEvent({
          stage: "lyrics_found",
          data: {
            lyricsType: lyricsData.lyricsType,
            lyricsProvider: lyricsData.lyricsProvider,
            status: "cached",
          },
          timestamp: Date.now(),
        });
      }

      // Step 6: Ingest / Update PostgreSQL
      emitEvent({
        stage: "saving",
        data: { status: "saving" },
        timestamp: Date.now(),
      });

      const newTrackData = this.trackSync.assembleTrackEntity(
        meta,
        validIds,
        lyricsData,
        existingTrack,
      );

      const finalTrack = await this.trackSync.saveTrackWithPlatformIds(
        newTrackData,
        validIds,
        meta.isrc,
      );
      const sanitized = this.trackLyrics.sanitizeTrack(finalTrack);
      let formattedLyrics: FormattedLyricsResult | undefined;
      const lyricsToFormat =
        lyricsData.resolvedRawLyrics ||
        (await this.trackLyrics.resolveTrackLyrics(finalTrack));
      if (lyricsToFormat) {
        formattedLyrics = this.lyricsEngine.formatLyrics(
          lyricsToFormat,
          format,
        );
      }

      emitEvent({
        stage: "done",
        data: {
          track: sanitized,
          lyrics: formattedLyrics?.content,
          format,
          contentType: formattedLyrics?.contentType,
        },
        timestamp: Date.now(),
      });

    } catch (err) {
      if (retryingTrack) {
        await this.trackSync.touchTrack(retryingTrack.id);
      }
      // Deadline / disconnect: let streamLyrics report it
      if (currentAbortSignal()?.aborted) {
        throw err;
      }
      const message =
        err instanceof Error
          ? err.message
          : "An error occurred during resolution";
      emitEvent({
        stage: "error",
        data: { error: message },
        timestamp: Date.now(),
      });
    }
  }

  getOrSyncTrack(
    options: GetOrSyncTrackOptions,
    clientIp?: string,
  ): Promise<Track> {
    return this.trackSync.getOrSyncTrack(options, clientIp);
  }

  getPreviewAudio(id: string): Promise<TrackPreviewAudio | null> {
    return this.previewService.getPreviewAudio(id);
  }

  findByPlatformId(platform: string, id: string): Promise<Track | null> {
    return this.platformIds.findByPlatformId(platform, id);
  }

  sanitizeTrack<T extends Track>(track: T): SanitizedTrack<T> {
    return this.trackLyrics.sanitizeTrack(track);
  }

  resolveTrackLyrics(
    track: Track,
  ): Promise<SyncedLyricsPayload | string | Record<string, unknown> | null> {
    return this.trackLyrics.resolveTrackLyrics(track);
  }
}
