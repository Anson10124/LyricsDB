"use client";

import { useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Info,
  Loader2,
  Pause,
  Play,
  RotateCw,
} from "lucide-react";
import type {
  LyricsCandidate,
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import { lineStart, payloadEndMs, toEditableLines } from "@repo/lyrics/editor";
import { providerLabel } from "@/components/stats/stats-format";
import { CandidatePreview } from "@/components/track/lyrics-editor/candidate-preview";
import {
  ListenButton,
  ListenPanel,
} from "@/components/track/lyrics-editor/preview-video";
import {
  PREVIEW_LEAD_IN_MS,
  usePreviewClock,
} from "@/components/track/lyrics-editor/use-preview-clock";
import { press, spring } from "@/lib/motion";
import { cn, formatDuration } from "@/lib/utils";

export type LyricsCandidatesState =
  | { status: "loading" }
  | { status: "error"; message: string; canRetry: boolean }
  | { status: "done"; candidates: LyricsCandidate[] };

interface LyricsSourcePickerProps {
  track: SanitizedTrack<TrackRecord>;
  state: LyricsCandidatesState;
  // What the editor holds now, to mark the candidate it came from
  current: SyncedLyricsPayload;
  onUse: (candidate: LyricsCandidate) => void;
  onRefetch: () => void;
  onClose: () => void;
}

const pillButton =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-semibold text-white/85 transition-colors hover:bg-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-40";

function Badge({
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

function CandidateRow({
  candidate,
  rank,
  clock,
  inUse,
  onUse,
}: {
  candidate: LyricsCandidate;
  rank: number;
  clock: ReturnType<typeof usePreviewClock>;
  inUse: boolean;
  onUse: (candidate: LyricsCandidate) => void;
}) {
  const name = providerLabel(candidate.provider);
  return (
    <li
      className={cn(
        // Concentric corners, from the outside in: the card rounds by the
        // dialog's radius minus the gutter, the preview by the card's minus its
        // padding. The details have padding of their own.
        "grid gap-x-3 gap-y-1 rounded-(--ed-card-r) bg-white/[0.04] p-(--ed-card-pad) ring-1 ring-white/10 transition-shadow sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]",
        inUse && "ring-emerald-300/40",
      )}
    >
      <div className="flex min-w-0 flex-col gap-2 p-2">
        <div className="flex items-center gap-2.5">
          <span className="w-5 shrink-0 text-sm font-bold text-white/40 tabular-nums">
            {rank}
          </span>
          <p className="min-w-0 flex-1 truncate font-semibold">{name}</p>
          <p
            className="shrink-0 text-right"
            title="Rated by timing precision, vocal roles, how much of the song is covered, and the source. It can't tell how well the times fit: play the preview for that."
          >
            <span className="text-lg font-bold tabular-nums">{candidate.score}</span>
            <span className="text-xs text-white/45">/100</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge
            className={
              candidate.lyricsType === "word" ? "bg-white/20 text-white" : undefined
            }
          >
            {candidate.lyricsType === "word" ? "Word-synced" : "Line-synced"}
          </Badge>
          <Badge>{candidate.lineCount} lines</Badge>
          {candidate.hasTranslation && <Badge>Translation</Badge>}
          {candidate.hasRomaji && <Badge>Romaji</Badge>}
          {!candidate.isComplete && (
            <Badge className="bg-amber-400/15 text-amber-300">
              May be incomplete
            </Badge>
          )}
        </div>
        <button
          type="button"
          onClick={() => onUse(candidate)}
          disabled={inUse}
          aria-label={inUse ? undefined : `Use the lyrics from ${name}`}
          className={cn(
            pillButton,
            "w-fit sm:mt-auto",
            // Done, not unavailable: keep it readable
            inUse
              ? "bg-emerald-400/10 text-emerald-300 disabled:cursor-default disabled:opacity-100"
              : "hover:bg-white hover:text-black",
          )}
        >
          {inUse && <Check className="size-3.5" />}
          {inUse ? "In the editor" : "Use these"}
        </button>
      </div>
      <CandidatePreview
        lyrics={candidate.lyrics}
        lyricsType={candidate.lyricsType}
        position={clock.position}
        onLineClick={clock.playFrom}
      />
    </li>
  );
}

// The bar under the editor's tabs while the sources are shown, the same height
// as the editor's own toolbar so nothing moves when it takes its place
function PickerBar({
  title,
  onClose,
  onRefetch,
  children,
}: {
  title: string;
  onClose: () => void;
  // Offered once there are results to search again for
  onRefetch?: () => void;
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
          aria-label="Search all sources again"
          title="Search all sources again"
          className={cn(pillButton, "w-8 justify-center px-0")}
        >
          <RotateCw className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function CandidateList({
  track,
  candidates,
  current,
  onUse,
  onRefetch,
  onClose,
}: {
  track: SanitizedTrack<TrackRecord>;
  candidates: LyricsCandidate[];
  current: SyncedLyricsPayload;
  onUse: (candidate: LyricsCandidate) => void;
  onRefetch: () => void;
  onClose: () => void;
}) {
  const { startMs, endMs } = useMemo(() => {
    const starts = candidates.flatMap(({ lyrics }) =>
      toEditableLines(lyrics).map(lineStart),
    );
    return {
      startMs: Math.max(0, Math.min(...starts) - PREVIEW_LEAD_IN_MS),
      endMs: Math.max(
        track.durationMs || 0,
        ...candidates.map(({ lyrics }) => payloadEndMs(lyrics) + PREVIEW_LEAD_IN_MS),
      ),
    };
  }, [candidates, track.durationMs]);

  const clock = usePreviewClock(startMs, endMs);
  const { position, playing } = clock;
  // The song on YouTube takes over as the clock, so the sources can be judged by ear
  const [listening, setListening] = useState(false);
  const videoId = track.youtubeId;
  const showVideo = listening && Boolean(videoId);

  const currentKey = useMemo(() => JSON.stringify(current), [current]);
  const keys = useMemo(
    () => candidates.map(({ lyrics }) => JSON.stringify(lyrics)),
    [candidates],
  );

  const progress = Math.min(100, (position / Math.max(1, endMs)) * 100);
  const hintText = showVideo
    ? "Every preview follows the song on YouTube. Click a line to jump there in all of them."
    : "Every preview follows the same clock, without sound. Click a line to jump there in all of them.";

  const listenButton = (inBar: boolean) =>
    videoId ? (
      <ListenButton
        listening={listening}
        onClick={() => setListening((prev) => !prev)}
        label
        className={cn(
          "h-8 shrink-0 px-3 text-xs font-semibold",
          // Icon only in the bar on phones, where the width goes to the scrubber
          inBar && "max-sm:w-8 max-sm:px-0 max-sm:[&>span]:hidden",
        )}
      />
    ) : null;

  const transport = (
    <div className="flex min-w-0 flex-1 items-center gap-x-3">
      <motion.button
        type="button"
        whileTap={press}
        transition={spring.snappy}
        onClick={clock.togglePlay}
        aria-label={playing ? "Pause previews" : "Play all previews"}
        className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white text-black transition-colors hover:bg-white/90"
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
              className="h-full rounded-full bg-white/90"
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

  const title = `${candidates.length} ${candidates.length === 1 ? "result" : "results"}, best first`;

  return (
    <>
      <PickerBar title={title} onClose={onClose} onRefetch={onRefetch}>
        {/* With the video, the transport is in its card instead */}
        {!showVideo && (
          <>
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-96 sm:gap-3">
              {transport}
              {listenButton(true)}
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
              onFail={() => setListening(false)}
            >
              {transport}
              {listenButton(false)}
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
          {candidates.map((candidate, i) => (
            <CandidateRow
              key={candidate.id}
              candidate={candidate}
              rank={i + 1}
              clock={clock}
              inUse={keys[i] === currentKey}
              onUse={onUse}
            />
          ))}
        </ol>
      </div>
    </>
  );
}

/**
 * Every source's lyrics for the track, best rated first, each with a small preview
 * on one shared clock. Choosing one only loads it into the editor: it is saved with
 * Save, and undo brings the previous lyrics back.
 */
export function LyricsSourcePicker({
  track,
  state,
  current,
  onUse,
  onRefetch,
  onClose,
}: LyricsSourcePickerProps) {
  return (
    <section
      aria-label="Lyrics from every source"
      className="flex min-h-0 flex-1 flex-col"
    >
      {state.status === "done" && state.candidates.length > 0 ? (
        <CandidateList
          track={track}
          candidates={state.candidates}
          current={current}
          onUse={onUse}
          onRefetch={onRefetch}
          onClose={onClose}
        />
      ) : (
        <>
          <PickerBar
            title="Refetch lyrics"
            onClose={onClose}
            onRefetch={state.status === "done" ? onRefetch : undefined}
          />
          {state.status === "loading" ? (
            <p
              role="status"
              className="flex flex-1 items-center justify-center gap-2 px-4 pb-16 text-sm text-white/60"
            >
              <Loader2 className="size-4 animate-spin" />
              Asking every lyrics source. This can take up to 20 seconds…
            </p>
          ) : state.status === "error" ? (
            <div
              role="alert"
              className="flex flex-1 flex-col items-center justify-center gap-3 px-4 pb-16 text-center"
            >
              <p className="flex items-center gap-1.5 text-sm text-red-200">
                <AlertTriangle className="size-4 shrink-0" />
                {state.message}
              </p>
              {state.canRetry && (
                <button type="button" onClick={onRefetch} className={pillButton}>
                  <RotateCw className="size-3.5" />
                  Try again
                </button>
              )}
            </div>
          ) : (
            <p className="m-auto max-w-md px-4 pb-16 text-center text-sm text-white/60">
              No source has synced lyrics for this song right now. If a platform ID
              is missing or wrong, fix it under Platform IDs, save, and try again.
            </p>
          )}
        </>
      )}
    </section>
  );
}
