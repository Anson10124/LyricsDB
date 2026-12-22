import { currentAbortSignal } from "./abort-context.js";
import { globalProviderLimiter } from "./provider-limiter.js";
import { assertSafeResolvedUrl, assertSafeUrl } from "./ssrf-guard.js";


export interface HttpOptions {
  headers?: Record<string, string>;
  timeout?: number;
  retries?: number;
  payload?: unknown;
  provider?: string;
  priority?: number;
  bypassLimiter?: boolean;
}

export class HttpError extends Error {
  constructor(
    message: string,
    public status: number,
    public statusText: string,
    public url: string,
    public retryAfter?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const DEFAULT_TIMEOUT = 10000;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * fetch() that follows redirects itself, so every hop (not only the first URL)
 * is checked against the SSRF guard, including where its host name resolves.
 */
export async function safeFetch(
  url: string,
  init: RequestInit = {},
  maxRedirects = MAX_REDIRECTS,
): Promise<Response> {
  let currentUrl = url;
  let currentInit: RequestInit = { ...init, redirect: "manual" };
  for (let hop = 0; ; hop++) {
    await assertSafeResolvedUrl(currentUrl, undefined, init.signal ?? undefined);
    // The lookup took a moment: don't start a request the caller already gave up on
    init.signal?.throwIfAborted();
    const response = await fetch(currentUrl, currentInit);
    const location = response.headers.get("location");
    if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
    if (hop >= maxRedirects) {
      throw new HttpError(
        `Too many redirects from ${url}`,
        response.status,
        response.statusText,
        url,
      );
    }
    // Discard the redirect's own body so the connection can be reused
    await response.body?.cancel().catch(() => {});
    currentUrl = new URL(location, currentUrl).toString();
    const method = (currentInit.method ?? "GET").toUpperCase();
    if (
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) && method === "POST")
    ) {
      currentInit = { ...currentInit, method: "GET", body: undefined };
    }
  }
}
const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

// Only transient failures are worth retrying: network errors, timeouts, 408 and 5xx.
// A 4xx answer (404 for a missing track, 401, 429, ...) will not change on retry.
function isRetryableError(error: unknown): boolean {
  // A blocked address stays blocked
  if (error instanceof Error && error.name === "SsrfError") return false;
  if (error instanceof HttpError) {
    return error.status === 408 || error.status >= 500;
  }
  return true;
}

export function detectProviderFromUrl(url: string): string | undefined {
  const lower = url.toLowerCase();
  if (lower.includes("spotify.com") || lower.includes("spoti.fi") || lower.includes("spotify.link")) {
    return "spotify";
  }
  if (lower.includes("deezer.com")) {
    return "deezer";
  }
  if (lower.includes("apple.com") || lower.includes("itunes.apple.com")) {
    return "appleMusic";
  }
  if (lower.includes("163.com") || lower.includes("163cn.tv")) {
    return "netease";
  }
  if (lower.includes("qq.com") || lower.includes("qqmusic")) {
    return "qqMusic";
  }
  if (lower.includes("shazam.com")) {
    return "shazam";
  }
  if (lower.includes("musixmatch.com")) {
    return "musixmatch";
  }
  if (lower.includes("lrclib.net")) {
    return "lrclib";
  }
  if (
    lower.includes("amll-ttml-db") ||
    lower.includes("amlldb.bikonoo.com") ||
    lower.includes("amll.mirror.dimeta.top")
  ) {
    return "amlldb";
  }
  return undefined;
}

export class HttpClient {
  static async get<T>(url: string, options?: HttpOptions): Promise<T> {
    return HttpClient.request<T>("GET", url, options);
  }

  static async post<T>(
    url: string,
    payload: unknown,
    options: HttpOptions = {},
  ): Promise<T> {
    return HttpClient.request<T>("POST", url, { ...options, payload });
  }

