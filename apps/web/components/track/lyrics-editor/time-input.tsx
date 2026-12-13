"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { columns } from "@/components/track/lyrics-editor/row-layout";
import { formatTime, parseTime } from "@/components/track/lyrics-editor/time";
import { cn } from "@/lib/utils";

export function TimeInput({
  value,
  onCommit,
  label,
}: {
  value: number;
  onCommit: (ms: number) => void;
  label: string;
}) {
  const [draft, setDraft] = useState(formatTime(value));
  useEffect(() => setDraft(formatTime(value)), [value]);

  const commit = () => {
    const parsed = parseTime(draft);
    if (parsed === null) {
      setDraft(formatTime(value));
      toast.error("Use a time like 01:23.450");
      return;
    }
    if (parsed !== value) onCommit(parsed);
    else setDraft(formatTime(value));
  };

  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      aria-label={label}
      inputMode="decimal"
      // Phones: a small label-sized box over the lyric. From `sm` a full-height
      // box in its own column.
      className={cn(
        "h-6 w-[5.5rem] shrink-0 rounded-[calc(var(--ed-control-r)-2px)] bg-transparent px-2 font-mono text-[11px] font-semibold text-white/55 tabular-nums ring-1 ring-transparent transition-[background-color,box-shadow,color] hover:ring-white/15 focus:bg-white/5 focus:text-white focus:ring-primary/60 focus:outline-none",
        "sm:h-9 sm:rounded-(--ed-control-r) sm:text-sm sm:text-white/90",
        columns.time,
      )}
    />
  );
}
