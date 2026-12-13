"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { spring } from "@/lib/motion";
import {
  layerEnglishName,
  layerLanguageLabel,
  layerSourceLabel,
  type LayerKind,
  type LayerSummary,
} from "@/lib/lyric-layers";
import { PillButton } from "@/components/pill-button";

export interface LayerKindState {
  options: readonly LayerSummary[];
  choice: LayerSummary | null;
  // What "On" turns on: the remembered language, else the stored text
  onChoice: LayerSummary | null;
}

// The `phone` variant in globals.css
const PHONE_QUERY = "(width < 40rem) or ((width < 64rem) and (height < 31.25rem))";

const row =
  "flex w-full items-center gap-3 rounded-(--site-row-r) px-3 py-2 text-left text-sm font-medium transition-colors focus-visible:outline-none cursor-pointer";

// The player bar's one language button. It opens a menu with the translation
// and the pronunciation, each a switch, then its languages while on. On phones
// the menu spans the bar.
export function LyricLayerMenu({
  translation,
  pronunciation,
  onChoose,
  children,
}: {
  translation: LayerKindState;
  pronunciation: LayerKindState;
  onChoose: (kind: LayerKind, choice: LayerSummary | null) => void;
  // The icon
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // Where the menu goes: above the bar, right-aligned to the button, or
  // spanning the bar on phones. It's drawn on the page, not in the bar: the
  // bar's own blur would stop the menu's from blurring the lyrics behind it.
  const [position, setPosition] = useState<React.CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const button = buttonRef.current;
      const bar = button?.closest<HTMLElement>("[data-player-bar]") ?? button;
      if (!button || !bar) return;
      const b = button.getBoundingClientRect();
      const r = bar.getBoundingClientRect();
      const bottom = window.innerHeight - r.top + 12;
      const maxHeight = Math.max(160, r.top - 24);
      setPosition(
        window.matchMedia(PHONE_QUERY).matches
          ? { left: r.left, width: r.width, bottom, maxHeight }
          : { right: Math.max(8, window.innerWidth - b.right - 8), bottom, maxHeight },
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) close();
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

  const anyOn = Boolean(translation.choice || pronunciation.choice);

  return (
    <div ref={rootRef}>
      <PillButton
        ref={buttonRef}
        label="Translation and pronunciation"
        onClick={() => setOpen((prev) => !prev)}
        active={anyOn}
        expanded={open}
      >
        {children}
      </PillButton>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && (
              // Takes the tap that closes the menu, which would otherwise seek to
              // the lyric line under it
              <div key="catcher" className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            )}
            {open && position && (
              <motion.div
                key="menu"
                ref={menuRef}
                style={position}
                role="dialog"
                aria-label="Translation and pronunciation"
                initial={{ opacity: 0, scale: 0.85, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: 6, transition: { duration: 0.12 } }}
                transition={{ ...spring.pop, opacity: { duration: 0.15 } }}
                className="fixed z-50 w-68 origin-bottom-right overflow-y-auto whitespace-normal rounded-(--site-card-r) bg-white/15 p-(--site-gutter) font-lyrics text-white shadow-2xl shadow-black/30 ring-1 ring-white/15 backdrop-blur-2xl phone:origin-bottom"
              >
                {translation.options.length > 0 && (
                  <LayerSection kind="translation" title="Translation" state={translation} onChoose={onChoose} />
                )}

                {pronunciation.options.length > 0 && (
                  <LayerSection kind="pronunciation" title="Pronunciation" state={pronunciation} onChoose={onChoose} />
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}

// One kind: its name and an on/off switch, then, while it's on, its languages
function LayerSection({
  kind,
  title,
  state,
  onChoose,
}: {
  kind: LayerKind;
  title: string;
  state: LayerKindState;
  onChoose: (kind: LayerKind, choice: LayerSummary | null) => void;
}) {
  const on = state.choice !== null;
  const isChosen = (option: LayerSummary) =>
    state.choice !== null && option.lang === state.choice.lang && option.id === state.choice.id;
  return (
    <section aria-label={title}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChoose(kind, on ? null : state.onChoice)}
        className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-(--site-row-r) px-3 py-2 text-left text-sm font-medium focus-visible:outline-none"
      >
        {title}
        <span
          aria-hidden
          className={`relative h-5.5 w-9 shrink-0 rounded-full transition-colors ${on ? "bg-primary" : "bg-white/20"}`}
        >
          <span
            className={`absolute top-0.5 left-0.5 size-4.5 rounded-full bg-white shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${on ? "translate-x-3.5" : ""}`}
          />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {on && (
          <motion.div
            key="languages"
            role="radiogroup"
            aria-label={`${title} language`}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={spring.smooth}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-1 pb-1">
              {state.options.map((option) => {
                const chosen = isChosen(option);
                const native = layerLanguageLabel(option);
                // Translations also give the English name; pronunciations are named by script
                const english = kind === "translation" ? layerEnglishName(option) : null;
                const detail =
                  kind !== "translation"
                    ? null
                    : english && english !== native
                      ? english
                      : option.source === "legacy"
                        ? "Original source"
                        : null;
                return (
                  <button
                    key={`${option.lang}:${option.id ?? "inline"}`}
                    type="button"
                    role="radio"
                    aria-checked={chosen}
                    onClick={() => onChoose(kind, option)}
                    className={`${row} ${chosen ? "bg-white/15" : "text-white/70 hover:bg-white/5 hover:text-white"}`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span lang={option.lang || undefined} className="truncate">
                        {native}
                      </span>
                      {detail && <span className="truncate text-xs font-normal text-white/50">{detail}</span>}
                    </span>
                    {option.source !== "legacy" && <SourceChip option={option} />}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function SourceChip({ option }: { option: LayerSummary }) {
  return (
    <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-xs font-medium text-white/70">
      {layerSourceLabel(option)}
    </span>
  );
}
