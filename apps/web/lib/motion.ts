import type { Transition, Variants } from "motion/react";

/**
 * Shared motion language. Two families of springs:
 * - Playful ones (bouncy, pop, layout) overshoot a little, so small things feel
 *   alive when they appear or respond to a press.
 * - Calm ones (snappy, smooth, soft) are critically damped (no wobble), for big
 *   surfaces like sheets and pages, where a wobble would feel cheap.
 *
 * The playful springs are set by how long they take to look finished
 * (visualDuration, in seconds) and how much they overshoot (bounce, 0-1),
 * which is easier to tune than stiffness and damping.
 */
export const spring = {
  // Buttons, chips, toggles: quick, with a small overshoot
  bouncy: { type: "spring", visualDuration: 0.35, bounce: 0.35 },
  // Small reveals: toasts, badges, check marks, counters
  pop: { type: "spring", visualDuration: 0.3, bounce: 0.5 },
  // Shared-element moves (layoutId): one element flying to a new place
  layout: { type: "spring", visualDuration: 0.45, bounce: 0.2 },

  // Calm, no overshoot
  // Pills, small UI that must settle at once (sliders, scrubbing)
  snappy: { type: "spring", stiffness: 520, damping: 38, mass: 0.7 },
  // Cards, artwork, content blocks
  smooth: { type: "spring", stiffness: 260, damping: 30, mass: 0.9 },
  // Sheets, page-sized surfaces
  soft: { type: "spring", stiffness: 180, damping: 28, mass: 1 },
} satisfies Record<string, Transition>;

// Apple's "ease out" curve for opacity-only fades
export const easeOutExpo = [0.16, 1, 0.3, 1] as const;

export const fade: Transition = { duration: 0.5, ease: easeOutExpo };

// Leaving is quicker than arriving, and accelerates away
export const exit: Transition = { duration: 0.18, ease: [0.4, 0, 1, 1] };

// Swapping one view for another in place: opacity only, so nothing moves
export const crossfade: Transition = { duration: 0.15, ease: easeOutExpo };

/** Parent that reveals its children one after another */
export const stagger = (step = 0.06, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: step, delayChildren: delay } },
});

/** Child that rises into place while fading in, with a little bounce */
export const rise: Variants = {
  hidden: { opacity: 0, y: 18, scale: 0.96 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { ...spring.bouncy, opacity: fade },
  },
};

/** Child that pops in from small, for chips, badges and other small things */
export const popIn: Variants = {
  hidden: { opacity: 0, scale: 0.6 },
  show: { opacity: 1, scale: 1, transition: { ...spring.pop, opacity: fade } },
};

/** Press feedback for anything clickable */
export const press = { scale: 0.94 } as const;

/** Hover feedback for anything clickable: lifts a little toward you */
export const hover = { y: -2, scale: 1.03 } as const;

/**
 * A spring as a CSS `linear()` easing, for animations Motion doesn't drive
 * (View Transitions between pages). Simulates a unit spring from 0 to 1 and
 * samples it; returns the easing and how long it runs.
 */
export function springEasing({
  visualDuration,
  bounce,
  samples = 40,
}: {
  visualDuration: number;
  bounce: number;
  samples?: number;
}): { easing: string; durationMs: number } {
  // The same mapping Motion uses: visualDuration and bounce to a damped spring
  const stiffness = ((2 * Math.PI) / (visualDuration * 1.2)) ** 2;
  const damping =
    2 * Math.min(Math.max(1 - bounce, 0.05), 1) * Math.sqrt(stiffness);

  // Step the spring until it has settled
  const dt = 1 / 240;
  let x = 0;
  let v = 0;
  const trace: number[] = [0];
  for (let t = 0; t < 4; t += dt) {
    const a = stiffness * (1 - x) - damping * v;
    v += a * dt;
    x += v * dt;
    trace.push(x);
    if (Math.abs(1 - x) < 0.001 && Math.abs(v) < 0.01) break;
  }

  const durationMs = Math.round((trace.length - 1) * dt * 1000);
  const points: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const value = trace[Math.round((i / samples) * (trace.length - 1))] ?? 1;
    points.push(value.toFixed(4));
  }
  points[points.length - 1] = "1";
  return { easing: `linear(${points.join(", ")})`, durationMs };
}
