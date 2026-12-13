"use client";

import { useMemo } from "react";
import { AlertTriangle, Check, Loader2, RotateCw } from "lucide-react";
import type {
  LyricsCandidate,
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import { providerLabel } from "@/components/stats/stats-format";
import { CandidatePreview } from "@/components/track/lyrics-editor/candidate-preview";
import {
  Badge,
  PickerBar,
  pillButton,
  previewCard,
  PreviewList,
  type PreviewClock,
} from "@/components/track/lyrics-editor/preview-list";
import { cn } from "@/lib/utils";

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

function CandidateRow({
  candidate,
  rank,
  clock,
  inUse,
  onUse,
}: {
  candidate: LyricsCandidate;
  rank: number;
  clock: PreviewClock;
  inUse: boolean;
  onUse: (candidate: LyricsCandidate) => void;
}) {
  const name = providerLabel(candidate.provider);
  return (
    <li className={previewCard(inUse)}>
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
            <Badge className="bg-allo-orange/15 text-allo-orange">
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
              ? "bg-allo-green/12 text-allo-green disabled:cursor-default disabled:opacity-100"
              : "hover:bg-primary hover:text-primary-foreground",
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
  const lyrics = useMemo(() => candidates.map((c) => c.lyrics), [candidates]);
  const currentKey = useMemo(() => JSON.stringify(current), [current]);
  const keys = useMemo(() => lyrics.map((l) => JSON.stringify(l)), [lyrics]);

  const title = `${candidates.length} ${candidates.length === 1 ? "result" : "results"}, best first`;

  return (
    <PreviewList
      track={track}
      lyrics={lyrics}
      title={title}
      onClose={onClose}
      onRefetch={onRefetch}
    >
      {(clock) =>
        candidates.map((candidate, i) => (
          <CandidateRow
            key={candidate.id}
            candidate={candidate}
            rank={i + 1}
            clock={clock}
            inUse={keys[i] === currentKey}
            onUse={onUse}
          />
        ))
      }
    </PreviewList>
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
              <p className="flex items-center gap-1.5 text-sm text-allo-red">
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
