"use client";

import type { ReactNode } from "react";
import type { LibraryStatsTotals } from "@repo/types";
import { Card, CardContent } from "@/components/ui/card";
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
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {kpis.map((kpi) => (
        <Card key={kpi.label} size="sm">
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
      ))}
    </div>
  );
}
