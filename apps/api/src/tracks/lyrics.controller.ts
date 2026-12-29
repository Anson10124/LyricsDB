import {
  Controller,
  Get,
  MessageEvent,
  Optional,
  Query,
  Res,
  Sse,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { Observable } from "rxjs";
import { SUPPORTED_LYRIC_FORMATS } from "@repo/types";
import { LyricsQueryService } from "./lyrics-query.service";
import {
  lyricsCachePolicy,
  lyricsEventStream,
  sendLyricsResponse,
} from "./lyrics-response";
import { ApiLyricLayerQueries, LYRIC_LAYER_HEADERS_DOC } from "./lyric-layers.docs";
import { ErrorResponseDto } from "../common/dto/error-response.dto";
import {
  FuzzyLyricsQueryDto,
  GetLyricsQueryDto,
  layerRequestOf,
  TrackStreamQueryDto,
} from "./dto/track-query.dto";
import { ClientIp } from "../common/decorators/client-ip.decorator";
import {
  CDN_POLICIES,
  CdnCacheService,
  setCdnCache,
} from "../common/cdn-cache/cdn-cache.service";

const SUPPORTED_FORMATS = SUPPORTED_LYRIC_FORMATS;

// The API docs list these routes under both tags
@ApiTags("Tracks")
@Controller(["api", ""])
export class LyricsController {
  constructor(
    private readonly lyricsQuery: LyricsQueryService,
    @Optional() private readonly cdnCache?: CdnCacheService,
  ) {}

  @ApiTags("Lyrics")
  @ApiOperation({
    summary: "Stream lyrics resolution progress via SSE",
    description:
      "Server-Sent Events endpoint streaming real-time extraction, platform matching, and timing progress (60 RPM for cached hits, 6 RPM for live uncached resolutions).",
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
    description: "Direct song/track URL from any streaming platform",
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
      "Bypass cached database results and force live re-fetching (rejected for verified tracks)",
    example: false,
  })
  @ApiResponse({
    status: 200,
    description:
      "Server-Sent Events stream emitting lifecycle events: init, cache_hit, cache_miss, resolving, platform_matched, lyrics_searching, lyrics_found, saving, done, error. The done event's data.track is the track as GET /api/tracks/{id} sends it, including the Spotify Canvas in artwork.canvas.",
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
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: "Missing required query parameters or invalid format",
  })
  @Throttle({ medium: { limit: 20, ttl: 60_000 } })
  @Sse("lyrics/stream")
  streamLyrics(
    @Query() query: TrackStreamQueryDto,
    @ClientIp() clientIp: string,
  ): Observable<MessageEvent> {
    return lyricsEventStream(this.lyricsQuery, query, clientIp);
  }

  @ApiTags("Lyrics")
  @ApiOperation({
    summary: "Get synchronized lyrics by platform ID or URL",
    description:
      "Fetches or synchronizes lyrics on-the-fly (60 RPM for cached hits, 6 RPM for live uncached resolutions).",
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
    name: "q",
    required: false,
    description:
      "Search keyword (title, artist, or album); returns lyrics of the best indexed match that has lyrics. Used when no url or platform + id is given.",
    example: "Rick Astley Never Gonna Give You Up",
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
    description:
      "Formatted synchronized lyrics payload. The X-Lyrics-Timing-Reliable header is \"false\" when the request named an official music video: the lyrics are timed to the song, which the video may not line up with.",
    headers: {
      ...LYRIC_LAYER_HEADERS_DOC,
      "X-Lyrics-Timing-Reliable": {
        description:
          "Only sent, as false, when the times may not fit the requested music video",
        schema: { type: "string", enum: ["false"] },
      },
    },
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
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: "Missing url or platform + id or invalid ID format",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Lyrics not available for this track",
  })
  @Get("lyrics")
  async getLyrics(
    @Query() query: GetLyricsQueryDto,
    @ClientIp() clientIp: string,
    @Res() res?: Response,
  ) {
    const result = await this.lyricsQuery.findLyrics(
      { ...query, layers: layerRequestOf(query) },
      clientIp,
    );
    // A keyword search (q) may pick another track as tracks are added, so it
    // is kept briefly; a platform ID or URL always means the same track
    const byKeyword = Boolean(query.q && !query.url && !(query.platform && query.id));
    setCdnCache(
      res,
      lyricsCachePolicy(
        result,
        byKeyword
          ? CDN_POLICIES.search
          : (this.cdnCache?.trackPolicy() ?? CDN_POLICIES.trackUnpurged),
      ),
      [result.trackId],
    );
    return sendLyricsResponse(result, res);
  }

  @ApiTags("Lyrics")
  @ApiOperation({
    summary: "Fuzzy lyrics lookup by title, artist, album, and duration",
    description:
      "Returns lyrics for the best indexed match. When none is good enough, finds the best Deezer match, saves the track and its lyrics to the database like a normal sync, and returns them (60 RPM for cached hits, 6 RPM for live resolutions). Identical live lookups are coalesced and remembered briefly. If the live budget is spent, a close indexed match is returned instead of 429.",
  })
  @ApiQuery({ name: "title", required: true, example: "Never Gonna Give You Up" })
  @ApiQuery({ name: "artist", required: false, example: "Rick Astley" })
  @ApiQuery({ name: "album", required: false, example: "Whenever You Need Somebody" })
  @ApiQuery({
    name: "duration",
    required: false,
    description: "Track length in seconds (10000 or more is read as milliseconds)",
    example: 213,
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
    description:
      "Formatted synchronized lyrics payload. Headers: X-Match-Score (0-1), X-Match-Track-Id (internal track UUID), X-Cached-In-DB (true if the track was already in the database, false if this request fetched and saved it).",
    headers: {
      "X-Match-Score": { description: "Match score from 0 to 1", schema: { type: "number", example: 0.97 } },
      "X-Match-Track-Id": { description: "Internal track UUID", schema: { type: "string" } },
      "X-Cached-In-DB": { description: "Whether the track was already in the database", schema: { type: "string", enum: ["true", "false"] } },
      ...LYRIC_LAYER_HEADERS_DOC,
    },
  })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: "Missing title or invalid parameters" })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "No sufficiently close match, or the match has no lyrics",
  })
  @Get("lyrics/fuzzy")
  async getLyricsFuzzy(
    @Query() query: FuzzyLyricsQueryDto,
    @ClientIp() clientIp: string,
    @Res() res?: Response,
  ) {
    const { result, score, trackId, cachedInDb } =
      await this.lyricsQuery.getLyricsByFuzzy(
        { ...query, layers: layerRequestOf(query) },
        clientIp,
      );
    res?.setHeader("X-Match-Score", score.toFixed(3));
    res?.setHeader("X-Match-Track-Id", trackId);
    res?.setHeader("X-Cached-In-DB", String(cachedInDb));
    // Share successes even when this request saved the track, so a stampede
    // of the same title doesn't each pay a live lookup. X-Cached-In-DB may be
    // false on the copy the CDN keeps for a minute.
    setCdnCache(res, lyricsCachePolicy(result, CDN_POLICIES.search), [trackId]);
    return sendLyricsResponse(result, res);
  }
}
