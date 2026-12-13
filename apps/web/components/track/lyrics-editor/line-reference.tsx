"use client";

import { memo } from "react";
import { lineStart, lineText, type EditableLine } from "@repo/lyrics/editor";
import { formatTime } from "@/components/track/lyrics-editor/time";
import { columns, rowHeight } from "@/components/track/lyrics-editor/row-layout";
import { cn } from "@/lib/utils";

// A lyric line as read-only text, beside its translation and romaji, so the
// Translations tab shows which line each one belongs to. Times and words are
// edited on the Lyrics tab.
export const LineReference = memo(function LineReference({
  line,
  offset,
}: {
  line: EditableLine;
  offset: number;
}) {
  const text = lineText(line);
  return (
    <li
      style={rowHeight}
      className="flex min-w-0 items-center gap-2"
    >
      <span
        className={cn(
          // Narrower screens leave the room to the lyric, which is what a
          // translation is matched against
          "shrink-0 px-2 font-mono text-sm text-white/40 tabular-nums max-lg:hidden",
          columns.time,
        )}
      >
        {formatTime(lineStart(line) + offset)}
      </span>
      <span
        title={text}
        className={cn(
          "min-w-0 flex-1 truncate px-2 text-[15px] font-semibold text-white/80",
          line.bg && "text-white/55",
        )}
      >
        {text}
      </span>
    </li>
  );
});
