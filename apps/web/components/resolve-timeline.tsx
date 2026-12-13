"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { motion } from "motion/react";
import { formatPlatformName } from "@repo/music-resolver/platforms";
import { cn, formatDuration } from "@/lib/utils";
import { easeOutExpo } from "@/lib/motion";
import {
  STEP_ORDER,
  type StepKey,
  type StepStatus,
  type TaskProgressState,
  type Upstream,
  type UpstreamOutcome,
  type UpstreamSegment,
} from "@/lib/stream-progress";

const STEPS: Record<
  StepKey,
  { label: string; activity: string; color: string }
> = {
  meta: { label: "Metadata", activity: "reading metadata", color: "var(--allo-sky)" },
  platforms: {
    label: "Matching",
    activity: "matching platforms",
    color: "var(--allo-periwinkle)",
  },
  lyrics: { label: "Lyrics", activity: "finding lyrics", color: "var(--primary)" },
  save: { label: "Saving", activity: "saving", color: "var(--allo-green)" },
};

const FAILED_COLOR = "var(--allo-red)";

const STATUS_FIELD = {
  meta: "metaStatus",
  platforms: "platformsStatus",
  lyrics: "lyricsStatus",
  save: "saveStatus",
} as const;

// Axis ends while running, in seconds: a round number a little past now
const AXIS_STEPS = [1, 2, 4, 6, 8, 10, 15, 20, 30, 45, 60, 90, 120];

// The moving hatch on whatever is still running; finished bars are flat
const HATCH =
  "repeating-linear-gradient(-45deg, rgb(255 255 255 / 0.32) 0 2px, transparent 2px 6px)";

function barFill(color: string, running = false): CSSProperties {
  return {
    backgroundColor: color,
    ...(running && {
      backgroundImage: HATCH,
      // 8.485px = 6px stripe period across a 45° tile, so the hatch tiles seamlessly
      backgroundSize: "8.485px 8.485px",
    }),
  };
}

/** "412ms", "1.37s", "12.4s" */
export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const s = ms / 1000;
  return `${s < 10 ? s.toFixed(2) : s.toFixed(1)}s`;
}

function formatSeconds(ms: number): string {
  const s = ms / 1000;
  return `${s < 10 ? s.toFixed(2) : s.toFixed(1)} seconds`;
}

function niceAxis(ms: number): number {
  const s = ms / 1000;
  const step = AXIS_STEPS.find((n) => n >= s);
  return (step ?? Math.ceil(s / 60) * 60) * 1000;
}

const OUTCOME_TEXT: Record<UpstreamOutcome, string> = {
  running: "asking…",
  hit: "found",
  selected: "picked",
  weak: "weak match",
  miss: "none",
  error: "error",
  rate_limited: "rate limited",
};

function segmentEnd(s: UpstreamSegment, now: number): number {
  return s.end ?? now;
}

function upstreamDuration(u: Upstream, now: number): number | null {
  const timed = u.segments.filter((s) => s.outcome !== "rate_limited");
  if (timed.length === 0) return null;
  return timed.reduce((sum, s) => sum + (segmentEnd(s, now) - s.start), 0);
}

function upstreamDetail(u: Upstream): string {
  const last = u.segments.at(-1);
  if (u.step === "lyrics") {
    return u.segments
      .map((s) => `${s.label ?? ""} ${OUTCOME_TEXT[s.outcome]}`.trim())
      .join(" - ");
  }
  const parts: string[] = [];
  if (u.role) parts.push(u.role);
  if (u.id) {
    parts.push(`ID ${u.id.length > 12 ? `${u.id.slice(0, 11)}…` : u.id}`);
  } else if (last && last.outcome !== "hit") {
    parts.push(last.outcome === "running" ? "searching…" : OUTCOME_TEXT[last.outcome]);
  }
  return parts.join(" - ");
}

function stepSummary(key: StepKey, progress: TaskProgressState): string {
  const status = progress[STATUS_FIELD[key]];
  switch (key) {
    case "meta": {
      const { title, artist, durationMs, platform } = progress.metaData ?? {};
      if (title) {
        return [title, artist, durationMs ? formatDuration(durationMs) : null]
          .filter(Boolean)
          .join(" - ");
      }
      return platform ? `from ${formatPlatformName(platform)}` : "";
    }
    case "platforms": {
      const matched = progress.matchedPlatforms.length;
      const asked = progress.upstreams.filter(
        (u) => u.step === "platforms" && !u.role?.includes("ISRC"),
      ).length;
      if (status === "pending") return "";
      return asked > 0 ? `${matched} of ${asked} matched` : `${matched} matched`;
    }
    case "lyrics": {
      const result = progress.lyricsResult;
      if (result?.provider) {
        const type = result.lyricsType ? `${result.lyricsType}-sync` : "lyrics";
        return `${type} from ${formatPlatformName(result.provider)}`;
      }
      if (status === "failed") return "no synced lyrics";
      const sources = progress.upstreams.filter((u) => u.step === "lyrics").length;
      return status === "running" && sources > 0 ? `asking ${sources} sources` : "";
    }
    case "save":
      return status === "done"
        ? "saved"
        : status === "running"
          ? "writing to the database"
          : "";
  }
}

