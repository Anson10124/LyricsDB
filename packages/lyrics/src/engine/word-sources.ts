import { globalProviderLimiter } from "@repo/music-resolver";
import {
  canFetchAppleMusicLyrics,
  fetchAppleMusicTtml,
} from "../fetchers/apple-music.js";
import { parseDeezerWordLyrics } from "../parsers/deezer.js";
import { parseMusixmatchRichSync } from "../parsers/musixmatch.js";
import { parseQrc } from "../parsers/qrc.js";
import { parseTtml } from "../parsers/ttml.js";
import { parseYrc } from "../parsers/yrc.js";
import { hasWordTiming } from "../utils/editor.js";
import {
  announceSearch,
  attempt,
  canAskMusixmatch,
  hasAmllDbId,
  type LyricsSearch,
  type LyricsTask,
} from "./search.js";

// Tier 1: word-by-word sources, all started at once. Their order breaks ties.
export function startWordSources(search: LyricsSearch): LyricsTask[] {
  const { context, metadata, responses } = search;
  const tasks: LyricsTask[] = [];
  search.addLyricifyTask(tasks, "word");

  // 1. AMLL TTML DB (Hand-curated Word-by-Word TTML)
  if (hasAmllDbId(context)) {
    announceSearch(search, "amll-db", "word");
    tasks.push(
      attempt(async () => {
        const res = await responses.getAmllDbLyrics();
        if (!res?.ttml) return null;
        const parsed = parseTtml(res.ttml, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "word",
          lyrics: parsed,
          source: "amll-ttml",
          provider: "amll-db",
        };
      }),
    );
  }

  // 2. Apple Music TTML (needs a subscriber's token; word timing only)
  const appleMusicToken = search.tokens.appleMusic;
  if (
    appleMusicToken &&
    canFetchAppleMusicLyrics(context) &&
    globalProviderLimiter.isAvailable("applemusiclyrics")
  ) {
    announceSearch(search, "apple-music", "word");
    tasks.push(
      attempt(async () => {
        const ttml = await globalProviderLimiter.schedule("applemusiclyrics", () =>
          fetchAppleMusicTtml(context, {
            getDeveloperToken: (forceRefresh) =>
              appleMusicToken(undefined, forceRefresh),
          }),
        );
        if (!ttml) return null;
        const parsed = parseTtml(ttml, metadata);
        if (!hasWordTiming(parsed)) return null;
        return {
          lyricsType: "word",
          lyrics: parsed,
          source: "apple-music-ttml",
          provider: "apple-music",
        };
      }),
    );
  }

  // 3. QQ Music QRC
  if (context.qqMusicId) {
    announceSearch(search, "qqmusic", "word");
    tasks.push(
      attempt(async () => {
        const res = await responses.getQQLyrics();
        if (!res?.qrc) return null;
        const parsed = parseQrc(res.qrc, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "word",
          lyrics: parsed,
          source: "qq-qrc",
          provider: "qqmusic",
        };
      }),
    );
  }

  // 4. Deezer Word-by-Word
  if (context.deezerId) {
    announceSearch(search, "deezer", "word");
    tasks.push(
      attempt(async () => {
        const res = await responses.getDeezerLyrics();
        const lines = res?.synchronizedWordByWordLines;
        if (!lines || lines.length === 0) return null;
        const parsed = parseDeezerWordLyrics(lines, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "word",
          lyrics: parsed,
          source: "deezer-word",
          provider: "deezer",
        };
      }),
    );
  }

  // 5. NetEase YRC
  if (context.neteaseId) {
    announceSearch(search, "netease", "word");
    tasks.push(
      attempt(async () => {
        const res = await responses.getNeteaseLyrics();
        if (!res?.yrc?.lyric) return null;
        const parsed = parseYrc(res.yrc.lyric, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "word",
          lyrics: parsed,
          source: "netease-yrc",
          provider: "netease",
        };
      }),
    );
  }

  // 6. Musixmatch RichSync
  if (canAskMusixmatch(context)) {
    announceSearch(search, "musixmatch", "word");
    tasks.push(
      attempt(async () => {
        const res = await responses.getMusixmatchLyrics();
        if (!res?.richsync) return null;
        const parsed = parseMusixmatchRichSync(res.richsync, metadata);
        if (parsed.length === 0) return null;
        return {
          lyricsType: "word",
          lyrics: parsed,
          source: "musixmatch-richsync",
          provider: "musixmatch",
        };
      }),
    );
  }

  return tasks;
}
