"use client";

import { memo } from "react";
import { Draggable, Droppable } from "@hello-pangea/dnd";
import type { AnnotationField } from "@repo/lyrics/editor";
import { AnnotationChip } from "@/components/track/lyrics-editor/annotation-chip";
import { cn } from "@/lib/utils";

export const AnnotationColumn = memo(function AnnotationColumn({
  field,
  values,
  className,
  onChange,
  onFocus,
}: {
  field: AnnotationField;
  values: string[];
  className?: string;
  onChange: (index: number, field: AnnotationField, value: string) => void;
  onFocus: () => void;
}) {
  return (
    // The dragged item is position: fixed, so no ancestor of this list may have
    // a transform, filter or backdrop-filter (the dialog uses a solid background)
    <Droppable droppableId={field}>
      {(provided, snapshot) => (
        <div
          ref={provided.innerRef}
          {...provided.droppableProps}
          className={cn(
            "min-w-0 flex-[2] rounded-(--ed-control-r) transition-colors",
            snapshot.isDraggingOver && "bg-primary/5",
            className,
          )}
        >
          {values.map((value, index) => (
            // Slots are positional: a move shifts the values, not the slots
            <Draggable key={index} draggableId={`${field}-${index}`} index={index}>
              {(dragProvided, dragSnapshot) => (
                <AnnotationChip
                  provided={dragProvided}
                  field={field}
                  index={index}
                  value={value}
                  dragging={dragSnapshot.isDragging}
                  onChange={onChange}
                  onFocus={onFocus}
                />
              )}
            </Draggable>
          ))}
          {provided.placeholder}
        </div>
      )}
    </Droppable>
  );
});
