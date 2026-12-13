"use client";

import type { ReactNode } from "react";
import type { LibraryStatsTotals } from "@repo/types";
import { motion } from "motion/react";
import { Card, CardContent } from "@/components/ui/card";
import { spring } from "@/lib/motion";
import { AnimatedCount, AnimatedPercent } from "./animated-value";

interface Kpi {
  label: string;
  /** The number's colour, one of the candy accents */
  accent: string;
  value: ReactNode;
  detail: ReactNode;
}

export function KpiCards({ totals }: { totals: LibraryStatsTotals }) {
  const kpis: Kpi[] = [
    {
      label: "Tracks cached",
      accent: "yellow",
      value: <AnimatedCount value={totals.tracks} />,
      detail: (
        <>
          <AnimatedCount value={totals.verified} /> verified
        </>
      ),
    },
    {
      label: "With lyrics",
      accent: "teal",
      value: <AnimatedPercent part={totals.withLyrics} whole={totals.tracks} />,
      detail: (
        <>
          <AnimatedCount value={totals.withLyrics} /> of{" "}
          <AnimatedCount value={totals.tracks} />
        </>
      ),
    },
    {
      label: "Word-synced",
      accent: "pink",
      value: <AnimatedPercent part={totals.word} whole={totals.tracks} />,
      detail: (
        <>
          <AnimatedCount value={totals.word} /> tracks
        </>
      ),
    },
    {
      label: "Line-synced",
      accent: "periwinkle",
      value: <AnimatedPercent part={totals.line} whole={totals.tracks} />,
      detail: (
        <>
          <AnimatedCount value={totals.line} /> tracks
        </>
      ),
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {kpis.map((kpi, i) => (
        <motion.div
          key={kpi.label}
          whileHover={{ y: -4, rotate: i % 2 ? 1.5 : -1.5 }}
          transition={spring.bouncy}
        >
          <Card size="sm" className="h-full">
            <CardContent className="flex flex-col gap-1">
              <span className="text-sm font-bold text-muted-foreground">{kpi.label}</span>
              <span
                className="font-heading text-4xl font-black tabular-nums tracking-tight"
                style={{ color: `var(--allo-${kpi.accent})` }}
              >
                {kpi.value}
              </span>
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                {kpi.detail}
              </span>
            </CardContent>
          </Card>
        </motion.div>
      ))}
    </div>
  );
}
