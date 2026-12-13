"use client";

import { memo, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { lineStart, lineText, type EditableLine } from "@repo/lyrics/editor";
import { columns, rowHeight } from "@/components/track/lyrics-editor/row-layout";
import { RowMenu } from "@/components/track/lyrics-editor/row-menu";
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
  "size-4 cursor-pointer appearance-none rounded-full ring-2 ring-white/25 transition-[background-color,box-shadow] checked:bg-primary checked:ring-primary";

// Phones only: shows a toggle that is on, since the toggles are in the menu
const chipClass =
  "rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-semibold text-primary sm:hidden";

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
    <li style={rowHeight} className="flex items-center gap-1 sm:gap-2">
      {/* Phones stack the time over the lyric; from `sm` they sit side by side */}
      <div className="flex min-w-0 flex-1 flex-col justify-center sm:flex-row sm:items-center sm:gap-2">
        <div className="flex items-center gap-1">
          <TimeInput
            value={lineStart(line) + offset}
            onCommit={(ms) => onStart(index, ms - offset)}
            label={`Start time of line ${index + 1}`}
          />
          {/* On phones the toggles are in the menu, so their state shows here */}
          {line.duet && <span className={chipClass}>Duet</span>}
          {line.bg && <span className={chipClass}>BG</span>}
        </div>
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
            "h-8 min-w-0 flex-1 truncate rounded-(--ed-control-r) bg-transparent px-2 text-[15px] font-semibold text-white ring-1 ring-transparent transition-[background-color,box-shadow] hover:ring-white/15 focus:bg-white/5 focus:ring-primary/60 focus:outline-none sm:h-9",
            line.bg && "text-white/70",
          )}
        />
      </div>
      <RowMenu
        index={index}
        duet={line.duet}
        bg={line.bg}
        onDuet={onDuet}
        onBg={onBg}
        onRemove={onRemove}
        className="sm:hidden"
      />
      <label
        className={cn("flex shrink-0 cursor-pointer justify-center max-sm:hidden", columns.toggle)}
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
        className={cn("flex shrink-0 cursor-pointer justify-center max-sm:hidden", columns.toggle)}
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
        className={cn(
          "flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/35 transition-colors hover:bg-allo-red/15 hover:text-allo-red max-sm:hidden",
          columns.remove,
        )}
      >
        <Trash2 className="size-4" />
      </button>
    </li>
  );
});
