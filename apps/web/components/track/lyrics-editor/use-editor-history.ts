"use client";

import { useCallback, useRef, useState } from "react";
import type { SyncedLyricsPayload } from "@repo/types";
import { toEditableLines, type EditableLine } from "@repo/lyrics/editor";

export interface Row {
  key: number;
  line: EditableLine;
}

interface Snapshot {
  rows: Row[];
  offset: number;
}

interface History {
  past: Snapshot[];
  present: Snapshot;
  future: Snapshot[];
  // Edits sharing this key fold into one step (typing in the same box)
  mergeKey: string | null;
}

const HISTORY_LIMIT = 200;

function freshHistory(rows: Row[]): History {
  return { past: [], present: { rows, offset: 0 }, future: [], mergeKey: null };
}

function record(h: History, next: Snapshot, mergeKey: string | null = null): History {
  if (mergeKey && mergeKey === h.mergeKey) {
    return { ...h, present: next, future: [] };
  }
  return {
    past: [...h.past, h.present].slice(-HISTORY_LIMIT),
    present: next,
    future: [],
    mergeKey,
  };
}

function undoStep(h: History): History {
  const previous = h.past[h.past.length - 1];
  if (!previous) return h;
  return {
    past: h.past.slice(0, -1),
    present: previous,
    future: [h.present, ...h.future],
    mergeKey: null,
  };
}

function redoStep(h: History): History {
  const [next, ...future] = h.future;
  if (!next) return h;
  return { past: [...h.past, h.present], present: next, future, mergeKey: null };
}

// The editor's lines and offset, which live in one undo history. Every callback is
// stable, so rows that didn't change don't re-render.
export function useEditorHistory(lyrics: SyncedLyricsPayload | null) {
  const keyRef = useRef(0);
  const toRows = useCallback(
    (payload: SyncedLyricsPayload | null): Row[] =>
      payload
        ? toEditableLines(payload).map((line) => ({
            key: keyRef.current++,
            line,
          }))
        : [],
    [],
  );

  const [history, setHistory] = useState<History>(() => freshHistory(toRows(lyrics)));
  const { rows, offset } = history.present;
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;

  // Records a change to the lines as one undo step (no step when nothing changed)
  const setRows = useCallback(
    (update: (prev: Row[]) => Row[], mergeKey: string | null = null) =>
      setHistory((h) => {
        const next = update(h.present.rows);
        if (next === h.present.rows) return h;
        return record(h, { ...h.present, rows: next }, mergeKey);
      }),
    [],
  );
  const undo = useCallback(() => setHistory(undoStep), []);
  const redo = useCallback(() => setHistory(redoStep), []);
  // Focusing an annotation box starts a new step, so separate visits undo separately
  const breakMerge = useCallback(
    () => setHistory((h) => (h.mergeKey ? { ...h, mergeKey: null } : h)),
    [],
  );
  const setOffset = useCallback(
    (next: number) =>
      setHistory((h) => record(h, { ...h.present, offset: next })),
    [],
  );
  // Swaps in other lyrics as one undo step
  const replaceLyrics = useCallback(
    (payload: SyncedLyricsPayload) => {
      const rows = toRows(payload);
      setHistory((h) => record(h, { rows, offset: 0 }));
    },
    [toRows],
  );
  // Starts over from these lyrics, with nothing to undo
  const resetHistory = useCallback(
    (payload: SyncedLyricsPayload | null) =>
      setHistory(freshHistory(toRows(payload))),
    [toRows],
  );

  return {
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
  };
}
