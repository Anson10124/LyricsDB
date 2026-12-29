import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  type NestInterceptor,
  OnModuleInit,
  Optional,
  UseInterceptors,
} from "@nestjs/common";
import type { Response } from "express";
import { type Observable, tap } from "rxjs";

// How long a CDN (Cloudflare in production) may keep a public GET response.
// Only responses that set Cache-Control are cached there at all. A lyrics 404
// is kept briefly; 429 and 5xx never set it, so those are never shared.
export interface CdnCachePolicy {
  // Seconds a shared cache may serve it (s-maxage)
  sMaxAge: number;
  // Seconds a browser may keep it without asking again. 0 (the default) makes
  // browsers revalidate every time, so a reload after an edit shows it.
  // Lyrics set a longer browser TTL (see lyricsWord / lyricsLine).
  maxAge?: number;
  // Seconds a shared cache may keep serving a stale copy while it refetches
  staleWhileRevalidate?: number;
}

// Every API response carries this tag, so one purge clears them all (done at
// startup, as a deploy can change a response's shape)
export const API_CACHE_TAG = "lyricsdb-api";

// Track responses are tagged with the track's ID, so changing a track purges
// every cached URL that shows it (/tracks/:id, its lyrics in each format, and
// lookups by platform ID or URL that resolved to it)
export function trackCacheTag(trackId: string): string {
  return `lyricsdb-track-${trackId.toLowerCase()}`;
}

export function cacheControlValue(policy: CdnCachePolicy): string {
  const parts = [
    "public",
    `max-age=${policy.maxAge ?? 0}`,
    `s-maxage=${policy.sMaxAge}`,
  ];
  if (policy.staleWhileRevalidate) {
    parts.push(`stale-while-revalidate=${policy.staleWhileRevalidate}`);
  }
  return parts.join(", ");
}

// Sets Cache-Control and Cache-Tag on a response that is about to be sent.
// Call it only once the response is known to be a success.
export function setCdnCache(
  res: Pick<Response, "setHeader"> | undefined,
  policy: CdnCachePolicy,
  trackIds: Array<string | null | undefined> = [],
): void {
  if (!res) return;
  res.setHeader("Cache-Control", cacheControlValue(policy));
  const tags = [
    API_CACHE_TAG,
    ...trackIds.filter((id): id is string => Boolean(id)).map(trackCacheTag),
  ];
  res.setHeader("Cache-Tag", [...new Set(tags)].join(","));
}

// The same as a decorator, for routes whose responses don't show one track.
// The headers are set once the handler has succeeded: Nest's @Header() would
// also put them on errors, letting a CDN keep a 500.
export function CdnCache(policy: CdnCachePolicy): MethodDecorator {
  const interceptor: NestInterceptor = {
    intercept(
      context: ExecutionContext,
      next: CallHandler,
    ): Observable<unknown> {
      return next.handle().pipe(
        tap(() => {
          setCdnCache(context.switchToHttp().getResponse<Response>(), policy);
        }),
      );
    },
  };
  return applyDecorators(UseInterceptors(interceptor));
}

// Policies by kind of data. Track data is purged when it changes, if purging
// is set up; without it, it is only kept a minute, as before.
export const CDN_POLICIES = {
  // A track, or a lookup that resolved to one, when changes purge it
  trackPurged: { sMaxAge: 3600, staleWhileRevalidate: 60 },
  // The same without purging: an edit shows within about two minutes
  trackUnpurged: { sMaxAge: 60, staleWhileRevalidate: 60 },
  // Word-synced lyrics: Cloudflare 30 days, browsers 1 day
  lyricsWord: { sMaxAge: 30 * 24 * 60 * 60, maxAge: 24 * 60 * 60 },
  // Line-synced or plain lyrics: Cloudflare 1 day, browsers 1 hour
  lyricsLine: { sMaxAge: 24 * 60 * 60, maxAge: 60 * 60 },
  // Fuzzy lookup that hit a track already in the library
  lyricsFuzzyStored: { sMaxAge: 7 * 24 * 60 * 60, maxAge: 60 * 60 },
  // Fuzzy lookup that fetched and saved the track on this request
  lyricsFuzzyNew: { sMaxAge: 24 * 60 * 60, maxAge: 60 * 60 },
  // Lyrics 404: Cloudflare 10 minutes, browsers 2 minutes
  lyricsNotFound: { sMaxAge: 10 * 60, maxAge: 2 * 60 },
  // Keyword search: new tracks should turn up quickly
  search: { sMaxAge: 60, staleWhileRevalidate: 60 },
  // Previous / next track by date added: only moves when tracks are added
  neighbors: { sMaxAge: 300, staleWhileRevalidate: 300 },
  // Cross-platform link resolution: upstream catalogs change slowly, but a
  // provider that was cooling down may have been left out
  resolve: { sMaxAge: 600, staleWhileRevalidate: 600 },
  // The fixed sample resolution
  resolveSample: { sMaxAge: 86400, staleWhileRevalidate: 3600 },
  // Total track count shown live on the home page
  count: { sMaxAge: 30, staleWhileRevalidate: 30 },
  // Library statistics: the service already shares one result a minute
  stats: { sMaxAge: 60, maxAge: 60 },
  // Turnstile site key: only changes with the server's configuration
  config: { sMaxAge: 300, maxAge: 300 },
} satisfies Record<string, CdnCachePolicy>;

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
// Cloudflare's Free plan allows 5 tag purges a minute (bucket of 25) for the
// whole account. This server keeps to 4 a minute with a burst of 10, leaving
// room for purges made by hand or by other zones.
const PURGE_BUCKET_SIZE = 10;
const PURGE_REFILL_MS = 15_000;
// Changes that land together (an edit, then its revision) share one purge
const PURGE_DEBOUNCE_MS = 1_000;
// Tags per purge request (Cloudflare's limit)
const PURGE_MAX_TAGS = 100;
const PURGE_RETRY_MS = 30_000;
const PURGE_TIMEOUT_MS = 10_000;
// Beyond this many waiting tags the oldest are dropped; they expire by TTL
const PURGE_MAX_PENDING = 10_000;

