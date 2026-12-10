import { globalProviderLimiter } from "@repo/music-resolver";
import { appleMusicTiming } from "../fetchers/apple-music.js";
import { fetchLrclibLyrics } from "../fetchers/lrclib.js";
import { parseDeezerSyncedLines } from "../parsers/deezer.js";
import { parseLrc } from "../parsers/lrc.js";
import { parseMusixmatchSubtitles } from "../parsers/musixmatch.js";
import { parseTtml } from "../parsers/ttml.js";
import { hasWordTiming } from "../utils/editor.js";
import {
  startSource,
  canAskMusixmatch,
  type LyricsSearch,
  type LyricsTask,
} from "./search.js";

// Tier 2: line-by-line / LRC sources, all started at once. Their order breaks ties.
export function startLineSources(search: LyricsSearch): LyricsTask[] {
  const { context, artist, metadata, responses } = search;
  const tasks: LyricsTask[] = [];
  search.addLyricifyTask(tasks, "line");

  // 1. Apple Music line-synced TTML, from the response the word search had
  if (responses.canAskAppleMusic()) {
    tasks.push(
      startSource(search, "apple-music", "line", async () => {
        const ttml = await responses.getAppleMusicTtml();
        if (!ttml || appleMusicTiming(ttml) === "None") return null;
        const parsed = parseTtml(ttml, metadata);
        // Word-synced lyrics were the word search's to take
        if (parsed.length === 0 || hasWordTiming(parsed)) return null;
        return {
          lyricsType: "line",
          lyrics: parsed,
          source: "apple-music-line",
          provider: "apple-music",
        };
      }),
    );
  }

  // 2. QQ Music Full LRC (Checked via cached response or fcg_query_lyric_new.fcg)
  if (context.qqMusicId) {
    tasks.push(
      startSource(search, "qqmusic", "line", async () => {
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
        const fullLrc = await responses.getQQFullLrc();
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

  // 3. Deezer Synced Lines
  if (context.deezerId) {
    tasks.push(
      startSource(search, "deezer", "line", async () => {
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

  // 4. NetEase LRC
  if (context.neteaseId) {
    tasks.push(
      startSource(search, "netease", "line", async () => {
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

  // 5. Musixmatch Subtitles
  if (canAskMusixmatch(context)) {
    tasks.push(
      startSource(search, "musixmatch", "line", async () => {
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

  // 6. LRCLIB Synced LRC
  if (context.title && globalProviderLimiter.isAvailable("lrclib")) {
    tasks.push(
      startSource(search, "lrclib", "line", async () => {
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
