"use client";

import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { ArrowLeft, Info, Pause, Play, RotateCw } from "lucide-react";
import type { SanitizedTrack, SyncedLyricsPayload, TrackRecord } from "@repo/types";
import { lineStart, payloadEndMs, toEditableLines } from "@repo/lyrics/editor";
import { ListenPanel } from "@/components/track/lyrics-editor/preview-video";
import {
  PREVIEW_LEAD_IN_MS,
  usePreviewClock,
} from "@/components/track/lyrics-editor/use-preview-clock";
import { press, spring } from "@/lib/motion";
import { cn, formatDuration } from "@/lib/utils";

export type PreviewClock = ReturnType<typeof usePreviewClock>;

export const pillButton =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-semibold text-white/85 transition-colors hover:bg-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-40";

export function Badge({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/70",
        className,
      )}
    >
      {children}
    </span>
  );
}

// The card each lyrics preview sits in. Concentric corners, from the outside in:
// the card rounds by the dialog's radius minus the gutter, the preview by the
// card's minus its padding. The details have padding of their own.
export const previewCard = (highlighted: boolean) =>
  cn(
    "grid gap-x-3 gap-y-1 rounded-(--ed-card-r) bg-white/[0.04] p-(--ed-card-pad) ring-1 ring-white/10 transition-shadow sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]",
    highlighted && "ring-allo-green/50",
  );

// The bar under the editor's tabs while a list of lyrics is shown, the same
// height as the editor's own toolbar so nothing moves when it takes its place
export function PickerBar({
  title,
  onClose,
  onRefetch,
  refetchLabel = "Search all sources again",
  children,
}: {
  title: string;
  onClose: () => void;
  // Offered once there are results to load again
  onRefetch?: () => void;
  refetchLabel?: string;
  // The previews' transport, between the title and the refresh button
  children?: React.ReactNode;
}) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-4 sm:gap-3 sm:px-6">
      <button
        type="button"
        onClick={onClose}
        aria-label="Back to the lyrics"
        className={cn(pillButton, "max-sm:w-8 max-sm:justify-center max-sm:px-0")}
      >
        <ArrowLeft className="size-3.5" />
        <span className="max-sm:hidden">Back</span>
      </button>
      <h3 className="min-w-0 shrink truncate text-sm font-semibold max-sm:hidden">
        {title}
      </h3>
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
        {children}
      </div>
      {onRefetch && (
        <button
          type="button"
          onClick={onRefetch}
          aria-label={refetchLabel}
          title={refetchLabel}
          className={cn(pillButton, "w-8 justify-center px-0")}
        >
          <RotateCw className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/**
 * A list of lyrics previews that all follow one clock: the song on YouTube when
 * the track has a video, or a silent timer. `lyrics` sets how long the clock
 * runs; `children` draws the list's items with the clock.
 */
export function PreviewList({
  track,
  lyrics,
  title,
  onClose,
  onRefetch,
  refetchLabel,
  children,
}: {
  track: SanitizedTrack<TrackRecord>;
  lyrics: SyncedLyricsPayload[];
  title: string;
  onClose: () => void;
  onRefetch?: () => void;
  refetchLabel?: string;
  children: (clock: PreviewClock) => React.ReactNode;
}) {
  const { startMs, endMs } = useMemo(() => {
    const starts = lyrics.flatMap((payload) => toEditableLines(payload).map(lineStart));
    return {
      startMs: starts.length
        ? Math.max(0, Math.min(...starts) - PREVIEW_LEAD_IN_MS)
        : 0,
      endMs: Math.max(
        track.durationMs || 0,
        ...lyrics.map((payload) => payloadEndMs(payload) + PREVIEW_LEAD_IN_MS),
      ),
    };
  }, [lyrics, track.durationMs]);

  const videoId = track.youtubeId;
  // The song on YouTube is the clock, so the lyrics can be judged by ear. It
  // waits for play; without a video the previews play silently on their own.
  const clock = usePreviewClock(startMs, endMs, { autoPlay: !videoId });
  const { position, playing } = clock;
  // YouTube couldn't play the song, so the previews go back to their own timer
  const [videoFailed, setVideoFailed] = useState(false);
  const showVideo = Boolean(videoId) && !videoFailed;

  const progress = Math.min(100, (position / Math.max(1, endMs)) * 100);
  const hintText = showVideo
    ? "Every preview follows the song on YouTube. Click a line to jump there in all of them."
    : "Every preview follows the same clock, without sound. Click a line to jump there in all of them.";

  const transport = (
    <div className="flex min-w-0 flex-1 items-center gap-x-3">
      <motion.button
        type="button"
        whileTap={press}
        transition={spring.bouncy}
        onClick={clock.togglePlay}
        aria-label={playing ? "Pause previews" : "Play all previews"}
        className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-[filter] hover:brightness-105"
      >
        {playing ? (
          <Pause className="size-4 fill-current" />
        ) : (
          <Play className="size-4 translate-x-px fill-current" />
        )}
      </motion.button>
      <div className="flex min-w-0 flex-1 items-center gap-2 text-[11px] font-medium text-white/70 tabular-nums">
        <span className="w-8 shrink-0 text-right">{formatDuration(position)}</span>
        <div className="relative flex h-6 min-w-0 flex-1 items-center rounded-full has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/50">
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${progress}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={endMs}
            step={100}
            value={Math.min(position, endMs)}
            onChange={(e) => clock.seek(Number(e.target.value))}
            aria-label="Seek previews"
            aria-valuetext={`${formatDuration(position)} of ${formatDuration(endMs)}`}
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
          />
        </div>
        <span className="w-8 shrink-0">{formatDuration(endMs)}</span>
      </div>
    </div>
  );

  return (
    <>
      <PickerBar
        title={title}
        onClose={onClose}
        onRefetch={onRefetch}
        refetchLabel={refetchLabel}
      >
        {/* With the video, the transport is in its card instead */}
        {!showVideo && (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-96 sm:gap-3">
              {transport}
            </div>
            <p className="min-w-0 flex-1 truncate text-xs text-white/50 max-xl:hidden">
              {hintText}
            </p>
            <span
              title={hintText}
              aria-label={hintText}
              role="img"
              className="ml-auto flex size-8 shrink-0 items-center justify-center text-white/40 max-sm:hidden xl:hidden"
            >
              <Info className="size-4" />
            </span>
          </>
        )}
      </PickerBar>

      {/* With the video, wide screens give it and the song's details a column
          of their own, so the list keeps its whole height. Narrower screens
          scroll the card and the list together. */}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          showVideo && "max-lg:overflow-y-auto lg:flex-row",
        )}
      >
        {showVideo && (
          <div className="p-(--ed-gutter) max-lg:shrink-0 max-lg:pb-0 lg:flex lg:w-[22rem] lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:pr-0">
            <ListenPanel
              track={track}
              clock={clock}
              onFail={() => setVideoFailed(true)}
            >
              {transport}
              <p className="min-w-0 text-xs text-white/50 max-sm:hidden">{hintText}</p>
            </ListenPanel>
          </div>
        )}

        <ol
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-(--ed-gutter) overflow-y-auto p-(--ed-gutter)",
            showVideo && "max-lg:flex-none max-lg:overflow-visible",
          )}
        >
          {children(clock)}
        </ol>
      </div>
    </>
  );
}
