"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { DragDropContext, type DropResult } from "@hello-pangea/dnd";
import {
  ArrowLeftRight,
  History,
  Info,
  Loader2,
  Redo2,
  RefreshCw,
  Undo2,
  X,
} from "lucide-react";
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
  TrackVersionsError,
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
import { LineReference } from "@/components/track/lyrics-editor/line-reference";
import { LineRow } from "@/components/track/lyrics-editor/line-row";
import {
  LyricsSourcePicker,
  type LyricsCandidatesState,
} from "@/components/track/lyrics-editor/lyrics-source-picker";
import { columns, rowStripes } from "@/components/track/lyrics-editor/row-layout";
import { SongReference } from "@/components/track/lyrics-editor/song-reference";
import { useEditorHistory } from "@/components/track/lyrics-editor/use-editor-history";
import {
  kindOf,
  LayerColumnSelect,
} from "@/components/track/lyrics-editor/layer-column-select";
import { fetchLayerLines, fetchTrackLayers, type LayerSummary } from "@/lib/lyric-layers";
import {
  loadVersionHistory,
  VersionHistory,
  type HistoryEntry,
  type VersionHistoryState,
} from "@/components/track/lyrics-editor/version-history";
import { providerLabel } from "@/components/stats/stats-format";
import { LyricsPreview } from "@/components/track/lyrics-preview";
import {
  PlatformMatchPanel,
  type PlatformSearchState,
} from "@/components/track/platform-match-panel";
import { crossfade, easeOutExpo, exit, press, spring } from "@/lib/motion";
import { useDialogFocus } from "@/lib/use-dialog-focus";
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

type EditorTab = "lyrics" | "translations" | "preview" | "ids";

const ID_HINT =
  "When you change or clear an ID, the old one is remembered as a wrong match and won't be linked to this track again. An empty ID can be searched for: pick the result that is the same recording, then save.";

// Text fields keep the browser's own undo for the text being typed
function isTextField(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return !target.readOnly;
  if (!(target instanceof HTMLInputElement) || target.readOnly) return false;
  return ["text", "search", "url", "email", "tel", "password", "number"].includes(
    target.type,
  );
}

// ---------- Editor ----------

