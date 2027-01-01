import { globalProviderLimiter } from "@repo/music-resolver";
import { fetchGeniusLyrics } from "../fetchers/genius.js";
import { isPlaceholderLyricText } from "../utils/info-lines.js";
import { cleanUntimedLyrics } from "../utils/plain-lyrics.js";
import { type LyricsSearch, startSource, type LyricsTask } from "./search.js";

// Tier 4: Genius plain text, asked only after every other source came back empty.
export function startGeniusFallback(search: LyricsSearch): LyricsTask[] {
  const { context, artist, metadata } = search;
  if (!context.title || !globalProviderLimiter.isAvailable("genius")) {
    return [];
  }

  return [
    startSource(search, "genius", "plain", async () => {
      const text = await globalProviderLimiter.schedule("genius", () =>
        fetchGeniusLyrics({ title: context.title, artist }),
      );
      if (!text || isPlaceholderLyricText(text, metadata)) return null;
      const lyrics = cleanUntimedLyrics(text, metadata);
      if (!lyrics) return null;
      return {
        lyricsType: "plain",
        lyrics,
        source: "genius-plain",
        provider: "genius",
      };
    }),
  ];
}
