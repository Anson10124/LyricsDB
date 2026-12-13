"use client";

import { launchFlight } from "@/lib/artwork-flight";
import Link from "next/link";
import { AnimatePresence, motion, type Transition } from "motion/react";
import { Music2 } from "lucide-react";
import type { LibraryRecentTrack } from "@repo/types";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CoverImage } from "@/components/cover-image";
import { formatArtworkUrl } from "@/lib/artwork";
import { exit, fade, spring } from "@/lib/motion";
import { SYNC_TYPES } from "./stats-format";

// A new track opens a row at the top and comes into focus; the row pushed off
// the bottom closes the same way, so the list slides instead of jumping
const grow: Transition = { ...spring.smooth, opacity: fade, filter: fade };
const shrink: Transition = { ...spring.snappy, opacity: exit, filter: exit };

const relativeTime = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
];

function formatAddedAt(createdAt: number, now: number): string {
  const elapsed = now - createdAt;
  for (const [unit, ms] of UNITS) {
    if (elapsed >= ms) return relativeTime.format(-Math.floor(elapsed / ms), unit);
  }
  return "just now";
}

function SyncBadge({ lyricsType }: { lyricsType: LibraryRecentTrack["lyricsType"] }) {
  const sync = SYNC_TYPES.find((t) => t.key === (lyricsType ?? "none"))!;
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-2.5 rounded-[3px]" style={{ background: sync.color }} />
      {sync.label}
    </span>
  );
}

export function RecentlyAdded({
  tracks,
  now,
}: {
  tracks: LibraryRecentTrack[];
  now: number;
}) {
  return (
    <Card className="pb-(--site-gutter)">
      <CardHeader>
        <CardTitle>Recently added</CardTitle>
        <CardDescription>The newest tracks in the cache</CardDescription>
      </CardHeader>
      <CardContent>
        {tracks.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tracks yet</p>
        ) : (
          <ul className="-mx-(--site-gutter) flex flex-col">
            <AnimatePresence initial={false}>
              {tracks.map((track) => {
                const coverUrl = formatArtworkUrl(track.artwork, 120);
                return (
                  <motion.li
                    key={track.id}
                    className="overflow-hidden"
                    initial={{ height: 0, opacity: 0, filter: "blur(6px)" }}
                    animate={{
                      height: "auto",
                      opacity: 1,
                      filter: "blur(0px)",
                      transition: grow,
                      transitionEnd: { filter: "none" },
                    }}
                    exit={{ height: 0, opacity: 0, filter: "blur(6px)", transition: shrink }}
                  >
                    <Link
                      href={`/track/${track.id}`}
                      // The cover flies to the track page's cover
                      onClick={(e) =>
                        launchFlight(
                          e.currentTarget.querySelector<HTMLElement>("[data-flight-cover]"),
                          track.id,
                        )
                      }
                      className="flex items-center gap-3 rounded-(--site-row-r) p-(--site-gutter) transition-colors hover:bg-muted/60"
                    >
                      <div
                        data-flight-cover
                        className="relative size-10 shrink-0 overflow-hidden rounded-(--site-thumb-r) border border-border/50 bg-muted"
                      >
                        {coverUrl ? (
                          <CoverImage
                            src={coverUrl}
                            alt={track.album || track.title}
                            sizes="40px"
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center text-muted-foreground">
                            <Music2 className="size-4" />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{track.title}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {track.artists.join(", ") || "Unknown artist"}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <SyncBadge lyricsType={track.lyricsType} />
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {formatAddedAt(track.createdAt, now)}
                        </span>
                      </div>
                    </Link>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
