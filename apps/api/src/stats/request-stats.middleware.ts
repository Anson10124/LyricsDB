import { Injectable, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { RequestStatsService } from "./request-stats.service";

// Health checks, the API docs and preflights aren't anyone using the API
const IGNORED_PATH = /^\/(?:api\/?)?(?:health|docs|favicon\.ico)(?:[/?-]|$)/;

export function isCountedRequest(method: string, path: string): boolean {
  if (method === "OPTIONS" || method === "HEAD") return false;
  return !IGNORED_PATH.test(path);
}

// Only answered requests: unknown paths (scanners), rejected input and
// rate-limited floods would otherwise inflate the counts
export function isCountedStatus(status: number): boolean {
  return status < 400;
}

@Injectable()
export class RequestStatsMiddleware implements NestMiddleware {
  constructor(private readonly requestStats: RequestStatsService) {}

  use(req: Request, res: Response, next: NextFunction) {
    if (isCountedRequest(req.method, req.originalUrl)) {
      // Counted once answered, so failed requests can be left out.
      // "close" rather than "finish": a stream the client stops early (a song
      // change mid-lookup, leaving the page) never finishes, but always closes.
      res.once("close", () => {
        if (isCountedStatus(res.statusCode)) this.requestStats.record(req.headers);
      });
    }
    next();
  }
}
