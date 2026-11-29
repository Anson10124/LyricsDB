import { globalProviderLimiter } from "@repo/music-resolver";
import { fetchLrclibLyrics } from "../fetchers/lrclib.js";
import { isPlaceholderLyricText } from "../utils/info-lines.js";
import {
  attempt,
  canAskMusixmatch,
  type LyricsSearch,
  type LyricsTask,
} from "./search.js";

// Tier 3: plain text sources, all started at once. Only Lyricify's is announced.
export function startPlainSources(search: LyricsSearch): LyricsTask[] {
  const { context, artist, metadata, responses } = search;
  const tasks: LyricsTask[] = [];
  search.addLyricifyTask(tasks, "plain");

  // 1. Deezer Plain
  if (context.deezerId) {
    tasks.push(
      attempt(async () => {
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
      attempt(async () => {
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

  return tasks;
}
