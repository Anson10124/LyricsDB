"use client";

import { useEffect, useRef } from "react";
import {
  AnimatePresence,
  motion,
  useDragControls,
  type PanInfo,
} from "motion/react";
import { X } from "lucide-react";
import { fade, spring } from "@/lib/motion";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/button";

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Names the dialog for screen readers when the title isn't plain text */
  label?: string;
  /** Sits beside the close button, e.g. an action for the whole sheet */
  actions?: React.ReactNode;
  children: React.ReactNode;
  /** Classes for the sheet itself, e.g. its height or width */
  className?: string;
}

/**
 * A sheet that springs up from the bottom of the screen. Full width on phones;
 * on wider screens it floats a little above the bottom edge with all corners
 * rounded. Drag its top bar down, press Escape or tap outside to close it.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  label,
  actions,
  children,
  className,
}: SheetProps) {
  const dragControls = useDragControls();
  const closeRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  // The latest onClose, so a parent passing a new function each render doesn't
  // re-run the effect below (which would pull focus back to the close button)
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    // The page behind doesn't scroll while the sheet is up
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open]);

  // The keyboard follows the sheet and stays in it
  useDialogFocus(open, sheetRef, closeRef);

  const handleDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 120 || info.velocity.y > 600) onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:p-4">
          {/* No backdrop blur: the lyrics behind keep moving, and blurring them
              again on every frame makes opening stutter */}
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            onClick={onClose}
            className="absolute inset-0 bg-black/70"
          />

          <motion.div
            key="sheet"
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label={label ?? (typeof title === "string" ? title : undefined)}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={spring.soft}
            drag="y"
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.05, bottom: 0.8 }}
            onDragEnd={handleDragEnd}
            className={cn(
              "relative flex max-h-[92dvh] w-full max-w-4xl flex-col rounded-t-(--site-r) bg-card text-foreground shadow-2xl shadow-black/50 ring-1 ring-white/8 sm:rounded-(--site-r)",
              className,
            )}
          >
            {/* Grab area: dragging here pulls the sheet down */}
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="flex cursor-grab touch-none flex-col gap-4 px-6 pt-3 pb-4 active:cursor-grabbing"
            >
              <div className="mx-auto h-1.5 w-11 rounded-full bg-white/20" />
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
                  {description && (
                    <p className="text-sm text-muted-foreground">{description}</p>
                  )}
                </div>
                <div
                  className="flex shrink-0 items-center gap-2"
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {actions}
                  <IconButton
                    ref={closeRef}
                    label="Close"
                    variant="surface"
                    size="sm"
                    onClick={onClose}
                    className="bg-white/8"
                  >
                    <X />
                  </IconButton>
                </div>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