// Each threshold maps to the nearest everyday fraction
const SHARE_PHRASES: [number, string][] = [
  [0.9, "nearly all of it"],
  [0.8, "most of it"],
  [0.7, "about three-quarters of it"],
  [0.6, "about two-thirds of it"],
  [0.52, "just over half of it"],
  [0.45, "about half of it"],
  [0.38, "nearly half of it"],
  [0.3, "about a third of it"],
];

// "about two-thirds of it matching platforms": the slowest step's share, if it stands out
function shareOfTime(share: number): string | null {
  return SHARE_PHRASES.find(([min]) => share >= min)?.[1] ?? null;
}

/** The upstream a step waited on: the one that finished last */
function gatingUpstream(
  upstreams: Upstream[],
  step: StepKey,
  now: number,
): Upstream | null {
  let best: { u: Upstream; end: number } | null = null;
  for (const u of upstreams) {
    // A rate-limited provider was never waited on
    const timed = u.segments.filter((s) => s.outcome !== "rate_limited");
    if (u.step !== step || timed.length === 0) continue;
    const end = Math.max(...timed.map((s) => segmentEnd(s, now)));
    if (!best || end > best.end) best = { u, end };
  }
  return best?.u ?? null;
}

function StatusDot({ status, color }: { status: StepStatus; color: string }) {
  if (status === "pending") {
    return (
      <span className="size-2 shrink-0 rounded-full border border-muted-foreground/40" />
    );
  }
  const fill =
    status === "failed"
      ? FAILED_COLOR
      : status === "done"
        ? "#10b981"
        : color;
  return (
    <span className="relative flex size-2 shrink-0">
      {status === "running" && (
        <span
          className="absolute inset-0 rounded-full opacity-60 motion-safe:animate-ping"
          style={{ backgroundColor: fill }}
        />
      )}
      <span className="relative size-2 rounded-full" style={{ backgroundColor: fill }} />
    </span>
  );
}

const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,34%)_3rem] items-center gap-x-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,44%)_3.5rem] sm:gap-x-3";

const BAR_TRANSITION: CSSProperties = {
  transition: "left 160ms linear, width 160ms linear",
};

