import { globalProviderLimiter } from "@repo/music-resolver";
import { appleMusicTiming } from "../fetchers/apple-music.js";
import { fetchLrclibLyrics } from "../fetchers/lrclib.js";
import { ttmlToPlainText } from "../parsers/ttml.js";
import { isPlaceholderLyricText } from "../utils/info-lines.js";
import { cleanUntimedLyrics } from "../utils/plain-lyrics.js";
import {
  canAskMusixmatch,
  type LyricsSearch,
  startSource,
  type LyricsTask,
} from "./search.js";

// Tier 3: plain text sources, all started at once. Their order breaks ties.
export function startPlainSources(search: LyricsSearch): LyricsTask[] {
  const { context, artist, metadata, responses } = search;
  const tasks: LyricsTask[] = [];
  search.addLyricifyTask(tasks, "plain");

  // 1. Deezer Plain
  if (context.deezerId) {
    tasks.push(
      startSource(search, "deezer", "plain", async () => {
        const res = await responses.getDeezerLyrics();
        if (!res?.text || isPlaceholderLyricText(res.text, metadata)) {
          return null;
        }
        return {
          lyricsType: "plain",
          lyrics: res.text,
          source: "deezer-plain",
          provider: "deezer",
        };
      }),
    );
  }

  // 2. Musixmatch Plain
  if (canAskMusixmatch(context)) {
    tasks.push(
      startSource(search, "musixmatch", "plain", async () => {
        const res = await responses.getMusixmatchLyrics();
        if (
          !res?.plainLyrics ||
          res.track?.instrumental ||
          isPlaceholderLyricText(res.plainLyrics, metadata)
        ) {
          return null;
        }
        return {
          lyricsType: "plain",
          lyrics: res.plainLyrics,
          source: "musixmatch-plain",
          provider: "musixmatch",
        };
      }),
    );
  }

  // 3. LRCLIB Plain
  if (context.title && globalProviderLimiter.isAvailable("lrclib")) {
    tasks.push(
      startSource(search, "lrclib", "plain", async () => {
        const res = await globalProviderLimiter.schedule("lrclib", () =>
          fetchLrclibLyrics({
            title: context.title,
            artist,
            album: context.album,
            durationMs: context.durationMs,
            isrc: context.isrc,
          }),
        );
        if (
          !res?.plainLyrics ||
          res.instrumental ||
          isPlaceholderLyricText(res.plainLyrics, metadata)
        ) {
          return null;
        }
        return {
          lyricsType: "plain",
          lyrics: res.plainLyrics,
          source: "lrclib-plain",
          provider: "lrclib",
        };
      }),
    );
  }

  // 4. Apple Music untimed TTML, from the response the word search had
  if (responses.canAskAppleMusic()) {
    tasks.push(
      startSource(search, "apple-music", "plain", async () => {
        const ttml = await responses.getAppleMusicTtml();
        if (!ttml || appleMusicTiming(ttml) !== "None") return null;
        const lyrics = cleanUntimedLyrics(ttmlToPlainText(ttml), metadata);
        if (!lyrics) return null;
        return {
          lyricsType: "plain",
          lyrics,
          source: "apple-music-plain",
          provider: "apple-music",
        };
      }),
    );
  }

  // 5. NetEase untimed lyrics: its LRC field without timestamps
  if (context.neteaseId) {
    tasks.push(
      startSource(search, "netease", "plain", async () => {
        const res = await responses.getNeteaseLyrics();
        const lyrics = cleanUntimedLyrics(res?.lrc?.lyric, metadata);
        if (!lyrics) return null;
        return {
          lyricsType: "plain",
          lyrics,
          source: "netease-plain",
          provider: "netease",
        };
      }),
    );
  }

  // 6. QQ Music untimed lyrics: its download's LRC, or its full LRC when the
  // download has none (as the line search asks for it)
  if (context.qqMusicId) {
    tasks.push(
      startSource(search, "qqmusic", "plain", async () => {
        const res = await responses.getQQLyrics();
        const text = res?.lrc ?? (await responses.getQQFullLrc());
        const lyrics = cleanUntimedLyrics(text, metadata);
        if (!lyrics) return null;
        return {
          lyricsType: "plain",
          lyrics,
          source: "qq-plain",
          provider: "qqmusic",
        };
      }),
    );
  }

  return tasks;
}
