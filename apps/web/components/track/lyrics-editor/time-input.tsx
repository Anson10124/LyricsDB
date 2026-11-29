"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { formatTime, parseTime } from "@/components/track/lyrics-editor/time";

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
      className="w-[5.75rem] shrink-0 rounded-lg bg-transparent px-1.5 py-1.5 font-mono text-[13px] font-semibold tabular-nums text-white/90 ring-1 ring-transparent transition hover:ring-white/15 focus:bg-white/5 focus:ring-white/30 focus:outline-none sm:w-[6.5rem] sm:px-2 sm:text-sm"
    />
  );
}
