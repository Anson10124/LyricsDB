import type { LyricsType } from "@repo/types";
import { createLyricifyTasks } from "./lyricify-task.js";
import {
  createProviderResponses,
  type ProviderResponses,
} from "./provider-responses.js";
import type { LyricsTokenProviders } from "../tokens.js";
import { timeSource } from "./time-source.js";
import type { ResolvedLyricsResult, ResolveLyricsContext } from "./types.js";

export type LyricsTask = Promise<ResolvedLyricsResult | null>;

// One resolveLyrics() call: what is being looked up, and its provider responses
export interface LyricsSearch {
  context: ResolveLyricsContext;
  tokens: LyricsTokenProviders;
  artist: string | undefined;
  metadata: { title: string; artist?: string };
  responses: ProviderResponses;
  addLyricifyTask: (tasks: LyricsTask[], lyricsType: LyricsType) => void;
}

export function createLyricsSearch(
  context: ResolveLyricsContext,
  tokens: LyricsTokenProviders = {},
): LyricsSearch {
  const artist = context.artist || context.artists?.[0];
  const metadata = { title: context.title, artist };
  return {
    context,
    tokens,
    artist,
    metadata,
    responses: createProviderResponses(context, artist, tokens),
    addLyricifyTask: createLyricifyTasks(context, artist, metadata),
  };
}

export function announceSearch(
  { context }: LyricsSearch,
  provider: string,
  lyricsType: LyricsType,
): void {
  context.onProgress?.({
    stage: "lyrics_searching",
    provider,
    lyricsType,
    status: "searching",
  });
}

// Starts a source right away, announcing it and reporting how long it took and
// whether it had lyrics. A failing source counts as having no lyrics.
export function startSource(
  search: LyricsSearch,
  provider: string,
  lyricsType: LyricsType,
  find: () => Promise<ResolvedLyricsResult | null>,
): LyricsTask {
  const startedAt = Date.now();
  announceSearch(search, provider, lyricsType);
  return timeSource(search.context, provider, lyricsType, attempt(find), startedAt);
}

// Starts a source right away. A failing source counts as having no lyrics.
export async function attempt(
  find: () => Promise<ResolvedLyricsResult | null>,
): Promise<ResolvedLyricsResult | null> {
  try {
    return await find();
  } catch {
    // Ignore error and continue fallback search
    return null;
  }
}

export function hasAmllDbId(context: ResolveLyricsContext): boolean {
  return Boolean(
    context.neteaseId ||
      context.appleMusicId ||
      context.qqMusicId ||
      context.spotifyId,
  );
}

export function canAskMusixmatch(context: ResolveLyricsContext): boolean {
  return Boolean(
    context.spotifyId ||
      context.isrc ||
      context.appleMusicId ||
      context.musixmatchId ||
      context.title,
  );
}
