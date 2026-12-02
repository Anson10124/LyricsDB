"use client";

import { useMemo } from "react";
import type { LyricsType, SyncedLyricsPayload } from "@repo/types";
import {
  lineEnd,
  lineStart,
  lineText,
  toEditableLines,
  type EditableLine,
} from "@repo/lyrics/editor";
import { cn } from "@/lib/utils";

const UNSUNG = "rgb(255 255 255 / 0.35)";
const FILL = `linear-gradient(to right, white 50%, ${UNSUNG} 50%)`;

// A sung line with the background vocals that go under it
interface LineGroup {
  lines: EditableLine[];
  start: number;
  end: number;
  duet: boolean;
}

function groupLines(lyrics: SyncedLyricsPayload): LineGroup[] {
  const groups: EditableLine[][] = [];
  for (const line of toEditableLines(lyrics)) {
    if (!lineText(line)) continue;
    const previous = groups[groups.length - 1];
    if (line.bg && previous) previous.push(line);
    else groups.push([line]);
  }
  return groups
    .map((lines) => ({
      lines,
      start: Math.min(...lines.map(lineStart)),
      end: Math.max(...lines.map(lineEnd)),
      duet: lines[0]!.duet,
    }))
    .sort((a, b) => a.start - b.start);
}

function Line({
  line,
  position,
  wordSynced,
}: {
  line: EditableLine;
  position: number;
  wordSynced: boolean;
}) {
  return (
    <p
      className={cn(
        "break-words",
        line.bg
          ? "text-xs leading-4 font-medium opacity-70"
          : "text-base leading-5 font-semibold",
      )}
    >
      {wordSynced ? (
        line.words.map((word, i) => {
          const sung =
            word.length > 0
              ? Math.min(1, Math.max(0, (position - word.start) / word.length))
              : Number(position >= word.start);
          return (
            <span
              key={i}
              // The transition bridges the clock's ticks, so the fill moves smoothly
              className="bg-clip-text text-transparent transition-[background-position] duration-75 ease-linear"
              style={{
                backgroundImage: FILL,
                backgroundSize: "200% 100%",
                backgroundPosition: `${(1 - sung) * 100}% 0`,
              }}
            >
              {word.text}
            </span>
          );
        })
      ) : (
        // The whole line lights up: a fill would suggest word timing
        <span style={position < lineStart(line) ? { color: UNSUNG } : undefined}>
          {lineText(line)}
        </span>
      )}
    </p>
  );
}

// The line being sung and the ones around it: duet parts on the right, background
// vocals smaller under their line
export function CandidatePreview({
  lyrics,
  lyricsType,
  position,
  onLineClick,
}: {
  lyrics: SyncedLyricsPayload;
  lyricsType: LyricsType;
  position: number;
  // A line was clicked; the time it starts at
  onLineClick: (startMs: number) => void;
}) {
  const groups = useMemo(() => groupLines(lyrics), [lyrics]);
  // -1 before the first line
  let current = -1;
  while (current + 1 < groups.length && groups[current + 1]!.start <= position) {
    current++;
  }

  return (
    <div
      aria-hidden
      // The current line stays in the middle however tall the others are
      className="grid h-44 min-w-0 grid-rows-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-y-2.5 overflow-hidden rounded-xl bg-black/30 sm:rounded-lg px-4 select-none ring-1 ring-white/5"
    >
      {[current - 1, current, current + 1].map((index) => {
        const group = groups[index];
        const active =
          index === current || (group && group.start <= position && position < group.end);
        return (
          <div
            key={index}
            className={cn(
              "flex min-h-0 min-w-0 flex-col overflow-hidden",
              index < current && "justify-end",
              group?.duet && "pl-[20%] text-right",
              group && !group.duet && "pr-[10%]",
            )}
          >
            {group ? (
              <div
                onClick={() => onLineClick(group.start)}
                className={cn(
                  "flex shrink-0 cursor-pointer flex-col gap-0.5 transition-opacity duration-200",
                  !active && "opacity-50",
                )}
              >
                {group.lines.map((line, i) => (
                  <Line
                    key={i}
                    line={line}
                    position={position}
                    wordSynced={lyricsType === "word"}
                  />
                ))}
              </div>
            ) : (
              index === current && <p className="text-base leading-5">♪</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
