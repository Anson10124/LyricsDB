"use client";

import { useEffect, useRef, useState } from "react";
import { Headphones, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import {
  YouTubePlayer,
  type YouTubePlayerHandle,
} from "@/components/youtube-player";
import { cn } from "@/lib/utils";
import type { usePreviewClock } from "./use-preview-clock";

type PreviewClock = ReturnType<typeof usePreviewClock>;

// YouTube's smallest player is 200px each way, so this is as short as it gets
const VIDEO_HEIGHT = "h-[200px]";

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
 * The song on YouTube, in view, as the clock of a preview. It is always on screen
 * while it plays, which YouTube requires. Where it sits is up to the parent: this
 * is the box it is laid over.
 */
export function PreviewVideo({
  videoId,
  title,
  clock,
  onFail,
  className,
}: {
  videoId: string;
  title: string;
  clock: PreviewClock;
  // YouTube can't play this song here
  onFail: () => void;
  className?: string;
}) {
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YouTubePlayerHandle | null>(null);
  const [ready, setReady] = useState(false);

  // The previews go back to their own timer once the video is gone
  const { attachVideo } = clock;
  useEffect(() => () => attachVideo(null), [attachVideo]);

  return (
    <>
      <div
        ref={anchorRef}
        className={cn(
          "relative flex w-[356px] max-w-full shrink-0items-center justify-center overflow-hidden rounded-xl bg-black/50 ring-1 ring-white/10",
          VIDEO_HEIGHT,
          className,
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
      <YouTubePlayer
        ref={playerRef}
        videoId={videoId}
        title={title}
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
