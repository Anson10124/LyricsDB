"use client";

import { forwardRef, type CSSProperties } from "react";
import { motion, type HTMLMotionProps } from "motion/react";
import { hover, press, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** The candy accents from globals.css (--allo-*) */
export type AlloAccent =
  | "red"
  | "teal"
  | "blue"
  | "orange"
  | "cyan"
  | "brown"
  | "pink"
  | "sky"
  | "periwinkle"
  | "yellow"
  | "green"
  | "magenta";

export type ButtonVariant =
  | "primary" // the yellow call to action
  | "surface" // grey, on the page background
  | "ghost" // no fill until hovered
  | "glass" // translucent, over artwork
  | "accent"; // filled with one of the candy accents

export type ButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:brightness-105",
  surface: "bg-card text-foreground ring-1 ring-white/8 hover:bg-raised",
  ghost: "text-muted-foreground hover:bg-white/8 hover:text-foreground",
  glass:
    "bg-white/10 text-white/90 ring-1 ring-white/15 backdrop-blur-xl hover:bg-white/20 hover:text-white",
  accent: "bg-(--btn-accent) text-black hover:brightness-110",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 px-3.5 text-xs",
  md: "h-10 gap-2 px-5 text-sm",
  lg: "h-14 gap-2.5 px-7 text-base",
};

export interface ButtonProps extends HTMLMotionProps<"button"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** For variant "accent": which candy colour fills it */
  accent?: AlloAccent;
}

/**
 * A pill button that answers to you: it lifts when hovered, squishes when
 * pressed and springs back, and its letters round off while you touch it.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "surface",
    size = "md",
    accent = "yellow",
    className,
    style,
    type = "button",
    disabled,
    ...props
  },
  ref,
) {
  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={disabled}
      whileHover={disabled ? undefined : hover}
      whileTap={disabled ? undefined : press}
      transition={spring.bouncy}
      style={
        variant === "accent"
          ? ({ "--btn-accent": `var(--allo-${accent})`, ...style } as CSSProperties)
          : style
      }
      className={cn(
        "rond-hover inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-semibold whitespace-nowrap transition-[background-color,color,filter] outline-none focus-visible:ring-3 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-[1.15em] [&_svg]:shrink-0",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    />
  );
});

export interface IconButtonProps extends Omit<ButtonProps, "children" | "size"> {
  /** Read out by screen readers and shown as a tooltip */
  label: string;
  size?: ButtonSize;
  children: React.ReactNode;
}

const ICON_SIZES: Record<ButtonSize, string> = {
  sm: "size-8 [&_svg]:size-4",
  md: "size-10 [&_svg]:size-[18px]",
  lg: "size-14 [&_svg]:size-6",
};

/** A round button holding only an icon */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton({ label, size = "md", className, ...props }, ref) {
    return (
      <Button
        ref={ref}
        aria-label={label}
        title={label}
        className={cn("px-0", ICON_SIZES[size], className)}
        {...props}
      />
    );
  },
);