type FetchLike = (
  input: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

// Overrides for tests; the server reads the environment
export const CDN_CACHE_OPTIONS = "CDN_CACHE_OPTIONS";
export interface CdnCacheOptions {
  zoneId?: string;
  token?: string;
  fetch?: FetchLike;
}

// Purges Cloudflare's cache by tag when a track changes. Off unless both
// CLOUDFLARE_ZONE_ID and CLOUDFLARE_PURGE_TOKEN (an API token with the zone's
// Cache Purge permission) are set; without them, track responses use the
// short TTL instead.
@Injectable()
export class CdnCacheService implements OnModuleInit {
  private readonly logger = new Logger(CdnCacheService.name);
  private readonly zoneId: string | null;
  private readonly token: string | null;
  private readonly fetchImpl: FetchLike;
  private readonly pending = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;
  private tokens = PURGE_BUCKET_SIZE;
  private lastRefill = Date.now();

  constructor(
    @Optional() @Inject(CDN_CACHE_OPTIONS) options?: CdnCacheOptions,
  ) {
    this.zoneId =
      (options?.zoneId ?? process.env.CLOUDFLARE_ZONE_ID)?.trim() || null;
    this.token =
      (options?.token ?? process.env.CLOUDFLARE_PURGE_TOKEN)?.trim() || null;
    this.fetchImpl = options?.fetch ?? (fetch as unknown as FetchLike);
  }

  get purgeEnabled(): boolean {
    return Boolean(this.zoneId && this.token);
  }

  onModuleInit(): void {
    if (!this.purgeEnabled) return;
    this.logger.log("Cloudflare cache purging is on");
    // A new version may answer differently; drop what the old one cached
    this.queue([API_CACHE_TAG]);
  }

  // The policy for responses that show a track
  trackPolicy(): CdnCachePolicy {
    return this.purgeEnabled
      ? CDN_POLICIES.trackPurged
      : CDN_POLICIES.trackUnpurged;
  }

  // Drops every cached response that shows these tracks
  purgeTracks(...trackIds: Array<string | null | undefined>): void {
    this.queue(
      trackIds.filter((id): id is string => Boolean(id)).map(trackCacheTag),
    );
  }

  // How many tags are waiting (for tests)
  get pendingCount(): number {
    return this.pending.size;
  }

  private queue(tags: string[]): void {
    if (!this.purgeEnabled || tags.length === 0) return;
    for (const tag of tags) {
      // Re-adding moves nothing; a Set keeps the first position
      this.pending.add(tag);
    }
    while (this.pending.size > PURGE_MAX_PENDING) {
      const oldest = this.pending.values().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
    this.schedule(PURGE_DEBOUNCE_MS);
  }

  private schedule(delayMs: number): void {
    if (this.timer || this.flushing) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.flush();
      },
      Math.max(0, delayMs),
    );
    this.timer.unref?.();
  }

  private refill(now: number): void {
    const earned = Math.floor((now - this.lastRefill) / PURGE_REFILL_MS);
    if (earned <= 0) return;
    this.tokens = Math.min(PURGE_BUCKET_SIZE, this.tokens + earned);
    this.lastRefill =
      this.tokens === PURGE_BUCKET_SIZE
        ? now
        : this.lastRefill + earned * PURGE_REFILL_MS;
  }

  // Sends one purge request for up to 100 waiting tags. Public for tests.
  async flush(): Promise<void> {
    if (this.flushing || this.pending.size === 0) return;
    const now = Date.now();
    this.refill(now);
    if (this.tokens < 1) {
      this.schedule(this.lastRefill + PURGE_REFILL_MS - now);
      return;
    }
    this.tokens -= 1;

    const tags = [...this.pending].slice(0, PURGE_MAX_TAGS);
    for (const tag of tags) this.pending.delete(tag);

    this.flushing = true;
    let retryDelay = 0;
    try {
      const res = await this.fetchImpl(
        `${CLOUDFLARE_API}/zones/${this.zoneId}/purge_cache`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ tags }),
          signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
        },
      );
      if (!res.ok) {
        const body = (await res.text().catch(() => "")).slice(0, 300);
        if (res.status === 429 || res.status >= 500) {
          // Cloudflare is busy or limiting us: try again later
          if (res.status === 429) {
            this.tokens = 0;
            this.lastRefill = Date.now();
          }
          this.requeue(tags);
          retryDelay = PURGE_RETRY_MS;
          this.logger.warn(
            `Cache purge deferred (HTTP ${res.status}): ${body}`,
          );
        } else {
          // A bad token or zone won't fix itself; the TTL still applies
          this.logger.error(`Cache purge failed (HTTP ${res.status}): ${body}`);
        }
      }
    } catch (err) {
      this.requeue(tags);
      retryDelay = PURGE_RETRY_MS;
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Cache purge failed, will retry: ${message}`);
    } finally {
      this.flushing = false;
    }
    if (this.pending.size > 0) this.schedule(retryDelay);
  }

  private requeue(tags: string[]): void {
    // Put them back in front, keeping anything queued meanwhile
    const later = [...this.pending];
    this.pending.clear();
    for (const tag of [...tags, ...later]) this.pending.add(tag);
    while (this.pending.size > PURGE_MAX_PENDING) {
      const oldest = this.pending.values().next().value;
      if (oldest === undefined) break;
      this.pending.delete(oldest);
    }
  }
}
