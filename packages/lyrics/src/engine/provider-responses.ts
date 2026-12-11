import { globalProviderLimiter } from "@repo/music-resolver";
import {
  fetchAmllDbLyrics,
  type AmllDbLyricsResponse,
} from "../fetchers/amll-db.js";
import {
  canFetchAppleMusicLyrics,
  fetchAppleMusicTtml,
} from "../fetchers/apple-music.js";
import {
  fetchDeezerLyrics,
  type DeezerLyricsResponse,
} from "../fetchers/deezer.js";
import {
  fetchMusixmatchLyrics,
  type MusixmatchLyricsResponse,
} from "../fetchers/musixmatch.js";
import {
  fetchNeteaseLyrics,
  type NeteaseLyricsResponse,
} from "../fetchers/netease.js";
import {
  fetchQQMusicFullLrc,
  fetchQQMusicLyrics,
  type QQMusicLyricsResponse,
} from "../fetchers/qq-music.js";
import type { LyricsTokenProviders } from "../tokens.js";
import type { ResolveLyricsContext } from "./types.js";

export type ProviderResponses = ReturnType<typeof createProviderResponses>;

// Each provider's response for one lookup, fetched on first use. Belongs to a single
// resolveLyrics() call: sharing it would serve one track's lyrics for another.
export function createProviderResponses(
  context: ResolveLyricsContext,
  artist: string | undefined,
  tokens: LyricsTokenProviders,
) {
  // Shared response caches across tiers to avoid duplicate network fetches
  let qqLyricsPromise: Promise<QQMusicLyricsResponse | null> | null = null;
  let deezerLyricsPromise: Promise<DeezerLyricsResponse | null> | null = null;
  let neteaseLyricsPromise: Promise<NeteaseLyricsResponse | null> | null =
    null;
  let musixmatchLyricsPromise: Promise<MusixmatchLyricsResponse | null> | null =
    null;

  const getQQLyrics = () => {
    if (!globalProviderLimiter.isAvailable("qqmusic")) {
      return Promise.resolve(null);
    }
    if (!qqLyricsPromise && context.qqMusicId) {
      qqLyricsPromise = globalProviderLimiter.schedule("qqmusic", () =>
        fetchQQMusicLyrics({ qqMusicId: context.qqMusicId }),
      );
    }
    return qqLyricsPromise || Promise.resolve(null);
  };

  // QQ Music's lyrics as one LRC text, asked for when its QRC download has none
  let qqFullLrcPromise: Promise<string | null> | null = null;
  const getQQFullLrc = () => {
    if (!context.qqMusicId || !globalProviderLimiter.isAvailable("qqmusic")) {
      return Promise.resolve(null);
    }
    qqFullLrcPromise ??= globalProviderLimiter.schedule("qqmusic", () =>
      fetchQQMusicFullLrc(context.qqMusicId!),
    );
    return qqFullLrcPromise;
  };

  // Apple Music's TTML, timed by word, by line or not at all. Needs a subscriber's
  // token and the app's way to get the web player's.
  const appleMusicToken = tokens.appleMusic;
  const canAskAppleMusic = () =>
    Boolean(appleMusicToken) &&
    canFetchAppleMusicLyrics(context) &&
    globalProviderLimiter.isAvailable("applemusiclyrics");
  let appleMusicTtmlPromise: Promise<string | null> | null = null;
  const getAppleMusicTtml = () => {
    if (!canAskAppleMusic()) return Promise.resolve(null);
    appleMusicTtmlPromise ??= globalProviderLimiter.schedule(
      "applemusiclyrics",
      () =>
        fetchAppleMusicTtml(context, {
          getDeveloperToken: (forceRefresh) =>
            appleMusicToken!(undefined, forceRefresh),
        }),
    );
    return appleMusicTtmlPromise;
  };

  const getDeezerLyrics = () => {
    if (!globalProviderLimiter.isAvailable("deezer")) {
      return Promise.resolve(null);
    }
    if (!deezerLyricsPromise && context.deezerId) {
      deezerLyricsPromise = globalProviderLimiter.schedule("deezer", () =>
        fetchDeezerLyrics(
          { deezerId: context.deezerId },
          { getToken: tokens.deezer },
        ),
      );
    }
    return deezerLyricsPromise || Promise.resolve(null);
  };

  const getNeteaseLyrics = () => {
    if (!globalProviderLimiter.isAvailable("netease")) {
      return Promise.resolve(null);
    }
    if (!neteaseLyricsPromise && context.neteaseId) {
      neteaseLyricsPromise = globalProviderLimiter.schedule("netease", () =>
        fetchNeteaseLyrics({
          neteaseId: context.neteaseId,
          title: context.title,
          artist,
        }),
      );
    }
    return neteaseLyricsPromise || Promise.resolve(null);
  };

  const getMusixmatchLyrics = () => {
    if (!globalProviderLimiter.isAvailable("musixmatch")) {
      return Promise.resolve(null);
    }
    if (
      !musixmatchLyricsPromise &&
      (context.spotifyId ||
        context.isrc ||
        context.appleMusicId ||
        context.musixmatchId ||
        context.title)
    ) {
      musixmatchLyricsPromise = globalProviderLimiter.schedule("musixmatch", () =>
        fetchMusixmatchLyrics({
          spotifyId: context.spotifyId,
          isrc: context.isrc,
          appleMusicId: context.appleMusicId,
          musixmatchId: context.musixmatchId,
          title: context.title,
          artist,
          artists: context.artists,
          durationMs: context.durationMs,
        }, { getToken: tokens.musixmatch }),
      );
    }
    return musixmatchLyricsPromise || Promise.resolve(null);
  };

  let amllDbLyricsPromise: Promise<AmllDbLyricsResponse | null> | null = null;
  const getAmllDbLyrics = () => {
    if (!globalProviderLimiter.isAvailable("amlldb")) {
      return Promise.resolve(null);
    }
    if (
      !amllDbLyricsPromise &&
      (context.neteaseId ||
        context.appleMusicId ||
        context.qqMusicId ||
        context.spotifyId)
    ) {
      amllDbLyricsPromise = globalProviderLimiter.schedule("amlldb", () =>
        fetchAmllDbLyrics({
          neteaseId: context.neteaseId,
          appleMusicId: context.appleMusicId,
          qqMusicId: context.qqMusicId,
          spotifyId: context.spotifyId,
          title: context.title,
          artist,
          artists: context.artists,
          durationMs: context.durationMs,
        }),
      );
    }
    return amllDbLyricsPromise || Promise.resolve(null);
  };

  // The TTML files this search already fetched, without asking for them again
  const peekFetchedTtml = async (): Promise<{
    appleMusic: string | null;
    amllDb: string | null;
  }> => {
    const [appleMusic, amllDb] = await Promise.allSettled([
      appleMusicTtmlPromise ?? Promise.resolve(null),
      amllDbLyricsPromise ?? Promise.resolve(null),
    ]);
    return {
      appleMusic: appleMusic.status === "fulfilled" ? appleMusic.value : null,
      amllDb: amllDb.status === "fulfilled" ? (amllDb.value?.ttml ?? null) : null,
    };
  };

  return {
    canAskAppleMusic,
    getAppleMusicTtml,
    peekFetchedTtml,
    getQQLyrics,
    getQQFullLrc,
    getDeezerLyrics,
    getNeteaseLyrics,
    getMusixmatchLyrics,
    getAmllDbLyrics,
  };
}
