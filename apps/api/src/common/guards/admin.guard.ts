import { createHash, timingSafeEqual } from "node:crypto";
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";

// Tokens shorter than this are refused, so a weak value can't be set by accident
export const ADMIN_TOKEN_MIN_LENGTH = 32;

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

// The configured token, or null when admin actions are disabled
export function configuredAdminToken(): string | null {
  const token = process.env.ADMIN_TOKEN?.trim() ?? "";
  return token.length >= ADMIN_TOKEN_MIN_LENGTH ? token : null;
}

// Whether `header` carries the admin token as "Bearer <token>". Compared as
// fixed-length digests so the check takes the same time for every guess.
export function isAdminAuthorization(
  header: string | undefined,
  token: string | null = configuredAdminToken(),
): boolean {
  if (!token || typeof header !== "string") return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match?.[1]) return false;
  return timingSafeEqual(digest(match[1].trim()), digest(token));
}

/**
 * Lets a request through only when it carries the admin token in
 * `Authorization: Bearer <ADMIN_TOKEN>`. Without ADMIN_TOKEN (at least 32
 * characters) every admin action is refused.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  private readonly logger = new Logger(AdminGuard.name);
  private warned = false;

  canActivate(context: ExecutionContext): boolean {
    const token = configuredAdminToken();
    if (!token) {
      if (!this.warned) {
        this.warned = true;
        this.logger.warn(
          `ADMIN_TOKEN is not set (or shorter than ${ADMIN_TOKEN_MIN_LENGTH} characters); admin actions are refused.`,
        );
      }
      throw new ForbiddenException("Admin actions are disabled on this server.");
    }
    const req = context.switchToHttp().getRequest<Request>();
    if (!isAdminAuthorization(req.headers.authorization, token)) {
      throw new UnauthorizedException("A valid admin token is required.");
    }
    return true;
  }
}
