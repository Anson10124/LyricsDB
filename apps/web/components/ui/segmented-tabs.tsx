"use client";

import { useId } from "react";
import { motion } from "motion/react";
import { spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface SegmentedTab<K extends string> {
  key: K;
  label: React.ReactNode;
  disabled?: boolean;
}

interface SegmentedTabsProps<K extends string> {
  items: readonly SegmentedTab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Names the group for screen readers */
  label: string;
  /** "surface" on the page background, "glass" over artwork */
  tone?: "surface" | "glass";
  size?: "sm" | "md";
  /** Lets each tab point at the panel it shows (aria-controls) */
  panelId?: (key: K) => string;
  tabId?: (key: K) => string;
  className?: string;
}

/**
 * A row of tabs with a selection pill that springs from one tab to the next
 * (a shared layout animation: the same pill element moves, it isn't redrawn).
 */
export function SegmentedTabs<K extends string>({
  items,
  value,
  onChange,
  label,
  tone = "surface",
  size = "sm",
  panelId,
  tabId,
  className,
}: SegmentedTabsProps<K>) {
  // Each tab row gets its own pill, so two rows on a page don't trade pills
  const pillId = useId();

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        "flex w-fit max-w-full gap-1 overflow-x-auto rounded-full p-1 [scrollbar-width:none]",
        tone === "glass"
          ? "bg-white/10 ring-1 ring-white/15 backdrop-blur-xl"
          : "bg-card ring-1 ring-white/8",
        className,
      )}
    >
      {items.map((item) => {
        const selected = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={tabId?.(item.key)}
            aria-selected={selected}
            aria-controls={panelId?.(item.key)}
            disabled={item.disabled}
            onClick={() => onChange(item.key)}
            className={cn(
              "rond-hover relative shrink-0 cursor-pointer rounded-full font-semibold tracking-wide transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-35",
              size === "sm" ? "px-3.5 py-1.5 text-xs" : "px-5 py-2 text-sm",
              selected
                ? "text-primary-foreground"
                : tone === "glass"
                  ? "text-white/70 hover:text-white"
                  : "text-muted-foreground hover:text-foreground",
            )}
          >
            {selected && (
              <motion.span
                layoutId={pillId}
                transition={spring.bouncy}
                className={cn(
                  "absolute inset-0 rounded-full shadow-sm",
                  tone === "glass" ? "bg-white" : "bg-primary",
                )}
              />
            )}
            <span className="relative">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}
