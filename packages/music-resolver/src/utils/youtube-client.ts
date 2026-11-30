import type { Innertube, YTNodes } from "youtubei.js";
import type {
  MatchCandidate,
  PlatformIdKind,
  ResolveOptions,
} from "../types.js";
import {
  currentAbortSignal,
  runWithAbortSignal,
  runWithoutAbortSignal,
} from "./abort-context.js";
import { HttpError } from "./http.js";
import { buildPlatformUrl } from "./platforms.js";
import { globalProviderLimiter } from "./provider-limiter.js";
import { assertSafeUrl } from "./ssrf-guard.js";

const PROVIDER = "youtube";
const DEFAULT_TIMEOUT = 10_000;
const DEFAULT_RETRIES = 1;

export interface YouTubeVideo {
  id: string;
  // "ugc" is anything YouTube doesn't class as a song or an official music video
  kind: PlatformIdKind | "ugc";
  title: string;
  artists: string[];
  album?: string;
  durationMs?: number;
  image?: string;
}

// YouTube.js makes its own requests, so this stands in for HttpClient: the same
// cancellation and SSRF check, and errors the provider limiter understands.
// globalThis.fetch is read per request so tests can replace it.
async function youtubeFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  assertSafeUrl(url);

  const signals = [
    init?.signal ?? (input instanceof Request ? input.signal : undefined),
    currentAbortSignal() ?? AbortSignal.timeout(DEFAULT_TIMEOUT),
  ].filter((signal): signal is AbortSignal => Boolean(signal));

  const response = await globalThis.fetch(input, {
    ...init,
    signal: AbortSignal.any(signals),
  });
  if (!response.ok) {
    // A 403 is YouTube refusing this server, not an answer about the video. Worded
    // so the limiter cools down, as it counts other 4xx as healthy.
    const blocked = response.status === 403 ? " (bot detected)" : "";
    throw new HttpError(
      `HTTP ${response.status}: ${response.statusText}${blocked}`,
      response.status,
      response.statusText,
      url,
      response.headers.get("retry-after") ?? undefined,
    );
  }
  return response;
}

async function createSession(): Promise<Innertube> {
  // Loaded on first use: it is large, and most processes importing this package
  // never talk to YouTube
  const { Innertube, Log } = await import("youtubei.js");
  // It warns about every page element it doesn't know, which YouTube adds often
  Log.setLevel(Log.Level.ERROR);
  return Innertube.create({
    // Only needed for playing videos
    retrieve_player: false,
    generate_session_locally: true,
    // Otherwise results depend on where the server is
    lang: "en",
    location: "US",
    fetch: youtubeFetch as typeof fetch,
  });
}

let session: Promise<Innertube> | null = null;

// One session shared by every caller; a failed one is not kept
function getSession(): Promise<Innertube> {
  if (!session) {
    const created = runWithoutAbortSignal(createSession);
    session = created;
    created.catch(() => {
      if (session === created) session = null;
    });
  }
  return session;
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.status === 408 || error.status >= 500;
  }
  // Network errors and timeouts; YouTube.js's own errors won't change on retry
  return (
    error instanceof Error &&
    (error.message === "fetch failed" || error.name === "TimeoutError")
  );
}

// Runs one YouTube call under the provider limiter, the caller's cancellation
// and a timeout per attempt
async function callYouTube<T>(
  call: (yt: Innertube) => Promise<T>,
  options?: ResolveOptions,
): Promise<T> {
  const retries = options?.retries ?? DEFAULT_RETRIES;
  return globalProviderLimiter.schedule(
    PROVIDER,
    async () => {
      const callerSignal = currentAbortSignal();
      for (let attempt = 0; ; attempt++) {
        callerSignal?.throwIfAborted();
        try {
          const yt = await getSession();
          const timeout = AbortSignal.timeout(
            options?.timeout ?? DEFAULT_TIMEOUT,
          );
          const signal = callerSignal
            ? AbortSignal.any([callerSignal, timeout])
            : timeout;
          return await runWithAbortSignal(signal, () => call(yt));
        } catch (error) {
          if (callerSignal?.aborted) throw callerSignal.reason;
          if (attempt >= retries || !isRetryable(error)) throw error;
          await new Promise((res) => setTimeout(res, (attempt + 1) * 500));
        }
      }
    },
    options?.priority ?? 0,
  );
}

