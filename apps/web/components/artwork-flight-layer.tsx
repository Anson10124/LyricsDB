"use client";

import { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  finishFlight,
  markFlightLanded,
  useFlight,
  type Flight,
} from "@/lib/artwork-flight";
import { spring } from "@/lib/motion";

// How long a landed copy waits for the destination's own image to load
const HANDOVER_LIMIT_MS = 1200;

/** Whether the destination shows its image yet (so the copy can go) */
function targetReady(target: HTMLElement | undefined) {
  const img = target?.querySelector("img");
  if (!img) return true; // a video or a placeholder: nothing to wait for
  return img.complete && img.naturalWidth > 0;
}

function FlyingCover({ flight }: { flight: Flight }) {
  const { from, to, stage } = flight;

  // Once landed, hand over as soon as the destination's image is on screen
  useEffect(() => {
    if (stage !== "landed") return;
    const started = performance.now();
    let frame = 0;
    const check = () => {
      if (
        targetReady(flight.target) ||
        performance.now() - started > HANDOVER_LIMIT_MS
      ) {
        finishFlight(flight.id);
        return;
      }
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [stage, flight.id, flight.target]);

  // Waiting: lifted a little off the source, as if picked up
  const lift = Math.min(10, from.height * 0.12);
  const pose = to
    ? {
        x: to.x,
        y: to.y,
        width: to.width,
        height: to.height,
        borderRadius: to.radius,
        scale: 1,
        boxShadow: "0 24px 60px -12px rgb(0 0 0 / 0.55)",
      }
    : {
        x: from.x,
        y: from.y - lift,
        width: from.width,
        height: from.height,
        borderRadius: from.radius,
        scale: 1.08,
        boxShadow: "0 18px 40px -10px rgb(0 0 0 / 0.6)",
      };

  return (
    <motion.div
      aria-hidden
      initial={{
        x: from.x,
        y: from.y,
        width: from.width,
        height: from.height,
        borderRadius: from.radius,
        scale: 1,
        opacity: 1,
        boxShadow: "0 0 0 0 rgb(0 0 0 / 0)",
      }}
      animate={{ ...pose, opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
      transition={to ? spring.layout : spring.pop}
      onAnimationComplete={() => {
        if (stage === "flying") markFlightLanded(flight.id);
      }}
      className="pointer-events-none fixed top-0 left-0 z-[70] origin-center overflow-hidden bg-card"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- the URL already loaded at the source, shown as is */}
      <img src={flight.src} alt="" className="size-full object-cover" draggable={false} />
    </motion.div>
  );
}

/**
 * Draws covers in flight between pages (see lib/artwork-flight). Lives in the
 * root layout so it stays put while pages change under it.
 */
export function ArtworkFlightLayer() {
  const flight = useFlight();
  return (
    <AnimatePresence>
      {flight && <FlyingCover key={flight.id} flight={flight} />}
    </AnimatePresence>
  );
}
