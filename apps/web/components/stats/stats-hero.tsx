"use client";

import { motion } from "motion/react";
import { RotateCw } from "lucide-react";
import type { LibraryStatsTotals } from "@repo/types";
import { CountUp } from "@/components/home/count-up";
import { popIn, press, rise, spring, stagger } from "@/lib/motion";
import { formatPercent } from "./stats-format";

const updatedAt = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

function LiveBadge() {
  return (
    <span
      className="inline-flex h-8 items-center gap-2 rounded-full bg-allo-green/12 px-3.5 text-xs font-bold text-allo-green"
      title="These numbers update as tracks are added"
    >
      <span className="relative flex size-2 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-allo-green opacity-75 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-allo-green" />
      </span>
      Live
    </span>
  );
}

/**
 * The stats page's headline: "LyricsDB knows the words to 121,031 songs", the
 * number huge and counting up, then a row of quick facts that pop in.
 */
export function StatsHero({
  totals,
  generatedAt,
  live,
  loading,
  onRefresh,
}: {
  totals: LibraryStatsTotals;
  generatedAt: number;
  live: boolean;
  loading: boolean;
  onRefresh: () => void;
}) {
  const facts = [
    { label: "word-synced", value: formatPercent(totals.word, totals.tracks), accent: "yellow" },
    { label: "line-synced", value: formatPercent(totals.line, totals.tracks), accent: "teal" },
    { label: "translated", value: formatPercent(totals.translation, totals.tracks), accent: "pink" },
    { label: "verified", value: totals.verified.toLocaleString("en-US"), accent: "green" },
  ];

  return (
    <motion.section
      variants={stagger(0.08)}
      initial="hidden"
      animate="show"
      className="flex flex-col items-center gap-6 text-center"
    >
      <motion.div variants={rise} className="flex flex-wrap items-center justify-center gap-2">
        {live && <LiveBadge />}
        <motion.button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          whileTap={press}
          transition={spring.bouncy}
          className="rond-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-semibold text-muted-foreground ring-1 ring-white/8 transition-colors hover:text-foreground disabled:opacity-60"
        >
          <RotateCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
          Updated {updatedAt.format(generatedAt)}
        </motion.button>
      </motion.div>

      <motion.h1 variants={rise} className="flex flex-col items-center">
        <span className="text-2xl font-extrabold tracking-tight text-muted-foreground sm:text-3xl">
          LyricsDB knows the words to
        </span>
        {/* An invisible copy of the final number holds the width while it counts */}
        <span className="inline-grid text-[clamp(4.5rem,15vw,11rem)] leading-[0.95] font-black tracking-tighter text-primary tabular-nums">
          <span aria-hidden className="invisible [grid-area:1/1]">
            {totals.tracks.toLocaleString("en-US")}
          </span>
          <span className="[grid-area:1/1]">
            <CountUp value={totals.tracks} delay={0.15} />
          </span>
        </span>
        <span className="text-2xl font-extrabold tracking-tight sm:text-3xl">songs.</span>
      </motion.h1>

      <motion.ul variants={stagger(0.06, 0.2)} className="flex flex-wrap justify-center gap-2">
        {facts.map((fact, i) => (
          <motion.li
            key={fact.label}
            variants={popIn}
            whileHover={{ y: -3, rotate: i % 2 ? 2 : -2 }}
            transition={spring.bouncy}
            className="rond-hover inline-flex h-11 items-center gap-2 rounded-full bg-card px-4 text-sm font-semibold text-muted-foreground ring-1 ring-white/8"
          >
            <span className="text-lg font-black" style={{ color: `var(--allo-${fact.accent})` }}>
              {fact.value}
            </span>
            {fact.label}
          </motion.li>
        ))}
      </motion.ul>
    </motion.section>
  );
}
