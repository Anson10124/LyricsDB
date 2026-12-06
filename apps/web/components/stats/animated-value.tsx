"use client";

import { useState } from "react";
import { AnimatePresence, motion, type Transition, type Variants } from "motion/react";
import { formatCount, formatPercent, ratio } from "./stats-format";

// A character settling into place, and a quicker one for the character leaving
const settle: Transition = { type: "spring", stiffness: 305, damping: 33 };
const snap: Transition = { type: "spring", stiffness: 1218, damping: 70 };

// Characters roll in from below when the value grows and from above when it
// shrinks (custom is the direction: 1 or -1)
const roll: Variants = {
  enter: (direction: number) => ({
    y: `${70 * direction}%`,
    opacity: 0,
    filter: "blur(4px)",
  }),
  center: { y: "0%", opacity: 1, filter: "blur(0px)" },
  exit: (direction: number) => ({
    y: `${-70 * direction}%`,
    opacity: 0,
    filter: "blur(4px)",
    transition: { ...snap, opacity: { duration: 0.12 } },
  }),
};

/** 1 when value last went up, -1 when it went down */
function useDirection(value: number): number {
  const [last, setLast] = useState({ value, direction: 1 });
  if (last.value !== value) {
    const next = { value, direction: value > last.value ? 1 : -1 };
    setLast(next);
    return next.direction;
  }
  return last.direction;
}

/**
 * One character position. The character in it is replaced by rolling the old
 * one out and the new one in; both share one grid cell while they cross.
 */
function Slot({ char, index, direction }: { char: string; index: number; direction: number }) {
  // Positions further left start a little later, like an odometer
  const delay = index * 0.025;
  return (
    <motion.span
      className="inline-grid"
      custom={direction}
      variants={roll}
      initial="enter"
      animate="center"
      exit="exit"
      transition={{ ...settle, delay }}
    >
      <AnimatePresence initial={false} custom={direction}>
        <motion.span
          key={char}
          className="[grid-area:1/1]"
          custom={direction}
          variants={roll}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ ...settle, delay }}
        >
          {char}
        </motion.span>
      </AnimatePresence>
    </motion.span>
  );
}

/**
 * Text whose changed characters roll to their new value. Positions are counted
 * from the right, so "999" → "1,000" rolls the three nines and adds "1,".
 */
function RollingText({ text, direction }: { text: string; direction: number }) {
  const chars = [...text];
  return (
    <span className="inline-flex">
      <span className="sr-only">{text}</span>
      <span
        aria-hidden="true"
        // Clip the rolling characters to the line, but not at the sides
        className="inline-flex [clip-path:inset(0_-0.25em)]"
      >
        <AnimatePresence initial={false} custom={direction}>
          {chars.map((char, i) => {
            const fromRight = chars.length - 1 - i;
            return (
              <Slot key={fromRight} char={char} index={fromRight} direction={direction} />
            );
          })}
        </AnimatePresence>
      </span>
    </span>
  );
}

/** A count such as 1,234 that rolls to each new value */
export function AnimatedCount({ value }: { value: number }) {
  const direction = useDirection(value);
  return <RollingText text={formatCount(value)} direction={direction} />;
}

/** part as a percentage of whole, rolling to each new value */
export function AnimatedPercent({ part, whole }: { part: number; whole: number }) {
  const direction = useDirection(ratio(part, whole));
  return <RollingText text={formatPercent(part, whole)} direction={direction} />;
}
