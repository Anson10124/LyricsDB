import { Controller, Get, MessageEvent, Sse } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from "@nestjs/swagger";
import { Observable } from "rxjs";
import { LibraryStatsResponseDto } from "./dto/stats-response.dto";
import { StatsService } from "./stats.service";
import { CDN_POLICIES, CdnCache } from "../common/cdn-cache/cdn-cache.service";
import { ClientIp, rateLimitKey } from "../common/decorators/client-ip.decorator";

@ApiTags("Stats")
@Controller(["api/stats", "stats"])
export class StatsController {
  constructor(private readonly statsService: StatsService) {}

  @ApiOperation({
    summary: "Get cached library statistics",
    description:
      "Returns aggregate counts over the cached track library: lyrics sync types (word, line, plain, none), per-provider breakdown, translation and romaji coverage, platform ID coverage, tracks added per day over the last 30 days, the 12 most recently added tracks, and lyrics, translation and pronunciation languages. Results are cached for up to 60 seconds (the language counts for up to 10 minutes).",
  })
  @ApiOkResponse({
    type: LibraryStatsResponseDto,
    description: "Aggregate library statistics",
  })
  // The service already shares one result per minute; this lets a CDN do the same
  @CdnCache(CDN_POLICIES.stats)
  @Get()
  getStats(): Promise<LibraryStatsResponseDto> {
    return this.statsService.getStats();
  }

  @ApiOperation({
    summary: "Stream live library statistics via SSE",
    description:
      "Server-Sent Events endpoint that keeps the library statistics up to date. Sends a 'stats' snapshot (the same object as GET /api/stats) as soon as it opens, then an 'added' event the moment a track is saved and a fresh 'stats' snapshot shortly after (at most one every 5 seconds while tracks keep arriving), plus a 'heartbeat' every 25 seconds. One IP address can hold at most 4 live streams (this one and the activity stream together).",
  })
  @ApiResponse({
    status: 200,
    description:
      "Server-Sent Events stream emitting 'stats', 'added', and 'heartbeat' payloads",
    content: {
      "text/event-stream": {
        schema: {
          type: "object",
          properties: {
            type: {
              type: "string",
              enum: ["stats", "added", "heartbeat"],
              example: "stats",
            },
            stats: {
              description: "The full library statistics (sent on 'stats')",
              allOf: [{ $ref: getSchemaPath(LibraryStatsResponseDto) }],
            },
            id: {
              type: "string",
              description: "Event ID (sent on 'added')",
              example: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            },
            track: {
              type: "object",
              description: "The track just added (sent on 'added')",
              properties: {
                id: {
                  type: "string",
                  example: "6fd7cc30-22d2-4789-9c9e-3029337fd522",
                },
                title: { type: "string", example: "Please Please Please" },
                artist: { type: "string", example: "Sabrina Carpenter" },
                artworkUrl: {
                  type: "string",
                  example: "https://is1-ssl.mzstatic.com/.../600x600bb.jpg",
                },
              },
            },
            timestamp: {
              type: "integer",
              description: "UNIX milliseconds (sent on 'added' and 'heartbeat')",
              example: 1787262680794,
            },
          },
        },
      },
    },
  })
  @ApiResponse({
    status: 429,
    description: "This IP address already holds too many live streams",
  })
  @Sse("stream")
  streamStats(@ClientIp() clientIp: string): Observable<MessageEvent> {
    return this.statsService.openStatsStream(rateLimitKey(clientIp));
  }
}
