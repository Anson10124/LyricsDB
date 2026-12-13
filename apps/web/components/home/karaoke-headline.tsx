"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

// Our own lines (not song lyrics), "sung" one word at a time like the
// word-synced lyrics the site serves
const LINES = [
  "Find the words to any song.",
  "Every word, right on the beat.",
  "Paste a link and sing along.",
];

const WORD_MS = 300; // how long each word takes to light up
const HOLD_MS = 2200; // how long a finished line stays before the next

/**
 * The home page's headline: a line whose words light up yellow one after
 * another, each popping as it's reached, then the next line rolls in.
 */
export function KaraokeHeadline() {
  const reduceMotion = useReducedMotion();
  const [line, setLine] = useState(0);
  // How many words of the current line are lit
  const [lit, setLit] = useState(0);

  const words = LINES[line]?.split(" ") ?? [];

  useEffect(() => {
    if (reduceMotion) return;
    const done = lit >= words.length;
    const id = setTimeout(
      () => {
        if (done) {
          setLine((l) => (l + 1) % LINES.length);
          setLit(0);
        } else {
          setLit((n) => n + 1);
        }
      },
      done ? HOLD_MS : lit === 0 ? 500 : WORD_MS,
    );
    return () => clearTimeout(id);
  }, [lit, words.length, reduceMotion]);

  const shownLit = reduceMotion ? words.length : lit;

  return (
    <div
      aria-hidden
      className="relative flex min-h-[2.2em] w-full max-w-5xl items-center justify-center text-center text-[clamp(2.5rem,6.2vw,5.25rem)] leading-[1.05] font-black tracking-tight select-none"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.p
          key={line}
          initial={{ opacity: 0, y: 40, filter: "blur(8px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -40, filter: "blur(8px)", transition: { duration: 0.25 } }}
          transition={{ ...spring.bouncy, opacity: { duration: 0.3 }, filter: { duration: 0.3 } }}
          className="text-balance"
        >
          {words.map((word, i) => {
            const on = i < shownLit;
            const current = i === shownLit - 1;
            return (
              <motion.span
                key={i}
                className={cn(
                  "inline-block transition-colors duration-200",
                  on ? "text-primary" : "text-white/22",
                )}
                animate={current ? { scale: [1, 1.12, 1], y: [0, -8, 0] } : { scale: 1, y: 0 }}
                transition={current ? { duration: 0.42, ease: [0.34, 1.56, 0.64, 1] } : spring.bouncy}
              >
                {word}
                {i < words.length - 1 && " "}
              </motion.span>
            );
          })}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}
