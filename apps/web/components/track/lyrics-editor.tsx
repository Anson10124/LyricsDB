"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { DragDropContext, type DropResult } from "@hello-pangea/dnd";
import { Loader2, Redo2, RefreshCw, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import type {
  LyricsCandidate,
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import {
  editedLyricsType,
  fromEditableLines,
  lineStart,
  moveAnnotation,
  setLineStart,
  setLineText,
  shiftLines,
  toEditableLines,
  type AnnotationField,
  type EditableLine,
} from "@repo/lyrics/editor";
import {
  editTrack,
  fetchLyricsCandidates,
  LyricsCandidatesError,
  PlatformSearchError,
  searchPlatformId,
  TrackEditError,
  type TrackEdit,
  type TrackIdField,
} from "@/lib/api-client";
import { AnnotationColumn } from "@/components/track/lyrics-editor/annotation-column";
import { ANNOTATION_LABELS } from "@/components/track/lyrics-editor/annotation-labels";
import {
  ID_FIELDS,
  initialIds,
  type IdFieldConfig,
} from "@/components/track/lyrics-editor/id-fields";
import { IdRow } from "@/components/track/lyrics-editor/id-row";
import { LineRow } from "@/components/track/lyrics-editor/line-row";
import {
  LyricsSourcePicker,
  type LyricsCandidatesState,
} from "@/components/track/lyrics-editor/lyrics-source-picker";
import { rowStripes } from "@/components/track/lyrics-editor/row-layout";
import { SongReference } from "@/components/track/lyrics-editor/song-reference";
import { useEditorHistory } from "@/components/track/lyrics-editor/use-editor-history";
import { providerLabel } from "@/components/stats/stats-format";
import { LyricsPreview } from "@/components/track/lyrics-preview";
import {
  PlatformMatchPanel,
  type PlatformSearchState,
} from "@/components/track/platform-match-panel";
import { fade, press, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

interface LyricsEditorProps {
  open: boolean;
  track: SanitizedTrack<TrackRecord>;
  lyrics: SyncedLyricsPayload | null;
  onClose: () => void;
  onSaved: (
    track: SanitizedTrack<TrackRecord>,
    lyrics: SyncedLyricsPayload | null,
  ) => void;
  // Runs a fresh Turnstile challenge (undefined when human verification is off)
  getTurnstileToken: (action: string) => Promise<string | undefined>;
}

type EditorTab = "lyrics" | "preview" | "ids";

// Text fields keep the browser's own undo for the text being typed
function isTextField(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return !target.readOnly;
  if (!(target instanceof HTMLInputElement) || target.readOnly) return false;
  return ["text", "search", "url", "email", "tel", "password", "number"].includes(
    target.type,
  );
}

// ---------- Editor ----------

export function LyricsEditor({
  open,
  track,
  lyrics,
  onClose,
  onSaved,
  getTurnstileToken,
}: LyricsEditorProps) {
  const [tab, setTab] = useState<EditorTab>("lyrics");
  const {
    rows,
    offset,
    canUndo,
    canRedo,
    setRows,
    setOffset,
    undo,
    redo,
    breakMerge,
    replaceLyrics,
    resetHistory,
  } = useEditorHistory(lyrics);
  const [offsetDraft, setOffsetDraft] = useState("0");
  const [ids, setIds] = useState(() => initialIds(track));
  // Platform searches for empty IDs, kept while the editor is open so reopening
  // a panel doesn't search again. One panel shows at a time.
  const [searches, setSearches] = useState<
    Partial<Record<TrackIdField, PlatformSearchState>>
  >({});
  const [openSearch, setOpenSearch] = useState<TrackIdField | null>(null);
  const searchRequests = useRef(new Map<TrackIdField, AbortController>());
  // Every source's lyrics, kept while the editor is open so the list can be
  // reopened without fetching again
  const [candidates, setCandidates] = useState<LyricsCandidatesState | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const candidatesRequest = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; trackId?: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  // Small screens show one annotation column at a time
  const [mobileColumn, setMobileColumn] = useState<AnnotationField>("translation");

  // Reset to the track's current state every time the editor opens
  useEffect(() => {
    if (!open) return;
    setTab("lyrics");
    resetHistory(lyrics);
    setOffsetDraft("0");
    setIds(initialIds(track));
    setError(null);
    setMobileColumn("translation");
    // A saved edit can change which IDs are rejected or taken, so search afresh
    for (const request of searchRequests.current.values()) request.abort();
    searchRequests.current.clear();
    setSearches({});
    setOpenSearch(null);
    candidatesRequest.current?.abort();
    setCandidates(null);
    setPickerOpen(false);
  }, [open, lyrics, track, resetHistory]);

  // Nothing needs to keep loading once the editor is closed
  useEffect(() => {
    if (!open) candidatesRequest.current?.abort();
  }, [open]);

  useEffect(() => {
    const requests = searchRequests.current;
    return () => {
      for (const request of requests.values()) request.abort();
      candidatesRequest.current?.abort();
    };
  }, []);

  const fetchCandidates = useCallback(() => {
    candidatesRequest.current?.abort();
    const request = new AbortController();
    candidatesRequest.current = request;
    setCandidates({ status: "loading" });

    fetchLyricsCandidates(track.id, request.signal)
      .then((result) => {
        if (request.signal.aborted) return;
        setCandidates({ status: "done", candidates: result.candidates });
      })
      .catch((err: unknown) => {
        if (request.signal.aborted) return;
        const status = err instanceof LyricsCandidatesError ? err.status : 0;
        setCandidates({
          status: "error",
          message:
            err instanceof Error && status
              ? err.message
              : "Couldn't fetch the lyrics. Check your connection and try again.",
          // A missing or verified track won't change on retry
          canRetry: status !== 404 && status !== 409,
        });
      });
  }, [track.id]);

  // Opens the list of every source's lyrics, fetching it unless it is already here
  const openPicker = () => {
    setPickerOpen(true);
    if (!candidates || candidates.status === "error") fetchCandidates();
  };

  const pickCandidate = (candidate: LyricsCandidate) => {
    replaceLyrics(candidate.lyrics);
    setPickerOpen(false);
    toast.success(`Loaded the lyrics from ${providerLabel(candidate.provider)}.`, {
      description: "Nothing is saved yet. Press Save to keep them, or undo.",
    });
  };

  // Opens a platform's results, searching unless they are already here (or
  // `again` asks for a retry)
  const searchPlatform = useCallback(
    (config: IdFieldConfig, again = false) => {
      const { field, platform } = config;
      if (!platform) return;
      setOpenSearch(field);
      const current = searches[field];
      if (!again && current && current.status !== "error") return;

      searchRequests.current.get(field)?.abort();
      const request = new AbortController();
      searchRequests.current.set(field, request);
      setSearches((prev) => ({ ...prev, [field]: { status: "loading" } }));

      searchPlatformId(track.id, platform, request.signal)
        .then(({ results }) => {
          setSearches((prev) => ({ ...prev, [field]: { status: "done", results } }));
        })
        .catch((err: unknown) => {
          if (request.signal.aborted) return;
          const status = err instanceof PlatformSearchError ? err.status : 0;
          setSearches((prev) => ({
            ...prev,
            [field]: {
              status: "error",
              message:
                err instanceof Error && status
                  ? err.message
                  : "The search didn't work. Check your connection and try again.",
              // A missing or verified track won't change on retry
              canRetry: status !== 400 && status !== 404 && status !== 409,
            },
          }));
        })
        .finally(() => {
          if (searchRequests.current.get(field) === request) {
            searchRequests.current.delete(field);
          }
        });
    },
    [searches, track.id],
  );

  const original = useMemo(
    () => JSON.stringify(fromEditableLines(toEditableLines(lyrics ?? []))),
    [lyrics],
  );
  const editedPayload = useMemo(
    () => fromEditableLines(shiftLines(rows.map((r) => r.line), offset)),
    [rows, offset],
  );
  const lyricsChanged = JSON.stringify(editedPayload) !== original;
  const idChanges = useMemo(() => {
    const changes: Partial<Record<TrackIdField, string | null>> = {};
    for (const { field } of ID_FIELDS) {
      const next = ids[field].trim();
      if (next !== (track[field] ?? "")) changes[field] = next || null;
    }
    return changes;
  }, [ids, track]);
  const idsChanged = Object.keys(idChanges).length > 0;
  const dirty = lyricsChanged || idsChanged;

  const translations = useMemo(() => rows.map((r) => r.line.translation), [rows]);
  const romaji = useMemo(() => rows.map((r) => r.line.romaji), [rows]);
  const showRomaji = romaji.some(Boolean);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (dirty && !window.confirm("Discard your changes?")) return;
    onClose();
  }, [dirty, onClose, saving]);

  const showPicker = tab === "lyrics" && pickerOpen && candidates !== null;
  // Whether the tab shown works on the editor's lines
  const editing = tab !== "ids" && !showPicker;

  // Undo can change the offset, so the box follows it
  useEffect(() => setOffsetDraft(String(offset)), [offset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // Escape also cancels a keyboard drag; don't close the editor then
      if (e.key === "Escape" && !dragging) {
        // An open results panel closes first
        if (tab === "ids" && openSearch) setOpenSearch(null);
        else if (tab === "lyrics" && pickerOpen) setPickerOpen(false);
        else requestClose();
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return;
      if (dragging || saving || !editing || isTextField(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (key === "y" && !e.shiftKey) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, requestClose, dragging, saving, tab, editing, undo, redo, openSearch, pickerOpen]);

  // ----- Row edits (stable callbacks so unchanged rows don't re-render) -----

  const updateLine = useCallback(
    (
      index: number,
      update: (line: EditableLine) => EditableLine,
      mergeKey: string | null = null,
    ) =>
      setRows(
        (prev) =>
          prev.map((row, i) => (i === index ? { ...row, line: update(row.line) } : row)),
        mergeKey,
      ),
    [setRows],
  );
  // A new time that passes a neighbour moves the line into time order, so the
  // saved lyrics never go backwards
  const onStart = useCallback(
    (index: number, ms: number) =>
      setRows((prev) => {
        const row = prev[index];
        if (!row) return prev;
        const moved = { ...row, line: setLineStart(row.line, ms) };
        const start = lineStart(moved.line);
        const before = prev[index - 1];
        const after = prev[index + 1];
        const inOrder =
          (!before || lineStart(before.line) <= start) &&
          (!after || start <= lineStart(after.line));
        if (inOrder) return prev.map((r, i) => (i === index ? moved : r));

        const rest = prev.filter((_, i) => i !== index);
        const at = rest.findIndex((r) => lineStart(r.line) > start);
        rest.splice(at === -1 ? rest.length : at, 0, moved);
        return rest;
      }),
    [setRows],
  );
  const lineSynced =
    editedLyricsType(editedPayload, lyrics, track.lyricsType) === "line";
  const onText = useCallback(
    (index: number, text: string) =>
      updateLine(index, (l) => setLineText(l, text, { lineSynced })),
    [updateLine, lineSynced],
  );
  const onAnnotation = useCallback(
    (index: number, field: AnnotationField, value: string) =>
      updateLine(index, (l) => ({ ...l, [field]: value }), `${field}:${index}`),
    [updateLine],
  );
  const onDuet = useCallback(
    (index: number) => updateLine(index, (l) => ({ ...l, duet: !l.duet })),
    [updateLine],
  );
  const onBg = useCallback(
    (index: number) => updateLine(index, (l) => ({ ...l, bg: !l.bg })),
    [updateLine],
  );
  const onRemove = useCallback(
    (index: number) => setRows((prev) => prev.filter((_, i) => i !== index)),
    [setRows],
  );

  const handleDragEnd = (result: DropResult) => {
    setDragging(false);
    const { source, destination } = result;
    if (!destination || destination.droppableId !== source.droppableId) return;
    if (destination.index === source.index) return;
    const field = source.droppableId as AnnotationField;
    setRows((prev) => {
      const moved = moveAnnotation(
        prev.map((r) => r.line),
        field,
        source.index,
        destination.index,
      );
      return prev.map((row, i) => ({ ...row, line: moved[i]! }));
    });
  };

  const commitOffset = () => {
    const parsed = Number(offsetDraft.trim() || "0");
    if (!Number.isFinite(parsed)) {
      setOffsetDraft(String(offset));
      return;
    }
    const next = Math.round(parsed);
    setOffsetDraft(String(next));
    if (next !== offset) setOffset(next);
  };

  const handleSave = async () => {
    if (!dirty || saving) return;
    if (lyricsChanged && rows.length === 0) {
      toast.error("Lyrics can't be empty. Keep at least one line.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const edit: TrackEdit = {
        baseUpdatedAt: new Date(track.updatedAt).toISOString(),
        ...(lyricsChanged ? { lyrics: editedPayload } : {}),
        ...(idsChanged ? { ids: idChanges } : {}),
      };
      const token = await getTurnstileToken("edit-track");
      const updated = await editTrack(track.id, edit, token);
      onSaved(updated, lyricsChanged ? editedPayload : lyrics);
      toast.success("Thanks! Your edit is live.");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to save your edit.";
      setError({
        message,
        trackId: err instanceof TrackEditError ? err.trackId : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  // Which annotation columns show on small screens (all show from `sm` up)
  const columnVisibility = (field: AnnotationField) =>
    showRomaji && mobileColumn !== field ? "hidden sm:block" : "";

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            onClick={requestClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />

          <motion.div
            key="editor"
            role="dialog"
            aria-modal="true"
            aria-label="Edit lyrics"
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            transition={spring.soft}
            // Solid background, no backdrop-filter: the drag-and-drop lists
            // need fixed positioning relative to the viewport
            className="relative flex h-[94dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-[28px] bg-zinc-900 text-white shadow-2xl ring-1 ring-white/10 sm:h-[88dvh] sm:rounded-[28px]"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-white/10 px-4 pt-4 pb-3 sm:px-6">
              <div className="min-w-0">
                <h2 className="text-lg font-bold tracking-tight">Edit lyrics</h2>
                <p className="truncate text-xs text-white/55">
                  {track.title} · {track.artists?.join(", ")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {editing &&
                  (
                    [
                      ["Undo", "Ctrl+Z", Undo2, undo, canUndo],
                      ["Redo", "Ctrl+Shift+Z", Redo2, redo, canRedo],
                    ] as const
                  ).map(([label, shortcut, Icon, action, enabled]) => (
                    <motion.button
                      key={label}
                      type="button"
                      whileTap={enabled ? press : undefined}
                      transition={spring.snappy}
                      onClick={action}
                      disabled={!enabled}
                      aria-label={label}
                      aria-keyshortcuts={shortcut.replace("Ctrl", "Control")}
                      title={`${label} (${shortcut})`}
                      className="flex size-9 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/70 transition-colors hover:bg-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white/10 disabled:hover:text-white/70"
                    >
                      <Icon className="size-4" />
                    </motion.button>
                  ))}
                <motion.button
                  type="button"
                  whileTap={press}
                  transition={spring.snappy}
                  onClick={handleSave}
                  disabled={!dirty || saving}
                  className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                >
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  {saving ? "Saving…" : "Save"}
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={press}
                  transition={spring.snappy}
                  onClick={requestClose}
                  aria-label="Close editor"
                  className="flex size-9 items-center justify-center rounded-full bg-white/10 text-white/70 transition-colors hover:bg-white/20 hover:text-white cursor-pointer"
                >
                  <X className="size-4" />
                </motion.button>
              </div>
            </div>

            {/* Tabs and toolbar */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
              <div
                role="tablist"
                aria-label="Editor section"
                className="flex gap-1 rounded-2xl bg-white/5 p-1 ring-1 ring-white/10"
              >
                {(
                  [
                    ["lyrics", "Lyrics", false],
                    ["preview", "Preview", !lyrics && rows.length === 0],
                    ["ids", "Platform IDs", false],
                  ] as const
                ).map(([key, label, disabled]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    disabled={disabled}
                    onClick={() => setTab(key)}
                    className={cn(
                      "rounded-xl px-3.5 py-1.5 text-sm font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40",
                      tab === key
                        ? "bg-white/15 text-white"
                        : "text-white/55 hover:text-white",
                    )}
                  >
                    {label}
                    {key === "ids" && idsChanged && (
                      <span className="ml-1.5 inline-block size-1.5 rounded-full bg-primary align-middle" />
                    )}
                  </button>
                ))}
              </div>

              {editing && rows.length > 0 && (
                <label className="flex items-center gap-2 text-sm">
                  <span className="font-semibold">Offset</span>
                  <input
                    value={offsetDraft}
                    onChange={(e) => setOffsetDraft(e.target.value)}
                    onBlur={commitOffset}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                    }}
                    inputMode="numeric"
                    aria-describedby="offset-hint"
                    className="w-20 rounded-lg bg-white/5 px-2.5 py-1.5 font-mono text-sm tabular-nums ring-1 ring-white/10 focus:ring-white/30 focus:outline-none"
                  />
                  <span id="offset-hint" className="text-xs text-white/45">
                    ms · positive = later
                  </span>
                </label>
              )}

              {tab === "lyrics" && !showPicker && (
                <motion.button
                  type="button"
                  whileTap={press}
                  transition={spring.snappy}
                  onClick={openPicker}
                  title="Fetch this song's lyrics from every source and choose between them"
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-white/10 px-3.5 py-2 text-sm font-medium text-white/80 transition-colors hover:bg-white/20 hover:text-white sm:ml-auto"
                >
                  <RefreshCw className="size-4" />
                  Refetch
                </motion.button>
              )}

              {tab === "lyrics" && !showPicker && showRomaji && (
                <div
                  role="radiogroup"
                  aria-label="Column to show"
                  className="flex gap-1 rounded-xl bg-white/5 p-0.5 ring-1 ring-white/10 sm:hidden"
                >
                  {(["translation", "romaji"] as const).map((field) => (
                    <button
                      key={field}
                      type="button"
                      role="radio"
                      aria-checked={mobileColumn === field}
                      onClick={() => setMobileColumn(field)}
                      className={cn(
                        "rounded-lg px-2.5 py-1 text-xs font-medium",
                        mobileColumn === field
                          ? "bg-white/15 text-white"
                          : "text-white/55",
                      )}
                    >
                      {ANNOTATION_LABELS[field]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="mx-4 mb-2 rounded-xl bg-red-500/15 px-3.5 py-2.5 text-sm text-red-200 ring-1 ring-red-400/25 sm:mx-6"
              >
                {error.message}{" "}
                {error.trackId && (
                  <Link
                    href={`/track/${error.trackId}`}
                    className="font-semibold underline underline-offset-2"
                  >
                    Open that track
                  </Link>
                )}
              </div>
            )}

            {/* Body */}
            {tab === "preview" ? (
              <div className="min-h-0 flex-1 border-t border-white/10">
                {rows.length === 0 ? (
                  <p className="py-16 text-center text-sm text-white/50">
                    Every line was deleted. Close the editor to start over.
                  </p>
                ) : (
                  <LyricsPreview
                    lyrics={editedPayload}
                    durationMs={track.durationMs}
                    videoId={track.youtubeId}
                    title={track.title}
                  />
                )}
              </div>
            ) : showPicker ? (
              <LyricsSourcePicker
                track={track}
                state={candidates}
                current={editedPayload}
                onUse={pickCandidate}
                onRefetch={fetchCandidates}
                onClose={() => setPickerOpen(false)}
              />
            ) : tab === "lyrics" && !lyrics && rows.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-4 border-t border-white/10 px-4 pb-16 text-center">
                <p className="max-w-md text-sm text-white/60">
                  This track has no synced lyrics yet. Refetch to look for them in
                  every source.
                </p>
              </div>
            ) : tab === "lyrics" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex gap-2 border-y border-white/10 px-3 py-2 text-xs font-semibold text-white/50 sm:px-5">
                  <div className="flex min-w-0 flex-[3] gap-1 sm:gap-2">
                    <span className="w-[5.75rem] px-1.5 sm:w-[6.5rem] sm:px-2">Time</span>
                    <span className="flex-1 px-2">Lyrics</span>
                    <span className="w-9 text-center">Duet</span>
                    <span className="w-9 text-center">BG</span>
                    <span className="w-8" />
                  </div>
                  <span className={cn("min-w-0 flex-[2] pl-7", columnVisibility("translation"))}>
                    Translation
                  </span>
                  {showRomaji && (
                    <span className={cn("min-w-0 flex-[2] pl-7", columnVisibility("romaji"))}>
                      Romaji
                    </span>
                  )}
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 sm:px-5">
                  {rows.length === 0 ? (
                    <p className="py-16 text-center text-sm text-white/50">
                      Every line was deleted. Close the editor to start over.
                    </p>
                  ) : (
                    <DragDropContext
                      onDragStart={() => setDragging(true)}
                      onDragEnd={handleDragEnd}
                    >
                      <div className="flex gap-2" style={rowStripes}>
                        <ol className="min-w-0 flex-[3]">
                          {rows.map((row, index) => (
                            <LineRow
                              key={row.key}
                              index={index}
                              line={row.line}
                              offset={offset}
                              onStart={onStart}
                              onText={onText}
                              onDuet={onDuet}
                              onBg={onBg}
                              onRemove={onRemove}
                            />
                          ))}
                        </ol>
                        <AnnotationColumn
                          field="translation"
                          values={translations}
                          className={columnVisibility("translation")}
                          onChange={onAnnotation}
                          onFocus={breakMerge}
                        />
                        {showRomaji && (
                          <AnnotationColumn
                            field="romaji"
                            values={romaji}
                            className={columnVisibility("romaji")}
                            onChange={onAnnotation}
                            onFocus={breakMerge}
                          />
                        )}
                      </div>
                    </DragDropContext>
                  )}
                </div>
                <p className="border-t border-white/10 px-4 py-2.5 text-xs text-white/45 sm:px-6">
                  Drag a translation or romaji by its handle to the line it
                  belongs to. The ones in between shift by one line, so a drift
                  is fixed in one move.
                </p>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto border-t border-white/10 px-4 pt-5 pb-6 sm:px-6">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-6">
                  <SongReference track={track} />

                  <div className="min-w-0 flex-1">
                    <ul className="divide-y divide-white/[0.06] rounded-2xl bg-white/[0.03] px-3 ring-1 ring-white/10 sm:px-4">
                      {ID_FIELDS.map((config) => {
                        const search = searches[config.field];
                        const searchOpen = openSearch === config.field;
                        return (
                          <IdRow
                            key={config.field}
                            config={config}
                            value={ids[config.field]}
                            original={track[config.field] ?? ""}
                            changed={config.field in idChanges}
                            onChange={(value) =>
                              setIds((prev) => ({ ...prev, [config.field]: value }))
                            }
                            onSearch={
                              config.platform
                                ? () =>
                                    searchOpen
                                      ? setOpenSearch(null)
                                      : searchPlatform(config)
                                : undefined
                            }
                            searching={search?.status === "loading"}
                            searchOpen={searchOpen}
                          >
                            <AnimatePresence initial={false}>
                              {searchOpen && search && (
                                <PlatformMatchPanel
                                  key="results"
                                  track={track}
                                  platformLabel={config.label}
                                  state={search}
                                  onUse={(id) => {
                                    setIds((prev) => ({ ...prev, [config.field]: id }));
                                    setOpenSearch(null);
                                  }}
                                  onRetry={() => searchPlatform(config, true)}
                                  onClose={() => setOpenSearch(null)}
                                />
                              )}
                            </AnimatePresence>
                          </IdRow>
                        );
                      })}
                    </ul>
                    <p className="mt-3 max-w-2xl text-xs text-white/45">
                      When you change or clear an ID, the old one is remembered
                      as a wrong match and won&apos;t be linked to this track
                      again. An empty ID can be searched for: pick the result
                      that is the same recording, then save.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
