"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { ArrowLeft, RotateCw } from "lucide-react";
import type { LibraryStats, StatsStreamEvent } from "@repo/types";
import { fetchLibraryStats, getStatsStreamUrl } from "@/lib/api-client";
import { Card } from "@/components/ui/card";
import { showNewTrackToast } from "@/components/new-track-toast";
import { KpiCards } from "@/components/stats/kpi-cards";
import { SyncTypeChart } from "@/components/stats/sync-type-chart";
import { ProviderBreakdown } from "@/components/stats/provider-breakdown";
import { TracksOverTimeChart } from "@/components/stats/tracks-over-time-chart";
import { CoverageCard } from "@/components/stats/coverage-card";
import { LanguageCard } from "@/components/stats/language-card";
import { RecentlyAdded } from "@/components/stats/recently-added";
import { RequestsCard } from "@/components/stats/requests-card";
import { SiteHeader } from "@/components/site-header";
import { Button } from "@/components/ui/button";
import { press, rise, spring, stagger } from "@/lib/motion";

const updatedAt = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
});

// How long to wait before reopening a live stream that dropped
const RECONNECT_DELAY_MS = 5_000;

// The newer of two snapshots. A fetch can return a copy cached by the browser
// or CDN that is older than one the live stream has already delivered.
function newest(current: LibraryStats | null, next: LibraryStats): LibraryStats {
  return current && current.generatedAt > next.generatedAt ? current : next;
}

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
 * Keeps the stats up to date over the live stats stream (SSE): every snapshot
 * it sends goes to onStats, and a toast announces each added track. Reconnects
 * after a drop; the snapshot sent on reconnect covers anything missed.
 * Returns whether the stream is connected.
 */
function useLiveStats(onStats: (stats: LibraryStats) => void): boolean {
  const router = useRouter();
  const [live, setLive] = useState(false);

  useEffect(() => {
    let source: EventSource | null = null;
    let reconnect: ReturnType<typeof setTimeout> | null = null;
    let closed = false;

    function connect() {
      if (closed) return;
      const es = new EventSource(getStatsStreamUrl());
      source = es;

      es.onopen = () => setLive(true);

      es.onmessage = (message) => {
        let event: StatsStreamEvent;
        try {
          event = JSON.parse(message.data) as StatsStreamEvent;
        } catch {
          return;
        }
        if (event.type === "stats") {
          onStats(event.stats);
        } else if (event.type === "added") {
          showNewTrackToast(event.track, (id) => router.push(`/track/${id}`));
        }
      };

      es.onerror = () => {
        es.close();
        source = null;
        setLive(false);
        if (!closed) reconnect = setTimeout(connect, RECONNECT_DELAY_MS);
      };
    }

    connect();

    return () => {
      closed = true;
      if (reconnect) clearTimeout(reconnect);
      source?.close();
    };
  }, [onStats, router]);

  return live;
}

// Placeholder cards the height of the loaded ones at each breakpoint, so
// nothing moves when the stats arrive. Measured with today's data; a new
// provider or platform adds a row to those cards.
function LoadingSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Card key={i} size="sm" className="h-[118px] animate-pulse" />
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-5">
        {/* Sync type: shorter when stacked, stretched to its row beside providers */}
        <Card className="h-[418px] animate-pulse md:col-span-2 md:h-[438px]" />
        <Card className="h-[438px] animate-pulse md:col-span-3" />
      </div>
      <div className="grid gap-4 md:grid-cols-5">
        {/* Tracks over time: its minimum when stacked, stretched beside coverage */}
        <Card className="h-[318px] animate-pulse md:col-span-3 md:h-[502px]" />
        <Card className="h-[502px] animate-pulse md:col-span-2" />
      </div>
      {/* Languages: three lists stack on small screens */}
      <Card className="h-[1030px] animate-pulse md:h-[402px]" />
      <Card className="h-[366px] animate-pulse" />
      {/* Requests: total and breakdown stack on small screens */}
      <Card className="h-[236px] animate-pulse sm:h-[150px]" />
    </div>
  );
}

export function StatsView() {
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const applyStats = useCallback((next: LibraryStats) => {
    setStats((current) => newest(current, next));
  }, []);

  const live = useLiveStats(applyStats);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      applyStats(await fetchLibraryStats());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load stats");
    } finally {
      setLoading(false);
    }
  }, [applyStats]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-24 pb-8 sm:pb-12">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-2">
            <Link
              href="/"
              className="rond-hover inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" />
              Back to search
            </Link>
            <h1 className="text-4xl font-black tracking-tight sm:text-5xl">
              Library stats
            </h1>
            <p className="text-base font-medium text-muted-foreground">
              What&apos;s in the LyricsDB cache right now
            </p>
          </div>
          {stats && (
            <div className="flex items-center gap-3">
              {live && <LiveBadge />}
              <motion.button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                whileTap={press}
                transition={spring.bouncy}
                className="rond-hover inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-semibold text-muted-foreground ring-1 ring-white/8 transition-colors hover:text-foreground disabled:opacity-60"
              >
                <RotateCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} />
                Updated {updatedAt.format(stats.generatedAt)}
              </motion.button>
            </div>
          )}
        </header>

        {error && !stats ? (
          <Card className="items-center gap-3 py-12 text-center">
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button variant="primary" size="sm" onClick={() => void load()}>
              <RotateCw strokeWidth={2.5} />
              Try again
            </Button>
          </Card>
        ) : !stats ? (
          <LoadingSkeleton />
        ) : (
          // Each row pops in after the one above it
          <motion.div
            variants={stagger(0.07)}
            initial="hidden"
            animate="show"
            className="flex flex-col gap-4"
          >
            <motion.div variants={rise}>
              <KpiCards totals={stats.totals} />
            </motion.div>
            <motion.div variants={rise} className="grid gap-4 md:grid-cols-5">
              <div className="md:col-span-2">
                <SyncTypeChart totals={stats.totals} />
              </div>
              <div className="md:col-span-3">
                <ProviderBreakdown
                  providers={stats.providers}
                  withLyrics={stats.totals.withLyrics}
                />
              </div>
            </motion.div>
            <motion.div variants={rise} className="grid gap-4 md:grid-cols-5">
              <div className="md:col-span-3">
                <TracksOverTimeChart
                  days={stats.dailyAdded}
                  total={stats.totals.tracks}
                />
              </div>
              <div className="md:col-span-2">
                <CoverageCard stats={stats} />
              </div>
            </motion.div>
            {/* Absent from an API older than this page */}
            {stats.languages && (
              <motion.div variants={rise}>
                <LanguageCard
                  languages={stats.languages}
                  withLyrics={stats.totals.withLyrics}
                />
              </motion.div>
            )}
            <motion.div variants={rise}>
              <RecentlyAdded
                tracks={(stats.recentlyAdded ?? []).slice(0, 5)}
                now={stats.generatedAt}
              />
            </motion.div>
            {stats.requests && (
              <motion.div variants={rise}>
                <RequestsCard requests={stats.requests} />
              </motion.div>
            )}
          </motion.div>
        )}
      </div>
    </main>
  );
}
