"use client";

import { createContext, useContext, useRef } from "react";
import { motion, useInView } from "motion/react";
import type { LucideIcon } from "lucide-react";
import type {
  LibraryLanguageCount,
  LibraryLanguageStats,
  LibraryProviderStats,
  LibraryRequestStats,
  LibraryStats,
  LibraryStatsTotals,
} from "@repo/types";
import { spring } from "@/lib/motion";
import { useTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AnimatedCount, AnimatedPercent } from "./animated-value";
import {
  PLATFORM_LABELS,
  REQUEST_CLIENTS,
  SYNC_TYPES,
  formatCount,
  formatPercent,
  languageLabel,
  providerLabel,
  ratio,
  writingSystemLabel,
} from "./stats-format";

// Cycled through wherever a list needs one colour per item
const ACCENTS = ["yellow", "teal", "pink", "blue", "orange", "periwinkle", "green", "magenta", "sky", "red"];
const accent = (i: number) => `var(--allo-${ACCENTS[i % ACCENTS.length]})`;

// Whether the card around a chart is on screen yet: bars and rings grow from
// nothing the first time it is
const ShownContext = createContext(false);
const useShown = () => useContext(ShownContext);

/** A card that springs up the first time it scrolls into view */
export function BentoCard({
  title,
  description,
  Icon,
  iconAccent,
  className,
  children,
}: {
  title: string;
  description?: string;
  Icon: LucideIcon;
  iconAccent: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const shown = useInView(ref, { once: true, amount: "some" });
  return (
    <motion.section
      ref={ref}
      initial={{ opacity: 0, y: 24, scale: 0.98 }}
      animate={shown ? { opacity: 1, y: 0, scale: 1 } : undefined}
      transition={{ ...spring.bouncy, opacity: { duration: 0.3 } }}
      className={cn(
        "flex flex-col gap-6 rounded-(--site-r) bg-card p-6 ring-1 ring-white/6 sm:p-7",
        className,
      )}
    >
      <header className="flex items-center gap-3">
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-full"
          style={{
            color: `var(--allo-${iconAccent})`,
            backgroundColor: `color-mix(in oklab, var(--allo-${iconAccent}) 15%, transparent)`,
          }}
        >
          <Icon className="size-5" strokeWidth={2.5} />
        </span>
        <div className="min-w-0">
          <h2 className="text-xl font-extrabold tracking-tight">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
      </header>
      <ShownContext.Provider value={shown}>{children}</ShownContext.Provider>
    </motion.section>
  );
}

/** A bar that grows to `fraction` of its track the first time it's shown */
function GrowBar({
  fraction,
  color,
  delay = 0,
  className,
}: {
  fraction: number;
  color: string;
  delay?: number;
  className?: string;
}) {
  const shown = useShown();
  return (
    <motion.div
      className={cn("h-full rounded-full", className)}
      style={{ background: color }}
      initial={{ width: 0 }}
      animate={{ width: shown ? `${fraction * 100}%` : 0 }}
      transition={{ ...spring.bouncy, delay: shown ? delay : 0 }}
    />
  );
}

// ---------- Sync types: one fat bar ----------

export function SyncTypes({ totals }: { totals: LibraryStatsTotals }) {
  const shown = useShown();
  const parts = SYNC_TYPES.map((t) => ({ ...t, value: totals[t.key] }));
  return (
    <div className="flex flex-col gap-6">
      <div
        className="flex h-14 gap-1.5"
        role="img"
        aria-label={parts.map((p) => `${p.label} ${formatPercent(p.value, totals.tracks)}`).join(", ")}
      >
        {parts.map((p, i) =>
          p.value > 0 ? (
            <motion.div
              key={p.key}
              className="h-full min-w-2 rounded-full"
              style={{ background: p.color }}
              initial={{ flexGrow: 0.0001 }}
              animate={{ flexGrow: shown ? p.value : 0.0001 }}
              transition={{ ...spring.bouncy, delay: shown ? 0.15 + i * 0.08 : 0 }}
            />
          ) : null,
        )}
      </div>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-4">
        {parts.map((p) => (
          <li key={p.key} className="flex flex-col">
            <span className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <span className="size-2.5 rounded-full" style={{ background: p.color }} />
              {p.label}
            </span>
            <span className="text-3xl font-black tracking-tight tabular-nums">
              <AnimatedPercent part={p.value} whole={totals.tracks} />
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">
              <AnimatedCount value={p.value} /> tracks
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- Coverage: rings that fill ----------

function Ring({
  label,
  value,
  total,
  color,
  size,
  delay,
}: {
  label: string;
  value: number;
  total: number;
  color: string;
  size: "lg" | "sm";
  delay: number;
}) {
  const shown = useShown();
  const big = size === "lg";
  const { triggerProps, tooltip } = useTooltip(`${label}: ${formatCount(value)} tracks`);
  return (
    <div className="flex flex-col items-center gap-2 text-center" {...triggerProps}>
      {tooltip}
      <div className={cn("relative", big ? "size-32" : "size-20")}>
        <svg viewBox="0 0 100 100" className="size-full -rotate-90">
          <circle cx="50" cy="50" r="42" fill="none" stroke="rgb(255 255 255 / 0.08)" strokeWidth="12" />
          <motion.circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke={color}
            strokeWidth="12"
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: shown ? Math.max(0.001, ratio(value, total)) : 0 }}
            transition={{ ...spring.smooth, delay: shown ? delay : 0 }}
          />
        </svg>
        <span
          className={cn(
            "absolute inset-0 flex items-center justify-center font-black tabular-nums",
            big ? "text-2xl" : "text-base",
          )}
        >
          <AnimatedPercent part={value} whole={total} />
        </span>
      </div>
      <span className={cn("font-semibold", big ? "text-sm" : "text-xs text-muted-foreground")}>{label}</span>
    </div>
  );
}

/**
 * Tracks with a translation and with a pronunciation, out of the tracks with
 * lyrics. Counted from the translation layers (the Languages numbers), which
 * cover more than the older per-track flags; those are the fallback for an API
 * older than this page.
 */
export function layerCoverage(stats: {
  totals: LibraryStatsTotals;
  // Absent from an API older than this page
  languages?: LibraryLanguageStats;
}) {
  const { totals, languages } = stats;
  return languages
    ? { translated: languages.translated, pronounced: languages.pronounced, whole: totals.withLyrics }
    : { translated: totals.translation, pronounced: totals.romaji, whole: totals.tracks };
}

export function Coverage({ stats }: { stats: LibraryStats }) {
  const { totals, platforms } = stats;
  const layers = layerCoverage(stats);
  return (
    <div className="flex flex-col gap-7">
      <div className="flex justify-around gap-4">
        <Ring label="Translation" value={layers.translated} total={layers.whole} color={accent(2)} size="lg" delay={0.15} />
        <Ring label="Pronunciation" value={layers.pronounced} total={layers.whole} color={accent(1)} size="lg" delay={0.25} />
      </div>
      <div>
        <p className="mb-3 text-center text-xs font-bold tracking-wide text-muted-foreground uppercase">
          Linked to <span className="font-semibold normal-case">· of all tracks</span>
        </p>
        <div className="grid grid-cols-3 gap-y-4">
          {platforms.map((p, i) => (
            <Ring
              key={p.platform}
              label={PLATFORM_LABELS[p.platform]}
              value={p.count}
              total={totals.tracks}
              color={accent(i + 3)}
              size="sm"
              delay={0.35 + i * 0.06}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- Providers: a leaderboard ----------

const PROVIDER_SEGMENTS = SYNC_TYPES.filter(
  (t): t is Extract<(typeof SYNC_TYPES)[number], { key: "word" | "line" | "plain" }> =>
    t.key !== "none",
);

export function ProviderLeaderboard({
  providers,
  withLyrics,
}: {
  providers: LibraryProviderStats[];
  withLyrics: number;
}) {
  const max = providers[0]?.total ?? 0;
  if (providers.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">No lyrics cached yet</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-muted-foreground">
        {PROVIDER_SEGMENTS.map(({ key, label, color }) => (
          <span key={key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full" style={{ background: color }} />
            {label}
          </span>
        ))}
      </div>
      <ol className="flex flex-col gap-1">
        {providers.map((p, i) => (
          <li
            key={p.provider}
            className="grid grid-cols-[2rem_6rem_1fr_auto] items-center gap-3 px-2 py-1.5 sm:grid-cols-[2rem_7.5rem_1fr_auto]"
          >
            <span
              className="text-2xl font-black tabular-nums"
              style={{ color: i < 3 ? accent(i) : "var(--muted-foreground)" }}
            >
              {i + 1}
            </span>
            <span className="truncate text-sm font-bold">{providerLabel(p.provider)}</span>
            <div className="flex h-3 gap-0.5" style={{ width: `${ratio(p.total, max) * 100}%` }}>
              {PROVIDER_SEGMENTS.map((s, j) =>
                p[s.key] > 0 ? (
                  <div key={s.key} className="h-full" style={{ flexGrow: p[s.key] }}>
                    <GrowBar fraction={1} color={s.color} delay={0.1 + i * 0.05 + j * 0.04} />
                  </div>
                ) : null,
              )}
            </div>
            <span className="text-right text-sm tabular-nums">
              <span className="font-bold">
                <AnimatedPercent part={p.total} whole={withLyrics} />
              </span>
              <span className="ml-2 hidden text-xs text-muted-foreground sm:inline">
                <AnimatedCount value={p.total} />
              </span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------- Requests ----------

export function Requests({ requests }: { requests: LibraryRequestStats }) {
  const { total, clients } = requests;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col">
        <span className="text-5xl font-black tracking-tight text-allo-blue tabular-nums">
          <AnimatedCount value={total} />
        </span>
        <span className="text-sm font-semibold text-muted-foreground">requests served</span>
      </div>
      <ul className="flex flex-col gap-3">
        {clients.map((c, i) => (
          <li key={c.client} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-semibold">{REQUEST_CLIENTS[c.client].label}</span>
              <span className="font-bold tabular-nums">
                <AnimatedPercent part={c.count} whole={total} />
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-white/8">
              <GrowBar
                fraction={ratio(c.count, total)}
                color={REQUEST_CLIENTS[c.client].color}
                delay={0.15 + i * 0.08}
              />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- Languages: a cloud of chips ----------

const CLOUD_SIZE = 12;

/** One language as a chip, bigger the more tracks are in it */
function LanguageChip({
  name,
  count,
  total,
  weight,
  color,
  delay,
}: {
  name: string;
  count: number;
  total: number;
  weight: number;
  color: string;
  delay: number;
}) {
  const shown = useShown();
  const { triggerProps, tooltip } = useTooltip(`${name}: ${formatCount(count)} tracks`);
  return (
    <motion.li
      initial={{ opacity: 0, scale: 0.5 }}
      animate={shown ? { opacity: 1, scale: 1 } : undefined}
      whileHover={{ y: -2, scale: 1.04 }}
      transition={{ ...spring.pop, delay: shown ? delay : 0 }}
      {...triggerProps}
      className="rond-hover inline-flex items-baseline gap-1.5 rounded-full px-[0.9em] py-[0.35em] font-bold"
      style={{
        fontSize: `${0.78 + weight * 0.65}rem`,
        color,
        backgroundColor: `color-mix(in oklab, ${color} 14%, transparent)`,
      }}
    >
      {tooltip}
      {name}
      <span className="text-[0.7em] font-semibold opacity-80 tabular-nums">
        {formatPercent(count, total)}
      </span>
    </motion.li>
  );
}

/** The languages left out of the cloud, listed in a tooltip */
function MoreLanguagesChip({ rest, label }: { rest: LibraryLanguageCount[]; label: (code: string) => string }) {
  const { triggerProps, tooltip } = useTooltip(
    rest.map((c) => `${label(c.code)}: ${formatCount(c.count)}`).join("\n"),
  );
  return (
    <li
      {...triggerProps}
      className="inline-flex rounded-full bg-white/6 px-3 py-1 text-xs font-semibold text-muted-foreground"
    >
      {tooltip}+{rest.length} more
    </li>
  );
}

function LanguageCloudGroup({
  title,
  tracks,
  counts,
  label,
  total,
  offset,
}: {
  title: string;
  tracks?: number;
  counts: LibraryLanguageCount[];
  label: (code: string) => string;
  total: number;
  offset: number;
}) {
  const top = counts.slice(0, CLOUD_SIZE);
  const rest = counts.slice(CLOUD_SIZE);
  const max = top[0]?.count ?? 1;

  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-baseline justify-between gap-3 text-sm font-bold text-muted-foreground">
        {title}
        {tracks !== undefined && (
          <span className="text-xs font-semibold tabular-nums">
            <AnimatedCount value={tracks} /> tracks
          </span>
        )}
      </h3>
      {top.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">None yet</p>
      ) : (
        <ul className="flex flex-wrap items-center gap-2">
          {top.map((c, i) => (
            <LanguageChip
              key={c.code}
              name={label(c.code)}
              count={c.count}
              total={total}
              weight={Math.sqrt(c.count / max)}
              color={accent(i + offset)}
              delay={0.1 + i * 0.03}
            />
          ))}
          {rest.length > 0 && <MoreLanguagesChip rest={rest} label={label} />}
        </ul>
      )}
    </section>
  );
}

export function LanguageCloud({
  languages,
  withLyrics,
}: {
  languages: LibraryLanguageStats;
  withLyrics: number;
}) {
  return (
    <div className="grid gap-8 lg:grid-cols-3 lg:gap-6">
      <LanguageCloudGroup title="Sung in" counts={languages.lyrics} label={languageLabel} total={withLyrics} offset={0} />
      <LanguageCloudGroup
        title="Translated to"
        tracks={languages.translated}
        counts={languages.translations}
        label={languageLabel}
        total={withLyrics}
        offset={3}
      />
      <LanguageCloudGroup
        title="Pronunciation"
        tracks={languages.pronounced}
        counts={languages.pronunciations}
        label={writingSystemLabel}
        total={withLyrics}
        offset={6}
      />
    </div>
  );
}
