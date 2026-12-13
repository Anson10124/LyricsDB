"use client";

import { forwardRef } from "react";
import { motion } from "motion/react";
import { press, spring } from "@/lib/motion";

// A round glass button in the player bar
export const PillButton = forwardRef<
  HTMLButtonElement,
  {
    label: string;
    onClick: () => void;
    active?: boolean;
    prominent?: boolean;
    // Opens a menu: announced as such, with its open state
    expanded?: boolean;
    children: React.ReactNode;
  }
>(function PillButton({ label, onClick, active = false, prominent = false, expanded, children }, ref) {
  return (
    <motion.button
      ref={ref}
      type="button"
      onClick={onClick}
      whileHover={{ scale: 1.1 }}
      whileTap={press}
      transition={spring.bouncy}
      aria-label={label}
      aria-pressed={expanded === undefined ? active || undefined : undefined}
      aria-haspopup={expanded === undefined ? undefined : "menu"}
      aria-expanded={expanded}
      title={label}
      className={`flex items-center justify-center rounded-full transition-colors cursor-pointer ${
        prominent
          ? // Yellow on the site, the cover's colour on the track page
            // (--track-lit); the embeddable player keeps its white
            "size-10 bg-(--track-lit,var(--primary)) text-(--track-on-lit,var(--primary-foreground)) hover:brightness-105 in-[.embed-legacy]:bg-white in-[.embed-legacy]:text-black"
          : active
            ? "size-9 bg-white/25 text-white"
            : "size-9 text-white/70 hover:bg-white/10 hover:text-white"
      }`}
    >
      {children}
    </motion.button>
  );
});
