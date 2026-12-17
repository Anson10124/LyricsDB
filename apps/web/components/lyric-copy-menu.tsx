"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { toast } from "sonner";
import type { LyricLine } from "@applemusic-like-lyrics/core";
import { spring } from "@/lib/motion";

// Where a right-click on a lyric line happened, and the lines as they were
export interface LyricCopyMenuState {
  x: number;
  y: number;
  // The window the click was in: the page, or the floating lyrics window
  view: Window;
  lineIndex: number;
  lines: readonly LyricLine[];
}

// What AMLL hands a line's context-menu listener: a copy of the mouse event,
// plus the index of the line in the lines it was given
interface LineMouseEvent {
  lineIndex: number;
  clientX: number;
  clientY: number;
  view: Window | null;
  preventDefault: () => void;
}

// Turns a right-click on a line into the menu's state, keeping the browser's
// own menu from opening
export function copyMenuStateFrom(
  event: LineMouseEvent,
  lines: readonly LyricLine[],
): LyricCopyMenuState | null {
  event.preventDefault();
  if (event.lineIndex < 0 || !lines[event.lineIndex]) return null;
  return {
    x: event.clientX,
    y: event.clientY,
    view: event.view ?? window,
    lineIndex: event.lineIndex,
    lines,
  };
}

const wordsOf = (line: LyricLine | undefined) =>
  line ? line.words.map((word) => word.word).join("").trim() : "";

// A background vocal goes in brackets, as it's usually written
const bracketed = (text: string) =>
  !text || /^\(.*\)$/s.test(text) ? text : `(${text})`;

interface LineText {
  lyric: string;
  translation: string;
}

// A main line with the background vocal that comes right after it, if any
function textAt(lines: readonly LyricLine[], index: number): LineText {
  const main = lines[index];
  const next = lines[index + 1];
  const bg = next?.isBG ? next : undefined;
  const join = (a: string, b: string) => [a, b].filter(Boolean).join("\n");
  return {
    lyric: join(wordsOf(main), bracketed(wordsOf(bg))),
    translation: join(
      main?.translatedLyric?.trim() ?? "",
      bracketed(bg?.translatedLyric?.trim() ?? ""),
    ),
  };
}

// Every main line of the song, skipping empty ones (instrumental breaks)
function allText(lines: readonly LyricLine[]): LineText[] {
  const out: LineText[] = [];
  lines.forEach((line, index) => {
    if (line.isBG) return;
    const text = textAt(lines, index);
    if (text.lyric || text.translation) out.push(text);
  });
  return out;
}

const both = (text: LineText) =>
  [text.lyric, text.translation].filter(Boolean).join("\n");

interface Item {
  label: string;
  text: string;
}

const item =
  "flex w-full cursor-pointer items-center rounded-(--site-row-r) px-3 py-1.5 text-left text-sm font-medium transition-colors hover:bg-white/15 focus-visible:bg-white/15 focus-visible:outline-none disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent";

// The right-click menu on a lyric line: copy the line, its translation or
// both, or the same for the whole song
export function LyricCopyMenu({
  state,
  onClose,
}: {
  state: LyricCopyMenuState | null;
  onClose: () => void;
}) {
  if (!state) return null;
  // Keyed so each right-click starts the menu over at the new spot
  return (
    <CopyMenu key={`${state.x},${state.y},${state.lineIndex}`} state={state} onClose={onClose} />
  );
}

function CopyMenu({
  state,
  onClose,
}: {
  state: LyricCopyMenuState;
  onClose: () => void;
}) {
  const { view, lines, lineIndex } = state;
  const doc = view.document;
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const line = textAt(lines, lineIndex);
  const song = allText(lines);
  const songLyrics = song.map((text) => text.lyric).filter(Boolean).join("\n");
  const songTranslation = song
    .map((text) => text.translation)
    .filter(Boolean)
    .join("\n");
  const songBoth = song.map(both).join("\n\n");
  const groups: { title: string; items: Item[] }[] = [
    {
      title: "This line",
      items: [
        { label: "Copy lyric", text: line.lyric },
        { label: "Copy translation", text: line.translation },
        { label: "Copy both", text: line.translation ? both(line) : "" },
      ],
    },
    {
      title: "Whole song",
      items: [
        { label: "Copy lyrics", text: songLyrics },
        { label: "Copy translation", text: songTranslation },
        { label: "Copy both", text: songTranslation ? songBoth : "" },
      ],
    },
  ];

  // Opens at the pointer, moved back inside the window if it would spill out
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const margin = 8;
    const { width, height } = menu.getBoundingClientRect();
    const left = Math.max(margin, Math.min(state.x, view.innerWidth - width - margin));
    const top = Math.max(margin, Math.min(state.y, view.innerHeight - height - margin));
    setPosition({ left, top });
  }, [state.x, state.y, view]);

  useEffect(() => {
    if (!position) return;
    menuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [position]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const buttons = [
        ...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []),
      ];
      if (buttons.length === 0) return;
      const at = buttons.indexOf(doc.activeElement as HTMLButtonElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      buttons[(at + step + buttons.length) % buttons.length]?.focus();
    };
    // The lyrics scroll under the menu, which would leave it pointing nowhere
    const onWheel = (event: WheelEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    doc.addEventListener("keydown", onKeyDown);
    doc.addEventListener("wheel", onWheel, { capture: true, passive: true });
    view.addEventListener("blur", onClose);
    view.addEventListener("resize", onClose);
    return () => {
      doc.removeEventListener("keydown", onKeyDown);
      doc.removeEventListener("wheel", onWheel, { capture: true });
      view.removeEventListener("blur", onClose);
      view.removeEventListener("resize", onClose);
    };
  }, [doc, view, onClose]);

  const copy = async (text: string) => {
    onClose();
    try {
      // The clipboard of the window clicked in: the page's own refuses to
      // write while the floating window has the focus
      await view.navigator.clipboard.writeText(text);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy to the clipboard");
    }
  };

  return createPortal(
    <>
      {/* Takes the click that closes the menu, which would otherwise seek to
          the lyric line under it */}
      <div
        className="fixed inset-0 z-[100]"
        onClick={onClose}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <motion.div
        ref={menuRef}
        role="menu"
        aria-label="Copy lyrics"
        style={position ?? { left: state.x, top: state.y, visibility: "hidden" }}
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ ...spring.pop, opacity: { duration: 0.12 } }}
        onContextMenu={(event) => event.preventDefault()}
        className="fixed z-[101] w-max min-w-44 origin-top-left rounded-(--site-card-r) bg-neutral-900/80 p-1.5 font-sans text-white shadow-2xl shadow-black/40 ring-1 ring-white/15 backdrop-blur-2xl"
      >
        {groups.map((group, index) => (
          // The heading names the group, which tells its same-named items apart
          <div key={group.title} role="group" aria-label={group.title}>
            {index > 0 && <div role="separator" className="mx-2 my-1.5 h-px bg-white/15" />}
            <div aria-hidden className="px-3 pt-1.5 pb-0.5 text-[11px] font-semibold tracking-wider text-white/45 uppercase">
              {group.title}
            </div>
            {group.items.map(({ label, text }) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                disabled={!text}
                onClick={() => void copy(text)}
                className={item}
              >
                {label}
              </button>
            ))}
          </div>
        ))}
      </motion.div>
    </>,
    doc.body,
  );
}
