"use client";

import { useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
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
        "rounded-md bg-white/10 px-1.5 py-0.5 text-[11px] font-medium text-white/70",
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
        // Concentric corners: what the preview inside rounds by (`xl`, then `lg`
        // from `sm`) plus the padding (12px, then 16px)
        "grid gap-x-5 gap-y-3 rounded-[calc(var(--radius-xl)+0.75rem)] bg-white/[0.04] p-3 ring-1 ring-white/10 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] sm:rounded-[calc(var(--radius-lg)+1rem)] sm:p-4",
        inUse && "ring-emerald-300/40",
      )}
    >
      <div className="flex min-w-0 flex-col gap-2">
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
            inUse ? "text-emerald-300" : "hover:bg-white hover:text-black",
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

function CandidateList({
  track,
  candidates,
  current,
  onUse,
}: {
  track: SanitizedTrack<TrackRecord>;
  candidates: LyricsCandidate[];
  current: SyncedLyricsPayload;
  onUse: (candidate: LyricsCandidate) => void;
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

  const listenButton = videoId ? (
    <ListenButton
      listening={listening}
      onClick={() => setListening((prev) => !prev)}
      label
      className="h-8 px-3 text-xs font-semibold"
    />
  ) : null;

  const transport = (
    <div className={cn("flex items-center gap-x-3", showVideo && "w-full")}>
      <motion.button
        type="button"
        whileTap={press}
        transition={spring.snappy}
        onClick={clock.togglePlay}
        aria-label={playing ? "Pause previews" : "Play all previews"}
        className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white text-black transition-colors hover:bg-white/90"
      >
        {playing ? (
          <Pause className="size-4 fill-current" />
        ) : (
          <Play className="size-4 translate-x-px fill-current" />
        )}
      </motion.button>
      <div
        className={cn(
          "flex items-center gap-2 text-[11px] font-medium text-white/70 tabular-nums",
          showVideo && "min-w-0 flex-1",
        )}
      >
        <span className="w-8 text-right">{formatDuration(position)}</span>
        <div
          className={cn(
            "relative flex h-6 items-center rounded has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white/50",
            showVideo ? "min-w-0 flex-1" : "w-28 sm:w-48",
          )}
        >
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
        <span className="w-8">{formatDuration(endMs)}</span>
      </div>
      {!showVideo && listenButton}
    </div>
  );

  const hint = (
    <p
      className={cn(
        "min-w-0 text-xs text-white/50",
        // On phones the card is kept short, so the hint goes
        showVideo ? "max-sm:hidden" : "flex-1 basis-60",
      )}
    >
      {showVideo
        ? "Every preview follows the song on YouTube. Click a line to jump there in all of them."
        : "Every preview follows the same clock, without sound. Click a line to jump there in all of them."}
    </p>
  );

  return (
    // With the video, wide screens give it and the song's details a column of
    // their own, so the list keeps its whole height. Narrower screens scroll
    // the card and the list together.
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        showVideo && "max-lg:overflow-y-auto lg:flex-row",
      )}
    >
      {showVideo ? (
        <div className="px-4 pt-2 pb-4 sm:px-6 max-lg:shrink-0 max-lg:border-b max-lg:border-white/10 lg:flex lg:w-[22rem] lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-white/10 lg:py-4">
          <ListenPanel
            track={track}
            clock={clock}
            onFail={() => setListening(false)}
          >
            {transport}
            {listenButton}
            {hint}
          </ListenPanel>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/10 px-4 pb-3 sm:px-6">
          {transport}
          {hint}
        </div>
      )}

      <ol
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 sm:px-6",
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
      className="flex min-h-0 flex-1 flex-col border-t border-white/10"
    >
      <div className="flex items-center gap-3 px-4 py-3 sm:px-6 border-b border-white/10">
        <button type="button" onClick={onClose} className={pillButton}>
          <ArrowLeft className="size-3.5" />
          Back
        </button>
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {state.status === "done" && state.candidates.length > 0
            ? `${state.candidates.length} ${state.candidates.length === 1 ? "result" : "results"}, best first`
            : "Refetch lyrics"}
        </h3>
        {state.status === "done" && (
          <button
            type="button"
            onClick={onRefetch}
            aria-label="Search all sources again"
            title="Search all sources again"
            className={pillButton}
          >
            <RotateCw className="size-3.5" />
          </button>
        )}
      </div>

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
      ) : state.candidates.length === 0 ? (
        <p className="m-auto max-w-md px-4 pb-16 text-center text-sm text-white/60">
          No source has synced lyrics for this song right now. If a platform ID is
          missing or wrong, fix it under Platform IDs, save, and try again.
        </p>
      ) : (
        <CandidateList
          track={track}
          candidates={state.candidates}
          current={current}
          onUse={onUse}
        />
      )}
    </section>
  );
}
