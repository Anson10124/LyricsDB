import type { LyricsType } from "@repo/types";
import type { ResolvedLyricsResult, ResolveLyricsContext } from "./types.js";

type LyricsTask = Promise<ResolvedLyricsResult | null>;

// Reports when a started source answers
export function timeSource(
  context: ResolveLyricsContext,
  provider: string,
  lyricsType: LyricsType,
  task: LyricsTask,
  startedAt: number,
): LyricsTask {
  return task.then((result) => {
    context.onProgress?.({
      stage: "lyrics_checked",
      provider,
      lyricsType,
      status: result ? "hit" : "miss",
      elapsedMs: Date.now() - startedAt,
    });
    return result;
  });
}
