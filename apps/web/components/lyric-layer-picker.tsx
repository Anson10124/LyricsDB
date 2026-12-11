"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check } from "lucide-react";
import { spring } from "@/lib/motion";
import {
  layerLanguageLabel,
  layerSourceLabel,
  type LayerKind,
  type LayerSummary,
} from "@/lib/lyric-layers";
import { PillButton } from "@/components/pill-button";

const NOUN: Record<LayerKind, string> = {
  translation: "translation",
  pronunciation: "pronunciation",
};

const menuItem =
  "flex w-full items-center gap-3 rounded-(--site-row-r) px-3 py-2 text-left text-sm font-medium text-white/90 transition-colors hover:bg-white/10 focus-visible:bg-white/10 focus-visible:outline-none cursor-pointer";

// The translation or pronunciation button of the player bar. With one option
// it switches it on and off; with more, it opens a menu of languages, each
// with where it comes from. On phones the menu spans the bar.
export function LyricLayerPicker({
  kind,
  options,
  choice,
  onChoose,
  children,
}: {
  kind: LayerKind;
  options: readonly LayerSummary[];
  choice: LayerSummary | null;
  onChoose: (choice: LayerSummary | null) => void;
  // The icon
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const noun = NOUN[kind];
  const menu = options.length > 1;

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    // A press inside the YouTube player only shows up as the page losing focus
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  if (!menu) {
    return (
      <PillButton
        label={choice ? `Hide ${noun}` : `Show ${noun}`}
        onClick={() => onChoose(choice ? null : (options[0] ?? null))}
        active={Boolean(choice)}
      >
        {children}
      </PillButton>
    );
  }

  const pick = (option: LayerSummary | null) => {
    setOpen(false);
    onChoose(option);
  };
  const isChosen = (option: LayerSummary) =>
    choice !== null && option.lang === choice.lang && option.id === choice.id;

  return (
    // Static on phones, so the menu anchors to the bar and spans it
    <div ref={rootRef} className="relative phone:static">
      {/* Takes the tap that closes the menu, which would otherwise seek to the
          lyric line under it */}
      {open && <div className="fixed inset-0" onClick={() => setOpen(false)} />}
      <PillButton
        ref={buttonRef}
        label={choice ? `${noun[0]!.toUpperCase()}${noun.slice(1)}: ${layerLanguageLabel(choice)}` : `Choose a ${noun}`}
        onClick={() => setOpen((prev) => !prev)}
        active={Boolean(choice)}
        expanded={open}
      >
        {children}
      </PillButton>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            aria-label={`${noun[0]!.toUpperCase()}${noun.slice(1)} language`}
            initial={{ opacity: 0, scale: 0.94, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 4 }}
            transition={spring.snappy}
            className="absolute right-0 bottom-full mb-2 max-h-[min(24rem,calc(100svh-10rem))] w-64 origin-bottom-right overflow-y-auto whitespace-normal rounded-(--site-card-r) bg-neutral-900/90 p-(--site-gutter) shadow-2xl shadow-black/50 ring-1 ring-white/15 backdrop-blur-2xl phone:left-0 phone:w-auto phone:origin-bottom"
          >
            <button
              type="button"
              role="menuitemradio"
              aria-checked={choice === null}
              onClick={() => pick(null)}
              className={menuItem}
            >
              <span className="flex-1">Off</span>
              {choice === null && <Check className="size-4 text-white/70" />}
            </button>
            <div className="mx-3 my-1 h-px bg-white/10" />
            {options.map((option) => (
              <button
                key={`${option.lang}:${option.id ?? "inline"}`}
                type="button"
                role="menuitemradio"
                aria-checked={isChosen(option)}
                onClick={() => pick(option)}
                className={menuItem}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span lang={kind === "translation" ? option.lang : undefined} className="truncate">
                    {layerLanguageLabel(option)}
                  </span>
                  <span className="truncate text-xs font-normal text-white/50">
                    {layerSourceLabel(option)}
                  </span>
                </span>
                {isChosen(option) && <Check className="size-4 shrink-0 text-white/70" />}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
