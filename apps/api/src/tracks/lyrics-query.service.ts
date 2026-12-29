import {
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import {
  DatabaseClient,
  eq,
  Track,
  trackColumnsWithoutLyrics,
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
import { inlineLegacyLayers, LyricsEngine } from "@repo/lyrics";
import type {
  FormattedLyricsResult,
  GetLyricsOptions,
  LyricLayerChoice,
  LyricLayerRequest,
  SyncedLyricsPayload,
  ProgressLogEvent,
  ResolvedLink,
  ResolverTrackMetadata,
  StreamEventStage,
  StreamLyricsOptions,
} from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { createLyricsEngine } from "../database/token-providers";
import { ResolverService } from "../resolver/resolver.service";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { refreshLockError } from "./refresh-lock";
import { assertResolvedSong } from "./platform-ids";
import { PlatformIdService } from "./platform-id.service";
import { CanvasService } from "./canvas.service";
import { TrackLyricsService } from "./track-lyrics.service";
import { storedTitleLookup } from "./track-search";
import { SYNC_TIMEOUT_MESSAGE, TrackSyncService } from "./track-sync.service";
import { TrackLookupService } from "./track-lookup.service";
import { publicErrorMessage } from "../common/filters/public-error";
import {
  applyLayerRequest,
  LyricLayersService,
  wantsLayers,
  type TrackLayer,
} from "./lyric-layers.service";

// Looks up lyrics by track, loose metadata or search, as one response or a live stream
// Formatted lyrics plus the track they came from (for the CDN cache tag; only
// the content is sent), and the layers chosen when the request asked for any
export type TrackLyricsResult = FormattedLyricsResult & {
  trackId: string;
  layers?: LyricLayerChoice[];
  lyricsType?: Track["lyricsType"];
};

// Formatted lyrics and, when the request asked for any, the layers it got
export type FormattedWithLayers = FormattedLyricsResult & {
  layers?: LyricLayerChoice[];
  lyricsType?: Track["lyricsType"];
};

// A close indexed match is served when the live (Deezer) budget is spent, so
// players keep working. Stricter than "any hit": title and artist still have
// to look like the same song (the verified bar, minus the 0.7 overall score).
const FUZZY_FALLBACK_MIN_SCORE = 0.5;
const FUZZY_HIT_TTL_MS = 5 * 60_000;
const FUZZY_MISS_TTL_MS = 2 * 60_000;
const FUZZY_QUERY_CACHE_MAX = 2_000;

const FUZZY_NOT_FOUND =
  "No matching track found for this title, artist, and duration.";

type FuzzyLookup =
  | { kind: "hit"; trackId: string; score: number; cachedInDb: boolean }
  | { kind: "miss" };

function fuzzyQueryKey(
  title: string,
  artist?: string,
  album?: string,
  durationMs?: number,
): string {
  const norm = (value: string) =>
    normalizeSongTitle(value).cleanTitle || value.trim().toLowerCase();
  const duration =
    durationMs && durationMs > 0 ? String(Math.round(durationMs / 1000)) : "";
  return [norm(title), artist ? norm(artist) : "", album ? norm(album) : "", duration].join(
    "\0",
  );
}

function canServeFuzzyFallback(
  match: ResolvedLink | null | undefined,
  track: Track | undefined,
): track is Track {
  if (!track || !match || match.notAvailable) return false;
  const titleScore = match.breakdown?.titleScore ?? 0;
  const artistScore = match.breakdown?.artistScore ?? 0;
  return (
    (match.score ?? 0) >= FUZZY_FALLBACK_MIN_SCORE &&
    titleScore >= 0.6 &&
    artistScore >= 0.4
  );
}

@Injectable()
export class LyricsQueryService {
  private lyricsEngine: LyricsEngine;
  private readonly logger = new Logger(LyricsQueryService.name);
  // Deezer search + sync results for a normalized title/artist/album/duration,
  // so the same miss is not looked up live for every client. Concurrent lookups
  // of the same key share one in-flight promise.
  private readonly fuzzyQueryCache = new Map<
    string,
    { expiresAt: number; value: FuzzyLookup }
  >();
  private readonly fuzzyInFlight = new Map<string, Promise<FuzzyLookup>>();

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
    private readonly resolverService: ResolverService,
    private readonly ipRateLimiter: IpRateLimiterService,
    private readonly platformIds: PlatformIdService,
    private readonly trackLyrics: TrackLyricsService,
    private readonly trackSync: TrackSyncService,
    private readonly trackLookup: TrackLookupService,
    @Optional() private readonly lyricLayers?: LyricLayersService,
    @Optional() private readonly canvas?: CanvasService,
  ) {
    this.lyricsEngine = createLyricsEngine(db);
  }

  // The track as the stream's done event sends it: like GET /api/tracks/:id,
  // with the stored Spotify Canvas in artwork.canvas. Reads the row it has,
  // never asks Spotify.
  private presentTrack<T extends Track>(track: T) {
    const sanitized = this.trackLyrics.sanitizeTrack(track);
    return this.canvas ? this.canvas.present(sanitized, track) : sanitized;
  }

  // Get formatted lyrics by url or platform + id, or else for the best search match
  async findLyrics(
    query: {
      platform?: string;
      id?: string;
      url?: string;
      q?: string;
      format?: string;
      layers?: LyricLayerRequest;
    },
    clientIp = "127.0.0.1",
  ): Promise<TrackLyricsResult> {
    if (query.q && !query.url && !(query.platform && query.id)) {
      return this.getLyricsBySearch(
        query.q,
        query.format || "json",
        clientIp,
        query.layers,
      );
    }
    return this.getLyrics(
      {
        platform: query.platform,
        id: query.id,
        url: query.url,
        format: query.format || "json",
        layers: query.layers,
      },
      clientIp,
    );
  }

  // Get formatted lyrics for a track, with the ID of the track they belong to
  async getLyrics(
    options: GetLyricsOptions,
    clientIp = "127.0.0.1",
  ): Promise<TrackLyricsResult> {
    let track: Track | null = null;

    if (options.trackId) {
      track = await this.trackSync.retryMissingLyrics(
        await this.trackLookup.findById(options.trackId, clientIp),
        clientIp,
      );
    } else {
      track = await this.trackSync.getOrSyncTrack(options, clientIp);
    }

    const result = await this.formatTrackLyrics(
      track,
      options.format || "json",
      options.layers,
    );
    const source = options.trackId
      ? null
      : await this.platformIds.describeSource(options, track);
    return source?.timingReliable === false
      ? { ...result, trackId: track.id, timingReliable: false }
      : { ...result, trackId: track.id };
  }

  private async formatTrackLyrics(
    track: Track,
    format: string,
    layers?: LyricLayerRequest,
  ): Promise<FormattedWithLayers> {
    const rawLyrics = await this.trackLyrics.resolveTrackLyrics(track);

    if (
      !rawLyrics ||
      (Array.isArray(rawLyrics) && rawLyrics.length === 0) ||
      (typeof rawLyrics === "string" && !rawLyrics.trim())
    ) {
      throw new NotFoundException("Lyrics not available for this track.");
    }

    return {
      ...(await this.formatWithLayers(track, rawLyrics, format, layers)),
      lyricsType: track.lyricsType,
    };
  }

  // Formats lyrics with the translation and pronunciation a request chose. A
  // request that chooses none gets the lyrics exactly as stored, with no
  // layers read.
  async formatWithLayers(
    track: Track,
    rawLyrics: SyncedLyricsPayload | string | Record<string, unknown>,
    format: string,
    request: LyricLayerRequest | undefined,
  ): Promise<FormattedWithLayers> {
    if (!wantsLayers(request)) {
      return this.lyricsEngine.formatLyrics(rawLyrics, format);
    }
    if (!Array.isArray(rawLyrics) || rawLyrics.length === 0) {
      // Plain or unsynced lyrics have no lines to put layers on
      const result = this.lyricsEngine.formatLyrics(rawLyrics, format);
      const kinds = (["translation", "pronunciation"] as const).filter(
        (kind) => request[kind]?.length,
      );
      return {
        ...result,
        layers: kinds.map((kind) => ({
          kind,
          status: request[kind]![0]!.toLowerCase() === "none" ? "off" : "unavailable",
        })),
      };
    }
    const lyrics = rawLyrics as SyncedLyricsPayload;
    const layers: TrackLayer[] = this.lyricLayers
      ? await this.lyricLayers.forLyrics(track, lyrics)
      : inlineLegacyLayers(lyrics, track.lyricsLanguage);
    const applied = applyLayerRequest(lyrics, layers, request);
    return {
      ...this.lyricsEngine.formatLyrics(applied.lyrics, format, {}, applied.languages),
      layers: applied.choices,
    };
  }

  // Fuzzy lyrics lookup from loose metadata:
  // 1. best-scoring indexed track that has lyrics (cached rate limit)
  // 2. a recent live result for this same query (hit or 404), shared across clients
  // 3. otherwise the best Deezer match, synced into the DB like any other track
  //    (uncached rate limit). If that budget is spent, a close indexed match is
  //    returned instead of 429.
  async getLyricsByFuzzy(
    query: {
      title: string;
      artist?: string;
      album?: string;
      // seconds, or milliseconds when 10000 or more
      duration?: number;
      format?: string;
      layers?: LyricLayerRequest;
    },
    clientIp = "127.0.0.1",
  ): Promise<{
    result: FormattedWithLayers;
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
    const lookup = storedTitleLookup(titleKey, { artist: query.artist, durationMs });
    // Up to 50 candidates are compared by their details only; formatTrackLyrics
    // loads the lyrics of the one picked (served by idx_tracks_search_text_trgm)
    const rows = await this.db
      .select(trackColumnsWithoutLyrics)
      .from(tracks)
      .where(lookup.where)
      .orderBy(...lookup.orderBy)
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
        result: await this.formatTrackLyrics(dbTrack, format, query.layers),
        score: dbMatch.score ?? 0,
        trackId: dbTrack.id,
        cachedInDb: true,
      };
    }

    const cacheKey = fuzzyQueryKey(query.title, query.artist, query.album, durationMs);
    const remembered = this.getFuzzyQueryCache(cacheKey);
    if (remembered?.kind === "miss") {
      throw new NotFoundException(FUZZY_NOT_FOUND);
    }
    if (remembered?.kind === "hit") {
      const cached = await this.fuzzyHitResult(
        remembered,
        format,
        query.layers,
        true,
      );
      if (cached) return cached;
    }

    const inFlight = this.fuzzyInFlight.get(cacheKey);
    if (inFlight) {
      return this.fuzzyLookupResult(await inFlight, format, query.layers, true);
    }

    if (!this.ipRateLimiter.tryConsume(clientIp, "uncached")) {
      if (dbMatch && canServeFuzzyFallback(dbMatch, dbTrack)) {
        return {
          result: await this.formatTrackLyrics(dbTrack, format, query.layers),
          score: dbMatch.score ?? 0,
          trackId: dbTrack.id,
          cachedInDb: true,
        };
      }
      this.ipRateLimiter.consume(clientIp, "uncached");
    }

    const flight = (async (): Promise<FuzzyLookup> => {
      const outcome = await this.fuzzyFromDeezer(query, metadata, clientIp);
      this.setFuzzyQueryCache(cacheKey, outcome);
      return outcome;
    })();
    this.fuzzyInFlight.set(cacheKey, flight);
    try {
      const outcome = await flight;
      return this.fuzzyLookupResult(
        outcome,
        format,
        query.layers,
        outcome.kind === "hit" && outcome.cachedInDb,
      );
    } finally {
      this.fuzzyInFlight.delete(cacheKey);
    }
  }

  private getFuzzyQueryCache(key: string): FuzzyLookup | undefined {
    const entry = this.fuzzyQueryCache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.fuzzyQueryCache.delete(key);
      return undefined;
    }
    this.fuzzyQueryCache.delete(key);
    this.fuzzyQueryCache.set(key, entry);
    return entry.value;
  }

  private setFuzzyQueryCache(key: string, value: FuzzyLookup): void {
    const ttl = value.kind === "miss" ? FUZZY_MISS_TTL_MS : FUZZY_HIT_TTL_MS;
    if (this.fuzzyQueryCache.has(key)) this.fuzzyQueryCache.delete(key);
    this.fuzzyQueryCache.set(key, { expiresAt: Date.now() + ttl, value });
    while (this.fuzzyQueryCache.size > FUZZY_QUERY_CACHE_MAX) {
      const oldest = this.fuzzyQueryCache.keys().next().value;
      if (!oldest) break;
      this.fuzzyQueryCache.delete(oldest);
    }
  }

  private async trackRowById(id: string): Promise<Track | undefined> {
    const [row] = await this.db
      .select(trackColumnsWithoutLyrics)
      .from(tracks)
      .where(eq(tracks.id, id))
      .limit(1);
    return row;
  }

  private async fuzzyHitResult(
    outcome: Extract<FuzzyLookup, { kind: "hit" }>,
    format: string,
    layers: LyricLayerRequest | undefined,
    cachedInDb: boolean,
  ) {
    const track = await this.trackRowById(outcome.trackId);
    if (!track || !this.trackLyrics.hasLyrics(track)) return undefined;
    return {
      result: await this.formatTrackLyrics(track, format, layers),
      score: outcome.score,
      trackId: track.id,
      cachedInDb,
    };
  }

  private async fuzzyLookupResult(
    outcome: FuzzyLookup,
    format: string,
    layers: LyricLayerRequest | undefined,
    cachedInDb: boolean,
  ) {
    if (outcome.kind === "miss") {
      throw new NotFoundException(FUZZY_NOT_FOUND);
    }
    const found = await this.fuzzyHitResult(outcome, format, layers, cachedInDb);
    if (!found) throw new NotFoundException(FUZZY_NOT_FOUND);
    return found;
  }

  private async fuzzyFromDeezer(
    query: { title: string; artist?: string },
    metadata: ResolverTrackMetadata,
    clientIp: string,
  ): Promise<FuzzyLookup> {
    const link = await new DeezerAdapter().search(
      [query.artist, query.title].filter(Boolean).join(" "),
      metadata,
      { timeout: 8000, retries: 1 },
    );
    if (!link?.id || !link.isVerified || link.notAvailable) {
      return { kind: "miss" };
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
      kind: "hit",
      trackId: track.id,
      score: link.score ?? 0,
      cachedInDb,
    };
  }

  // Get formatted lyrics for the best search match that has lyrics
  async getLyricsBySearch(
    query: string,
    format = "json",
    clientIp = "127.0.0.1",
    layers?: LyricLayerRequest,
  ): Promise<TrackLyricsResult> {
    const [match] = await this.trackLookup.searchRows(query, 1, clientIp, {
      withLyricsOnly: true,
    });
    if (!match) {
      throw new NotFoundException(`No lyrics found for search "${query}".`);
    }
    return this.getLyrics({ trackId: match.id, format, layers }, clientIp);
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
    // `platform` and `id` name the song when a `url` comes with them: resolving the
    // link instead would answer everyone waiting for that ID with the link's song.
    // An ISRC has no link of its own to resolve.
    if (targetPlatform && targetId && targetPlatform !== "isrc") {
      targetUrl = undefined;
    }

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

    // Step 2: Check Database Cache (one lookup serves both the cache and the
    // refresh lock check below)
    const storedTrack =
      targetPlatform && targetId
        ? await this.platformIds.findByPlatformId(targetPlatform, targetId)
        : null;
    let cachedTrack: Track | null = forceRefresh ? null : storedTrack;

    // Verified and community-edited tracks are locked; reject before spending any upstream budget
    if (forceRefresh && targetPlatform && targetId) {
      this.ipRateLimiter.consume(clientIp, "cached");
      const lockedTrack = storedTrack;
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

      const sanitized = this.presentTrack(cachedTrack);
      const source = await this.platformIds.describeSource(options, cachedTrack);
      let formattedLyrics: FormattedWithLayers | undefined;
      const rawLyrics = await this.trackLyrics.resolveTrackLyrics(cachedTrack);
      if (rawLyrics) {
        formattedLyrics = await this.formatWithLayers(
          cachedTrack,
          rawLyrics,
          format,
          options.layers,
        );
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
          youtubeId: cachedTrack.youtubeId,
          source,
          lyricsType: cachedTrack.lyricsType,
          lyricsProvider: cachedTrack.lyricsProvider,
        },
        timestamp: Date.now(),
      });

      emitEvent({
        stage: "done",
        data: {
          track: sanitized,
          source,
          lyrics: formattedLyrics?.content,
          format,
          contentType: formattedLyrics?.contentType,
          ...(formattedLyrics?.layers ? { layers: formattedLyrics.layers } : {}),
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
      assertResolvedSong(resolved.metadata);

      const existingTrack = await this.platformIds.findExistingTrackByPlatformLinks(
        resolved.links,
        resolved.metadata,
        resolved.source,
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
              elapsedMs: lEvent.elapsedMs,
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
      this.trackSync.setDeezerRank(newTrackData, resolved);

      const finalTrack = await this.trackSync.saveTrackWithPlatformIds(
        newTrackData,
        validIds,
        meta.isrc,
        resolved.source,
        existingTrack,
      );
      // Someone may have changed the lyrics while this searched; theirs were kept
      const lyricsKept =
        finalTrack.lyricsProvider !== newTrackData.lyricsProvider;
      if (!lyricsKept) await this.trackSync.saveLayers(finalTrack, lyricsData);
      await this.trackSync.linkArtists(finalTrack, resolved, validIds);
      const sanitized = this.presentTrack(finalTrack);
      const source = await this.platformIds.describeSource(options, finalTrack);
      let formattedLyrics: FormattedWithLayers | undefined;
      const lyricsToFormat =
        (!lyricsKept && lyricsData.resolvedRawLyrics) ||
        (await this.trackLyrics.resolveTrackLyrics(finalTrack));
      if (lyricsToFormat) {
        formattedLyrics = await this.formatWithLayers(
          finalTrack,
          lyricsToFormat,
          format,
          options.layers,
        );
      }

      emitEvent({
        stage: "done",
        data: {
          track: sanitized,
          source,
          lyrics: formattedLyrics?.content,
          format,
          contentType: formattedLyrics?.contentType,
          ...(formattedLyrics?.layers ? { layers: formattedLyrics.layers } : {}),
        },
        timestamp: Date.now(),
      });

    } catch (err) {
      // A search the visitor left says nothing about the song: only one that failed
      // or ran out of time makes the next one wait
      const reason: unknown = currentAbortSignal()?.reason;
      const timedOut = reason instanceof Error && reason.name === "TimeoutError";
      if (retryingTrack && (!reason || timedOut)) {
        await this.trackSync.touchTrack(retryingTrack.id);
      }
      // Deadline / disconnect: let streamLyrics report it
      if (currentAbortSignal()?.aborted) {
        throw err;
      }
      if (!(err instanceof HttpException)) {
        this.logger.warn(
          `Lyrics resolution failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Internal failures (database, upstream) aren't spelled out to the client
      const message = publicErrorMessage(err);
      emitEvent({
        stage: "error",
        data: { error: message },
        timestamp: Date.now(),
      });
    }
  }
}
