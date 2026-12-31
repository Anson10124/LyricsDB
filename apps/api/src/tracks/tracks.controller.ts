import {
  Body,
  Controller,
  Get,
  HttpCode,
  MessageEvent,
  NotFoundException,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  Sse,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { Observable } from "rxjs";
import { bestLayerPerLanguage, layerToLrc } from "@repo/lyrics";
import { SUPPORTED_LYRIC_FORMATS, type SyncedLyricsPayload } from "@repo/types";
import { TracksService } from "./tracks.service";
import { TrackEditService } from "./track-edit.service";
import { PlatformSearchService } from "./platform-search.service";
import { LyricsCandidatesService } from "./lyrics-candidates.service";
import {
  LyricLayerDto,
  LyricsCandidatesResponseDto,
  PlatformSearchResponseDto,
  TrackExistsMatchDto,
  TrackMetadataDto,
  TrackLayersResponseDto,
  TrackWithSourceDto,
  TrackNeighborsDto,
  TrackRevisionDto,
  TrackVersionDto,
  TrackVersionsResponseDto,
} from "./dto/track-response.dto";
import {
  cacheLyricsNotFound,
  lyricsCachePolicy,
  lyricsEventStream,
  sendLyricsResponse,
} from "./lyrics-response";
import { ApiLyricLayerQueries, LYRIC_LAYER_HEADERS_DOC } from "./lyric-layers.docs";
import { LyricLayersService, type TrackLayer } from "./lyric-layers.service";
import { ErrorResponseDto } from "../common/dto/error-response.dto";
import {
  EditTrackDto,
  LayerFormatQueryDto,
  layerRequestOf,
  LyricsByIdQueryDto,
  PlatformSearchQueryDto,
  TrackQueryDto,
  TrackExistsDto,
  TrackSearchQueryDto,
  TrackStreamQueryDto,
} from "./dto/track-query.dto";
import { ClientIp } from "../common/decorators/client-ip.decorator";
import { TurnstileService } from "../turnstile/turnstile.service";
import { AdminGuard } from "../common/guards/admin.guard";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { SHARED_BUDGETS } from "../common/rate-limiter/shared-budgets";
import {
  CDN_POLICIES,
  CdnCacheService,
  setCdnCache,
  type CdnCachePolicy,
} from "../common/cdn-cache/cdn-cache.service";

const SUPPORTED_FORMATS = SUPPORTED_LYRIC_FORMATS;


@ApiTags("Tracks")
@Controller(["api", ""])
export class TracksController {
  constructor(
    private readonly tracksService: TracksService,
    private readonly turnstileService: TurnstileService,
    private readonly trackEditService: TrackEditService,
    private readonly platformSearchService: PlatformSearchService,
    private readonly lyricsCandidatesService: LyricsCandidatesService,
    @Optional() private readonly ipRateLimiter?: IpRateLimiterService,
    @Optional() private readonly cdnCache?: CdnCacheService,
    @Optional() private readonly lyricLayers?: LyricLayersService,
  ) {}

  // How long a CDN may keep a response that shows a track
  private trackPolicy(): CdnCachePolicy {
    return this.cdnCache?.trackPolicy() ?? CDN_POLICIES.trackUnpurged;
  }

  // ==========================================
  // Real-time EventStream (SSE) Endpoint
  // ==========================================

  @ApiOperation({
    summary: "Stream track resolution progress via SSE",
    description: "Alias for /api/lyrics/stream",
  })
  @ApiQuery({
    name: "platform",
    required: false,
    description:
      "Platform identifier (spotify, apple, deezer, netease, qq, youtube, isrc)",
    example: "spotify",
  })
  @ApiQuery({
    name: "id",
    required: false,
    description: "Platform-specific track ID",
    example: "4cOdK2wGLETKBW3PvgPWqT",
  })
  @ApiQuery({
    name: "url",
    required: false,
    description: "Direct song/track URL",
    example: "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT",
  })
  @ApiQuery({
    name: "format",
    required: false,
    enum: SUPPORTED_FORMATS,
    description: "Output lyric format (default: json)",
    example: "json",
  })
  @ApiLyricLayerQueries()
  @ApiQuery({
    name: "forceRefresh",
    required: false,
    type: Boolean,
    description:
      "Bypass cached results and force live re-fetching (rejected for verified tracks)",
    example: false,
  })
  @ApiResponse({
    status: 200,
    description: "Server-Sent Events stream emitting real-time progress events",
    content: {
      "text/event-stream": {
        schema: {
          type: "object",
          properties: {
            stage: { type: "string", example: "done" },
            data: { type: "object" },
            timestamp: { type: "integer", example: 1787262680794 },
          },
        },
      },
    },
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  @Throttle({ medium: { limit: 20, ttl: 60_000 } })
  @Sse("tracks/stream")
  streamTracks(
    @Query() query: TrackStreamQueryDto,
    @ClientIp() clientIp: string,
  ): Observable<MessageEvent> {
    return lyricsEventStream(this.tracksService, query, clientIp);
  }

  // ==========================================
  // Tracks Endpoints
  // ==========================================

  @ApiOperation({
    summary: "Get or synchronize a track by platform, ID, or URL",
    description:
      "Looks up a track in the database cache (~2ms, 60 RPM/IP) or fetches and resolves metadata upstream (6 RPM/IP).",
  })
  @ApiQuery({
    name: "platform",
    required: false,
    description:
      "Platform identifier (spotify, apple, deezer, netease, qq, youtube, isrc)",
    example: "spotify",
  })
  @ApiQuery({
    name: "id",
    required: false,
    description: "Platform-specific track ID",
    example: "4cOdK2wGLETKBW3PvgPWqT",
  })
  @ApiQuery({
    name: "url",
    required: false,
    description:
      "Direct song/track URL from Spotify, Apple Music, Deezer, NetEase, QQ Music, or YouTube",
    example: "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT",
  })
  @ApiOkResponse({
    type: TrackWithSourceDto,
    description:
      "Sanitized track metadata with cross-platform IDs and lyric availability flag",
  })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: "Missing url or platform + id parameters or invalid ID format",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track could not be resolved from upstream platforms",
  })
  @Get("tracks")
  async getTrack(
    @Query() query: TrackQueryDto,
    @ClientIp() clientIp: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const body = await this.trackWithSource(query, clientIp);
    setCdnCache(res, this.trackPolicy(), [body.id]);
    return body;
  }

  @ApiOperation({
    summary: "Lookup/sync a track via POST body",
    description:
      "Alternative JSON body endpoint to look up (60 RPM/IP) or synchronize (6 RPM/IP) track metadata.",
  })
  @ApiBody({ type: TrackQueryDto })
  @ApiOkResponse({
    type: TrackWithSourceDto,
    description: "Sanitized track metadata",
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  @Post("tracks")
  async postTrack(
    @Body() dto: TrackQueryDto,
    @ClientIp() clientIp: string,
  ) {
    return this.trackWithSource(dto, clientIp);
  }

  private async trackWithSource(query: TrackQueryDto, clientIp: string) {
    const track = await this.tracksService.getOrSyncTrack(query, clientIp);
    const source = await this.tracksService.describeSource(query, track);
    return { ...this.tracksService.presentTrack(track), source };
  }

  @ApiOperation({
    summary: "Search tracks by keyword",
    description:
      "Search stored tracks by title, artist and album, best match first (60 RPM/IP). " +
      "Every word of the query has to appear, in any order and ignoring case, accents and punctuation, " +
      'so a title and artist together work ("taylor swift love story"); when no track has every word, ' +
      "the closest by spelling are returned. Equal matches go to the more popular song on Deezer.",
  })
  @ApiQuery({
    name: "q",
    required: true,
    description: "Words to search for: a song title, artist or album, or several together",
    example: "Rick Astley Never Gonna Give You Up",
  })
  @ApiQuery({
    name: "limit",
    required: false,
    description: "Maximum number of results to return (default: 20, max: 50)",
    example: 20,
  })
  @ApiOkResponse({
    type: [TrackMetadataDto],
    description: "Array of matching tracks ordered by relevance",
  })
  @Get("tracks/search")
  async search(
    @Query() query: TrackSearchQueryDto,
    @ClientIp() clientIp: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const results = await this.tracksService.search(
      query.q,
      query.limit ?? 20,
      clientIp,
    );
    // Not tagged per track: a short TTL keeps edits and new tracks visible
    setCdnCache(res, CDN_POLICIES.search);
    return results;
  }

  @ApiOperation({
    summary: "Check which platform IDs are already stored",
    description:
      "Looks up stored tracks by platform ID in one request (60 RPM/IP). Send up to 50 IDs " +
      "from Spotify, Apple Music, Deezer, NetEase, QQ Music, YouTube, or ISRC. " +
      "Each match returns the database ID and whether the track has lyrics. IDs that are not stored are left out.",
  })
  @ApiBody({ type: TrackExistsDto })
  @ApiOkResponse({
    type: [TrackExistsMatchDto],
    description:
      "Stored matches: the requested ID, the database ID, and whether lyrics exist",
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto })
  @HttpCode(200)
  @Post("tracks/exists")
  async exists(
    @Body() body: TrackExistsDto,
    @ClientIp() clientIp: string,
  ) {
    return this.tracksService.findExistingIds(body.ids, clientIp);
  }

  @ApiOperation({
    summary: "Get track details by internal database ID",
    description:
      "Retrieves sanitized track metadata by its internal PostgreSQL UUID (60 RPM/IP).",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({
    type: TrackMetadataDto,
    description: "Track details",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @Get("tracks/:id")
  async getById(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @ClientIp() clientIp: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    // The response never includes the lyrics, so they aren't read
    const track = await this.tracksService.findById(id, clientIp, {
      withLyrics: false,
    });
    setCdnCache(res, this.trackPolicy(), [track.id]);
    return this.tracksService.presentTrack(track);
  }

  @ApiOperation({
    summary: "Get the previous and next tracks by date added",
    description:
      "Returns the IDs of the tracks with synced lyrics that were added to the database just before and just after this one (60 RPM/IP).",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({
    type: TrackNeighborsDto,
    description: "Neighbouring track IDs (null at either end)",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @Get("tracks/:id/neighbors")
  async getNeighbors(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @ClientIp() clientIp: string,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const neighbors = await this.tracksService.findNeighbors(id, clientIp);
    setCdnCache(res, CDN_POLICIES.neighbors);
    return neighbors;
  }

  @ApiOperation({
    summary: "Get a short audio preview to play along with the lyrics",
    description:
      "Streams an MP3 clip of the song (from NetEase Cloud Music) for tracks matched to NetEase. The X-Preview-Start-Ms and X-Preview-End-Ms headers give the part of the song it covers, so lyrics can be synced to it. Responds 204 when the track has no preview. Limited to 2 requests per minute per IP, separately from other endpoints.",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiProduces("audio/mpeg")
  @ApiOkResponse({
    description: "MP3 audio clip",
    content: { "audio/mpeg": { schema: { type: "string", format: "binary" } } },
    headers: {
      "X-Preview-Start-Ms": {
        description: "Position in the full song where the clip starts, in ms",
        schema: { type: "integer", example: 0 },
      },
      "X-Preview-End-Ms": {
        description: "Position in the full song where the clip ends, in ms",
        schema: { type: "integer", example: 30040 },
      },
    },
  })
  @ApiResponse({ status: 204, description: "No preview for this track" })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description:
      "More than 2 previews in a minute; Retry-After-medium gives the seconds to wait",
  })
  // Its own budget: the global throttlers are named "short" and "medium", so
  // overriding "medium" is what takes effect
  @Throttle({ medium: { limit: 2, ttl: 60_000 } })
  @Get("tracks/:id/preview")
  async getPreview(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Res() res: Response,
  ) {
    this.ipRateLimiter?.consumeShared("preview", SHARED_BUDGETS.preview);
    const clip = await this.tracksService.getPreviewAudio(id);
    if (!clip) {
      // NetEase may have audio later, or the track may get a NetEase ID
      setCdnCache(res, { sMaxAge: 600, maxAge: 600 }, [id]);
      res.status(204).end();
      return;
    }
    // The clip for a NetEase song never changes, but correcting the track's
    // NetEase ID gives it another one: the CDN copy is purged then, and
    // browsers keep theirs for an hour
    setCdnCache(res, { sMaxAge: 86400, maxAge: 3600 }, [id]);
    res.set({
      "Content-Type": "audio/mpeg",
      "X-Preview-Start-Ms": String(Math.round(clip.startMs)),
      "X-Preview-End-Ms": String(Math.round(clip.endMs)),
    });
    res.send(
      Buffer.from(clip.audio.buffer, clip.audio.byteOffset, clip.audio.byteLength),
    );
  }

  @ApiOperation({
    summary: "Search a platform for a track's missing ID",
    description:
      "Searches one streaming platform for this track, using the track's stored title, artists, album, duration and ISRC (there is no free-text query), and returns the catalog entries scored against it, best first. Meant for filling in a missing platform ID in the editor; nothing is saved. IDs already marked as wrong for this track are left out, and IDs that belong to another track carry `takenByTrackId`. Limited to 10 searches per minute per IP, separately from other endpoints; results are cached for 10 minutes.",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({ type: PlatformSearchResponseDto })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: "Unknown platform",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: "The track is verified and can't be edited",
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description:
      "More than 10 searches in a minute; Retry-After-medium gives the seconds to wait",
  })
  @ApiResponse({
    status: 502,
    type: ErrorResponseDto,
    description: "The platform's search failed",
  })
  @ApiServiceUnavailableResponse({
    type: ErrorResponseDto,
    description: "The platform is cooling down after errors or rate limits; try again later",
  })
  // Its own budget, like the preview: overriding the global "medium" throttler
  // gives this route a separate per-IP limit
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Get("tracks/:id/platform-search")
  async searchPlatform(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Query() query: PlatformSearchQueryDto,
  ) {
    this.ipRateLimiter?.consumeShared("platform-search", SHARED_BUDGETS.platformSearch);
    return this.platformSearchService.search(id, query.platform);
  }

  @ApiOperation({
    summary: "List every source's lyrics for a track",
    description:
      "Asks every word-synced and line-synced lyrics source for this track at once, using only its stored details and platform IDs, and returns all the lyrics found, best rated first. Meant for choosing between sources in the editor: nothing is saved and no platform ID changes. Lyrics timed for a longer version of the song are left out. Limited to 5 requests per minute per IP, separately from other endpoints; results are cached for 5 minutes.",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({ type: LyricsCandidatesResponseDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: "The track is verified and can't be edited",
  })
  @ApiTooManyRequestsResponse({
    type: ErrorResponseDto,
    description:
      "More than 5 requests in a minute; Retry-After-medium gives the seconds to wait",
  })
  @ApiResponse({
    status: 504,
    type: ErrorResponseDto,
    description: "No source answered in time",
  })
  // Its own budget, like the platform search
  @Throttle({ medium: { limit: 5, ttl: 60_000 } })
  @Get("tracks/:id/lyrics-candidates")
  async listLyricsCandidates(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ) {
    this.ipRateLimiter?.consumeShared(
      "lyrics-candidates",
      SHARED_BUDGETS.lyricsCandidates,
    );
    return this.lyricsCandidatesService.list(id);
  }

  @ApiOperation({
    summary: "Mark a track as verified correct (admin)",
    description:
      "Flags a track's metadata and lyrics as confirmed correct, which locks it against edits and refreshes. Needs `Authorization: Bearer <ADMIN_TOKEN>`.",
  })
  @ApiBearerAuth()
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({
    type: TrackMetadataDto,
    description: "Updated track with isVerified set to true",
  })
  @ApiUnauthorizedResponse({
    type: ErrorResponseDto,
    description: "Admin token missing or wrong",
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: "Admin actions are disabled (no ADMIN_TOKEN on the server)",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @UseGuards(AdminGuard)
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post("tracks/:id/verify")
  @HttpCode(200)
  async verify(@Param("id", new ParseUUIDPipe({ version: "4" })) id: string) {
    const track = await this.tracksService.setVerified(id, true);
    this.cdnCache?.purgeTracks(track.id);
    return this.tracksService.presentTrack(track);
  }

  @ApiOperation({
    summary: "Remove a track's verified flag (admin)",
    description:
      "Unlocks a verified track so it can be edited and refreshed again. Needs `Authorization: Bearer <ADMIN_TOKEN>`.",
  })
  @ApiBearerAuth()
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({
    type: TrackMetadataDto,
    description: "Updated track with isVerified set to false",
  })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @UseGuards(AdminGuard)
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post("tracks/:id/unverify")
  @HttpCode(200)
  async unverify(@Param("id", new ParseUUIDPipe({ version: "4" })) id: string) {
    const track = await this.tracksService.setVerified(id, false);
    this.cdnCache?.purgeTracks(track.id);
    return this.tracksService.presentTrack(track);
  }

  @ApiOperation({
    summary: "List a track's edit history (admin)",
    description:
      "The saved revisions of a track, newest first (at most 100). Each one holds the state from before that edit. Needs `Authorization: Bearer <ADMIN_TOKEN>`.",
  })
  @ApiBearerAuth()
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({ type: [TrackRevisionDto] })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @UseGuards(AdminGuard)
  @Get("tracks/:id/revisions")
  async listRevisions(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ) {
    return this.trackEditService.listRevisions(id);
  }

  @ApiOperation({
    summary: "Undo an edit by restoring a revision (admin)",
    description:
      "Puts the track's lyrics, platform IDs and verified flag back to how they were before that revision's edit. Works on verified tracks. The replaced state is saved as a new revision. Needs `Authorization: Bearer <ADMIN_TOKEN>`.",
  })
  @ApiBearerAuth()
  @ApiParam({ name: "id", description: "Track internal database UUID v4" })
  @ApiParam({ name: "revisionId", description: "Revision UUID from the edit history" })
  @ApiOkResponse({ type: TrackMetadataDto, description: "The restored track" })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description: "A restored ID now belongs to another track (its ID is in `trackId`)",
  })
  @UseGuards(AdminGuard)
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post("tracks/:id/revisions/:revisionId/revert")
  @HttpCode(200)
  async revert(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Param("revisionId", new ParseUUIDPipe()) revisionId: string,
  ) {
    const track = await this.trackEditService.revertToRevision(id, revisionId);
    this.cdnCache?.purgeTracks(track.id);
    return this.tracksService.presentTrack(track);
  }

  @ApiOperation({
    summary: "List earlier versions of a track's lyrics",
    description:
      "The versions of a track's lyrics that edits have replaced, newest first (at most 100), with what each edit changed. The lyrics are included for the 20 newest versions that differ from the next one; load the others by ID. Who made an edit is not included.",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({ type: TrackVersionsResponseDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @Throttle({ medium: { limit: 30, ttl: 60_000 } })
  @Get("tracks/:id/versions")
  async listVersions(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ) {
    return this.trackEditService.listVersions(id);
  }

  @ApiOperation({
    summary: "Get an earlier version of a track's lyrics",
    description:
      "One version from the track's version history, with its lyrics in the compact JSON format.",
  })
  @ApiParam({ name: "id", description: "Track internal database UUID v4" })
  @ApiParam({ name: "versionId", description: "Version ID from the version history" })
  @ApiOkResponse({ type: TrackVersionDto })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "No such version for this track",
  })
  @Throttle({ medium: { limit: 60, ttl: 60_000 } })
  @Get("tracks/:id/versions/:versionId")
  async getVersion(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Param("versionId", new ParseUUIDPipe()) versionId: string,
  ) {
    return this.trackEditService.getVersion(id, versionId);
  }

  @ApiOperation({
    summary: "Edit a track's lyrics or platform IDs",
    description:
      "Saves a community edit (10 RPM/IP). Send the full edited lyrics in the compact JSON format and/or the platform IDs to change. Verified tracks can't be edited (409). The edit goes live immediately and the previous version is kept as a revision. Edited lyrics can no longer be replaced by a refresh. When Cloudflare Turnstile is configured, every call must carry a fresh single-use token for the `edit-track` action.",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID v4",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiBody({ type: EditTrackDto })
  @ApiOkResponse({ type: TrackMetadataDto, description: "The updated track" })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: "Invalid lyrics or ID, or nothing changed",
  })
  @ApiForbiddenResponse({
    type: ErrorResponseDto,
    description: "Turnstile token missing, expired, or invalid",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track ID not found in database",
  })
  @ApiConflictResponse({
    type: ErrorResponseDto,
    description:
      "The track is verified, it changed since the editor opened, or a new ID already belongs to another track (its ID is in `trackId`)",
  })
  @Throttle({ medium: { limit: 10, ttl: 60_000 } })
  @Post("tracks/:id/edit")
  @HttpCode(200)
  async edit(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() dto: EditTrackDto,
    @ClientIp() clientIp: string,
  ) {
    await this.turnstileService.verify(
      dto.turnstileToken,
      "edit-track",
      clientIp,
    );
    const track = await this.trackEditService.editTrack(
      id,
      { baseUpdatedAt: dto.baseUpdatedAt, lyrics: dto.lyrics, ids: dto.ids, layers: dto.layers },
      clientIp,
    );
    this.cdnCache?.purgeTracks(track.id);
    return this.tracksService.presentTrack(track);
  }

  // ==========================================
  // Lyrics Endpoints
  // ==========================================

  @ApiTags("Lyrics")
  @ApiOperation({
    summary: "Get synchronized lyrics for a track ID",
    description:
      "Retrieves synchronized lyrics formatted into JSON, TTML, LRC, YRC, QRC, ASS, or other supported formats for an existing database track ID (60 RPM/IP).",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiQuery({
    name: "format",
    required: false,
    enum: SUPPORTED_FORMATS,
    description: "Output lyric format (default: json)",
    example: "json",
  })
  @ApiLyricLayerQueries()
  @ApiResponse({
    status: 200,
    description: "Formatted synchronized lyrics output in requested format",
    headers: LYRIC_LAYER_HEADERS_DOC,
    content: {
      "application/json": {
        schema: {
          type: "array",
          description:
            "Array of lines, each containing syllable/word token tuples [vocalType, startMs, lengthMs, text]",
          items: {
            type: "array",
            items: {
              type: "array",
              description:
                "Word token: [vocalType (1=Lead, 2=BG, 3=Duet Lead, 4=Duet BG), startMs, lengthMs, text]",
            },
          },
          example: [
            [
              [1, 18500, 380, "Never "],
              [1, 18900, 390, "gonna "],
              [1, 19300, 480, "give "],
              [1, 19800, 580, "you "],
              [1, 20400, 1100, "up "],
            ],
            [
              [1, 22400, 370, "Never "],
              [1, 22800, 380, "gonna "],
              [1, 23200, 490, "let "],
              [1, 23700, 570, "you "],
              [1, 24300, 980, "down "],
            ],
          ],
        },
      },
      "application/xml": {
        schema: { type: "string" },
        example:
          '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="00:00:18.500" end="00:00:21.500"><span begin="00:00:18.500" end="00:00:18.880">Never </span><span begin="00:00:18.900" end="00:00:19.290">gonna </span><span begin="00:00:19.300" end="00:00:19.780">give </span><span begin="00:00:19.800" end="00:00:20.380">you </span><span begin="00:00:20.400" end="00:00:21.500">up</span></p></div></body></tt>',
      },
      "text/plain": {
        schema: { type: "string" },
        example:
          "[00:18.50]Never gonna give you up\n[00:22.40]Never gonna let you down\n[00:26.10]Never gonna run around and desert you",
      },
    },
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Track not found or lyrics unavailable for this track",
  })
  @Get("tracks/:id/lyrics")
  async getLyricsById(
    @Param("id", new ParseUUIDPipe({ version: "4" })) trackId: string,
    @Query() query: LyricsByIdQueryDto,
    @ClientIp() clientIp: string,
    @Res() res?: Response,
  ) {
    try {
      const result = await this.tracksService.getLyrics(
        {
          trackId,
          format: query.format || "json",
          layers: layerRequestOf(query),
        },
        clientIp,
      );
      // Word-synced lyrics stay longer than line-synced or plain ones. A 404 is
      // kept briefly; 429 and 5xx are not cached.
      setCdnCache(res, lyricsCachePolicy(result), [result.trackId]);
      return sendLyricsResponse(result, res);
    } catch (err) {
      cacheLyricsNotFound(res, err);
      throw err;
    }
  }

  // A track's layers, matched to its current lyrics
  private async trackLayers(
    trackId: string,
    clientIp: string,
  ): Promise<{ lyrics: SyncedLyricsPayload; layers: TrackLayer[] }> {
    const track = await this.tracksService.findById(trackId, clientIp);
    const lyrics = await this.tracksService.resolveTrackLyrics(track);
    if (!Array.isArray(lyrics) || lyrics.length === 0 || !this.lyricLayers) {
      return { lyrics: [], layers: [] };
    }
    const synced = lyrics as SyncedLyricsPayload;
    return { lyrics: synced, layers: await this.lyricLayers.forLyrics(track, synced) };
  }

  @ApiTags("Lyrics")
  @ApiOperation({
    summary: "List a track's translations and pronunciations",
    description:
      "Every translation and pronunciation stored for the track, one per language and source, with where it came from and how many lines it fills. Choose one in any lyrics request with `translation`, `pronunciation` or `layer` (60 RPM/IP).",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiOkResponse({ type: TrackLayersResponseDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: "Track not found" })
  @Get("tracks/:id/layers")
  async listLayers(
    @Param("id", new ParseUUIDPipe({ version: "4" })) trackId: string,
    @ClientIp() clientIp: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<TrackLayersResponseDto> {
    const { layers } = await this.trackLayers(trackId, clientIp);
    const preferred = new Set<TrackLayer>();
    for (const kind of ["translation", "pronunciation"] as const) {
      for (const layer of bestLayerPerLanguage(layers, kind).values()) preferred.add(layer);
    }
    const kindOrder = { translation: 0, pronunciation: 1 };
    const summaries = [...layers]
      .sort(
        (a, b) =>
          kindOrder[a.kind] - kindOrder[b.kind] ||
          a.lang.localeCompare(b.lang) ||
          Number(preferred.has(b)) - Number(preferred.has(a)) ||
          (b.coverage ?? 0) - (a.coverage ?? 0),
      )
      .map((layer) => ({
        id: layer.id,
        kind: layer.kind,
        lang: layer.lang,
        source: layer.source,
        authorship: layer.authorship,
        coverage: layer.coverage === null ? null : Math.round(layer.coverage * 1000) / 1000,
        preferred: preferred.has(layer),
      }));
    // A list without layers may gain some moments later (a resolve saves them
    // just after the track), and saving them doesn't purge the cache
    setCdnCache(
      res,
      summaries.length > 0 ? this.trackPolicy() : CDN_POLICIES.trackUnpurged,
      [trackId],
    );
    return { layers: summaries };
  }

  @ApiTags("Lyrics")
  @ApiOperation({
    summary: "Get one translation or pronunciation of a track",
    description:
      "One layer's text for each line of the track's lyrics, by line index, so several translations can be shown together. With `format=lrc`, the layer alone as LRC, each line timed by its lyrics line (60 RPM/IP).",
  })
  @ApiParam({
    name: "id",
    description: "Track internal database UUID",
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
  })
  @ApiParam({ name: "layerId", description: "A layer ID from the track's layer list" })
  @ApiQuery({
    name: "format",
    required: false,
    enum: ["json", "lrc"],
    description: "json (default) or lrc",
  })
  @ApiOkResponse({ type: LyricLayerDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: "Track or layer not found" })
  @Get("tracks/:id/layers/:layerId")
  async getLayer(
    @Param("id", new ParseUUIDPipe({ version: "4" })) trackId: string,
    @Param("layerId", new ParseUUIDPipe()) layerId: string,
    @Query() query: LayerFormatQueryDto,
    @ClientIp() clientIp: string,
    @Res() res?: Response,
  ) {
    const { lyrics, layers } = await this.trackLayers(trackId, clientIp);
    const layer = layers.find((l) => l.id === layerId.toLowerCase());
    if (!layer) throw new NotFoundException("This track has no such layer.");
    setCdnCache(res, this.trackPolicy(), [trackId]);
    if (query.format === "lrc") {
      const lrc = layerToLrc(lyrics, layer.lines);
      res?.setHeader("Content-Type", "text/plain; charset=utf-8");
      return res ? res.send(lrc) : lrc;
    }
    const body: LyricLayerDto = {
      id: layer.id,
      kind: layer.kind,
      lang: layer.lang,
      source: layer.source,
      authorship: layer.authorship,
      coverage: layer.coverage === null ? null : Math.round(layer.coverage * 1000) / 1000,
      preferred: bestLayerPerLanguage(layers, layer.kind).get(layer.lang) === layer,
      lines: layer.lines.map((line) =>
        line === null ? null : typeof line === "string" ? line : line.text,
      ),
    };
    return res ? res.json(body) : body;
  }
}