// Lines that follow the editor's rows (lines with words), spread back over
// the stored lyrics, with null for the lines without words
function toStoredLines(
  stored: SyncedLyricsPayload,
  lines: ReadonlyArray<string | null>,
): Array<string | null> {
  let next = 0;
  return stored.map((line) =>
    Array.isArray(line) && line.some((item) => Array.isArray(item)) ? (lines[next++] ?? null) : null,
  );
}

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
    seedColumn,
  } = useEditorHistory(lyrics);
  // Which language each annotation column shows and edits (null: the text
  // stored with the lyrics), the track's stored languages, and the ones added
  const [columnLang, setColumnLang] = useState<Record<AnnotationField, string | null>>({
    translation: null,
    romaji: null,
  });
  const [trackLayers, setTrackLayers] = useState<LayerSummary[] | null>(null);
  const [addedLangs, setAddedLangs] = useState<Record<AnnotationField, string[]>>({
    translation: [],
    romaji: [],
  });
  // What each language column held when it was loaded, by row key, to tell
  // which ones were edited
  const loadedColumns = useRef(new Map<string, Map<number, string>>());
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
  // The track's earlier lyrics, kept the same way while the editor is open
  const [versions, setVersions] = useState<VersionHistoryState | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const versionsRequest = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; trackId?: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  // The explanation of dragging translations, behind an info button
  const [hintOpen, setHintOpen] = useState(false);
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
    setColumnLang({ translation: null, romaji: null });
    setAddedLangs({ translation: [], romaji: [] });
    loadedColumns.current = new Map();
    setTrackLayers(null);
    // A saved edit can change which IDs are rejected or taken, so search afresh
    for (const request of searchRequests.current.values()) request.abort();
    searchRequests.current.clear();
    setSearches({});
    setOpenSearch(null);
    candidatesRequest.current?.abort();
    setCandidates(null);
    setPickerOpen(false);
    versionsRequest.current?.abort();
    setVersions(null);
    setHistoryOpen(false);
  }, [open, lyrics, track, resetHistory]);

  // The track's stored translations and pronunciations, for the column pickers
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetchTrackLayers(track.id, { fresh: true }).then((layers) => {
      if (!cancelled) setTrackLayers(layers);
    });
    return () => {
      cancelled = true;
    };
  }, [open, track.id]);

  // Nothing needs to keep loading once the editor is closed
  useEffect(() => {
    if (open) return;
    candidatesRequest.current?.abort();
    versionsRequest.current?.abort();
  }, [open]);

  useEffect(() => {
    const requests = searchRequests.current;
    return () => {
      for (const request of requests.values()) request.abort();
      candidatesRequest.current?.abort();
      versionsRequest.current?.abort();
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
    setHistoryOpen(false);
    setPickerOpen(true);
    if (!candidates || candidates.status === "error") fetchCandidates();
  };

  const fetchVersions = useCallback(() => {
    versionsRequest.current?.abort();
    const request = new AbortController();
    versionsRequest.current = request;
    setVersions({ status: "loading" });

    loadVersionHistory(track, lyrics, request.signal)
      .then((result) => {
        if (!request.signal.aborted) setVersions(result);
      })
      .catch((err: unknown) => {
        if (request.signal.aborted) return;
        const status = err instanceof TrackVersionsError ? err.status : 0;
        setVersions({
          status: "error",
          message:
            err instanceof Error && status
              ? err.message
              : "Couldn't load the version history. Check your connection and try again.",
          // A missing track won't change on retry
          canRetry: status !== 404,
        });
      });
  }, [track, lyrics]);

  // Opens the track's earlier versions, loading them unless they are already here
  const openHistory = () => {
    setPickerOpen(false);
    setHistoryOpen(true);
    if (!versions || versions.status === "error") fetchVersions();
  };

  const pickVersion = (entry: HistoryEntry) => {
    if (!entry.lyrics) return;
    replaceLyrics(entry.lyrics);
    setHistoryOpen(false);
    if (entry.current) {
      toast.success("Loaded the current version again.");
    } else {
      toast.success(`Loaded version ${entry.number}.`, {
        description: "Nothing is saved yet. Press Save to restore it, or undo.",
      });
    }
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

  const columnKey = (field: AnnotationField) =>
    columnLang[field] ? `${field}:${columnLang[field]}` : null;
  const translationKey = columnKey("translation");
  const romajiKey = columnKey("romaji");
  const translations = useMemo(
    () => rows.map((r) => (translationKey ? (r.layers?.[translationKey] ?? "") : r.line.translation)),
    [rows, translationKey],
  );
  const romaji = useMemo(
    () => rows.map((r) => (romajiKey ? (r.layers?.[romajiKey] ?? "") : r.line.romaji)),
    [rows, romajiKey],
  );

  // The track's other languages per column: stored ones, then ones added here
  const columnLanguages = useMemo(() => {
    const of = (field: AnnotationField) => {
      const stored = (trackLayers ?? [])
        .filter((l) => l.kind === kindOf(field) && l.preferred && l.id)
        .map((l) => l.lang);
      return [...new Set([...stored, ...addedLangs[field]])];
    };
    return { translation: of("translation"), romaji: of("romaji") };
  }, [trackLayers, addedLangs]);
  // The song's language, for new pronunciations: from a stored one, else its script
  const songLanguage = useMemo(() => {
    const stored = columnLanguages.romaji.find((lang) => lang.includes("-"));
    if (stored) return stored.slice(0, stored.indexOf("-"));
    const text = rows.slice(0, 40).map((r) => r.line.words.map((w) => w.text).join("")).join("");
    if (/[\uac00-\ud7af]/.test(text)) return "ko";
    if (/[\u3040-\u30ff]/.test(text)) return "ja";
    if (/[\u4e00-\u9fff]/.test(text)) return "zh";
    return null;
  }, [columnLanguages.romaji, rows]);
  const showRomaji =
    romaji.some(Boolean) || romajiKey !== null || columnLanguages.romaji.length > 0;

  // Shows another language in a column, loading the stored one the first time
  const chooseColumnLang = useCallback(
    (field: AnnotationField, lang: string | null) => {
      setColumnLang((prev) => ({ ...prev, [field]: lang }));
      if (!lang) return;
      const key = `${field}:${lang}`;
      if (loadedColumns.current.has(key)) return;
      loadedColumns.current.set(key, new Map());
      const layer = (trackLayers ?? []).find(
        (l) => l.kind === kindOf(field) && l.lang === lang && l.preferred && l.id,
      );
      if (!layer) {
        setAddedLangs((prev) =>
          prev[field].includes(lang) ? prev : { ...prev, [field]: [...prev[field], lang] },
        );
        loadedColumns.current.set(key, seedColumn(key, []));
        return;
      }
      void fetchLayerLines(track.id, layer.id!).then((lines) => {
        // Its lines follow the stored lyrics; if these lyrics are another
        // version, they can't be matched up
        if (!lines || lines.length !== (lyrics ?? []).length) {
          loadedColumns.current.delete(key);
          setColumnLang((prev) => (prev[field] === lang ? { ...prev, [field]: null } : prev));
          toast.error("Couldn't load that language. Reload the page and try again.");
          return;
        }
        // One text per line with words, as the editor's rows were opened
        const kept = (lyrics ?? []).flatMap((line, i) =>
          Array.isArray(line) && line.some((item) => Array.isArray(item)) ? [lines[i] ?? null] : [],
        );
        loadedColumns.current.set(key, seedColumn(key, kept));
      });
    },
    [trackLayers, seedColumn, track.id, lyrics],
  );

  // The language columns edited, as the edit sends them: one entry per line of
  // the edited lyrics. A column whose rows were all replaced (other lyrics
  // picked) wasn't edited, unless something was written in it since.
  const layerEdits = useMemo(() => {
    const edits: NonNullable<TrackEdit["layers"]> = [];
    for (const [key, loaded] of loadedColumns.current) {
      const keys = new Set(rows.map((r) => r.key));
      const kept = [...loaded.keys()].some((k) => keys.has(k));
      const now = (r: (typeof rows)[number]) => (r.layers?.[key] ?? "").trim();
      if (loaded.size > 0 && !kept && !rows.some(now)) continue;
      const changed =
        rows.some((r) => now(r) !== (loaded.get(r.key) ?? "").trim()) ||
        [...loaded].some(([k, text]) => text.trim() && !keys.has(k));
      if (!changed) continue;
      const [field, lang] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
      edits.push({
        kind: kindOf(field as AnnotationField),
        lang,
        lines: rows.map((r) => now(r) || null),
      });
    }
    return edits;
    // loadedColumns changes with the rows it's compared to
  }, [rows]);
  const layersChanged = layerEdits.length > 0;
  const dirty = lyricsChanged || idsChanged || layersChanged;

  const requestClose = useCallback(() => {
    if (saving) return;
    if (dirty && !window.confirm("Discard your changes?")) return;
    onClose();
  }, [dirty, onClose, saving]);

  const showPicker = tab === "lyrics" && pickerOpen && candidates !== null;
  const showHistory = tab === "lyrics" && historyOpen && versions !== null;
  // Whether the tab shown works on the editor's lines
  const editing = tab !== "ids" && !showPicker && !showHistory;

  // The keyboard follows the dialog and stays in it
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(open, dialogRef);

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
        else if (tab === "lyrics" && historyOpen) setHistoryOpen(false);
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
  }, [
    open,
    requestClose,
    dragging,
    saving,
    tab,
    editing,
    undo,
    redo,
    openSearch,
    pickerOpen,
    historyOpen,
  ]);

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
    (index: number, field: AnnotationField, value: string) => {
      const key = field === "translation" ? translationKey : romajiKey;
      if (!key) {
        updateLine(index, (l) => ({ ...l, [field]: value }), `${field}:${index}`);
        return;
      }
      setRows(
        (prev) =>
          prev.map((row, i) =>
            i === index ? { ...row, layers: { ...row.layers, [key]: value } } : row,
          ),
        `${key}:${index}`,
      );
    },
    [updateLine, setRows, translationKey, romajiKey],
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
    const key = field === "translation" ? translationKey : romajiKey;
    setRows((prev) => {
      if (key) {
        // Another language moves the same way, on its own texts
        const moved = moveAnnotation(
          prev.map((r) => ({ ...r.line, [field]: r.layers?.[key] ?? "" })),
          field,
          source.index,
          destination.index,
        );
        return prev.map((row, i) => ({
          ...row,
          layers: { ...row.layers, [key]: moved[i]![field] },
        }));
      }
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
        ...(layersChanged
          ? {
              layers: lyricsChanged
                ? layerEdits
                : // The stored lyrics stay, so the lines follow them, lines
                  // without words (which the editor leaves out) included
                  layerEdits.map((edit) => ({ ...edit, lines: toStoredLines(lyrics ?? [], edit.lines) })),
            }
          : {}),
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

  // Which annotation columns show on small screens (all show from `sm` up).
  // It only hides, so each element keeps its own display: the header cell is
  // a flex row, the droppable list a block that stacks its slots.
  const columnVisibility = (field: AnnotationField) =>
    showRomaji && mobileColumn !== field ? "max-sm:hidden" : "";

  const tabs = [
    // [key, label, label on phones, disabled]: four tabs fit a phone's width
    // only with the last one shortened
    ["lyrics", "Lyrics", "Lyrics", false],
    ["translations", "Translations", "Translations", rows.length === 0],
    ["preview", "Preview", "Preview", !lyrics && rows.length === 0],
    ["ids", "Platform IDs", "IDs", false],
  ] as const;

  // In the header from `lg`, in a row of its own below that. Each copy has its
  // own pill, which slides to the tab chosen.
  const tabList = (pillId: string, className: string) => (
    <div
      role="tablist"
      aria-label="Editor section"
      className={cn("flex rounded-full bg-white/5 p-1 ring-1 ring-white/10", className)}
    >
      {tabs.map(([key, label, shortLabel, disabled]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={tab === key}
          disabled={disabled}
          onClick={() => setTab(key)}
          className={cn(
            "rond-hover relative h-8 flex-1 cursor-pointer rounded-full px-3 text-sm sm:px-4 font-bold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40",
            tab === key ? "text-primary-foreground" : "text-white/60 hover:text-white",
          )}
        >
          {tab === key && (
            <motion.span
              layoutId={pillId}
              transition={spring.bouncy}
              className="absolute inset-0 rounded-full bg-primary"
            />
          )}
          <span className="relative">
            <span className="sm:hidden">{shortLabel}</span>
            <span className="max-sm:hidden">{label}</span>
            {((key === "ids" && idsChanged) || (key === "translations" && layersChanged)) && (
              <span className="ml-1.5 inline-block size-1.5 rounded-full bg-allo-pink align-middle" />
            )}
          </span>
        </button>
      ))}
    </div>
  );

  const iconButton =
    "rond-hover flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white/70 transition-colors hover:bg-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-white/10 disabled:hover:text-white/70";

  const undoRedo = (
    [
      ["Undo", "Ctrl+Z", Undo2, undo, canUndo],
      ["Redo", "Ctrl+Shift+Z", Redo2, redo, canRedo],
    ] as const
  ).map(([label, shortcut, Icon, action, enabled]) => (
    <motion.button
      key={label}
      type="button"
      whileTap={enabled ? press : undefined}
      transition={spring.bouncy}
      onClick={action}
      disabled={!enabled}
      aria-label={label}
      aria-keyshortcuts={shortcut.replace("Ctrl", "Control")}
      title={`${label} (${shortcut})`}
      className={iconButton}
    >
      <Icon className="size-4" />
    </motion.button>
  ));

  const offsetField = rows.length > 0 && (
    <label className="flex shrink-0 items-center gap-2 text-sm">
      <span className="font-bold">Offset</span>
      <input
        value={offsetDraft}
        onChange={(e) => setOffsetDraft(e.target.value)}
        onBlur={commitOffset}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        inputMode="numeric"
        aria-describedby="offset-hint"
        className="h-9 w-20 rounded-(--ed-control-r) bg-white/5 px-3 font-mono text-sm tabular-nums ring-1 ring-white/10 transition-[background-color,box-shadow] focus:bg-white/[0.07] focus:ring-primary/60 focus:outline-none"
      />
      <span id="offset-hint" className="text-xs whitespace-nowrap text-white/45">
        ms<span className="max-sm:sr-only"> - positive = later</span>
      </span>
    </label>
  );

  // The strip under the tabs. It is there on every tab, at one height, so
  // switching never moves what is below it; only what is in it changes.
  const toolbar = (
    <div className="flex h-14 shrink-0 border-b border-white/10">
      <motion.div
        key={tab}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={crossfade}
        className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:gap-3 sm:px-6"
      >
        {tab === "ids" ? (
          <>
            <p className="line-clamp-2 max-w-3xl text-xs text-white/50 max-sm:hidden">
              {ID_HINT}
            </p>
            {/* Two lines can't hold all of it on phones: it is under the list there */}
            <p className="text-xs text-white/50 sm:hidden">
              Fix or fill in this track&apos;s IDs, then save.
            </p>
          </>
        ) : (
          <>
            <div className="flex shrink-0 gap-1.5">{undoRedo}</div>
            {offsetField}
            {tab === "lyrics" ? (
              <>
                <motion.button
                  type="button"
                  whileTap={press}
                  transition={spring.bouncy}
                  onClick={openHistory}
                  aria-label="History"
                  title="See this track's earlier lyrics and restore one"
                  className="rond-hover ml-auto inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-white/10 px-4 text-sm font-semibold text-white/80 transition-colors hover:bg-white/20 hover:text-white max-sm:w-9 max-sm:px-0"
                >
                  <History className="size-4" />
                  <span className="max-sm:hidden">History</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={press}
                  transition={spring.bouncy}
                  onClick={openPicker}
                  aria-label="Refetch"
                  title="Fetch this song's lyrics from every source and choose between them"
                  className="rond-hover inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-white/10 px-4 text-sm font-semibold text-white/80 transition-colors hover:bg-white/20 hover:text-white max-sm:w-9 max-sm:px-0"
                >
                  <RefreshCw className="size-4" />
                  <span className="max-sm:hidden">Refetch</span>
                </motion.button>
              </>
            ) : tab === "preview" ? (
              <p className="ml-auto shrink-0 text-xs text-white/45 max-md:hidden">
                Click a line to jump there
              </p>
            ) : null}
          </>
        )}
      </motion.div>
    </div>
  );

  let body: React.ReactNode;
  if (tab === "preview") {
    body =
      rows.length === 0 ? (
        <p className="py-16 text-center text-sm text-white/50">
          Every line was deleted. Close the editor to start over.
        </p>
      ) : (
        <LyricsPreview lyrics={editedPayload} track={track} />
      );
  } else if (tab === "lyrics" && !lyrics && rows.length === 0) {
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 pb-16 text-center">
        <p className="max-w-md text-sm text-white/60">
          This track has no synced lyrics yet. Refetch to look for them in every
          source.
        </p>
      </div>
    );
  } else if (tab === "lyrics") {
    body = (
      <>
        {/* Column labels, laid out with the rows' own widths */}
        <div className="flex shrink-0 items-center gap-1 border-b border-white/10 px-3 py-2 text-xs font-bold text-white/50 sm:gap-2 sm:px-5">
          <span className={cn("shrink-0 px-2 max-sm:flex-1", columns.time)}>
            <span className="sm:hidden">Time - Lyrics</span>
            <span className="max-sm:hidden">Time</span>
          </span>
          <span className="flex-1 px-2 max-sm:hidden">Lyrics</span>
          <span className={cn("shrink-0 text-center max-sm:hidden", columns.toggle)}>
            Duet
          </span>
          <span className={cn("shrink-0 text-center max-sm:hidden", columns.toggle)}>
            BG
          </span>
          <span className={cn("shrink-0 max-sm:hidden", columns.remove)} />
          <span className={cn("shrink-0 sm:hidden", columns.menu)} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6 sm:px-5">
          {rows.length === 0 ? (
            <p className="py-16 text-center text-sm text-white/50">
              Every line was deleted. Close the editor to start over.
            </p>
          ) : (
            <ol style={rowStripes}>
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
          )}
        </div>
      </>
    );
  } else if (tab === "translations") {
    body = (
      <>
        {/* Column labels, laid out with the rows' own widths */}
        <div className="flex shrink-0 gap-2 border-b border-white/10 px-3 py-2 text-xs font-bold text-white/50 sm:px-5">
          <span className="min-w-0 flex-[2] px-2">
            <span className="lg:hidden">Lyrics</span>
            <span className="max-lg:hidden">Time - Lyrics</span>
          </span>
          {(["translation", "romaji"] as const)
            .filter((field) => field === "translation" || showRomaji)
            .map((field) => (
              <div
                key={field}
                className={cn(
                  "flex min-w-0 flex-[2] items-center gap-1",
                  columns.annotationInset,
                  columnVisibility(field),
                )}
              >
                <LayerColumnSelect
                  field={field}
                  value={columnLang[field]}
                  languages={columnLanguages[field]}
                  songLanguage={songLanguage}
                  onChange={(lang) => chooseColumnLang(field, lang)}
                  className="-ml-1.5"
                />
                {showRomaji && (
                  // Phones show one of the two columns; this swaps them
                  <button
                    type="button"
                    onClick={() =>
                      setMobileColumn(field === "translation" ? "romaji" : "translation")
                    }
                    aria-label={`Showing ${ANNOTATION_LABELS[field].toLowerCase()}. Show ${(field === "translation" ? ANNOTATION_LABELS.romaji : ANNOTATION_LABELS.translation).toLowerCase()} instead`}
                    className="-my-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white sm:hidden"
                  >
                    <ArrowLeftRight className="size-3" />
                  </button>
                )}
                {(field === "translation" || showRomaji) && (
                  <button
                    type="button"
                    onClick={() => setHintOpen((prev) => !prev)}
                    aria-expanded={hintOpen}
                    aria-controls="drag-hint"
                    aria-label="How to move translations"
                    title="How to move translations"
                    className={cn(
                      "-my-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/40 transition-colors hover:bg-white/10 hover:text-white",
                      hintOpen && "bg-white/10 text-white",
                      // From `sm` both columns show, and the first one has it
                      field === "romaji" && "sm:hidden",
                    )}
                  >
                    <Info className="size-3.5" />
                  </button>
                )}
              </div>
            ))}
        </div>
        {hintOpen && (
          <p
            id="drag-hint"
            className="shrink-0 border-b border-white/10 bg-white/[0.03] px-4 py-2.5 text-xs text-white/55 sm:px-6"
          >
            Drag a translation or romaji by its handle to the line it belongs to.
            The ones in between shift by one line, so a drift is fixed in one move.
          </p>
        )}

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
                <ol className="min-w-0 flex-[2]">
                  {rows.map((row) => (
                    <LineReference key={row.key} line={row.line} offset={offset} />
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
      </>
    );
  } else {
    body = (
      <div className="min-h-0 flex-1 overflow-y-auto p-(--ed-gutter)">
        <div className="flex flex-col gap-(--ed-gutter) sm:flex-row sm:items-start">
          <SongReference track={track} />

          <ul className="min-w-0 flex-1 divide-y divide-white/[0.06] rounded-(--ed-card-r) bg-white/[0.03] px-3 ring-1 ring-white/10 sm:px-4">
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
                          searchOpen ? setOpenSearch(null) : searchPlatform(config)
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
          <p className="px-2 pb-2 text-xs text-white/45 sm:hidden">{ID_HINT}</p>
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
          {/* No backdrop blur: the page behind is a live, blurred player, and
              blurring it again every frame is what made opening stutter */}
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.2, ease: easeOutExpo } }}
            exit={{ opacity: 0, transition: exit }}
            onClick={requestClose}
            className="absolute inset-0 bg-black/70"
          />

          <motion.div
            key="editor"
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Edit lyrics"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0, transition: spring.smooth }}
            exit={{ opacity: 0, y: 12, transition: exit }}
            // Solid background, no backdrop-filter: the drag-and-drop lists
            // need fixed positioning relative to the viewport, which is also why
            // the views inside only fade and the rise above settles to nothing
            className="lyrics-editor relative flex h-[94dvh] w-full max-w-6xl flex-col overflow-hidden outline-none rounded-t-(--ed-r) bg-card text-white shadow-2xl ring-1 ring-white/10 sm:h-[88dvh] sm:rounded-(--ed-r)"
          >
            {/* Header: one height on every tab */}
            <div className="grid h-16 shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-white/10 px-4 sm:px-6 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] phone-wide:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              <div className="min-w-0">
                <h2 className="text-xl leading-6 font-black tracking-tight">Edit lyrics</h2>
                <p className="truncate text-xs text-white/55">
                  {track.title} - {track.artists?.join(", ")}
                </p>
              </div>
              {/* Phones on their side are short, so the tabs stay in the header there too */}
              {tabList("editor-tab-wide", "max-lg:hidden phone-wide:flex")}
              <div className="flex items-center justify-end gap-2">
                <motion.button
                  type="button"
                  whileTap={press}
                  transition={spring.bouncy}
                  onClick={handleSave}
                  disabled={!dirty || saving}
                  className="rond-hover inline-flex h-9 cursor-pointer items-center gap-2 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground transition-[filter,background-color,color] hover:brightness-105 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40 disabled:hover:brightness-100"
                >
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  {saving ? "Saving…" : "Save"}
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={press}
                  transition={spring.bouncy}
                  onClick={requestClose}
                  aria-label="Close editor"
                  className={iconButton}
                >
                  <X className="size-4" />
                </motion.button>
              </div>
            </div>

            {/* Below `lg` the tabs have a row of their own */}
            <div className="shrink-0 border-b border-white/10 px-4 py-2 sm:px-6 lg:hidden phone-wide:hidden">
              {tabList("editor-tab-narrow", "w-full sm:w-fit")}
            </div>

            {error && (
              <div
                role="alert"
                className="mx-4 mt-3 shrink-0 rounded-(--ed-control-r) bg-allo-red/15 px-3.5 py-2.5 text-sm text-allo-red ring-1 ring-allo-red/25 sm:mx-6"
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

            {/* The sources take the toolbar's place with a bar of their own,
                the same height. Views fade in place: opacity only, see above. */}
            {showPicker ? (
              <motion.div
                key="picker"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={crossfade}
                className="flex min-h-0 flex-1 flex-col"
              >
                <LyricsSourcePicker
                  track={track}
                  state={candidates}
                  current={editedPayload}
                  onUse={pickCandidate}
                  onRefetch={fetchCandidates}
                  onClose={() => setPickerOpen(false)}
                />
              </motion.div>
            ) : showHistory ? (
              <motion.div
                key="history"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={crossfade}
                className="flex min-h-0 flex-1 flex-col"
              >
                <VersionHistory
                  track={track}
                  state={versions}
                  current={editedPayload}
                  onUse={pickVersion}
                  onReload={fetchVersions}
                  onClose={() => setHistoryOpen(false)}
                />
              </motion.div>
            ) : (
              <>
                {toolbar}
                <motion.div
                  key={tab}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={crossfade}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  {body}
                </motion.div>
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
