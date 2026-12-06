"use client";

import type { ReactNode } from "react";
import { motion } from "motion/react";
import type { LibraryStatsTotals } from "@repo/types";
import { Card, CardContent } from "@/components/ui/card";
import { reveal, stagger } from "@/lib/motion";
import { AnimatedCount, AnimatedPercent } from "./animated-value";

interface Kpi {
  label: string;
  value: ReactNode;
  detail: ReactNode;
}

export function KpiCards({ totals }: { totals: LibraryStatsTotals }) {
  const kpis: Kpi[] = [
    {
      label: "Tracks cached",
      value: <AnimatedCount value={totals.tracks} />,
      detail: (
        <>
          <AnimatedCount value={totals.verified} /> verified
        </>
      ),
    },
    {
      label: "With lyrics",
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
      value: <AnimatedPercent part={totals.word} whole={totals.tracks} />,
      detail: (
        <>
          <AnimatedCount value={totals.word} /> tracks
        </>
      ),
    },
    {
      label: "Line-synced",
      value: <AnimatedPercent part={totals.line} whole={totals.tracks} />,
      detail: (
        <>
          <AnimatedCount value={totals.line} /> tracks
        </>
      ),
    },
  ];

  return (
    // Inherits "hidden"/"show" from the stats page and reveals its cards in turn
    <motion.div variants={stagger(0.06)} className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {kpis.map((kpi) => (
        <motion.div key={kpi.label} variants={reveal}>
          <Card size="sm" className="h-full">
            <CardContent className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{kpi.label}</span>
              <span className="font-heading text-3xl font-semibold tabular-nums tracking-tight">
                {kpi.value}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {kpi.detail}
              </span>
            </CardContent>
          </Card>
        </motion.div>
      ))}
    </motion.div>
  );
}
