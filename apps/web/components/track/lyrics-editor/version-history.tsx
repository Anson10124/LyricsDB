"use client";

import { useMemo } from "react";
import { AlertTriangle, Check, History, Loader2, RotateCw } from "lucide-react";
import type {
  LyricsType,
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import { fromEditableLines, toEditableLines } from "@repo/lyrics/editor";
import { fetchTrackVersions } from "@/lib/api-client";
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

// A version of the track's lyrics, the live one included
export interface HistoryEntry {
  key: string;
  // Counted from the oldest one listed, which is 1
  number: number;
  current: boolean;
  lyrics: SyncedLyricsPayload | null;
  lyricsType: LyricsType | null;
  lyricsProvider: string | null;
  lineCount: number;
  hasTranslation: boolean;
  hasRomaji: boolean;
  // When it went live (the current one) or was replaced (the others), if known
  at: string | null;
  // An admin revert replaced it, not a community edit
  revertedAway: boolean;
}

export type VersionHistoryState =
  | { status: "loading" }
  | { status: "error"; message: string; canRetry: boolean }
  | {
      status: "done";
      // Newest first, the live version on top
      entries: HistoryEntry[];
      // Versions not listed because an edit only changed platform IDs or
      // translations in other languages
      sameLyricsCount: number;
      // Older versions exist than the ones listed
      truncated: boolean;
    };

/**
 * Loads a track's version history in one request. Versions an IDs-only edit
 * replaced have the same lyrics as the next one and are left out; so are the
 * oldest ones, whose lyrics the list doesn't send.
 */
export async function loadVersionHistory(
  track: SanitizedTrack<TrackRecord>,
  liveLyrics: SyncedLyricsPayload | null,
  signal: AbortSignal,
): Promise<Extract<VersionHistoryState, { status: "done" }>> {
  const { versions } = await fetchTrackVersions(track.id, signal);
  const distinct = versions.filter((v) => !v.sameLyricsAsNewer);
  // The list sends the lyrics of the newest ones only: the history stops at
  // the first version it has no lyrics for
  const missing = distinct.findIndex((v) => v.lineCount > 0 && !v.lyrics);
  const shown = missing === -1 ? distinct : distinct.slice(0, missing);

  const current: HistoryEntry = {
    key: "current",
    number: distinct.length + 1,
    current: true,
    lyrics: liveLyrics && liveLyrics.length > 0 ? liveLyrics : null,
    lyricsType: track.lyricsType ?? null,
    lyricsProvider: track.lyricsProvider ?? null,
    lineCount: liveLyrics?.length ?? 0,
    hasTranslation: Boolean(track.hasTranslation),
    hasRomaji: Boolean(track.hasRomaji),
    at: distinct[0]?.replacedAt ?? null,
    revertedAway: false,
  };
  const earlier = shown.map((v, i): HistoryEntry => ({
    key: v.id,
    number: distinct.length - i,
    current: false,
    lyrics: v.lyrics,
    lyricsType: v.lyricsType,
    lyricsProvider: v.lyricsProvider,
    lineCount: v.lineCount,
    hasTranslation: v.hasTranslation,
    hasRomaji: v.hasRomaji,
    at: v.replacedAt,
    revertedAway: v.changed.includes("revert"),
  }));

  return {
    status: "done",
    entries: [current, ...earlier],
    sameLyricsCount: versions.length - distinct.length,
    // The API lists at most 100 revisions
    truncated: distinct.length > shown.length || versions.length >= 100,
  };
}

const relativeTime = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
const fullDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});
const shortDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
];

// Lyrics as the editor would save them, so a version loaded into it still
// matches its entry
function editorKey(lyrics: SyncedLyricsPayload): string {
  return JSON.stringify(fromEditableLines(toEditableLines(lyrics)));
}

// "3 hours ago", or the date once it is over a month back
function formatWhen(iso: string): string {
  const at = new Date(iso);
  const elapsed = Date.now() - at.getTime();
  if (elapsed > 30 * UNITS[0]![1]) return shortDate.format(at);
  for (const [unit, ms] of UNITS) {
    if (elapsed >= ms) return relativeTime.format(-Math.floor(elapsed / ms), unit);
  }
  return "just now";
}

function sourceLabel(provider: string | null): string {
  if (!provider) return "Unknown source";
  if (provider.toLowerCase() === "community") return "Community edit";
  return `From ${providerLabel(provider)}`;
}

