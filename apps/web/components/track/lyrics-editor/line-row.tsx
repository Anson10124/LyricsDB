"use client";

import { memo, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { lineStart, lineText, type EditableLine } from "@repo/lyrics/editor";
import { rowHeight } from "@/components/track/lyrics-editor/row-layout";
import { TimeInput } from "@/components/track/lyrics-editor/time-input";
import { cn } from "@/lib/utils";

interface LineRowProps {
  index: number;
  line: EditableLine;
  offset: number;
  onStart: (index: number, ms: number) => void;
  onText: (index: number, text: string) => void;
  onDuet: (index: number) => void;
  onBg: (index: number) => void;
  onRemove: (index: number) => void;
}

const checkboxClass =
  "size-4 cursor-pointer appearance-none rounded-full ring-2 ring-white/25 transition checked:bg-primary checked:ring-primary";

export const LineRow = memo(function LineRow({
  index,
  line,
  offset,
  onStart,
  onText,
  onDuet,
  onBg,
  onRemove,
}: LineRowProps) {
  const text = lineText(line);
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);

  const commitText = () => {
    if (!draft.trim()) {
      setDraft(text);
      toast.error("A line can't be empty. Delete it instead.");
      return;
    }
    if (draft.trim() !== text) onText(index, draft);
  };

  return (
    <li style={rowHeight} className="flex items-center gap-1 pr-1 sm:gap-2">
      <TimeInput
        value={lineStart(line) + offset}
        onCommit={(ms) => onStart(index, ms - offset)}
        label={`Start time of line ${index + 1}`}
      />
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        title={draft}
        aria-label={`Lyrics of line ${index + 1}`}
        className={cn(
          "min-w-0 flex-1 truncate rounded-lg bg-transparent px-2 py-1.5 text-[15px] font-semibold text-white ring-1 ring-transparent transition hover:ring-white/15 focus:bg-white/5 focus:ring-white/30 focus:outline-none",
          line.bg && "text-white/70",
        )}
      />
      <label
        className="flex w-9 shrink-0 cursor-pointer justify-center"
        title="Sung by the second singer (shown on the other side)"
      >
        <input
          type="checkbox"
          checked={line.duet}
          onChange={() => onDuet(index)}
          aria-label={`Line ${index + 1} is a duet part`}
          className={checkboxClass}
        />
      </label>
      <label
        className="flex w-9 shrink-0 cursor-pointer justify-center"
        title="Background vocals (shown smaller, under the main line)"
      >
        <input
          type="checkbox"
          checked={line.bg}
          onChange={() => onBg(index)}
          aria-label={`Line ${index + 1} is background vocals`}
          className={checkboxClass}
        />
      </label>
      <button
        type="button"
        onClick={() => onRemove(index)}
        aria-label={`Delete line ${index + 1}`}
        title="Delete line"
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-white/35 transition-colors hover:bg-red-500/15 hover:text-red-300"
      >
        <Trash2 className="size-4" />
      </button>
    </li>
  );
});
