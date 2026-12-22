import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from "@nestjs/common";
import {
  DatabaseClient,
  eq,
  Track,
  tracks,
  type NewTrack,
} from "@repo/database";
import {
  buildPlatformUrl,
  derivePlatformAndIdFromUrl,
  normalizePlatform,
  rejectOnAbort,
  runWithAbortSignal,
  type ResolveResult,
} from "@repo/music-resolver";
import { LyricsEngine, type LyricLayerCandidate } from "@repo/lyrics";
import type {
  GetOrSyncTrackOptions,
  LyricsType,
  ResolverTrackMetadata,
  SyncedLyricsPayload,
  TrackSource,
} from "@repo/types";

import { ActivityService } from "../activity/activity.service";
import { DATABASE_CONNECTION } from "../database/database.constants";
import { createLyricsEngine } from "../database/token-providers";
import {
  errorMessages,
  isUniqueViolation as isPostgresUniqueViolation,
} from "../database/database-errors";
import { ResolverService } from "../resolver/resolver.service";
import { StorageService } from "../storage/storage.service";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { CdnCacheService } from "../common/cdn-cache/cdn-cache.service";
import {
  assertResolvedSong,
  collectPlatformIds,
  keepStoredDetails,
  keepChangesSince,
  mergeIntoStoredTrack,
  platformIdKey,
  type VerifiedPlatformIds,
} from "./platform-ids";
import { PlatformIdService, toPlatformIdRef } from "./platform-id.service";
import { TrackLyricsService } from "./track-lyrics.service";
import { CanvasService } from "./canvas.service";
import { LyricLayersService, lyricsLanguageOf } from "./lyric-layers.service";
import { ArtistLinksService } from "./artist-links.service";

// The Deezer rank (popularity) of the track's saved Deezer ID, as this resolve
// read it: from the source when it was that Deezer track, else from the Deezer
// match. No request of its own. Undefined when the resolve didn't see it; the
// deezer-rank backfill script then fills it in.
export function deezerRankOf(
  resolved: Pick<ResolveResult, "sourcePlatform" | "metadata" | "links">,
  deezerId: string | null | undefined,
): number | undefined {
  if (!deezerId) return undefined;
  const valid = (rank: unknown) =>
    typeof rank === "number" && Number.isFinite(rank) && rank >= 0
      ? Math.round(rank)
      : undefined;
  if (
    normalizePlatform(resolved.sourcePlatform) === "deezer" &&
    resolved.metadata.id === deezerId
  ) {
    const rank = valid(resolved.metadata.deezerRank);
    if (rank !== undefined) return rank;
  }
  for (const link of Object.values(resolved.links ?? {})) {
    if (link && normalizePlatform(link.platform) === "deezer" && link.id === deezerId) {
      const rank = valid(link.raw?.rank);
      if (rank !== undefined) return rank;
    }
  }
  return undefined;
}

// Postgres unique_violation, or a driver message saying the same. drizzle
// wraps driver errors, so both checks look through the error's cause chain.
function isUniqueViolation(err: unknown): boolean {
  if (isPostgresUniqueViolation(err)) return true;
  return errorMessages(err).some((message) =>
    /unique|duplicate key|violates unique constraint/.test(message),
  );
}

// A track saved without lyrics (no provider had them, or providers were failing)
// gets a fresh live attempt on the next request once this long has passed.
const LYRICS_RETRY_INTERVAL_MS = 60 * 60 * 1000;

// End-to-end budget for one live sync (metadata resolution + lyrics search + save).
// Upstream calls inside it are cancelled once it runs out.
const SYNC_TIMEOUT_MS = 45_000;
export const SYNC_TIMEOUT_MESSAGE =
  "Timed out resolving this track upstream. Please try again shortly.";

