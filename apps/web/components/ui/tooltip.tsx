"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { spring } from "@/lib/motion";

// Where the bubble points: the middle of the top edge of what it describes
interface Anchor {
  x: number;
  y: number;
}

// Keep the bubble's middle this far from the window's sides, so a bubble about
// 15rem wide stays on screen
const EDGE = 128;

/**
 * A playful tooltip: a little bubble that springs up above what you point at
 * or focus, then shrinks away. Spread `triggerProps` on the element and render
 * `tooltip` anywhere next to it.
 *
 * The bubble is drawn in a layer over the whole page, so cards that are moving
 * (and so stack on their own) can't cover it. Line breaks in a string content
 * are kept.
 */
export function useTooltip(content: ReactNode) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);

  const show = (event: { currentTarget: Element }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setAnchor({ x: rect.left + rect.width / 2, y: rect.top });
  };
  const hide = useCallback(() => setAnchor(null), []);

  return {
    triggerProps: {
      onPointerEnter: show,
      onPointerLeave: hide,
      onFocus: show,
      onBlur: hide,
    },
    tooltip: (
      <TooltipBubble anchor={anchor} content={content} onDismiss={hide} />
    ),
  };
}

function TooltipBubble({
  anchor,
  content,
  onDismiss,
}: {
  anchor: Anchor | null;
  content: ReactNode;
  onDismiss: () => void;
}) {
  // Portals need the document, which only exists after the first render
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // The bubble is placed once, so it would drift off its element on scroll
  useEffect(() => {
    if (!anchor) return;
    window.addEventListener("scroll", onDismiss, {
      passive: true,
      capture: true,
    });
    return () =>
      window.removeEventListener("scroll", onDismiss, { capture: true });
  }, [anchor, onDismiss]);

  if (!mounted) return null;

  const x = anchor
    ? Math.min(Math.max(anchor.x, EDGE), window.innerWidth - EDGE)
    : 0;

  return createPortal(
    <AnimatePresence>
      {anchor && (
        <div
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full pb-2.5"
          style={{ left: x, top: anchor.y }}
        >
          <motion.div
            role="tooltip"
            initial={{ opacity: 0, y: 8, scale: 0.5, rotate: -6 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
            exit={{
              opacity: 0,
              y: 4,
              scale: 0.7,
              transition: { duration: 0.12 },
            }}
            transition={{ ...spring.pop, opacity: { duration: 0.1 } }}
            style={{ transformOrigin: "50% 100%" }}
            className="max-w-60 rounded-2xl bg-popover px-3 py-2 text-center text-xs font-semibold whitespace-pre-line text-popover-foreground shadow-xl shadow-black/50 ring-1 ring-white/10"
          >
            {content}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
