import { HttpException, Logger, type MessageEvent } from "@nestjs/common";
import type { Response } from "express";
import { Observable } from "rxjs";
import type { FormattedLyricsResult, ProgressLogEvent } from "@repo/types";
import type { TrackStreamQueryDto } from "./dto/track-query.dto";
import type { LyricsQueryService } from "./lyrics-query.service";
import { publicErrorMessage } from "../common/filters/public-error";

const logger = new Logger("LyricsStream");

// Runs a lyrics lookup as an SSE stream of its progress events
export function lyricsEventStream(
  lyrics: Pick<LyricsQueryService, "streamLyrics">,
  query: TrackStreamQueryDto,
  clientIp = "127.0.0.1",
): Observable<MessageEvent> {
  const shouldForceRefresh = Boolean(query.forceRefresh);

  return new Observable<MessageEvent>((subscriber) => {
    // Nest unsubscribes when the client disconnects; abort the upstream work then
    const disconnect = new AbortController();

    // Execute background resolution while streaming progress events
    lyrics
      .streamLyrics(
        {
          platform: query.platform,
          id: query.id,
          url: query.url,
          format: query.format || "json",
          forceRefresh: shouldForceRefresh,
        },
        (event: ProgressLogEvent) => {
          subscriber.next({
            data: event,
          });
        },
        clientIp,
        disconnect.signal,
      )
      .catch((err) => {
        if (!(err instanceof HttpException)) {
          logger.error(
            `Lyrics stream failed: ${err instanceof Error ? err.message : String(err)}`,
            err instanceof Error ? err.stack : undefined,
          );
        }
        const message = publicErrorMessage(err);
        subscriber.next({
          data: {
            stage: "error",
            data: { error: message },
            timestamp: Date.now(),
          },
        });
      })
      .finally(() => {
        // Complete the SSE stream once done
        subscriber.complete();
      });

    return () => disconnect.abort();
  });
}

// Sends formatted lyrics with the content type of their format
export function sendLyricsResponse(result: FormattedLyricsResult, res?: Response) {
  if (res) {
    res.setHeader("Content-Type", result.contentType);
    if (result.timingReliable === false) {
      res.setHeader("X-Lyrics-Timing-Reliable", "false");
    }
    return res.send(result.content);
  }
  return result.content;
}
