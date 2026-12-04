import { Injectable } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request } from "express";
import { extractClientIp, rateLimitKey } from "../decorators/client-ip.decorator";

@Injectable()
export class CustomThrottlerGuard extends ThrottlerGuard {
  /**
   * The client IP (see extractClientIp), with IPv6 addresses grouped by /64.
   */
  protected async getTracker(req: Request): Promise<string> {
    return rateLimitKey(extractClientIp(req));
  }
}

