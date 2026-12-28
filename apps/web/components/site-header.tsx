"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useMotionValueEvent, useScroll } from "motion/react";
import { cn } from "@/lib/utils";
import { hover, press, spring } from "@/lib/motion";

const NAV_LINKS = [
  { href: "/listen", label: "Listen" },
  { href: "/stats", label: "Stats" },
  { href: "/extension", label: "Extension" },
  { href: "/navidrome", label: "Navidrome" },
  { href: "/docs", label: "Docs" },
];

interface SiteHeaderProps {
  // "overlay" sits on top of artwork and always uses light text
  tone?: "default" | "overlay";
}

/** The wordmark: "Lyrics" in white, "DB" in yellow */
function Wordmark() {
  return (
    <span className="inline-flex items-baseline text-xl font-black tracking-tight phone:text-lg">
      Lyrics<span className="text-primary">DB</span>
    </span>
  );
}

export function SiteHeader({ tone = "default" }: SiteHeaderProps) {
  const pathname = usePathname();
  const { scrollY } = useScroll();
  const [scrolled, setScrolled] = useState(false);

  useMotionValueEvent(scrollY, "change", (y) => setScrolled(y > 8));

  const overlay = tone === "overlay";

  return (
    <header className="fixed inset-x-0 top-0 z-40 flex justify-center px-3 pt-3">
      <div
        className={cn(
          "flex w-full max-w-6xl items-center justify-between rounded-full py-2 pr-2 pl-5 transition-[background-color,box-shadow,backdrop-filter] duration-500 phone:pl-4",
          scrolled &&
            (overlay
              ? "bg-black/30 shadow-lg shadow-black/20 backdrop-blur-xl"
              : "bg-card/80 shadow-lg shadow-black/30 ring-1 ring-white/6 backdrop-blur-xl"),
        )}
      >
        {/* Motion makes anything with whileTap focusable; the link inside already is */}
        <motion.div whileTap={press} transition={spring.bouncy} tabIndex={-1}>
          <Link
            href="/"
            aria-label="LyricsDB home"
            className={cn("rond-hover block rounded-full", overlay ? "text-white" : "text-foreground")}
          >
            <Wordmark />
          </Link>
        </motion.div>

        <nav className="flex items-center gap-0.5 sm:gap-1">
          {NAV_LINKS.map((link) => {
            const active = pathname.startsWith(link.href);
            return (
              <motion.div
                key={link.href}
                whileHover={active ? undefined : hover}
                whileTap={press}
                transition={spring.bouncy}
                tabIndex={-1}
                className="relative"
              >
                {active && (
                  <motion.span
                    layoutId="site-header-active"
                    transition={spring.bouncy}
                    className="absolute inset-0 rounded-full bg-primary"
                  />
                )}
                <Link
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "rond-hover relative block rounded-full px-2.5 py-1.5 text-sm font-semibold phone:px-2 transition-colors sm:px-4 sm:py-2",
                    active
                      ? "text-primary-foreground"
                      : overlay
                        ? "text-white/75 hover:text-white"
                        : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {link.label}
                </Link>
              </motion.div>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