function VersionRow({
  entry,
  clock,
  inUse,
  onUse,
}: {
  entry: HistoryEntry;
  clock: PreviewClock;
  inUse: boolean;
  onUse: (entry: HistoryEntry) => void;
}) {
  const title = entry.current
    ? "Current version"
    : entry.at
      ? `Replaced ${formatWhen(entry.at)}`
      : "Earlier version";
  const detail = entry.current
    ? entry.at && `Live since ${formatWhen(entry.at)}`
    : entry.revertedAway && "Undone by an admin";

  return (
    <li className={previewCard(inUse)}>
      <div className="flex min-w-0 flex-col gap-2 p-2">
        <div className="flex items-center gap-2.5">
          <span className="shrink-0 text-sm font-bold text-white/40 tabular-nums">
            v{entry.number}
          </span>
          <p
            className="min-w-0 flex-1 truncate font-semibold"
            title={entry.at ? fullDate.format(new Date(entry.at)) : undefined}
          >
            {title}
          </p>
        </div>
        <p className="truncate text-xs text-white/55">
          {sourceLabel(entry.lyricsProvider)}
          {detail && <> - {detail}</>}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {entry.lyrics ? (
            <>
              <Badge
                className={
                  entry.lyricsType === "word" ? "bg-white/20 text-white" : undefined
                }
              >
                {entry.lyricsType === "word" ? "Word-synced" : "Line-synced"}
              </Badge>
              <Badge>{entry.lineCount} lines</Badge>
              {entry.hasTranslation && <Badge>Translation</Badge>}
              {entry.hasRomaji && <Badge>Romaji</Badge>}
            </>
          ) : (
            <Badge>No synced lyrics</Badge>
          )}
        </div>
        {entry.lyrics && (
          <button
            type="button"
            onClick={() => onUse(entry)}
            disabled={inUse}
            aria-label={inUse ? undefined : `Load version ${entry.number} into the editor`}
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
            {inUse ? "In the editor" : "Use this version"}
          </button>
        )}
      </div>
      {entry.lyrics ? (
        <CandidatePreview
          lyrics={entry.lyrics}
          lyricsType={entry.lyricsType ?? "line"}
          position={clock.position}
          onLineClick={clock.playFrom}
        />
      ) : (
        <div className="flex h-44 items-center justify-center rounded-(--ed-inner-r) bg-black/30 px-4 text-center text-xs text-white/45 ring-1 ring-white/5">
          This version had no synced lyrics.
        </div>
      )}
    </li>
  );
}

function VersionList({
  track,
  state,
  current,
  onUse,
  onReload,
  onClose,
}: {
  track: SanitizedTrack<TrackRecord>;
  state: Extract<VersionHistoryState, { status: "done" }>;
  current: SyncedLyricsPayload;
  onUse: (entry: HistoryEntry) => void;
  onReload: () => void;
  onClose: () => void;
}) {
  const { entries, sameLyricsCount, truncated } = state;
  const lyrics = useMemo(
    () => entries.flatMap((e) => (e.lyrics ? [e.lyrics] : [])),
    [entries],
  );
  const currentKey = useMemo(() => JSON.stringify(current), [current]);
  const keys = useMemo(
    () => entries.map((e) => (e.lyrics ? editorKey(e.lyrics) : null)),
    [entries],
  );

  const earlier = entries.length - 1;
  const title = `${earlier} earlier ${earlier === 1 ? "version" : "versions"}, newest first`;

  return (
    <PreviewList
      track={track}
      lyrics={lyrics}
      title={title}
      onClose={onClose}
      onRefetch={onReload}
      refetchLabel="Load the history again"
    >
      {(clock) => (
        <>
          {entries.map((entry, i) => (
            <VersionRow
              key={entry.key}
              entry={entry}
              clock={clock}
              inUse={keys[i] === currentKey}
              onUse={onUse}
            />
          ))}
          {(sameLyricsCount > 0 || truncated) && (
            <li className="px-2 pb-2 text-xs text-white/45">
              {sameLyricsCount > 0 &&
                `${sameLyricsCount} ${sameLyricsCount === 1 ? "edit" : "edits"} only changed platform IDs or other languages, so ${sameLyricsCount === 1 ? "it isn't" : "they aren't"} listed. `}
              {truncated && "Older versions aren't shown."}
            </li>
          )}
        </>
      )}
    </PreviewList>
  );
}

/**
 * The track's earlier lyrics, kept each time an edit replaced them, newest first
 * and each with a preview on one shared clock. Choosing one only loads it into
 * the editor: Save restores it (as an edit of its own), and undo goes back.
 */
export function VersionHistory({
  track,
  state,
  current,
  onUse,
  onReload,
  onClose,
}: {
  track: SanitizedTrack<TrackRecord>;
  state: VersionHistoryState;
  // What the editor holds now, to mark the version it matches
  current: SyncedLyricsPayload;
  onUse: (entry: HistoryEntry) => void;
  onReload: () => void;
  onClose: () => void;
}) {
  return (
    <section aria-label="Version history" className="flex min-h-0 flex-1 flex-col">
      {state.status === "done" && state.entries.length > 1 ? (
        <VersionList
          track={track}
          state={state}
          current={current}
          onUse={onUse}
          onReload={onReload}
          onClose={onClose}
        />
      ) : (
        <>
          <PickerBar
            title="Version history"
            onClose={onClose}
            onRefetch={state.status === "done" ? onReload : undefined}
            refetchLabel="Load the history again"
          />
          {state.status === "loading" ? (
            <p
              role="status"
              className="flex flex-1 items-center justify-center gap-2 px-4 pb-16 text-sm text-white/60"
            >
              <Loader2 className="size-4 animate-spin" />
              Loading earlier versions…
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
                <button type="button" onClick={onReload} className={pillButton}>
                  <RotateCw className="size-3.5" />
                  Try again
                </button>
              )}
            </div>
          ) : (
            <div className="m-auto flex max-w-md flex-col items-center gap-3 px-4 pb-16 text-center">
              <History className="size-6 text-white/30" />
              <p className="text-sm text-white/60">
                {state.sameLyricsCount > 0
                  ? "This track's lyrics haven't changed yet: its edits so far only changed platform IDs or other languages."
                  : "This track's lyrics haven't been edited yet."}{" "}
                Every time an edit is saved, the version it replaces is kept here
                and can be restored.
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
