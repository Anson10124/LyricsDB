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
 * in the card. A column on wide screens, the player beside the details from `sm`,
 * and stacked on phones.
 */
export function ListenPanel({
  track,
  clock,
  onFail,
  compact = false,
  className,
  children,
}: {
  track: SanitizedTrack<TrackRecord>;
  clock: PreviewClock;
  // YouTube can't play this song here
  onFail: () => void;
  // On phones, the player (at its smallest) and the details sit side by side
  // instead of one above the other, which leaves room for what is next to it
  compact?: boolean;
  className?: string;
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
          "flex w-full gap-4 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/10 sm:max-w-none sm:flex-row sm:items-stretch lg:w-80 lg:max-w-none lg:flex-col lg:gap-3",
          compact ? "max-w-none flex-row" : "max-w-[22rem] flex-col",
          className,
        )}
      >
        <div
          ref={anchorRef}
          className={cn(
            "relative flex aspect-square shrink-0 items-center justify-center overflow-hidden rounded-xl bg-black ring-1 ring-white/10 sm:w-56 sm:max-w-none lg:w-full",
            compact
              ? "w-[200px] self-start"
              : "w-full max-w-[17rem] self-center",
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

        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col gap-3 sm:py-1 sm:pr-2 sm:pl-0 lg:p-1",
            compact ? "py-1 pr-1" : "px-1 pb-1",
          )}
        >
          <div className="min-w-0">
            <p className="line-clamp-2 text-base font-semibold leading-snug">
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
          {children}
        </div>
      </aside>

      <YouTubePlayer
        ref={playerRef}
        videoId={videoId}
        title={track.title}
        getAnchor={() => anchorRef.current}
        // The editor is above the page, and so must the player be
        elevated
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
