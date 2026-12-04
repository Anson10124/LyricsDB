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
// User agents are reduced to a short list of families (normalizeUserAgent), so
// this only guards against a future change to that list
const MAX_PENDING_KEYS = 200;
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

// Checked in order: Edge and Opera also say "Chrome", Chrome also says "Safari"
const USER_AGENT_FAMILIES: Array<[RegExp, string]> = [
  [/bot\b|crawler|spider|slurp|facebookexternalhit/i, "Bot"],
  [/\bEdgA?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|Chromium|CriOS)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
  [/^curl\//i, "curl"],
  [/^Wget\//i, "Wget"],
  [/python-requests|python-httpx|aiohttp|python-urllib/i, "Python"],
  [/^node-fetch|^undici|^axios|^node\b/i, "Node.js"],
  [/Go-http-client/i, "Go"],
  [/okhttp/i, "OkHttp"],
  [/PostmanRuntime/i, "Postman"],
  [/insomnia/i, "Insomnia"],
  [/^Mozilla\//, "Other browser"],
];

/**
 * The kind of client a user agent names (a browser family, a tool or "Bot"),
 * never the raw string. Anyone can send any user agent, so storing them whole
 * would let one script add a row for every request.
 */
export function normalizeUserAgent(headers: RequestHeaders): string {
  const raw = firstHeader(headers["user-agent"]);
  if (!raw) return "";
  for (const [pattern, family] of USER_AGENT_FAMILIES) {
    if (pattern.test(raw)) return family.slice(0, REQUEST_USER_AGENT_MAX_LENGTH);
  }
  return OVERFLOW_USER_AGENT;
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
