import {
  ConflictException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DatabaseClient, eq, type Track, tracks } from "@repo/database";
import {
  LyricsEngine,
  type ListedLyricsCandidate,
  lyricsOverrunToleranceMs,
  type ResolveLyricsContext,
  trimToEnd,
  validateEditedLyrics,
} from "@repo/lyrics";
import { runWithAbortSignal } from "@repo/music-resolver";
import type { LyricsCandidate, LyricsCandidatesResponse } from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { createLyricsEngine } from "../database/token-providers";

// Sources that haven't answered by then are left out of the list
const SOURCES_TIMEOUT_MS = 20_000;

// Lists are kept briefly so repeat clicks (or several people on one track) don't
// reach every source again. They hold whole lyrics, so only a few are kept.
const CACHE_TTL_MS = 5 * 60_000;
export const CACHE_MAX_ENTRIES = 50;

interface CacheEntry {
  expiresAt: number;
  candidates: Promise<LyricsCandidate[]>;
}

// Every source's lyrics for a stored track, for the editor to choose from
@Injectable()
export class LyricsCandidatesService {
  private lyricsEngine: LyricsEngine;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly sourcesTimeoutMs = SOURCES_TIMEOUT_MS;

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {
    this.lyricsEngine = createLyricsEngine(db);
  }

  /**
   * Looks lyrics up by the track's stored details and IDs only: platforms are not
   * resolved again and nothing is saved. Community-edited lyrics may be compared
   * too, since a person decides what replaces them.
   */
  async list(trackId: string): Promise<LyricsCandidatesResponse> {
    const [track] = await this.db
      .select()
      .from(tracks)
      .where(eq(tracks.id, trackId))
      .limit(1);
    if (!track) throw new NotFoundException(`Track with id ${trackId} not found.`);
    if (track.isVerified) {
      throw new ConflictException(
        "This track has been verified as correct and can't be edited.",
      );
    }
    return { candidates: await this.cachedList(track) };
  }

  // Shares one lookup between everyone asking for the same track, including
  // requests that arrive while it is still running
  private cachedList(track: Track): Promise<LyricsCandidate[]> {
    const context = this.lookupContext(track);
    // A corrected ID or detail leads to different lyrics
    const key = JSON.stringify([track.id, context]);
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > now) return cached.candidates;

    this.cache.delete(key);
    this.evict(now);

    const forget = () => {
      if (this.cache.get(key)?.candidates === candidates) this.cache.delete(key);
    };
    const candidates = this.fetchCandidates(context).then(
      ({ list, timedOut }) => {
        // Sources may only have been slow or cooling down; let the next click ask
        // them again
        if (timedOut || list.length === 0) forget();
        if (timedOut && list.length === 0) {
          throw new GatewayTimeoutException(
            "The lyrics sources took too long to answer. Try again shortly.",
          );
        }
        return list;
      },
      (err: unknown) => {
        forget();
        throw err;
      },
    );
    this.cache.set(key, { expiresAt: now + CACHE_TTL_MS, candidates });
    return candidates;
  }

  private async fetchCandidates(
    context: ResolveLyricsContext,
  ): Promise<{ list: LyricsCandidate[]; timedOut: boolean }> {
    const signal = AbortSignal.timeout(this.sourcesTimeoutMs);
    const found = await runWithAbortSignal(signal, () =>
      this.lyricsEngine.listCandidates(context),
    );
    const list = found
      .map((candidate) => this.toResponse(candidate, context.durationMs))
      // Lyrics the edit endpoint would refuse are no use to offer
      .filter((candidate) => validateEditedLyrics(candidate.lyrics) === null);
    return { list, timedOut: signal.aborted };
  }

  private toResponse(
    candidate: ListedLyricsCandidate,
    durationMs: number | undefined,
  ): LyricsCandidate {
    return {
      id: candidate.source,
      provider: candidate.provider,
      lyricsType: candidate.lyricsType,
      score: Math.max(1, Math.round(candidate.rating)),
      isComplete: candidate.isComplete,
      lineCount: candidate.lineCount,
      hasTranslation: Boolean(candidate.hasTranslation),
      hasRomaji: Boolean(candidate.hasRomaji),
      // Edits may not run past the song by more than the tolerance
      lyrics: durationMs
        ? trimToEnd(
            candidate.lyrics,
            Math.floor(durationMs + lyricsOverrunToleranceMs(durationMs)),
          )
        : candidate.lyrics,
    };
  }

  // Imported rows still waiting for enrichment carry a placeholder duration, which
  // would rule out every candidate
  private lookupContext(track: Track): ResolveLyricsContext {
    const artists = (track.artists ?? []).filter(Boolean);
    return {
      title: track.title,
      artist: artists[0],
      artists,
      album: track.album ?? undefined,
      durationMs:
        track.needsEnrichment || !track.durationMs ? undefined : track.durationMs,
      isrc: track.isrc ?? undefined,
      deezerId: track.deezerId ?? undefined,
      neteaseId: track.neteaseId ?? undefined,
      qqMusicId: track.qqMusicId ?? undefined,
      appleMusicId: track.appleMusicId ?? undefined,
      spotifyId: track.spotifyId ?? undefined,
    };
  }

  private evict(now: number): void {
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key);
    }
    while (this.cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
