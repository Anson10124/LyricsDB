"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check } from "lucide-react";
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
// and the pronunciation, each an Off/On switch, then its languages. On phones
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
                initial={{ opacity: 0, scale: 0.94, y: 6 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 4 }}
                transition={spring.snappy}
                className="fixed z-50 w-68 origin-bottom-right overflow-y-auto whitespace-normal rounded-(--site-card-r) bg-white/15 p-(--site-gutter) font-[family-name:var(--font-inter)] text-white shadow-2xl shadow-black/30 ring-1 ring-white/15 backdrop-blur-2xl phone:origin-bottom"
              >
                {translation.options.length > 0 && (
                  <LayerSection kind="translation" title="Translation" state={translation} onChoose={onChoose} />
                )}

                {translation.options.length > 0 && pronunciation.options.length > 0 && (
                  <div className="mx-3 my-2 h-px bg-white/10" />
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

// One kind: an Off/On switch, then its languages, dimmed while it's off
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
  const isChosen = (option: LayerSummary) =>
    state.choice !== null && option.lang === state.choice.lang && option.id === state.choice.id;
  return (
    <section aria-label={title}>
      <h3 className="px-3 pt-2 pb-2 text-xs font-medium text-white/60">{title}</h3>
      <div role="radiogroup" aria-label={title} className="mb-1 grid grid-cols-2 gap-1 rounded-(--site-row-r) bg-black/15 p-1">
        {[false, true].map((on) => {
          const selected = Boolean(state.choice) === on;
          return (
            <button
              key={String(on)}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChoose(kind, on ? (state.choice ?? state.onChoice) : null)}
              className={`rounded-[calc(var(--site-row-r)-4px)] py-1.5 text-sm font-medium transition-colors cursor-pointer ${
                selected ? "bg-white/20 text-white" : "text-white/70 hover:text-white"
              }`}
            >
              {on ? "On" : "Off"}
            </button>
          );
        })}
      </div>
      <div role="radiogroup" aria-label={`${title} language`} className={state.choice ? "" : "opacity-50"}>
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
              className={`${row} ${chosen ? "bg-white/10" : "hover:bg-white/5"}`}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span lang={option.lang || undefined} className="truncate">
                  {native}
                </span>
                {detail && <span className="truncate text-xs font-normal text-white/50">{detail}</span>}
              </span>
              {option.source !== "legacy" && <SourceChip option={option} />}
              {/* Always there, so the chip doesn't move when a row is picked */}
              <Check className={`size-4 shrink-0 text-white/80 ${chosen ? "" : "invisible"}`} aria-hidden />
            </button>
          );
        })}
      </div>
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
