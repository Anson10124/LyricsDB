import { globalProviderLimiter } from "@repo/music-resolver";
import { fetchLrclibLyrics } from "../fetchers/lrclib.js";
import { fetchQQMusicFullLrc } from "../fetchers/qq-music.js";
import { parseDeezerSyncedLines } from "../parsers/deezer.js";
import { parseLrc } from "../parsers/lrc.js";
import { parseMusixmatchSubtitles } from "../parsers/musixmatch.js";
import {
  announceSearch,
  attempt,
  canAskMusixmatch,
  type LyricsSearch,
  type LyricsTask,
} from "./search.js";

// Tier 2: line-by-line / LRC sources, all started at once. Their order breaks ties.
export function startLineSources(search: LyricsSearch): LyricsTask[] {
  const { context, artist, metadata, responses } = search;
  const tasks: LyricsTask[] = [];
  search.addLyricifyTask(tasks, "line");

  // 1. QQ Music Full LRC (Checked via cached response or fcg_query_lyric_new.fcg)
  if (context.qqMusicId) {
    announceSearch(search, "qqmusic", "line");
    tasks.push(
      attempt(async () => {
        const cachedRes = await responses.getQQLyrics();
        if (cachedRes?.lrc) {
          const parsed = parseLrc(cachedRes.lrc, metadata);
          if (parsed.length > 0) {
            return {
              lyricsType: "line",
              lyrics: parsed,
              source: "qq-lrc",
              provider: "qqmusic",
            };
          }
        }
        const fullLrc = await globalProviderLimiter.schedule("qqmusic", () =>
          fetchQQMusicFullLrc(context.qqMusicId!),
        );
        if (!fullLrc) return null;
        const parsed = parseLrc(fullLrc, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "line",
          lyrics: parsed,
          source: "qq-full-lrc",
          provider: "qqmusic",
        };
      }),
    );
  }

  // 2. Deezer Synced Lines
  if (context.deezerId) {
    announceSearch(search, "deezer", "line");
    tasks.push(
      attempt(async () => {
        const res = await responses.getDeezerLyrics();
        const lines = res?.synchronizedLines;
        if (!lines || lines.length === 0) return null;
        const parsed = parseDeezerSyncedLines(lines, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "line",
          lyrics: parsed,
          source: "deezer-synced",
          provider: "deezer",
        };
      }),
    );
  }

  // 3. NetEase LRC
  if (context.neteaseId) {
    announceSearch(search, "netease", "line");
    tasks.push(
      attempt(async () => {
        const res = await responses.getNeteaseLyrics();
        if (!res?.lrc?.lyric) return null;
        const parsed = parseLrc(res.lrc.lyric, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "line",
          lyrics: parsed,
          source: "netease-lrc",
          provider: "netease",
        };
      }),
    );
  }

  // 4. Musixmatch Subtitles
  if (canAskMusixmatch(context)) {
    announceSearch(search, "musixmatch", "line");
    tasks.push(
      attempt(async () => {
        const res = await responses.getMusixmatchLyrics();
        if (!res?.subtitles) return null;
        const parsed = parseMusixmatchSubtitles(res.subtitles, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "line",
          lyrics: parsed,
          source: "musixmatch-subtitles",
          provider: "musixmatch",
        };
      }),
    );
  }

  // 5. LRCLIB Synced LRC
  if (context.title && globalProviderLimiter.isAvailable("lrclib")) {
    announceSearch(search, "lrclib", "line");
    tasks.push(
      attempt(async () => {
        const res = await globalProviderLimiter.schedule("lrclib", () =>
          fetchLrclibLyrics({
            title: context.title,
            artist,
            album: context.album,
            durationMs: context.durationMs,
            isrc: context.isrc,
          }),
        );
        if (!res?.syncedLyrics) return null;
        const parsed = parseLrc(res.syncedLyrics, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "line",
          lyrics: parsed,
          source: "lrclib",
          provider: "lrclib",
        };
      }),
    );
  }

  return tasks;
}
