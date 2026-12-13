"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useAnimate, useReducedMotion } from "motion/react";
import { RotateCw } from "lucide-react";
import type { LibraryLanguageStats, LibraryStatsTotals } from "@repo/types";
import { CountUp } from "@/components/home/count-up";
import { useTooltip } from "@/components/ui/tooltip";
import { popIn, press, rise, spring, stagger } from "@/lib/motion";
import { AnimatedCount, AnimatedPercent } from "./animated-value";
import { layerCoverage } from "./stats-bento";
import { formatCount } from "./stats-format";

const updatedAt = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

// When the first count-up ends: CountUp's delay plus its 1.4s run
const COUNT_UP_DELAY = 0.15;
const COUNT_UP_DONE_MS = (COUNT_UP_DELAY + 1.4) * 1000;

function LiveBadge() {
  const { triggerProps, tooltip } = useTooltip(
    "These numbers update as tracks are added",
  );
  return (
    <span
      {...triggerProps}
      className="inline-flex h-8 items-center gap-2 rounded-full bg-allo-green/12 px-3.5 text-xs font-bold text-allo-green"
    >
      {tooltip}
      <span className="relative flex size-2 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-allo-green opacity-75 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-allo-green" />
      </span>
      Live
    </span>
  );
}

function RefreshButton({
  generatedAt,
  loading,
  onRefresh,
}: {
  generatedAt: number;
  loading: boolean;
  onRefresh: () => void;
}) {
  const { triggerProps, tooltip } = useTooltip("Refresh now");
  return (
    <motion.button
      type="button"
      onClick={onRefresh}
      disabled={loading}
      whileTap={press}
      transition={spring.bouncy}
      {...triggerProps}
      className="rond-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-semibold text-muted-foreground ring-1 ring-white/8 transition-colors hover:text-foreground disabled:opacity-60"
    >
      {tooltip}
      <RotateCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
      Updated {updatedAt.format(generatedAt)}
    </motion.button>
  );
}

/**
 * The headline number. It counts up from zero once; after that every new
 * value rolls in digit by digit, and the number gives a little bounce.
 */
function TrackCount({ value }: { value: number }) {
  const [countedUp, setCountedUp] = useState(false);
  const [scope, animate] = useAnimate<HTMLSpanElement>();
  const reduceMotion = useReducedMotion();
  const last = useRef(value);

  useEffect(() => {
    const timer = setTimeout(() => setCountedUp(true), COUNT_UP_DONE_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (last.current === value) return;
    last.current = value;
    if (!countedUp || reduceMotion || !scope.current) return;
    void animate(
      scope.current,
      { scale: [1, 1.06, 0.98, 1] },
      { duration: 0.6, ease: "easeOut" },
    );
  }, [value, countedUp, reduceMotion, animate, scope]);

  return (
    // An invisible copy of the final number holds the width while it counts
    <span
      ref={scope}
      className="inline-grid text-[clamp(4.5rem,13vw,9.5rem)] font-black tracking-tight text-primary tabular-nums"
    >
      <span aria-hidden className="invisible [grid-area:1/1]">
        {value.toLocaleString("en-US")}
      </span>
      <span className="[grid-area:1/1]">
        {countedUp ? (
          <AnimatedCount value={value} />
        ) : (
          <CountUp value={value} delay={COUNT_UP_DELAY} />
        )}
      </span>
    </span>
  );
}

function FactChip({
  part,
  whole,
  count,
  label,
  hint,
  accent,
}: {
  part: number;
  whole?: number;
  count?: boolean;
  label: string;
  hint: string;
  accent: string;
}) {
  const { triggerProps, tooltip } = useTooltip(hint);
  return (
    <motion.li
      variants={popIn}
      whileHover={{ y: -2 }}
      transition={spring.bouncy}
      {...triggerProps}
      className="rond-hover inline-flex h-11 items-center gap-2 rounded-full bg-card px-4 text-sm font-semibold text-muted-foreground ring-1 ring-white/8"
    >
      {tooltip}
      <span
        className="text-lg font-black tabular-nums"
        style={{ color: `var(--allo-${accent})` }}
      >
        {count || whole === undefined ? (
          <AnimatedCount value={part} />
        ) : (
          <AnimatedPercent part={part} whole={whole} />
        )}
      </span>
      {label}
    </motion.li>
  );
}

/**
 * The stats page's headline: "LyricsDB knows the words to 121,031 songs", the
 * number huge and counting up, then a row of quick facts that pop in.
 */
export function StatsHero({
  totals,
  languages,
  generatedAt,
  live,
  loading,
  onRefresh,
}: {
  totals: LibraryStatsTotals;
  languages?: LibraryLanguageStats;
  generatedAt: number;
  live: boolean;
  loading: boolean;
  onRefresh: () => void;
}) {
  const layers = layerCoverage({ totals, languages });
  const ofLyrics = languages ? "tracks with lyrics" : "tracks";

  return (
    <motion.section
      variants={stagger(0.08)}
      initial="hidden"
      animate="show"
      className="flex flex-col items-center gap-5 text-center"
    >
      <motion.div
        variants={rise}
        className="flex flex-wrap items-center justify-center gap-2"
      >
        {live && <LiveBadge />}
        <RefreshButton
          generatedAt={generatedAt}
          loading={loading}
          onRefresh={onRefresh}
        />
      </motion.div>

      <motion.h1 variants={rise} className="flex flex-col items-center">
        <span className="text-2xl font-extrabold tracking-tight text-muted-foreground sm:text-3xl">
          LyricsDB knows the words to
        </span>
        <TrackCount value={totals.tracks} />
        <span className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          songs.
        </span>
      </motion.h1>

      <motion.ul
        variants={stagger(0.06, 0.2)}
        className="flex flex-wrap justify-center gap-2"
      >
        <FactChip
          part={totals.word}
          whole={totals.tracks}
          label="word-synced"
          hint={`${formatCount(totals.word)} of ${formatCount(totals.tracks)} tracks`}
          accent="yellow"
        />
        <FactChip
          part={totals.line}
          whole={totals.tracks}
          label="line-synced"
          hint={`${formatCount(totals.line)} of ${formatCount(totals.tracks)} tracks`}
          accent="teal"
        />
        <FactChip
          part={layers.translated}
          whole={layers.whole}
          label="translated"
          hint={`${formatCount(layers.translated)} of ${formatCount(layers.whole)} ${ofLyrics}`}
          accent="pink"
        />
        <FactChip
          part={totals.verified}
          count
          label="verified"
          hint="Tracks whose lyrics someone checked by hand"
          accent="green"
        />
      </motion.ul>
    </motion.section>
  );
}
