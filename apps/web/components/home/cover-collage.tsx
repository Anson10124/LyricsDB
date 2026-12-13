"use client";

import { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import type { LibraryRecentTrack } from "@repo/types";
import { CoverImage } from "@/components/cover-image";
import { formatArtworkUrl } from "@/lib/artwork";
import { launchFlight } from "@/lib/artwork-flight";
import { press, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

// A loose, hand-placed look: each cover tilts and sits a little off the line
const TILT = [-8, 5, -3, 7, -6, 4, -7, 3, -5];
const NUDGE = [6, -4, 8, -6, 2, -8, 5, -3, 7];
const MAX_COVERS = 9;
const PHONE_COVERS = 5;

/**
 * The songs most recently added to the library, as a stack of covers that
 * springs apart when you point at one. Picking a cover flies it to its page.
 */
export function CoverCollage({ tracks }: { tracks: LibraryRecentTrack[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const covers = tracks
    .map((track) => ({ track, url: formatArtworkUrl(track.artwork, 240) }))
    .filter((c): c is { track: LibraryRecentTrack; url: string } => Boolean(c.url))
    .slice(0, MAX_COVERS);

  if (covers.length === 0) return null;
  const focused = hovered === null ? null : covers[hovered]?.track;

  return (
    <div className="flex flex-col items-center gap-3">
      <p className="text-sm font-bold text-muted-foreground">Just added</p>

      <ul
        className="flex items-center justify-center"
        onMouseLeave={() => setHovered(null)}
      >
        {covers.map(({ track, url }, i) => {
          const active = hovered === i;
          // Neighbours lean away from the one being pointed at
          const push = hovered === null || active ? 0 : i < hovered ? -10 : 10;
          return (
            <motion.li
              key={track.id}
              initial={{ opacity: 0, y: 40, rotate: 0, scale: 0.6 }}
              animate={{
                opacity: 1,
                x: push,
                y: active ? -14 : NUDGE[i % NUDGE.length],
                rotate: active ? 0 : TILT[i % TILT.length],
                scale: active ? 1.14 : 1,
              }}
              transition={{
                ...spring.bouncy,
                delay: hovered === null ? 0.5 + i * 0.05 : 0,
                opacity: { duration: 0.3, delay: 0.5 + i * 0.05 },
              }}
              onMouseEnter={() => setHovered(i)}
              style={{ zIndex: active ? 20 : i }}
              className={cn(
                "relative -ml-[2.2%] first:ml-0",
                i >= PHONE_COVERS && "phone:hidden",
              )}
            >
              <motion.div whileTap={press} transition={spring.bouncy}>
                <Link
                  href={`/track/${track.id}`}
                  aria-label={`${track.title} by ${track.artists.join(", ") || "unknown artist"}`}
                  onFocus={() => setHovered(i)}
                  onBlur={() => setHovered(null)}
                  onClick={(e) =>
                    launchFlight(
                      e.currentTarget.querySelector<HTMLElement>("[data-flight-cover]"),
                      track.id,
                    )
                  }
                  className="block rounded-(--site-card-r) outline-none focus-visible:ring-3 focus-visible:ring-primary"
                >
                  <div
                    data-flight-cover
                    className="relative size-[clamp(64px,8.5vw,108px)] overflow-hidden rounded-(--site-card-r) bg-card shadow-xl shadow-black/50 ring-1 ring-white/10"
                  >
                    <CoverImage src={url} alt="" sizes="108px" />
                  </div>
                </Link>
              </motion.div>
            </motion.li>
          );
        })}
      </ul>

      {/* What the pointed-at cover is */}
      <div className="flex h-11 items-start justify-center">
        <AnimatePresence mode="popLayout">
          {focused && (
            <motion.div
              key={focused.id}
              initial={{ opacity: 0, y: -6, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.1 } }}
              transition={spring.pop}
              className="max-w-xs text-center"
            >
              <p className="truncate text-sm font-bold text-foreground">{focused.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                {focused.artists.join(", ") || "Unknown artist"}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
