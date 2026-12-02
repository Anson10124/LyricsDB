"use client";

import type { DraggableProvided } from "@hello-pangea/dnd";
import { GripVertical } from "lucide-react";
import type { AnnotationField } from "@repo/lyrics/editor";
import { ANNOTATION_LABELS } from "@/components/track/lyrics-editor/annotation-labels";
import { rowHeight } from "@/components/track/lyrics-editor/row-layout";
import { cn } from "@/lib/utils";

export function AnnotationChip({
  provided,
  field,
  index,
  value,
  dragging = false,
  onChange,
  onFocus,
}: {
  provided: DraggableProvided;
  field: AnnotationField;
  index: number;
  value: string;
  dragging?: boolean;
  onChange?: (index: number, field: AnnotationField, value: string) => void;
  onFocus?: () => void;
}) {
  const label = ANNOTATION_LABELS[field];
  return (
    <div
      ref={provided.innerRef}
      {...provided.draggableProps}
      style={{ ...provided.draggableProps.style, ...rowHeight }}
      className="flex items-center"
    >
      <div
        className={cn(
          "flex h-8 min-w-0 flex-1 items-center gap-0.5 rounded-(--ed-control-r) pr-0.5 transition-colors sm:h-9",
          dragging
            ? "bg-zinc-800 shadow-2xl ring-1 ring-primary/60"
            : "hover:bg-white/5",
        )}
      >
        <span
          {...provided.dragHandleProps}
          aria-label={`Move the ${label.toLowerCase()} of line ${index + 1}. Press space to pick it up, arrow keys to move it, space to drop it.`}
          title={`Drag to move this ${label.toLowerCase()} to another line`}
          className="flex h-full w-6 shrink-0 cursor-grab items-center justify-center text-white/30 transition-colors hover:text-white/70 active:cursor-grabbing"
        >
          <GripVertical className="size-4" />
        </span>
        <input
          value={value}
          readOnly={!onChange}
          onChange={(e) => onChange?.(index, field, e.target.value)}
          onFocus={onFocus}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          placeholder="—"
          title={value}
          aria-label={`${label} of line ${index + 1}`}
          className={cn(
            // Nested in the chip: its radius less the chip's 2px inset
            "h-[calc(100%-4px)] min-w-0 flex-1 truncate rounded-[calc(var(--ed-control-r)-2px)] bg-transparent px-1.5 text-sm text-white/70 transition-[background-color,color] placeholder:text-white/15 focus:bg-white/5 focus:text-white focus:outline-none",
            field === "romaji" && "italic",
          )}
        />
      </div>
    </div>
  );
}
