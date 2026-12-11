"use client";

import { useCallback, useRef, useState } from "react";
import type { SyncedLyricsPayload } from "@repo/types";
import { toEditableLines, type EditableLine } from "@repo/lyrics/editor";

export interface Row {
  key: number;
  line: EditableLine;
  // Translations and pronunciations in other languages than the inline ones,
  // by column ("translation:en", "romaji:ja-Latn")
  layers?: Readonly<Record<string, string>>;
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
  // The keys of the rows the lyrics were opened with, in order: a stored
  // layer's lines (one per line with words) land on these
  const openedKeysRef = useRef<number[] | null>(null);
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

  const [history, setHistory] = useState<History>(() => {
    const rows = toRows(lyrics);
    openedKeysRef.current = rows.map((r) => r.key);
    return freshHistory(rows);
  });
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
    (payload: SyncedLyricsPayload | null) => {
      const rows = toRows(payload);
      openedKeysRef.current = rows.map((r) => r.key);
      setHistory(freshHistory(rows));
    },
    [toRows],
  );
  // Puts a stored translation or pronunciation into a column, one text per
  // line the lyrics were opened with. Loading isn't an edit: every step of the
  // history gets it, so undo and redo keep it.
  const seedColumn = useCallback((column: string, texts: ReadonlyArray<string | null>) => {
    const byKey = new Map<number, string>();
    openedKeysRef.current?.forEach((key, i) => {
      const text = texts[i];
      if (text) byKey.set(key, text);
    });
    const seed = (rows: Row[]) =>
      rows.map((row) => {
        if (row.layers && column in row.layers) return row;
        return { ...row, layers: { ...row.layers, [column]: byKey.get(row.key) ?? "" } };
      });
    setHistory((h) => ({
      ...h,
      past: h.past.map((s) => ({ ...s, rows: seed(s.rows) })),
      present: { ...h.present, rows: seed(h.present.rows) },
      future: h.future.map((s) => ({ ...s, rows: seed(s.rows) })),
    }));
    return byKey;
  }, []);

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
    seedColumn,
  };
}
