"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Globe, Layers, Radio, RotateCw, TrendingUp, Trophy, Waypoints } from "lucide-react";
import type { LibraryStats, StatsStreamEvent } from "@repo/types";
import { fetchLibraryStats, getStatsStreamUrl } from "@/lib/api-client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { showNewTrackToast } from "@/components/new-track-toast";
import { CoverCollage } from "@/components/home/cover-collage";
import { StatsHero } from "@/components/stats/stats-hero";
import {
  BentoCard,
  Coverage,
  LanguageCloud,
  ProviderLeaderboard,
  Requests,
  SyncTypes,
} from "@/components/stats/stats-bento";
import { SiteHeader } from "@/components/site-header";

// As tall as the chart, so nothing moves when it takes this one's place
const ChartPlaceholder = () => <div className="h-76" />;

// The charting library is the biggest script on this page and drawing with it
// freezes a phone for a moment, so it only loads as the chart comes near
const TracksOverTimeChart = dynamic(
  () =>
    import("@/components/stats/tracks-over-time-chart").then((mod) => mod.TracksOverTimeChart),
  { ssr: false, loading: ChartPlaceholder },
);

function ChartWhenNear(props: React.ComponentProps<typeof TracksOverTimeChart>) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: "300px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={ref}>{near ? <TracksOverTimeChart {...props} /> : <ChartPlaceholder />}</div>;
}

// How long to wait before reopening a live stream that dropped
const RECONNECT_DELAY_MS = 5_000;

// The newer of two snapshots. A fetch can return a copy cached by the browser
// or CDN that is older than one the live stream has already delivered.
function newest(current: LibraryStats | null, next: LibraryStats): LibraryStats {
  return current && current.generatedAt > next.generatedAt ? current : next;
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

// Placeholders in the shape of the page while the first numbers load
function LoadingSkeleton() {
  return (
    <div className="flex flex-col items-center gap-14" aria-busy="true">
      <div className="flex flex-col items-center gap-4">
        <div className="h-8 w-72 animate-pulse rounded-full bg-card" />
        <div className="h-36 w-[min(36rem,90vw)] animate-pulse rounded-(--site-r) bg-card" />
        <div className="h-11 w-[min(30rem,85vw)] animate-pulse rounded-full bg-card" />
      </div>
      <div className="grid w-full gap-4 md:grid-cols-6">
        <Card className="h-80 animate-pulse rounded-(--site-r) md:col-span-3" />
        <Card className="h-80 animate-pulse rounded-(--site-r) md:col-span-3" />
      </div>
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
    <main className="min-h-screen overflow-x-hidden bg-background text-foreground">
      <SiteHeader />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 pt-24 pb-16 phone:pt-20">
        {error && !stats ? (
          <Card className="items-center gap-4 rounded-(--site-r) py-14 text-center">
            <h1 className="text-2xl font-black">Couldn&apos;t load the stats</h1>
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button variant="primary" size="sm" onClick={() => void load()}>
              <RotateCw strokeWidth={2.5} />
              Try again
            </Button>
          </Card>
        ) : !stats ? (
          <LoadingSkeleton />
        ) : (
          <>
            <StatsHero
              totals={stats.totals}
              languages={stats.languages}
              generatedAt={stats.generatedAt}
              live={live}
              loading={loading}
              onRefresh={() => void load()}
            />

            {(stats.recentlyAdded ?? []).length > 0 && (
              <CoverCollage tracks={stats.recentlyAdded} />
            )}

            <div className="grid gap-4 md:grid-cols-6">
              <BentoCard
                title="How it's timed"
                description="Every cached track, by how its lyrics are synced"
                Icon={Layers}
                iconAccent="yellow"
                className="md:col-span-3"
              >
                <SyncTypes totals={stats.totals} />
              </BentoCard>

              <BentoCard
                title="Coverage"
                description="Share of tracks with lyrics"
                Icon={Waypoints}
                iconAccent="teal"
                className="md:col-span-3"
              >
                <Coverage stats={stats} />
              </BentoCard>

              <BentoCard
                title="Top lyrics sources"
                description="Share of tracks with lyrics, by where they came from"
                Icon={Trophy}
                iconAccent="orange"
                className="md:col-span-4"
              >
                <ProviderLeaderboard
                  providers={stats.providers}
                  withLyrics={stats.totals.withLyrics}
                />
              </BentoCard>

              {stats.requests && (
                <BentoCard
                  title="Requests"
                  description="By where they came from"
                  Icon={Radio}
                  iconAccent="blue"
                  className="md:col-span-2"
                >
                  <Requests requests={stats.requests} />
                </BentoCard>
              )}

              <BentoCard
                title="Tracks over time"
                description={`Library size each day, now ${stats.totals.tracks.toLocaleString("en-US")}`}
                Icon={TrendingUp}
                iconAccent="yellow"
                className="md:col-span-6"
              >
                <ChartWhenNear days={stats.dailyAdded} total={stats.totals.tracks} />
              </BentoCard>

              {/* Absent from an API older than this page */}
              {stats.languages && (
                <BentoCard
                  title="Languages"
                  description="Share of tracks with lyrics. A track can have several translations."
                  Icon={Globe}
                  iconAccent="pink"
                  className="md:col-span-6"
                >
                  <LanguageCloud
                    languages={stats.languages}
                    withLyrics={stats.totals.withLyrics}
                  />
                </BentoCard>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
