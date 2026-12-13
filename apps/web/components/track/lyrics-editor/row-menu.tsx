"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { columns } from "@/components/track/lyrics-editor/row-layout";
import { exit, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

const toggleClass =
  "inline-flex h-8 cursor-pointer items-center rounded-full px-3 text-xs font-semibold transition-colors";

/**
 * A line's duet, background and delete controls on phones, where the row has
 * no room for them. They open beside the button, over the lyric, so the menu
 * is never cut off at the bottom of the list.
 */
export function RowMenu({
  index,
  duet,
  bg,
  onDuet,
  onBg,
  onRemove,
  className,
}: {
  index: number;
  duet: boolean;
  bg: boolean;
  onDuet: (index: number) => void;
  onBg: (index: number) => void;
  onRemove: (index: number) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  // A tap anywhere else closes it
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className={cn("relative flex shrink-0 justify-center", columns.menu, className)}
      onKeyDown={(e) => {
        // Escape closes the menu, not the editor
        if (e.key !== "Escape" || !open) return;
        e.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={`Options for line ${index + 1}`}
        className={cn(
          "flex size-8 cursor-pointer items-center justify-center rounded-full text-white/45 transition-colors hover:bg-white/10 hover:text-white",
          open && "bg-white/10 text-white",
        )}
      >
        <MoreHorizontal className="size-4" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="group"
            aria-label={`Line ${index + 1}`}
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0, transition: spring.bouncy }}
            exit={{ opacity: 0, x: 8, transition: exit }}
            className="absolute top-1/2 right-full z-20 mr-1 flex -translate-y-1/2 items-center gap-1 rounded-full bg-popover p-1 shadow-xl ring-1 ring-white/10"
          >
            <button
              type="button"
              onClick={() => onDuet(index)}
              aria-pressed={duet}
              title="Sung by the second singer (shown on the other side)"
              className={cn(
                toggleClass,
                duet ? "bg-primary text-primary-foreground" : "bg-white/10 text-white/80 hover:bg-white/20",
              )}
            >
              Duet
            </button>
            <button
              type="button"
              onClick={() => onBg(index)}
              aria-pressed={bg}
              title="Background vocals (shown smaller, under the main line)"
              className={cn(
                toggleClass,
                bg ? "bg-primary text-primary-foreground" : "bg-white/10 text-white/80 hover:bg-white/20",
              )}
            >
              BG
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onRemove(index);
              }}
              aria-label={`Delete line ${index + 1}`}
              title="Delete line"
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-allo-red/80 transition-colors hover:bg-allo-red/15 hover:text-allo-red"
            >
              <Trash2 className="size-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
