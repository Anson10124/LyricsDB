"use client";

import type { CSSProperties } from "react";
import { motion, type HTMLMotionProps } from "motion/react";
import { press, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { AlloAccent } from "@/components/ui/button";

interface ChipProps extends React.ComponentProps<"span"> {
  /** Tints the chip with one of the candy accents */
  accent?: AlloAccent;
  /** Shows a small dot of the accent before the label instead of a tint */
  dot?: boolean;
}

/** A small rounded label: a language, a sync type, a source */
export function Chip({ accent, dot = false, className, style, children, ...props }: ChipProps) {
  const tinted = accent && !dot;
  return (
    <span
      style={
        accent
          ? ({ "--chip-accent": `var(--allo-${accent})`, ...style } as CSSProperties)
          : style
      }
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap",
        tinted
          ? "bg-[color-mix(in_oklab,var(--chip-accent)_18%,transparent)] text-(--chip-accent)"
          : "bg-white/8 text-foreground/85",
        className,
      )}
      {...props}
    >
      {dot && accent && (
        <span aria-hidden className="size-2 rounded-full bg-(--chip-accent)" />
      )}
      {children}
    </span>
  );
}

interface ChipButtonProps extends HTMLMotionProps<"button"> {
  selected?: boolean;
  accent?: AlloAccent;
}

/** A chip you can toggle, e.g. a filter or a language choice */
export function ChipButton({
  selected = false,
  accent = "yellow",
  className,
  style,
  type = "button",
  ...props
}: ChipButtonProps) {
  return (
    <motion.button
      type={type}
      aria-pressed={selected}
      whileTap={press}
      transition={spring.bouncy}
      style={{ "--chip-accent": `var(--allo-${accent})`, ...style } as CSSProperties}
      className={cn(
        "rond-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/60",
        selected
          ? "bg-(--chip-accent) text-black"
          : "bg-white/8 text-foreground/80 hover:bg-white/14 hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
