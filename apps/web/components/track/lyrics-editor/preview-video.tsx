"use client";

import { useEffect, useRef, useState } from "react";
import { Headphones, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import type { SanitizedTrack, TrackRecord } from "@repo/types";
import {
  YouTubePlayer,
  type YouTubePlayerHandle,
} from "@/components/youtube-player";
import { cn, formatDuration, uniqueArtists } from "@/lib/utils";
import type { usePreviewClock } from "./use-preview-clock";

type PreviewClock = ReturnType<typeof usePreviewClock>;

export function ListenButton({
  listening,
  onClick,
  label = false,
  className,
}: {
  listening: boolean;
  onClick: () => void;
  // Shows the words next to the icon
  label?: boolean;
  className?: string;
}) {
  const text = listening ? "Stop listening" : "Listen on YouTube";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={listening}
      aria-label={label ? undefined : text}
      title={text}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full transition-colors",
        listening
          ? "bg-white text-black hover:bg-white/90"
          : "bg-white/10 text-white/85 hover:bg-white/20 hover:text-white",
        className,
      )}
    >
      <Headphones className="size-4" />
      {label && <span>{listening ? "Listening" : "Listen"}</span>}
    </button>
  );
}

/**
 * The song on YouTube, in view, as the clock of a preview, with what song it is
 * and, below that, whatever controls the view puts here. The player is always on
 * screen while it plays, which YouTube requires: it is laid over the square box
 * in the card. A column on wide screens; otherwise the player sits beside the
 * details, small on phones (whose controls go under both) and bigger from `sm`.
 */
export function ListenPanel({
  track,
  clock,
  onFail,
  small = false,
  className,
  controlsClassName,
  children,
}: {
  track: SanitizedTrack<TrackRecord>;
  clock: PreviewClock;
  // YouTube can't play this song here
  onFail: () => void;
  // Keeps the player at 100px up to `lg`, rather than growing it from `sm`
  small?: boolean;
  className?: string;
  // For the box around the children, such as to show them only from `lg`
  controlsClassName?: string;
  children?: React.ReactNode;
}) {
  const videoId = track.youtubeId;
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YouTubePlayerHandle | null>(null);
  const [ready, setReady] = useState(false);

  // The previews go back to their own timer once the video is gone
  const { attachVideo } = clock;
  useEffect(() => () => attachVideo(null), [attachVideo]);

  const artists = uniqueArtists(track.artists).join(", ");
  const details = [track.album, formatDuration(track.durationMs)].filter(Boolean);

  if (!videoId) return null;

  return (
    <>
      <aside
        aria-label={`${track.title} on YouTube`}
        // An explicit width: the player is placed from the box's size, which
        // would be 0 in a parent that shrinks to its content
        className={cn(
          // A grid on phones: the player and the details, then the controls
          // across both. From `sm` the details and controls share a column, and
          // from `lg` the card is a column that fills the sidebar.
          // Concentric corners, from the outside in: the card rounds by the
          // dialog's radius minus the gutter, the player by the card's minus its
          // padding. The text has padding of its own, so it isn't cramped.
          "grid w-full grid-cols-[100px_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-(--ed-card-r) bg-white/[0.04] p-(--ed-card-pad) ring-1 ring-white/10 sm:flex sm:flex-row sm:items-stretch sm:gap-4 lg:w-full lg:flex-1 lg:flex-col lg:gap-4",
          className,
        )}
      >
        <div
          ref={anchorRef}
          className={cn(
            "relative flex aspect-square w-[100px] shrink-0 items-center justify-center overflow-hidden rounded-(--ed-inner-r) bg-black ring-1 ring-white/10 lg:w-full",
            small ? "sm:w-[100px]" : "sm:w-56",
          )}
        >
          {!ready && (
            <LoaderCircle
              role="status"
              aria-label="Loading YouTube"
              className="size-5 animate-spin text-white/50"
            />
          )}
        </div>

        <div className="contents sm:flex sm:min-w-0 sm:flex-1 sm:flex-col sm:gap-3 sm:py-1 sm:pr-2 lg:gap-4 lg:px-2 lg:pt-0 lg:pb-2">
          <div className="min-w-0 py-1 pr-1">
            <p className="line-clamp-2 text-sm font-semibold leading-snug sm:text-base">
              {track.title}
            </p>
            <p className="mt-0.5 truncate text-sm text-white/60">
              {artists || "Unknown artist"}
            </p>
            {details.length > 0 && (
              <p className="mt-1 truncate text-xs text-white/40">
                {details.join(" · ")}
              </p>
            )}
          </div>
          {children && (
            // On wide screens the controls sit at the bottom of the card, and
            // whatever height is left over is whitespace above them
            <div
              className={cn(
                "col-span-2 flex min-w-0 flex-col gap-2.5 px-1 pb-1 sm:col-auto sm:gap-3 sm:p-0 lg:mt-auto",
                controlsClassName,
              )}
            >
              {children}
            </div>
          )}
        </div>
      </aside>

      <YouTubePlayer
        ref={playerRef}
        videoId={videoId}
        title={track.title}
        getAnchor={() => anchorRef.current}
        // The editor is above the page, and so must the player be
        elevated
        // The card's own box, which is 100px on phones
        matchAnchor
        getStart={clock.getStart}
        onReady={() => {
          setReady(true);
          attachVideo(playerRef.current);
        }}
        onPlay={() => clock.setPlayingFromVideo(true)}
        onPause={() => clock.setPlayingFromVideo(false)}
        onEnd={clock.finish}
        onFail={() => {
          toast.error("YouTube can't play this song here");
          onFail();
        }}
      />
    </>
  );
}