export function ResolveTimeline({
  progress,
  clockOffset,
}: {
  progress: TaskProgressState;
  // Local clock minus the server's, so "now" lines up with the event timestamps
  clockOffset: number;
}) {
  const finished = progress.finishedAt != null;
  const [tick, setTick] = useState(() => Date.now() - clockOffset);
  // Steps the user opened or closed by hand; the rest follow autoOpen
  const [toggled, setToggled] = useState<Partial<Record<StepKey, boolean>>>({});

  useEffect(() => {
    if (finished) return;
    const id = setInterval(() => setTick(Date.now() - clockOffset), 50);
    return () => clearInterval(id);
  }, [finished, clockOffset]);

  // Never behind the last event, whatever the clock estimate says
  const latestEvent = Math.max(
    progress.startedAt ?? 0,
    ...STEP_ORDER.flatMap((k) => [progress.spans[k].start ?? 0, progress.spans[k].end ?? 0]),
    ...progress.upstreams.flatMap((u) => u.segments.map((s) => s.end ?? s.start)),
  );
  const now = progress.finishedAt ?? Math.max(tick, latestEvent);
  const origin = progress.startedAt ?? now;
  const elapsed = Math.max(0, now - origin);
  const axis = finished ? Math.max(elapsed, 1) : niceAxis(Math.max(elapsed * 1.1, 1));
  const pct = (t: number) =>
    Math.min(100, Math.max(0, ((t - origin) / axis) * 100));

  const steps = STEP_ORDER.map((key) => {
    const status = progress[STATUS_FIELD[key]];
    const span = progress.spans[key];
    const end = span.end ?? (status === "running" ? now : undefined);
    const duration = span.start != null && end != null ? end - span.start : null;
    return { key, status, span, end, duration, ...STEPS[key] };
  });

  // Only a run that never got through saving stopped; finding no lyrics still finishes
  const failedStep =
    finished && progress.saveStatus !== "done"
      ? steps.find((s) => s.status === "failed")
      : undefined;
  const longest = steps.reduce<(typeof steps)[number] | null>(
    (best, s) => (s.duration != null && s.duration > (best?.duration ?? 0) ? s : best),
    null,
  );
  const share =
    longest?.duration && elapsed > 0 ? shareOfTime(longest.duration / elapsed) : null;
  const current = steps.find((s) => s.status === "running");

  // Name the upstream the slowest step waited on, when it was most of that step
  const gate =
    finished && !failedStep && longest
      ? gatingUpstream(progress.upstreams, longest.key, now)
      : null;
  const gateMs = gate ? upstreamDuration(gate, now) : null;
  const gateName =
    gate && gateMs != null && longest?.duration && gateMs / longest.duration >= 0.5
      ? formatPlatformName(gate.name) || gate.name
      : null;

  const lead = failedStep
    ? `Stopped after ${formatSeconds(elapsed)},`
    : finished
      ? `Done in ${formatSeconds(elapsed)},`
      : `Running for ${formatSeconds(elapsed)},`;

  // While running, what it is doing now; once done, where the time went
  const tail = failedStep
    ? `while ${failedStep.activity}.`
    : !finished
      ? current
        ? `now ${current.activity}.`
        : "getting started."
      : share && longest
        ? gateName
          ? `${share} ${longest.activity}, mostly waiting on ${gateName}.`
          : `${share} ${longest.activity}.`
        : "spread evenly across the steps.";

  return (
    <div className="w-full max-w-xl rounded-(--site-r) bg-card p-5 ring-1 ring-white/6 sm:p-6">
      <p className="text-base font-bold tracking-tight text-foreground sm:text-lg">
        <span className="tabular-nums">{lead}</span>{" "}
        <span className="font-normal text-muted-foreground">{tail}</span>
      </p>

      {/* Where the time went: each step's share, in order */}
      <div
        className="relative mt-4 h-4 overflow-hidden rounded-full"
        style={{
          backgroundColor: "color-mix(in oklab, var(--foreground) 7%, transparent)",
        }}
      >
        {steps.map((s) =>
          s.span.start != null && s.end != null ? (
            <div
              key={s.key}
              className={cn("absolute inset-y-0 rounded-full", s.status === "running" && "timeline-hatch")}
              style={{
                ...barFill(s.status === "failed" ? FAILED_COLOR : s.color, s.status === "running"),
                ...BAR_TRANSITION,
                left: `${pct(s.span.start)}%`,
                width: `max(2px, calc(${pct(s.end) - pct(s.span.start)}% - 2px))`,
              }}
            />
          ) : null,
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
        {steps
          .filter((s) => s.duration != null)
          .map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span
                className="size-2 rounded-full"
                style={barFill(s.status === "failed" ? FAILED_COLOR : s.color)}
              />
              <span className="text-foreground/90">{s.label}</span>
              <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                {formatMs(s.duration!)}
              </span>
            </span>
          ))}
      </div>

      {/* Step by step, with every outside service each step asked */}
      <div className="mt-5">
        <div
          className={cn(
            ROW_GRID,
            "pb-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-muted-foreground",
          )}
        >
          <span>Steps</span>
          <span className="flex justify-between font-mono normal-case tracking-normal tabular-nums">
            <span>0s</span>
            <span>{formatMs(axis)}</span>
          </span>
          <span />
        </div>

        {steps.map((s) => {
          const upstreams = progress.upstreams.filter((u) => u.step === s.key);
          // Open while it runs, folded once done; a step that broke the run stays open
          const autoOpen = s.status === "running" || s.key === failedStep?.key;
          const open = upstreams.length > 0 && (toggled[s.key] ?? autoOpen);
          const summary = stepSummary(s.key, progress);
          return (
            <div key={s.key}>
              <button
                type="button"
                aria-expanded={upstreams.length > 0 ? open : undefined}
                disabled={upstreams.length === 0}
                onClick={() => setToggled((t) => ({ ...t, [s.key]: !open }))}
                className={cn(
                  ROW_GRID,
                  "group h-8 w-full rounded-md text-left enabled:cursor-pointer",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <StatusDot status={s.status} color={s.color} />
                  <span
                    className={cn(
                      "shrink-0 text-[13px] font-medium",
                      s.status === "pending" ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {s.label}
                  </span>
                  {s.key === "meta" && progress.metaData?.artworkUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={progress.metaData.artworkUrl}
                      alt=""
                      className="size-4 shrink-0 rounded-[3px] object-cover"
                    />
                  )}
                  <span className="hidden min-w-0 truncate text-[12px] text-muted-foreground sm:inline">
                    {summary}
                  </span>
                  {upstreams.length > 0 && (
                    <svg
                      aria-hidden
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="ml-auto shrink-0 text-muted-foreground/60 transition-transform duration-200 group-hover:text-muted-foreground"
                      style={{ transform: open ? "rotate(0)" : "rotate(-90deg)" }}
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  )}
                </span>

                <span className="relative h-full">
                  {s.span.start != null && s.end != null && (
                    <span
                      className={cn(
                        "absolute top-1/2 h-2 -translate-y-1/2 rounded-full",
                        s.status === "running" && "timeline-hatch",
                      )}
                      style={{
                        ...barFill(s.status === "failed" ? FAILED_COLOR : s.color, s.status === "running"),
                        ...BAR_TRANSITION,
                        left: `${pct(s.span.start)}%`,
                        width: `max(3px, ${pct(s.end) - pct(s.span.start)}%)`,
                      }}
                    />
                  )}
                  {!finished && <NowLine left={pct(now)} />}
                </span>

                <span className="text-right font-mono text-[12px] tabular-nums text-muted-foreground">
                  {s.duration != null ? formatMs(s.duration) : "–"}
                </span>
              </button>

              {upstreams.length > 0 && (
                // Grid rows rather than a measured height, so rows arriving
                // while it opens are never cut off
                <div
                  aria-hidden={!open}
                  className="grid transition-[grid-template-rows,opacity] duration-300 ease-out"
                  style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}
                >
                  <div className="min-h-0 overflow-hidden">
                    {upstreams.map((u) => (
                      <UpstreamRow
                        key={u.key}
                        upstream={u}
                        color={s.color}
                        now={now}
                        finished={finished}
                        pct={pct}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function NowLine({ left }: { left: number }) {
  return (
    <span
      aria-hidden
      className="absolute inset-y-1 w-px bg-foreground/30"
      style={{ left: `${left}%`, transition: "left 160ms linear" }}
    />
  );
}

function segmentStyle(
  outcome: UpstreamOutcome,
  color: string,
): CSSProperties {
  switch (outcome) {
    case "running":
      return barFill(color, true);
    case "selected":
      return {
        ...barFill(color),
        boxShadow: `0 0 0 1.5px var(--card), 0 0 0 2.5px ${color}`,
      };
    case "hit":
      return { ...barFill(color), opacity: 0.8 };
    case "weak":
      return { ...barFill(color), opacity: 0.35 };
    case "error":
      return barFill(FAILED_COLOR);
    case "rate_limited":
      return { backgroundColor: FAILED_COLOR, opacity: 0.45 };
    case "miss":
      return {
        backgroundColor: "color-mix(in oklab, var(--muted-foreground) 45%, transparent)",
      };
  }
}

function UpstreamRow({
  upstream,
  color,
  now,
  finished,
  pct,
}: {
  upstream: Upstream;
  color: string;
  now: number;
  finished: boolean;
  pct: (t: number) => number;
}) {
  const duration = upstreamDuration(upstream, now);
  const detail = upstreamDetail(upstream);
  const running = upstream.segments.some((s) => s.outcome === "running");
  return (
    <motion.div
      initial={{ opacity: 0, y: -3 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: easeOutExpo }}
      className={cn(ROW_GRID, "h-6")}
    >
      <span className="flex min-w-0 items-baseline gap-2 pl-4">
        <span className="shrink-0 text-[12px] text-foreground/85">
          {formatPlatformName(upstream.name) || upstream.name}
        </span>
        <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
          {detail}
        </span>
      </span>

      <span className="relative h-full">
        {upstream.segments.map((s, i) => (
          <span
            key={i}
            title={`${s.label ? `${s.label}: ` : ""}${OUTCOME_TEXT[s.outcome]}${
              s.end != null ? ` in ${formatMs(s.end - s.start)}` : ""
            }`}
            className={cn(
              "absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full",
              s.outcome === "running" && "timeline-hatch",
            )}
            style={{
              ...segmentStyle(s.outcome, color),
              ...BAR_TRANSITION,
              left: `${pct(s.start)}%`,
              width: `max(3px, ${pct(segmentEnd(s, now)) - pct(s.start)}%)`,
            }}
          />
        ))}
        {!finished && <NowLine left={pct(now)} />}
      </span>

      <span
        className={cn(
          "text-right font-mono text-[11.5px] tabular-nums",
          running ? "text-foreground/80" : "text-muted-foreground",
        )}
      >
        {duration != null ? formatMs(duration) : "–"}
      </span>
    </motion.div>
  );
}
