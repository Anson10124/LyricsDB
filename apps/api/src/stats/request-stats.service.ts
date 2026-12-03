import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
} from "@nestjs/common";
import {
  DatabaseClient,
  REQUEST_USER_AGENT_MAX_LENGTH,
  requestStats,
  sql,
} from "@repo/database";
import type { RequestClient } from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";

// Counts are kept in memory and written in one statement this often
const FLUSH_INTERVAL_MS = 15_000;
// Anyone can send any user agent, so past this many in one window the rest
// are counted under a shared placeholder instead
const MAX_PENDING_KEYS = 2_000;
const OVERFLOW_USER_AGENT = "(other)";

// Sent by LyricsDB's own clients: "web", or "extension/<version>"
export const CLIENT_HEADER = "x-lyricsdb-client";

type HeaderValue = string | string[] | undefined;

export interface RequestHeaders {
  [CLIENT_HEADER]?: HeaderValue;
  "sec-fetch-site"?: HeaderValue;
  "user-agent"?: HeaderValue;
}

interface PendingCount {
  client: RequestClient;
  userAgent: string;
  count: number;
  lastSeenAt: Date;
}

function firstHeader(value: HeaderValue): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

/**
 * Sorts a request into the client that sent it. The explicit header wins:
 * the extension's player runs on the LyricsDB site itself, so its requests
 * also look same-origin. Without the header, a browser request from the
 * LyricsDB site (proxied to the API) is the web app, and the rest is the API.
 */
export function classifyRequest(headers: RequestHeaders): RequestClient {
  const tag = firstHeader(headers[CLIENT_HEADER]).toLowerCase();
  if (tag === "extension" || tag.startsWith("extension/")) return "extension";
  if (tag === "web" || tag.startsWith("web/")) return "web";
  if (firstHeader(headers["sec-fetch-site"]).toLowerCase() === "same-origin") {
    return "web";
  }
  return "api";
}

export function normalizeUserAgent(headers: RequestHeaders): string {
  return firstHeader(headers["user-agent"]).slice(0, REQUEST_USER_AGENT_MAX_LENGTH);
}

@Injectable()
export class RequestStatsService implements OnModuleDestroy {
  private readonly logger = new Logger(RequestStatsService.name);
  private pending = new Map<string, PendingCount>();
  private flushing: Promise<void> | null = null;
  private readonly timer: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {
    this.timer = setInterval(() => void this.flush(), FLUSH_INTERVAL_MS);
    // Never keeps the process alive on its own
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.flush();
  }

  public record(headers: RequestHeaders, now = new Date()): void {
    const client = classifyRequest(headers);
    let userAgent = normalizeUserAgent(headers);
    let key = `${client}\n${userAgent}`;
    if (!this.pending.has(key) && this.pending.size >= MAX_PENDING_KEYS) {
      userAgent = OVERFLOW_USER_AGENT;
      key = `${client}\n${userAgent}`;
    }

    const entry = this.pending.get(key);
    if (entry) {
      entry.count++;
      entry.lastSeenAt = now;
    } else {
      this.pending.set(key, { client, userAgent, count: 1, lastSeenAt: now });
    }
  }

  // Counts recorded but not written yet, by client
  public pendingByClient(): Record<RequestClient, number> {
    const totals: Record<RequestClient, number> = { web: 0, api: 0, extension: 0 };
    for (const entry of this.pending.values()) totals[entry.client] += entry.count;
    return totals;
  }

  public async flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (this.pending.size === 0) return;

    const batch = [...this.pending.values()];
    this.pending = new Map();
    this.flushing = this.write(batch)
      .catch((err: unknown) => {
        // Put the counts back so the next flush tries them again
        for (const entry of batch) {
          const key = `${entry.client}\n${entry.userAgent}`;
          const current = this.pending.get(key);
          if (current) {
            current.count += entry.count;
          } else {
            this.pending.set(key, entry);
          }
        }
        this.logger.warn(
          `Could not save request counts: ${err instanceof Error ? err.message : String(err)}`,
        );
      })
      .finally(() => {
        this.flushing = null;
      });
    return this.flushing;
  }

  private async write(batch: PendingCount[]): Promise<void> {
    await this.db
      .insert(requestStats)
      .values(
        batch.map((entry) => ({
          client: entry.client,
          userAgent: entry.userAgent,
          count: entry.count,
          firstSeenAt: entry.lastSeenAt,
          lastSeenAt: entry.lastSeenAt,
        })),
      )
      .onConflictDoUpdate({
        target: [requestStats.client, requestStats.userAgent],
        set: {
          count: sql`${requestStats.count} + excluded.count`,
          lastSeenAt: sql`excluded.last_seen_at`,
        },
      });
  }
}