// Resolves tracks live from the platforms and saves them with their lyrics
@Injectable()
export class TrackSyncService {
  private readonly logger = new Logger(TrackSyncService.name);
  // In-flight request deduplication map to prevent thundering herd
  private inFlightRequests = new Map<string, Promise<Track>>();
  // Last background enrichment attempt per imported track, oldest first. Kept
  // for LYRICS_RETRY_INTERVAL_MS: after that it holds nothing back
  private enrichAttempts = new Map<string, number>();
  private lyricsEngine: LyricsEngine;
  private readonly syncTimeoutMs = SYNC_TIMEOUT_MS;

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
    private readonly resolverService: ResolverService,
    private readonly storageService: StorageService,
    private readonly ipRateLimiter: IpRateLimiterService,
    private readonly activityService: ActivityService,
    private readonly platformIds: PlatformIdService,
    private readonly trackLyrics: TrackLyricsService,
    private readonly canvas: CanvasService,
    @Optional() private readonly cdnCache?: CdnCacheService,
    @Optional() private readonly lyricLayers?: LyricLayersService,
    @Optional() private readonly artistLinks?: ArtistLinksService,
  ) {
    this.lyricsEngine = createLyricsEngine(db);
  }

  // Universal Read-Through Endpoint:
  // 1. Checks PostgreSQL database first (Instant ~2ms response, limited to 60 RPM / IP).
  // 2. If not found, enforces uncached rate limit (6 RPM / IP), resolves across platforms, and caches.
  async getOrSyncTrack(
    options: GetOrSyncTrackOptions,
    clientIp = "127.0.0.1",
  ): Promise<Track> {
    const { platform, id, url } = options;

    let targetPlatform = platform ? normalizePlatform(platform) : undefined;
    let targetId = id?.trim();
    let targetUrl = url?.trim();

    // `platform` and `id` name the song when a `url` comes with them: resolving the
    // link instead would answer everyone waiting for that ID with the link's song.
    // An ISRC has no link of its own to resolve.
    if (targetPlatform && targetId && targetPlatform !== "isrc") {
      targetUrl = undefined;
    }

    if (!targetUrl && (!targetPlatform || !targetId)) {
      throw new BadRequestException(
        'Please provide either "url" or both "platform" and "id".',
      );
    }

    // If URL is provided without platform/id, derive them
    if (targetUrl && (!targetPlatform || !targetId)) {
      const derived = derivePlatformAndIdFromUrl(targetUrl);
      if (derived) {
        targetPlatform = derived.platform;
        targetId = derived.id;
      }
    }

    // Step 1: Check Database (Cache Hit -> 60 RPM per IP)
    if (targetPlatform && targetId) {
      const cached = await this.platformIds.findByPlatformId(targetPlatform, targetId);
      if (cached) {
        this.ipRateLimiter.consume(clientIp, "cached");
        this.enrichInBackground(cached, clientIp);
        return this.retryMissingLyrics(cached, clientIp);
      }
    }

    // Step 2: Cache Miss -> Live upstream resolution (6 RPM per IP)
    this.ipRateLimiter.consume(clientIp, "uncached");

    // Build target URL if not provided
    if (!targetUrl && targetPlatform && targetId) {
      try {
        targetUrl = buildPlatformUrl(targetPlatform, targetId);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Invalid platform/id";
        throw new BadRequestException(message);
      }
    }

    if (!targetUrl) {
      throw new BadRequestException(
        "Could not determine streaming URL to resolve.",
      );
    }

    // Step 3: Deduplicate concurrent requests (Thundering Herd protection)
    // Canonicalize key so requests with URL and platform+id coalesce to the exact same promise
    const lockKey =
      targetPlatform && targetId
        ? `${targetPlatform}:${targetId}`
        : targetUrl;

    // Step 4: Resolve and ingest into PostgreSQL
    return this.syncDeduped(lockKey, targetUrl);
  }

  // Deadline for a live sync, optionally also cancelled by the caller (e.g. SSE disconnect)
  syncDeadline(signal?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(this.syncTimeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }

  // Coalesces concurrent syncs of the same track onto a single promise.
  // The deadline belongs to the shared sync, not to whichever caller started it.
  syncDeduped(lockKey: string, url: string): Promise<Track> {
    const inFlight = this.inFlightRequests.get(lockKey);
    if (inFlight) return inFlight;

    const deadline = this.syncDeadline();
    const syncPromise = Promise.race([
      runWithAbortSignal(deadline, () => this.executeSyncAndStore(url)),
      rejectOnAbort(deadline),
    ])
      .catch((err: unknown) => {
        if (deadline.aborted) {
          throw new GatewayTimeoutException(SYNC_TIMEOUT_MESSAGE);
        }
        throw err;
      })
      .finally(() => {
        this.inFlightRequests.delete(lockKey);
      });

    this.inFlightRequests.set(lockKey, syncPromise);
    return syncPromise;
  }

  shouldRetryLyrics(track: Track): boolean {
    if (this.trackLyrics.hasLyrics(track)) return false;
    const lastAttempt = new Date(track.updatedAt).getTime();
    return Date.now() - lastAttempt >= LYRICS_RETRY_INTERVAL_MS;
  }

  private platformRefFor(
    track: Track,
  ): { platform: string; id: string } | null {
    const candidates: Array<[string, string | null]> = [
      ["spotify", track.spotifyId],
      ["apple", track.appleMusicId],
      ["deezer", track.deezerId],
      ["netease", track.neteaseId],
      ["qq", track.qqMusicId],
      ["youtube", track.youtubeId],
    ];
    for (const [platform, id] of candidates) {
      if (id) return { platform, id };
    }
    return null;
  }

  // Records a lyrics attempt on a track so retries back off even when the attempt failed
  async touchTrack(id: string): Promise<void> {
    try {
      await this.db
        .update(tracks)
        .set({ updatedAt: new Date() })
        .where(eq(tracks.id, id));
      // The editor sends updatedAt back to detect conflicting edits, so a
      // cached copy must not keep the old one
      this.cdnCache?.purgeTracks(id);
    } catch (err) {
      this.logger.warn(`Failed to record lyrics attempt for track ${id}: ${err}`);
    }
  }

  // Cached tracks without lyrics may come from a transient provider outage, so they
  // get a live re-sync once their last attempt is stale. Any failure (including an
  // exhausted uncached budget) falls back to the cached row.
  async retryMissingLyrics(
    track: Track,
    clientIp: string,
  ): Promise<Track> {
    if (!this.shouldRetryLyrics(track)) return track;

    const ref = this.platformRefFor(track);
    if (!ref || !this.ipRateLimiter.tryConsume(clientIp, "uncached")) {
      return track;
    }

    try {
      return await this.syncDeduped(
        `${ref.platform}:${ref.id}`,
        buildPlatformUrl(ref.platform, ref.id),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Lyrics retry failed for track ${track.id}: ${message}`);
      await this.touchTrack(track.id);
      return track;
    }
  }

  // Imported tracks are served right away; a live resolve in the background fills
  // in their artwork, duration and other platforms' IDs, keeping their lyrics.
  // Spends the client's uncached budget, and backs off per track on failure.
  enrichInBackground(track: Track, clientIp: string): void {
    if (!track.needsEnrichment) return;

    const lastAttempt = this.enrichAttempts.get(track.id);
    if (lastAttempt && Date.now() - lastAttempt < LYRICS_RETRY_INTERVAL_MS) {
      return;
    }
    const ref = this.platformRefFor(track);
    if (!ref || !this.ipRateLimiter.tryConsume(clientIp, "uncached")) return;

    const now = Date.now();
    for (const [id, attemptedAt] of this.enrichAttempts) {
      if (now - attemptedAt < LYRICS_RETRY_INTERVAL_MS) break;
      this.enrichAttempts.delete(id);
    }
    this.enrichAttempts.set(track.id, now);
    this.syncDeduped(
      `${ref.platform}:${ref.id}`,
      buildPlatformUrl(ref.platform, ref.id),
    )
      .then(() => this.enrichAttempts.delete(track.id))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Enriching track ${track.id} failed: ${message}`);
      });
  }

  // Internal method: Resolves link and persists to PostgreSQL
  private async executeSyncAndStore(url: string): Promise<Track> {

    const resolved: ResolveResult = await this.resolverService.resolveUrl(url);
    assertResolvedSong(resolved.metadata);
    const existingTrack = await this.platformIds.findExistingTrackByPlatformLinks(
      resolved.links,
      resolved.metadata,
      resolved.source,
    );
    const { meta, validIds } = await this.platformIds.withoutRejectedIds(
      resolved.metadata,
      this.platformIds.extractHighConfidencePlatformIds(resolved.links, resolved.metadata),
      existingTrack,
    );

    const lyricsData = await this.resolveAndStoreLyrics(
      meta,
      validIds,
      existingTrack,
    );

    const newTrackData = this.assembleTrackEntity(
      meta,
      validIds,
      lyricsData,
      existingTrack,
    );
    this.setDeezerRank(newTrackData, resolved);

    const saved = await this.saveTrackWithPlatformIds(
      newTrackData,
      validIds,
      meta.isrc,
      resolved.source,
      existingTrack,
    );
    // Someone may have changed the lyrics while this searched; theirs were kept
    if (saved.lyricsProvider === newTrackData.lyricsProvider) {
      await this.saveLayers(saved, lyricsData);
    }
    await this.linkArtists(saved, resolved, validIds);
    return saved;
  }

  // Puts the search's popularity tie-breaker on a track about to be saved, from
  // what Deezer already sent
  setDeezerRank(track: NewTrack, resolved: ResolveResult): void {
    const deezerRank = deezerRankOf(resolved, track.deezerId);
    if (deezerRank === undefined) return;
    track.deezerRank = deezerRank;
    track.deezerRankCheckedAt = new Date();
  }

  // Links a saved track to its artists by the artist IDs its resolve came with.
  // Best-effort: a failure is logged and the track stays saved.
  async linkArtists(
    track: Track,
    resolved: Pick<ResolveResult, "links">,
    validIds: VerifiedPlatformIds,
  ): Promise<void> {
    await this.artistLinks?.linkResolved(track, resolved.links, validIds);
  }

  // Stores the translation and pronunciation layers a fresh lyrics resolve found
  // (none when the stored lyrics were kept)
  async saveLayers(
    track: Track,
    lyricsData: {
      resolvedRawLyrics: unknown;
      layers?: LyricLayerCandidate[];
    },
  ): Promise<void> {
    if (!lyricsData.layers) return;
    await this.lyricLayers?.saveResolved(
      track.id,
      lyricsData.resolvedRawLyrics,
      lyricsData.layers,
      { title: track.title, artist: track.artists?.[0] },
    );
  }

  // Saves a resolved track, then records every ID it was reached by. `source` is the
  // requested ID when it is not the recording itself (a music video). `existingTrack`
  // is the stored row the resolve started from, if any.
  async saveTrackWithPlatformIds(
    newTrackData: NewTrack,
    validIds: VerifiedPlatformIds,
    isrc?: string,
    source?: TrackSource,
    existingTrack?: Track | null,
  ): Promise<Track> {
    // The lyrics search takes seconds, in which a twin request (the same song by
    // another platform's ID, the website's stream, a crawler) may have saved this
    // new song. Its row takes this save too: a second one would have to go without
    // the IDs, a duplicate no lookup ever finds.
    if (!newTrackData.id) {
      const twin = await this.platformIds.findSameRecordingOwner(
        newTrackData,
        source,
      );
      if (twin) newTrackData = mergeIntoStoredTrack(twin, newTrackData);
    }
    // Data for a stored row carries its id (see assembleTrackEntity)
    const isNewTrack = !newTrackData.id;
    const saved = await this.safeSaveTrack(
      await this.platformIds.dropIdsOwnedElsewhere(newTrackData),
      existingTrack,
    );
    // IDs another track already holds (in its columns or aliases) stay with it,
    // including ones a concurrent save took while this one was being written
    const ids = collectPlatformIds(validIds, isrc, saved);
    const sourceRef = source ? toPlatformIdRef(source) : null;
    if (sourceRef) ids.push(sourceRef);
    const owners = await this.platformIds.findPlatformIdOwners(ids);
    await this.platformIds.recordPlatformIds(
      saved.id,
      ids.filter((ref) =>
        [...(owners.get(platformIdKey(ref)) ?? [])].every(
          (ownerId) => ownerId === saved.id,
        ),
      ),
    );
    // Only a newly added track gets its Canvas looked up, in the background so
    // the save never waits for it. Existing tracks are left as they are: the
    // backfill script fills them in.
    if (isNewTrack) this.canvas.refreshInBackground(saved);
    return saved;
  }

  async resolveAndStoreLyrics(
    meta: ResolverTrackMetadata,
    validIds: VerifiedPlatformIds,
    existingTrack?: Track | null,
    onProgress?: (event: {
      stage: "lyrics_searching" | "lyrics_checked" | "lyrics_found";
      provider: string;
      lyricsType?: LyricsType;
      status?: "searching" | "hit" | "miss" | "found";
      elapsedMs?: number;
    }) => void,
    forceRefresh = false,
  ): Promise<{
    lyricsType: LyricsType | null;
    lyrics: SyncedLyricsPayload | string | Record<string, unknown> | null;
    lyricsStoragePath: string | null;
    lyricsProvider: string | null;
    hasTranslation: boolean;
    hasRomaji: boolean;
    lyricsLanguage: string | null;
    // Set only when the lyrics were resolved again, not kept
    layers?: LyricLayerCandidate[];
    resolvedRawLyrics:
      | SyncedLyricsPayload
      | string
      | Record<string, unknown>
      | null;
  }> {
    let lyricsType = existingTrack?.lyricsType ?? null;
    let lyrics = existingTrack?.lyrics ?? null;
    let lyricsStoragePath = existingTrack?.lyricsStoragePath ?? null;
    let lyricsProvider = existingTrack?.lyricsProvider ?? null;
    let hasTranslation = existingTrack?.hasTranslation ?? false;
    let hasRomaji = existingTrack?.hasRomaji ?? false;
    let lyricsLanguage = existingTrack?.lyricsLanguage ?? null;
    let layers: LyricLayerCandidate[] | undefined;
    let resolvedRawLyrics:
      | SyncedLyricsPayload
      | string
      | Record<string, unknown>
      | null = null;

    const hasExistingLyrics = Boolean(
      (lyrics &&
        (Array.isArray(lyrics)
          ? lyrics.length > 0
          : typeof lyrics === "string"
            ? lyrics.trim().length > 0
            : true)) ||
      (lyricsStoragePath && lyricsStoragePath.trim().length > 0),
    );

    if (!hasExistingLyrics || forceRefresh) {
      const resolvedLyrics = await this.lyricsEngine.resolveLyrics({
        title: meta.title,
        artist: meta.artist,
        artists: meta.artists,
        album: meta.album,
        durationMs: meta.durationMs,
        isrc: meta.isrc || existingTrack?.isrc || undefined,
        deezerId: validIds.deezerId || existingTrack?.deezerId || undefined,
        neteaseId: validIds.neteaseId || existingTrack?.neteaseId || undefined,
        qqMusicId: validIds.qqMusicId || existingTrack?.qqMusicId || undefined,
        appleMusicId:
          validIds.appleMusicId || existingTrack?.appleMusicId || undefined,
        spotifyId:
          validIds.spotifyId || existingTrack?.spotifyId || undefined,
        onProgress,
      });

      if (resolvedLyrics) {
        lyricsType = resolvedLyrics.lyricsType;
        lyricsProvider = resolvedLyrics.provider;
        resolvedRawLyrics = resolvedLyrics.lyrics;
        hasTranslation = Boolean(resolvedLyrics.hasTranslation);
        hasRomaji = Boolean(resolvedLyrics.hasRomaji);
        lyricsLanguage =
          resolvedLyrics.lyricsLanguage ?? lyricsLanguageOf(resolvedLyrics.lyrics);
        layers = resolvedLyrics.layers ?? [];

        if (this.storageService.isConfigured()) {
          const trackKey = existingTrack?.id || randomUUID();
          lyricsStoragePath = await this.storageService.saveLyrics(
            trackKey,
            resolvedLyrics.lyrics,
          );
          lyrics = null;
        } else {
          lyrics = resolvedLyrics.lyrics;
          lyricsStoragePath = null;
        }
      }
    }
    if (!resolvedRawLyrics && existingTrack) {
      resolvedRawLyrics = await this.trackLyrics.resolveTrackLyrics(existingTrack);
    }
    // Kept lyrics from before the language was recorded get it now
    if (!lyricsLanguage) lyricsLanguage = lyricsLanguageOf(resolvedRawLyrics);

    return {
      lyricsType,
      lyrics,
      lyricsStoragePath,
      lyricsProvider,
      hasTranslation,
      hasRomaji,
      lyricsLanguage,
      layers,
      resolvedRawLyrics,
    };
  }

  assembleTrackEntity(
    meta: ResolverTrackMetadata,
    validIds: VerifiedPlatformIds,
    lyricsData: {
      lyricsType: LyricsType | null;
      lyrics: SyncedLyricsPayload | string | Record<string, unknown> | null;
      lyricsStoragePath: string | null;
      lyricsProvider: string | null;
      hasTranslation?: boolean;
      hasRomaji?: boolean;
      lyricsLanguage?: string | null;
    },
    existingTrack?: Track | null,
  ): NewTrack {
    const freshArtists = meta.artists?.length
      ? meta.artists
      : meta.artist
        ? [meta.artist]
        : [];
    const freshArtwork =
      meta.artwork || (meta.image ? { url: meta.image } : null);

    return {
      ...(existingTrack?.id ? { id: existingTrack.id } : {}),
      ...keepStoredDetails(existingTrack, {
        title: meta.title,
        artists: freshArtists,
        album: meta.album,
        durationMs: meta.durationMs ?? 0,
        artwork: freshArtwork,
      }),
      // An existing row keeps its first-seen IDs; other versions' IDs go to track_platform_ids
      isrc: existingTrack?.isrc || meta.isrc,
      spotifyId: existingTrack?.spotifyId || validIds.spotifyId,
      deezerId: existingTrack?.deezerId || validIds.deezerId,
      neteaseId: existingTrack?.neteaseId || validIds.neteaseId,
      appleMusicId: existingTrack?.appleMusicId || validIds.appleMusicId,
      qqMusicId: existingTrack?.qqMusicId || validIds.qqMusicId,
      youtubeId: existingTrack?.youtubeId || validIds.youtubeId,
      lyricsType: lyricsData.lyricsType,
      lyrics: lyricsData.lyrics,
      lyricsStoragePath: lyricsData.lyricsStoragePath,
      lyricsProvider: lyricsData.lyricsProvider,
      hasTranslation:
        lyricsData.hasTranslation ?? existingTrack?.hasTranslation ?? false,
      hasRomaji:
        lyricsData.hasRomaji ?? existingTrack?.hasRomaji ?? false,
      lyricsLanguage:
        lyricsData.lyricsLanguage ?? existingTrack?.lyricsLanguage ?? null,
      isVerified: existingTrack?.isVerified ?? false,
      needsEnrichment: false,
    };
  }

  // Validates a track and writes it. A unique-index error means a concurrent save
  // took one of its IDs after dropIdsOwnedElsewhere ran; see recoverFromIdConflict.
  private async safeSaveTrack(
    newTrackData: NewTrack,
    existingTrack?: Track | null,
  ): Promise<Track> {
    const cleanTitle = newTrackData.title?.trim();
    if (!cleanTitle) {
      throw new BadRequestException("Invalid track: title cannot be empty.");
    }
    const cleanArtists = (
      Array.isArray(newTrackData.artists) ? newTrackData.artists : []
    )
      .map((a) => (typeof a === "string" ? a.trim() : ""))
      .filter(Boolean);
    if (cleanArtists.length === 0) {
      throw new BadRequestException(
        "Invalid track: artists list cannot be empty.",
      );
    }

    const sanitizedData: NewTrack = {
      ...newTrackData,
      title: cleanTitle.slice(0, 500),
      artists: cleanArtists.map((a) => a.slice(0, 500)),
      album: newTrackData.album?.trim()?.slice(0, 500) || null,
      durationMs: Math.max(0, Number(newTrackData.durationMs) || 0),
    };

    try {
      return await this.writeTrack(sanitizedData, existingTrack);
    } catch (err: unknown) {
      if (!isUniqueViolation(err)) throw err;
      return this.recoverFromIdConflict(sanitizedData, existingTrack);
    }
  }

  // Inserts a new track, or updates the stored row it carries the id of. That row
  // may have been edited or verified since `existingTrack` was read, so it is locked
  // and compared first; see keepChangesSince.
  private async writeTrack(
    data: NewTrack,
    existingTrack?: Track | null,
  ): Promise<Track> {
    if (data.id) {
      const saved = existingTrack
        ? await this.db.transaction(async (tx) => {
            const [current] = await tx
              .select()
              .from(tracks)
              .where(eq(tracks.id, existingTrack.id))
              .for("update");
            return this.upsertTrack(
              tx,
              current ? keepChangesSince(existingTrack, current, data) : data,
            );
          })
        : await this.upsertTrack(this.db, data);
      if (saved[0]) {
        // A stored track changed (refresh, lyrics retry, enrichment)
        this.cdnCache?.purgeTracks(saved[0].id);
        return saved[0];
      }
    } else {
      const saved = await this.db.insert(tracks).values(data).returning();
      if (saved[0]) {
        this.activityService.recordTrackAdded(saved[0]);
        return saved[0];
      }
    }
    throw new BadRequestException("Failed to persist track metadata.");
  }

  private upsertTrack(
    db: Pick<DatabaseClient, "insert">,
    data: NewTrack,
  ): Promise<Track[]> {
    return db
      .insert(tracks)
      .values(data)
      .onConflictDoUpdate({
        target: tracks.id,
        set: { ...data, updatedAt: new Date() },
      })
      .returning();
  }

  // Retries a save once after a concurrent save took one of its IDs. It never
  // writes this track's details onto a row that is a different recording:
  // - Updating a stored row: that row stays the target, saved without the taken IDs.
  // - A new track: if a row holding its IDs is the same recording (most likely
  //   the twin request saving it a moment earlier), the two are merged and that
  //   row keeps its own details. Otherwise it is saved as its own row without them.
  private async recoverFromIdConflict(
    data: NewTrack,
    existingTrack?: Track | null,
  ): Promise<Track> {
    if (data.id) {
      return this.writeTrack(
        await this.platformIds.dropIdsOwnedElsewhere(data),
        existingTrack,
      );
    }

    const twin = await this.platformIds.findSameRecordingOwner(data);
    if (!twin) {
      return this.writeTrack(await this.platformIds.dropIdsOwnedElsewhere(data));
    }

    const merged = await this.platformIds.dropIdsOwnedElsewhere(
      mergeIntoStoredTrack(twin, data),
    );
    const updated = await this.db
      .update(tracks)
      .set({ ...merged, updatedAt: new Date() })
      .where(eq(tracks.id, twin.id))
      .returning();
    this.cdnCache?.purgeTracks(twin.id);
    return updated[0] ?? twin;
  }
}
