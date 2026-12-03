import type { EmbedPlatform } from "@repo/embed-protocol";
import type {
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import { apiFetch, getLyricsStreamUrl } from "@/lib/api-client";
import { fetchTrackData } from "@/lib/track-data";

export type SongRequest =
  | { kind: "platform"; platform: EmbedPlatform; id: string }
  | { kind: "track"; trackId: string };

export interface ResolvedSong {
  track: SanitizedTrack<TrackRecord>;
  // Null when there are no synced lyrics (none at all, or plain text only)
  lyrics: SyncedLyricsPayload | null;
  // False when the ID names a music video whose intro can shift the timing
  timingReliable: boolean;
}

export class SongResolveError extends Error {
  constructor(
    readonly reason: "not-found" | "rate-limited" | "error",
    message: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
  }
}

export function songKey(request: SongRequest): string {
  return request.kind === "platform"
    ? `${request.platform}:${request.id}`
    : `track:${request.trackId}`;
}

function syncedOnly(lyrics: unknown): SyncedLyricsPayload | null {
  return Array.isArray(lyrics) && lyrics.length > 0
    ? (lyrics as SyncedLyricsPayload)
    : null;
}

function retryAfterFrom(text: string): number | undefined {
  const match = /try again in (\d+)\s*s/i.exec(text);
  return match ? Number(match[1]) : undefined;
}

// Sorts an error message from the API into what the host should do about it
function errorFromMessage(message: string): SongResolveError {
  if (/rate limit/i.test(message)) {
    return new SongResolveError("rate-limited", message, retryAfterFrom(message));
  }
  if (/not found|could not be resolved|no (?:track|match)|unsupported|invalid/i.test(message)) {
    return new SongResolveError("not-found", message);
  }
  return new SongResolveError("error", message);
}

/**
 * Looks a song up by platform ID through the lyrics stream: one request finds
 * or syncs the track and returns its lyrics with the timing flag. Read with
 * fetch rather than EventSource so a refused request's status is visible.
 */
async function resolveByPlatform(
  platform: EmbedPlatform,
  id: string,
  signal: AbortSignal,
): Promise<ResolvedSong> {
  const res = await apiFetch(getLyricsStreamUrl({ platform, id }), {
    headers: { Accept: "text/event-stream" },
    signal,
  });

  if (res.status === 429) {
    const header = Number(res.headers.get("Retry-After"));
    const body = await res.text().catch(() => "");
    throw new SongResolveError(
      "rate-limited",
      "Too many lookups",
      Number.isFinite(header) && header > 0 ? header : retryAfterFrom(body),
    );
  }
  if (res.status === 400 || res.status === 404) {
    throw new SongResolveError("not-found", `Song lookup refused (${res.status})`);
  }
  if (!res.ok || !res.body) {
    throw new SongResolveError("error", `Song lookup failed (${res.status})`);
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      // Events end with a blank line; keep any partial one for the next chunk
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;

        let payload: { stage?: string; data?: Record<string, unknown> };
        try {
          payload = JSON.parse(data);
        } catch {
          continue;
        }

        if (payload.stage === "done") {
          const done = payload.data ?? {};
          const track = done.track as SanitizedTrack<TrackRecord> | undefined;
          if (!track?.id) {
            throw new SongResolveError("not-found", "No track for this song");
          }
          const source = done.source as { timingReliable?: boolean } | undefined;
          return {
            track,
            lyrics: syncedOnly(done.lyrics),
            timingReliable: source?.timingReliable !== false,
          };
        }
        if (payload.stage === "error") {
          const message = String(payload.data?.error ?? "Song lookup failed");
          throw errorFromMessage(message);
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  throw new SongResolveError("error", "The lookup ended without an answer");
}

async function resolveByTrackId(trackId: string): Promise<ResolvedSong> {
  try {
    const { track, lyrics } = await fetchTrackData(trackId);
    return { track, lyrics: syncedOnly(lyrics), timingReliable: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load track";
    throw errorFromMessage(message);
  }
}

// Answers kept for the page's lifetime, so replaying or skipping back to a song
// costs nothing. Failures that may pass (rate limits, network) aren't kept.
const resolved = new Map<string, Promise<ResolvedSong>>();

export function resolveSong(request: SongRequest): Promise<ResolvedSong> {
  const key = songKey(request);
  const existing = resolved.get(key);
  if (existing) return existing;

  // Not tied to whoever asked first: a quick skip away and back reuses it
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  const promise = (
    request.kind === "platform"
      ? resolveByPlatform(request.platform, request.id, controller.signal)
      : resolveByTrackId(request.trackId)
  ).finally(() => clearTimeout(timeout));

  promise.catch((error: unknown) => {
    const keep = error instanceof SongResolveError && error.reason === "not-found";
    if (!keep && resolved.get(key) === promise) resolved.delete(key);
  });
  resolved.set(key, promise);
  return promise;
}
