"use client";

import { motion, type HTMLMotionProps } from "motion/react";
import { rise, stagger } from "@/lib/motion";

/**
 * Reveals its RevealItem children one after another as the page opens, for
 * server-rendered pages that can't use Motion directly.
 */
export function Reveal({
  step = 0.07,
  delay = 0,
  ...props
}: HTMLMotionProps<"div"> & { step?: number; delay?: number }) {
  return <motion.div variants={stagger(step, delay)} initial="hidden" animate="show" {...props} />;
}

/** A child of Reveal that rises into place with a little bounce */
export function RevealItem(props: HTMLMotionProps<"div">) {
  return <motion.div variants={rise} {...props} />;
}
