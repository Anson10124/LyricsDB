"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";
import type { LibraryStats } from "@repo/types";
import { fetchLibraryStats } from "@/lib/api-client";
import { fade, spring } from "@/lib/motion";
import { CountUp } from "@/components/home/count-up";
import { CoverCollage } from "@/components/home/cover-collage";

const percent = (part: number, total: number) =>
  total > 0 ? Math.round((part / total) * 100) : 0;

const numberFormat = new Intl.NumberFormat("en-US");

/** "121,031 songs · 82% word-synced · 66% translated", counting up */
function StatsLine({ stats }: { stats: LibraryStats }) {
  const { totals } = stats;
  const items = [
    { label: "songs", value: totals.tracks, suffix: "" },
    { label: "word-synced", value: percent(totals.word, totals.tracks), suffix: "%" },
    { label: "translated", value: percent(totals.translation, totals.tracks), suffix: "%" },
  ];

  return (
    <motion.p
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ ...fade, delay: 0.8 }}
      className="flex flex-wrap items-baseline justify-center gap-x-2 gap-y-1 text-sm phone:gap-x-4 font-medium text-muted-foreground"
    >
      {items.map((item, i) => (
        <span key={item.label} className="inline-flex items-baseline gap-1.5">
          {/* Not on phones, where the line wraps and one would start the second row */}
          {i > 0 && <span aria-hidden className="text-white/20 phone:hidden">·</span>}
          {/* An invisible copy of the final number holds the width while it counts up */}
          <span className="inline-grid justify-items-end font-bold text-foreground tabular-nums">
            <span aria-hidden="true" className="invisible [grid-area:1/1]">
              {numberFormat.format(item.value)}
              {item.suffix}
            </span>
            <span className="[grid-area:1/1]">
              <CountUp value={item.value} suffix={item.suffix} delay={0.8 + i * 0.07} />
            </span>
          </span>
          {item.label}
        </span>
      ))}
    </motion.p>
  );
}

interface LibraryShowcaseProps {
  // Fades out while the search dropdown is open so results stay readable
  dimmed?: boolean;
}

/** What's in the library: the newest covers, and a few numbers */
export function LibraryShowcase({ dimmed = false }: LibraryShowcaseProps) {
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchLibraryStats()
      .then((data) => active && setStats(data))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  if (failed) return null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 24 }}
      animate={{
        opacity: dimmed ? 0 : 1,
        y: dimmed ? 12 : 0,
      }}
      transition={{ ...spring.soft, opacity: fade }}
      aria-hidden={dimmed}
      aria-label="Recently added songs"
      className={`w-full max-w-4xl ${dimmed ? "pointer-events-none" : ""}`}
    >
      {/* min-h reserves the room so the search bar doesn't jump when stats load */}
      <div className="flex min-h-[13rem] flex-col items-center gap-2 phone:min-h-[11rem]">
        {stats && (
          <>
            <CoverCollage tracks={stats.recentlyAdded} />
            <StatsLine stats={stats} />
          </>
        )}
      </div>
    </motion.section>
  );
}