  // Where a link leads, or the link itself when it can't be followed in time
  static async resolveRedirect(
    url: string,
    maxRedirects = 5,
    timeout = DEFAULT_TIMEOUT,
  ): Promise<string> {
    const callerSignal = currentAbortSignal();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);
    const signal = callerSignal
      ? AbortSignal.any([controller.signal, callerSignal])
      : controller.signal;
    try {
      let currentUrl = url;
      for (let i = 0; i < maxRedirects; i++) {
        await assertSafeResolvedUrl(currentUrl, undefined, signal);
        const response = await fetch(currentUrl, {
          method: "HEAD",
          signal,
          redirect: "manual",
          headers: { "User-Agent": DEFAULT_USER_AGENT },
        });

        const location = response.headers.get("location");
        if (location && [301, 302, 303, 307, 308].includes(response.status)) {
          const nextUrl = new URL(location, currentUrl).toString();
          assertSafeUrl(nextUrl);
          currentUrl = nextUrl;
        } else {
          break;
        }
      }
      return currentUrl;
    } catch {
      return url;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private static async request<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    options?: HttpOptions,
  ): Promise<T> {
    assertSafeUrl(url);
    const provider = options?.provider || detectProviderFromUrl(url);

    if (provider && !options?.bypassLimiter) {
      return globalProviderLimiter.schedule<T>(
        provider,
        () => HttpClient.executeRawRequest<T>(method, url, options),
        options?.priority ?? 0,
      );
    }

    return HttpClient.executeRawRequest<T>(method, url, options);
  }

  // 429s surface as HttpError (status + retryAfter); the provider limiter's
  // recordFailure turns them into a cooldown.
  private static async executeRawRequest<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    options?: HttpOptions,
  ): Promise<T> {
    assertSafeUrl(url);
    const timeout = options?.timeout ?? DEFAULT_TIMEOUT;
    const retries = options?.retries ?? 2;
    const callerSignal = currentAbortSignal();

    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      callerSignal?.throwIfAborted();
      const controller = new AbortController();
      let timeoutId = setTimeout(() => controller.abort(), timeout);
      const signal = callerSignal
        ? AbortSignal.any([controller.signal, callerSignal])
        : controller.signal;

      try {
        const headers: Record<string, string> = {
          "User-Agent": DEFAULT_USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          ...options?.headers,
        };

        let body: string | URLSearchParams | undefined;
        if (options?.payload !== undefined && options?.payload !== null) {
          if (
            options.payload instanceof URLSearchParams ||
            typeof options.payload === "string"
          ) {
            body = options.payload;
          } else {
            headers["Content-Type"] =
              headers["Content-Type"] || "application/json";
            body = JSON.stringify(options.payload);
          }
        }

        const response = await safeFetch(url, {
          method,
          headers,
          body: method !== "GET" ? body : undefined,
          signal,
        });

        clearTimeout(timeoutId);

        if (!response.ok) {
          const retryAfter = response.headers.get("retry-after") ?? undefined;
          const httpError = new HttpError(
            `HTTP ${response.status}: ${response.statusText}`,
            response.status,
            response.statusText,
            url,
            retryAfter,
          );

          throw httpError;
        }

        // As long again for the answer itself: a server can also stall halfway
        timeoutId = setTimeout(() => controller.abort(), timeout);
        const text = await response.text();
        clearTimeout(timeoutId);
        const trimmed = text.trim();
        const contentType = response.headers.get("content-type") ?? "";
        if (
          contentType.includes("application/json") ||
          contentType.includes("text/javascript") ||
          contentType.includes("application/javascript") ||
          (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
          (trimmed.startsWith("[") && trimmed.endsWith("]"))
        ) {
          try {
            return JSON.parse(trimmed) as T;
          } catch {
            return text as unknown as T;
          }
        }

        return text as unknown as T;
      } catch (error) {
        clearTimeout(timeoutId);
        lastError = error;

        // The caller gave up (deadline or disconnect): stop, don't retry
        if (callerSignal?.aborted) {
          throw callerSignal.reason;
        }

        // 429s are left to the limiter's cooldown; other 4xx answers are final
        if (!isRetryableError(error)) {
          throw error;
        }

        const isLastAttempt = attempt === retries;
        if (!isLastAttempt) {
          const delay = (attempt + 1) * 1000;
          await new Promise((res) => setTimeout(res, delay));
          continue;
        }
      }
    }

    throw lastError;
  }
}
