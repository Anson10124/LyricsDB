"use client";

import { forwardRef, useCallback, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Music2, TriangleAlert } from "lucide-react";
import { useFlightLanding } from "@/lib/artwork-flight";
import { popIn, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

export type PickedStatus = "looking" | "found" | "failed";

/** The key the picked song's cover lands under (see lib/artwork-flight) */
export const PICKED_FLIGHT_KEY = "pick";

interface PickedSongProps {
  title?: string;
  artist?: string;
  artworkUrl?: string;
  status: PickedStatus;
}

function StatusChip({ status }: { status: PickedStatus }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={status}
        variants={popIn}
        initial="hidden"
        animate="show"
        exit={{ opacity: 0, scale: 0.6, transition: { duration: 0.12 } }}
        className={cn(
          "inline-flex h-8 w-fit items-center gap-2 rounded-full px-3.5 text-sm font-bold",
          status === "looking" && "bg-white/8 text-foreground",
          status === "found" && "bg-allo-green text-black",
          status === "failed" && "bg-allo-red text-black",
        )}
      >
        {status === "looking" && (
          <>
            <span className="flex gap-1" aria-hidden>
              {[0, 1, 2].map((i) => (
                <motion.span
                  key={i}
                  className="size-1.5 rounded-full bg-primary"
                  animate={{ y: [0, -5, 0] }}
                  transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.12 }}
                />
              ))}
            </span>
            Finding the lyrics
          </>
        )}
        {status === "found" && (
          <>
            <Check className="size-4" strokeWidth={3} />
            Got it!
          </>
        )}
        {status === "failed" && (
          <>
            <TriangleAlert className="size-4" strokeWidth={2.75} />
            Couldn&apos;t finish
          </>
        )}
      </motion.span>
    </AnimatePresence>
  );
}

/**
 * The song being looked up: its cover (where the picked search result's
 * cover lands, and where it takes off for the track page), title and status.
 * The forwarded ref is the cover's box.
 */
export const PickedSong = forwardRef<HTMLDivElement, PickedSongProps>(
  function PickedSong({ title, artist, artworkUrl, status }, ref) {
    const [cover, setCover] = useState<HTMLDivElement | null>(null);
    const concealed = useFlightLanding(PICKED_FLIGHT_KEY, cover);
    // Stable, so React doesn't detach and re-attach it on every render
    const setRefs = useCallback(
      (el: HTMLDivElement | null) => {
        setCover(el);
        if (typeof ref === "function") ref(el);
        else if (ref) ref.current = el;
      },
      [ref],
    );

    return (
      <div className="flex w-full max-w-xl items-center gap-5 phone:flex-col phone:text-center">
        <motion.div
          ref={setRefs}
          // Starts in place, so a cover flying in has a still target
          initial={false}
          animate={{ rotate: status === "found" ? [0, -4, 3, 0] : 0 }}
          transition={{ duration: 0.5 }}
          className="relative size-32 shrink-0 overflow-hidden rounded-(--site-card-r) bg-card shadow-2xl shadow-black/50 phone:size-40"
        >
          <div className="size-full" style={{ visibility: concealed ? "hidden" : "visible" }}>
            {artworkUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- the same URL the search results showed
              <img src={artworkUrl} alt="" className="size-full object-cover" />
            ) : (
              <div className="flex size-full items-center justify-center text-allo-periwinkle">
                <Music2 className="size-12" strokeWidth={2.25} />
              </div>
            )}
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={spring.bouncy}
          className="flex min-w-0 flex-col gap-2.5 phone:items-center"
        >
          <div className="min-w-0">
            <h2 className="line-clamp-2 text-3xl leading-tight font-extrabold tracking-tight text-balance phone:text-2xl">
              {title || "Reading the link…"}
            </h2>
            {artist && (
              <p className="truncate text-lg font-medium text-muted-foreground">{artist}</p>
            )}
          </div>
          <StatusChip status={status} />
        </motion.div>
      </div>
    );
  },
);
