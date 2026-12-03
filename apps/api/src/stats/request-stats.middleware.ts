import { Injectable, NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { RequestStatsService } from "./request-stats.service";

// Health checks, the API docs and preflights aren't anyone using the API
const IGNORED_PATH = /^\/(?:api\/?)?(?:health|docs|favicon\.ico)(?:[/?-]|$)/;

export function isCountedRequest(method: string, path: string): boolean {
  if (method === "OPTIONS" || method === "HEAD") return false;
  return !IGNORED_PATH.test(path);
}

@Injectable()
export class RequestStatsMiddleware implements NestMiddleware {
  constructor(private readonly requestStats: RequestStatsService) {}

  use(req: Request, res: Response, next: NextFunction) {
    if (isCountedRequest(req.method, req.originalUrl)) {
      // Counted once answered, so unknown paths (scanners) can be left out.
      // "close" rather than "finish": a stream the client stops early (a song
      // change mid-lookup, leaving the page) never finishes, but always closes.
      res.once("close", () => {
        if (res.statusCode !== 404) this.requestStats.record(req.headers);
      });
    }
    next();
  }
}
