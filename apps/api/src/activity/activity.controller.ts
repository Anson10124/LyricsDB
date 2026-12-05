import { Controller, Get, MessageEvent, Sse } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Observable } from "rxjs";
import { ActivityService } from "./activity.service";
import { ClientIp, rateLimitKey } from "../common/decorators/client-ip.decorator";
import { CDN_POLICIES, CdnCache } from "../common/cdn-cache/cdn-cache.service";

@ApiTags("Activity")
@Controller(["api/activity", "activity"])
export class ActivityController {
  constructor(private readonly activityService: ActivityService) {}

  @ApiOperation({
    summary: "Stream real-time database additions via SSE",
    description:
      "Server-Sent Events endpoint streaming live events whenever tracks are added to the database. Emits total tracks count upon initialization followed by live added tracks and keep-alive heartbeats.",
  })
  @ApiResponse({
    status: 200,
    description:
      "Server-Sent Events stream emitting 'init', 'added', and 'heartbeat' payloads",
    content: {
      "text/event-stream": {
        schema: {
          type: "object",
          properties: {
            type: {
              type: "string",
              enum: ["init", "added", "heartbeat"],
              example: "added",
            },
            id: {
              type: "string",
              example: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            },
            totalTracks: {
              type: "integer",
              description: "Total number of tracks in database (sent on 'init')",
              example: 42,
            },
            track: {
              type: "object",
              properties: {
                id: {
                  type: "string",
                  example: "6fd7cc30-22d2-4789-9c9e-3029337fd522",
                },
                title: {
                  type: "string",
                  example: "Please Please Please",
                },
                artist: {
                  type: "string",
                  example: "Sabrina Carpenter",
                },
                artworkUrl: {
                  type: "string",
                  example: "https://is1-ssl.mzstatic.com/.../600x600bb.jpg",
                },
              },
            },
            timestamp: { type: "integer", example: 1787262680794 },
          },
        },
      },
    },
  })
  @Sse("stream")
  streamActivity(@ClientIp() clientIp: string): Observable<MessageEvent> {
    return this.activityService.openActivityStream(rateLimitKey(clientIp));
  }

  @ApiOperation({
    summary: "Get total number of tracks in the database",
  })
  @ApiOkResponse({
    description: "Total track count",
  })
  @CdnCache(CDN_POLICIES.count)
  @Get("count")
  async getCount(): Promise<{ totalTracks: number }> {
    const totalTracks = await this.activityService.getTotalTracks();
    return { totalTracks };
  }
}
