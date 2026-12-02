"use client";

import { useCallback, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Pause, Play } from "lucide-react";
import type {
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import {
  ListenButton,
  ListenPanel,
} from "@/components/track/lyrics-editor/preview-video";
import {
  PREVIEW_LEAD_IN_MS,
  usePreviewClock,
} from "@/components/track/lyrics-editor/use-preview-clock";
import { convertCompactToAmllLines } from "@/lib/lyrics-formatter";
import { cn } from "@/lib/utils";
import "@applemusic-like-lyrics/core/style.css";

const LyricPlayer = dynamic(
  () => import("@applemusic-like-lyrics/react").then((mod) => mod.LyricPlayer),
  { ssr: false },
);

type LyricLineMouseEvent = Parameters<
  NonNullable<React.ComponentProps<typeof LyricPlayer>["onLyricLineClick"]>
>[0];

function formatTime(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

// A lyrics-only player for checking an edit before it is saved. It is silent
// until the visitor listens on YouTube, which makes the song the clock.
export function LyricsPreview({
  lyrics,
  track,
}: {
  lyrics: SyncedLyricsPayload;
  track: SanitizedTrack<TrackRecord>;
}) {
  const trackDurationMs = track.durationMs;
  const videoId = track.youtubeId;
  const [listening, setListening] = useState(false);
  const lyricLines = useMemo(() => convertCompactToAmllLines(lyrics), [lyrics]);
  const firstStart = lyricLines[0]?.startTime ?? 0;
  const lastEnd = lyricLines.reduce((max, line) => Math.max(max, line.endTime), 0);
  // Edits can push lines past the stored duration, so the bar always covers them
  const durationMs = Math.max(trackDurationMs || 0, lastEnd + PREVIEW_LEAD_IN_MS);

  const clock = usePreviewClock(
    Math.max(0, firstStart - PREVIEW_LEAD_IN_MS),
    durationMs,
  );
  const {
    position: currentTime,
    playing: isPlaying,
    seeking: isSeeking,
    seek,
    playFrom,
    togglePlay,
  } = clock;

  const handleLineClick = useCallback(
    (event: LyricLineMouseEvent) => {
      const line = lyricLines[event.lineIndex];
      if (line?.startTime === undefined) return;
      playFrom(line.startTime);
    },
    [lyricLines, playFrom],
  );

  const progress = Math.min(100, (currentTime / durationMs) * 100);

  const showVideo = listening && Boolean(videoId);
  const toggleListening = () => setListening((prev) => !prev);

  return (
    <div className="flex h-full w-full select-none flex-col font-[family-name:var(--font-inter)] text-white lg:flex-row">
      {showVideo && (
        // Above the lyrics on narrow screens, beside them on wide ones. One
        // gutter from the dialog's edge, so the card's corner nests in its corner.
        <div className="flex shrink-0 p-(--ed-gutter) pb-0 lg:w-[20rem] lg:pr-0 lg:pb-(--ed-gutter)">
          <ListenPanel
            track={track}
            clock={clock}
            small
            onFail={() => setListening(false)}
            // From `lg` the controls are in the card, as in the source
            // comparison; below that the bar over the lyrics has them
            controlsClassName="max-lg:hidden"
          >
            <div className="flex w-full items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? "Pause preview" : "Play preview"}
                className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white text-black transition-colors hover:bg-white/90"
              >
                {isPlaying ? (
                  <Pause className="size-4 fill-current" />
                ) : (
                  <Play className="size-4 translate-x-px fill-current" />
                )}
              </button>
              <div className="flex min-w-0 flex-1 items-center gap-2 text-[11px] font-medium tabular-nums text-white/70">
                <span className="w-8 text-right">{formatTime(currentTime)}</span>
                <div className="relative flex h-6 min-w-0 flex-1 items-center rounded has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/50">
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
                    <div
                      className="h-full rounded-full bg-white/90"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={durationMs}
                    step={100}
                    value={Math.min(currentTime, durationMs)}
                    onChange={(e) => seek(Number(e.target.value))}
                    aria-label="Seek preview"
                    aria-valuetext={`${formatTime(currentTime)} of ${formatTime(durationMs)}`}
                    className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
                  />
                </div>
                <span className="w-8">{formatTime(durationMs)}</span>
              </div>
            </div>
            <ListenButton
              listening={listening}
              onClick={toggleListening}
              label
              className="h-8 px-3 text-xs font-semibold"
            />
            <p className="text-xs text-white/50">
              The preview follows the song on YouTube. Click a line to jump there.
            </p>
          </ListenPanel>
        </div>
      )}

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden p-8 max-lg:p-4 max-lg:pb-20">
        <div className="lyrics-mask lyrics-interactive h-full w-full overflow-hidden">
          <LyricPlayer
            lyricLines={lyricLines}
            currentTime={currentTime}
            isSeeking={isSeeking}
            playing={isPlaying}
            alignAnchor="center"
            alignPosition={0.4}
            enableSpring
            enableBlur
            enableScale
            wordFadeWidth={0.8}
            onLyricLineClick={handleLineClick}
            className="h-full w-full"
          />
        </div>

        <div
          className={cn(
            "absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-white/10 p-1 ring-1 ring-white/15",
            showVideo && "lg:hidden",
          )}
        >
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? "Pause preview" : "Play preview"}
            className="flex size-10 cursor-pointer items-center justify-center rounded-full bg-white text-black transition-colors hover:bg-white/90"
          >
            {isPlaying ? (
              <Pause className="size-4 fill-current" />
            ) : (
              <Play className="size-4 translate-x-px fill-current" />
            )}
          </button>
          <div className="flex items-center gap-2 px-2 text-[11px] font-medium tabular-nums text-white/70">
            <span className="w-8 text-right">{formatTime(currentTime)}</span>
            <div className="group relative flex h-6 w-28 items-center sm:w-56">
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full rounded-full bg-white/90"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <input
                type="range"
                min={0}
                max={durationMs}
                step={100}
                value={Math.min(currentTime, durationMs)}
                onChange={(e) => seek(Number(e.target.value))}
                aria-label="Seek preview"
                aria-valuetext={`${formatTime(currentTime)} of ${formatTime(durationMs)}`}
                className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
              />
            </div>
            <span className="w-8">{formatTime(durationMs)}</span>
          </div>
          {videoId && (
            <ListenButton
              listening={listening}
              onClick={toggleListening}
              className="size-10"
            />
          )}
        </div>
      </div>
    </div>
  );
}