function kindOf(payload: unknown): YouTubeVideo["kind"] {
  const type = (
    payload as
      | {
          watchEndpointMusicSupportedConfigs?: {
            watchEndpointMusicConfig?: { musicVideoType?: string };
          };
        }
      | undefined
  )?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig
    ?.musicVideoType;
  switch (type) {
    case "MUSIC_VIDEO_TYPE_ATV":
      return "song";
    case "MUSIC_VIDEO_TYPE_OMV":
      return "omv";
    default:
      return "ugc";
  }
}

// Cover URLs carry their size ("=w120-h120-l90-rj"); ask for another one.
// Video thumbnails (i.ytimg.com) don't, and are left alone.
function resizeArtwork(
  url: string | undefined,
  size: number,
): string | undefined {
  return url?.replace(/=w\d+-h\d+/, `=w${size}-h${size}`);
}

function toDurationMs(seconds: number | undefined): number | undefined {
  return seconds && seconds > 0 ? seconds * 1000 : undefined;
}

function names(list: Array<{ name: string }> | undefined): string[] {
  return (list ?? []).map((item) => item.name.trim()).filter(Boolean);
}

function findQueueItem(
  contents: Iterable<unknown>,
  id: string,
): YTNodes.PlaylistPanelVideo | undefined {
  for (const node of contents) {
    const item = node as { type?: string; primary?: unknown };
    const video = (
      item.type === "PlaylistPanelVideoWrapper" ? item.primary : item
    ) as YTNodes.PlaylistPanelVideo | null | undefined;
    if (video?.type === "PlaylistPanelVideo" && video.video_id === id) {
      return video;
    }
  }
  return undefined;
}

/**
 * Looks one video up, or returns null when YouTube has no such video. Uses the
 * YouTube Music queue rather than the player endpoint: it has cleaned titles and
 * artists, says what kind of video it is, and isn't refused without a player.
 */
export async function getYouTubeVideo(
  id: string,
  options?: ResolveOptions,
): Promise<YouTubeVideo | null> {
  return callYouTube(async (yt) => {
    let queue;
    try {
      queue = await yt.music.getUpNext(id, false);
    } catch (error) {
      // A bad ID is an answer, not a failure of YouTube's
      if (
        error instanceof Error &&
        error.message.startsWith("Music queue was empty")
      ) {
        return null;
      }
      throw error;
    }

    const video = findQueueItem(queue.contents, id);
    if (!video) return null;

    // Artists without a channel are only in `author`
    const artists = names(video.artists);
    const author = video.author?.trim();
    return {
      id,
      kind: kindOf(video.endpoint?.payload),
      title: video.title.toString().trim(),
      artists: artists.length > 0 ? artists : author ? [author] : [],
      album: video.album?.name || undefined,
      durationMs: toDurationMs(video.duration?.seconds),
      image: resizeArtwork(video.thumbnail?.[0]?.url, 1200),
    };
  }, options);
}

// Artists without a channel are only in the row's second column: "Name • Album • 3:09"
function artistFromColumns(
  item: YTNodes.MusicResponsiveListItem,
): string | undefined {
  const runs = item.flex_columns[1]?.title?.runs ?? [];
  const isSeparator = (run: { text: string }) => run.text.trim() === "•";
  // With one separator there is no artist, only the album and the length
  if (runs.filter(isSeparator).length < 2) return undefined;
  return (
    runs
      .slice(0, runs.findIndex(isSeparator))
      .map((run) => run.text)
      .join("")
      .trim() || undefined
  );
}

// Songs (never videos) matching a query. YouTube pads results with unrelated
// songs instead of returning none, so callers must score them.
export async function searchYouTubeSongs(
  query: string,
  options?: ResolveOptions,
): Promise<MatchCandidate[]> {
  return callYouTube(async (yt) => {
    const results = await yt.music.search(query, { type: "song" });
    const candidates: MatchCandidate[] = [];

    for (const item of results.songs?.contents ?? []) {
      const title = item.title?.trim();
      if (!item.id || !title) continue;
      const payload = item.flex_columns[0]?.title?.endpoint?.payload;
      if (kindOf(payload) !== "song") continue;

      const linked = names(item.artists);
      const fallback = linked.length > 0 ? undefined : artistFromColumns(item);
      const artists = fallback ? [fallback] : linked;
      candidates.push({
        id: item.id,
        url: buildPlatformUrl("youtube", item.id),
        title,
        artist: artists.join(", ") || undefined,
        artists: artists.length > 0 ? artists : undefined,
        album: item.album?.name || undefined,
        durationMs: toDurationMs(item.duration?.seconds),
        artworkUrl: resizeArtwork(item.thumbnail?.contents?.[0]?.url, 544),
      });
    }
    return candidates;
  }, options);
}
