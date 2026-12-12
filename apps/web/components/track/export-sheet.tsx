"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AnimatePresence,
  motion,
  useDragControls,
  type PanInfo,
} from "motion/react";
import { Check, ChevronDown, Copy, X } from "lucide-react";
import type {
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import {
  convertCompactToAmllLines,
  formatLyricsOnClient,
  formatXml,
  type LyricsViewFormat,
} from "@/lib/lyrics-formatter";
import {
  fetchLyricsForRequest,
  fetchTrackLayers,
  initialChoice,
  layerEnglishName,
  layerLanguageLabel,
  layerOptions,
  layerRequestQuery,
  layerSourceLabel,
  readLayerPreference,
  saveLayerPreference,
  type LayerKind,
  type LayerPreference,
  type LayerRequest,
  type LayerSummary,
} from "@/lib/lyric-layers";
import { LyricsCodeViewer } from "@/components/lyrics-code-viewer";
import { fade, press, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";

type SheetTab = Exclude<LyricsViewFormat, "synced"> | "api";

const TABS: { key: SheetTab; label: string; needsLyrics: boolean }[] = [
  { key: "ttml", label: "TTML", needsLyrics: true },
  { key: "lrc", label: "LRC", needsLyrics: true },
  { key: "eslrc", label: "ESLRC", needsLyrics: true },
  { key: "yrc", label: "YRC", needsLyrics: true },
  { key: "qrc", label: "QRC", needsLyrics: true },
  { key: "ass", label: "ASS", needsLyrics: true },
  { key: "json", label: "JSON", needsLyrics: true },
  { key: "metadata", label: "Metadata", needsLyrics: false },
  { key: "api", label: "API", needsLyrics: false },
];

const API_FORMATS = ["json", "ttml", "lrc", "eslrc", "yrc", "qrc", "ass"];

// Formats without translation or pronunciation lines
const NO_LAYER_FORMATS: readonly SheetTab[] = ["yrc", "qrc"];

const LAYER_KINDS: readonly LayerKind[] = ["translation", "pronunciation"];
const KIND_LABELS: Record<LayerKind, string> = {
  translation: "Translation",
  pronunciation: "Pronunciation",
};

const optionKey = (option: LayerSummary) => `${option.lang}:${option.id ?? "stored"}`;

// The language's name, in its own language for a translation ("Español") or
// by script for a pronunciation ("Katakana")
function optionName(option: LayerSummary | null): string {
  if (!option) return "Off";
  if (!option.lang) return "As stored";
  return layerLanguageLabel(option);
}

// The line under a row's name
function optionDetail(option: LayerSummary | null, kind: LayerKind): string | null {
  if (!option) return kind === "translation" ? "No translation lines" : "No pronunciation lines";
  if (!option.lang) return "The text saved with the lyrics";
  if (kind !== "translation") return null;
  const english = layerEnglishName(option);
  return english && english !== layerLanguageLabel(option) ? english : null;
}

// One kind's language, or off: a pill that opens a list below it
function LayerDropdown({
  kind,
  options,
  choice,
  onChoose,
}: {
  kind: LayerKind;
  options: readonly LayerSummary[];
  choice: LayerSummary | null;
  onChoose: (choice: LayerSummary | null) => void;
}) {
  const label = KIND_LABELS[kind];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const id = useId();
  const items: (LayerSummary | null)[] = [null, ...options];
  const selectedIndex = choice
    ? Math.max(0, items.findIndex((item) => item && optionKey(item) === optionKey(choice)))
    : 0;
  const optionId = (i: number) => `${id}-option-${i}`;

  // A press anywhere else closes it
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    // optionId only depends on `id`, which never changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  const openList = () => {
    setActive(selectedIndex);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };
  const pick = (item: LayerSummary | null) => {
    onChoose(item);
    close();
  };

  const onButtonKeyDown = (event: React.KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      openList();
    }
  };
  const onListKeyDown = (event: React.KeyboardEvent) => {
    const last = items.length - 1;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActive((i) => Math.min(last, i + 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActive((i) => Math.max(0, i - 1));
        break;
      case "Home":
        event.preventDefault();
        setActive(0);
        break;
      case "End":
        event.preventDefault();
        setActive(last);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        pick(items[active] ?? null);
        break;
      case "Escape":
        // Closes the list only, not the sheet behind it
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case "Tab":
        setOpen(false);
        break;
    }
  };

  return (
    <div ref={rootRef} className="relative min-w-0 max-w-full phone:static">
      <motion.button
        ref={buttonRef}
        type="button"
        whileTap={press}
        transition={spring.snappy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={`${label}: ${optionName(choice)}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onButtonKeyDown}
        className={cn(
          "flex h-8 max-w-full cursor-pointer items-center gap-1.5 rounded-full pr-2.5 pl-3.5 text-xs phone:h-11 phone:w-full phone:rounded-(--site-card-r) phone:pl-3.5 font-semibold ring-1 transition-colors focus-visible:outline-none focus-visible:ring-white/40",
          choice
            ? "bg-white/10 text-white ring-white/15 hover:bg-white/15"
            : "bg-white/5 text-white/55 ring-white/10 hover:bg-white/10 hover:text-white",
        )}
      >
        {/* One line on wider screens; on phones the kind sits small above
            the language, so the language keeps the pill's whole width */}
        <span className="flex min-w-0 items-center gap-1.5 phone:flex-col phone:items-start phone:gap-0">
          <span className="shrink-0 text-white/50 phone:text-[10px] phone:leading-tight phone:font-medium">
            {label}
          </span>
          <span lang={choice?.lang || undefined} className="min-w-0 max-w-full truncate">
            {optionName(choice)}
          </span>
        </span>
        {choice?.lang && (
          <span className="hidden shrink-0 font-medium text-white/45 sm:inline">
            · {layerSourceLabel(choice)}
          </span>
        )}
        <ChevronDown
          aria-hidden
          className={cn(
            "ml-auto size-3.5 shrink-0 text-white/50 transition-transform",
            open && "rotate-180",
          )}
        />
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            key="list"
            ref={listRef}
            id={`${id}-list`}
            role="listbox"
            tabIndex={-1}
            aria-label={`${label} language`}
            aria-activedescendant={optionId(active)}
            onKeyDown={onListKeyDown}
            initial={{ opacity: 0, scale: 0.96, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -2 }}
            transition={spring.snappy}
            className="absolute top-full left-0 z-30 mt-2 flex max-h-[min(20rem,50dvh)] w-76 max-w-[calc(100vw-2.5rem)] origin-top-left phone:right-5 phone:left-5 phone:w-auto phone:max-w-none phone:origin-top flex-col gap-0.5 overflow-y-auto rounded-(--site-card-r) bg-neutral-900/95 p-1.5 text-white shadow-2xl shadow-black/40 ring-1 ring-white/15 backdrop-blur-2xl focus-visible:outline-none"
          >
            {items.map((item, i) => {
              const selected = i === selectedIndex;
              const detail = optionDetail(item, kind);
              return (
                <div
                  key={item ? optionKey(item) : "off"}
                  id={optionId(i)}
                  role="option"
                  aria-selected={selected}
                  onPointerEnter={() => setActive(i)}
                  onClick={() => pick(item)}
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-(--site-row-r) px-2.5 py-2 text-sm font-medium transition-colors",
                    i === active ? "bg-white/10 text-white" : "text-white/75",
                  )}
                >
                  <Check
                    aria-hidden
                    className={cn("size-4 shrink-0 text-primary", !selected && "invisible")}
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span lang={item?.lang || undefined} className="truncate">
                      {optionName(item)}
                    </span>
                    {detail && (
                      <span className="truncate text-xs font-normal text-white/45">{detail}</span>
                    )}
                  </span>
                  {item?.lang && (
                    <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/65">
                      {layerSourceLabel(item)}
                    </span>
                  )}
                </div>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ApiSnippet({ trackId, layerQuery }: { trackId: string; layerQuery: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const snippets = [
    {
      label: "Track metadata",
      command: `curl "${origin}/api/tracks/${trackId}"`,
    },
    {
      label: "Lyrics (pick a format)",
      command: `curl "${origin}/api/tracks/${trackId}/lyrics?format=ttml${layerQuery ? `&${layerQuery}` : ""}"`,
    },
  ];

  const copy = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(command);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // Clipboard can be blocked (insecure origin); the text is still selectable
    }
  };

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto rounded-(--site-card-r) bg-zinc-950/90 p-5 text-zinc-100 ring-1 ring-white/10">
      {snippets.map((snippet) => (
        <div key={snippet.label} className="flex flex-col gap-2">
          <p className="text-xs font-medium text-zinc-400">{snippet.label}</p>
          <div className="flex items-center gap-2 rounded-full bg-white/5 p-1 pl-3 ring-1 ring-white/10">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap py-2 font-mono text-xs">
              {snippet.command}
            </code>
            <motion.button
              type="button"
              whileTap={press}
              transition={spring.snappy}
              onClick={() => copy(snippet.command)}
              aria-label={`Copy ${snippet.label} command`}
              className="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
            >
              {copied === snippet.command ? (
                <Check className="size-4 text-emerald-400" />
              ) : (
                <Copy className="size-4" />
              )}
            </motion.button>
          </div>
        </div>
      ))}
      <p className="text-xs leading-relaxed text-zinc-400">
        Supported formats:{" "}
        {API_FORMATS.map((format, i) => (
          <span key={format}>
            <code className="font-mono text-zinc-200">{format}</code>
            {i < API_FORMATS.length - 1 ? ", " : ""}
          </span>
        ))}
        . See the{" "}
        <Link
          href="/docs"
          className="text-primary underline-offset-2 hover:underline"
        >
          docs
        </Link>{" "}
        for search, streaming and links, and{" "}
        <Link
          href="/docs/api-overview#translations-and-pronunciations"
          className="text-primary underline-offset-2 hover:underline"
        >
          translations
        </Link>{" "}
        for the <code className="font-mono text-zinc-200">translation</code> and{" "}
        <code className="font-mono text-zinc-200">pronunciation</code> languages.
      </p>
    </div>
  );
}

interface ExportSheetProps {
  open: boolean;
  onClose: () => void;
  track: SanitizedTrack<TrackRecord>;
  rawLyrics?: SyncedLyricsPayload | string | null;
}

export function ExportSheet({
  open,
  onClose,
  track,
  rawLyrics,
}: ExportSheetProps) {
  const hasLyrics = Boolean(rawLyrics);
  const [tab, setTab] = useState<SheetTab>(hasLyrics ? "ttml" : "metadata");
  const dragControls = useDragControls();
  const closeRef = useRef<HTMLButtonElement | null>(null);

  // Escape closes, and the page behind doesn't scroll while the sheet is up
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  // ---------- translation and pronunciation languages ----------

  const synced = Array.isArray(rawLyrics) ? rawLyrics : null;
  const storedLines = useMemo(
    () => (synced ? convertCompactToAmllLines(synced) : []),
    [synced],
  );
  const stored: Record<LayerKind, boolean> = useMemo(
    () => ({
      translation: storedLines.some((line) => line.translatedLyric),
      pronunciation: storedLines.some((line) => line.romanLyric),
    }),
    [storedLines],
  );

  // The track's languages, asked for the first time the sheet opens
  const [layerList, setLayerList] = useState<{
    trackId: string;
    layers: LayerSummary[] | null;
  } | null>(null);
  const listTrackId = layerList?.trackId;
  useEffect(() => {
    if (!open || !synced || listTrackId === track.id) return;
    let cancelled = false;
    void fetchTrackLayers(track.id).then((layers) => {
      if (!cancelled) setLayerList({ trackId: track.id, layers });
    });
    return () => {
      cancelled = true;
    };
  }, [open, synced, listTrackId, track.id]);
  const trackLayers = layerList?.trackId === track.id ? layerList.layers : null;

  const options = useMemo(() => {
    // The text stored with the lyrics, offered first when no listed layer is
    // it (and the only option until the list comes, or when it can't)
    const storedOption = (kind: LayerKind): LayerSummary[] =>
      stored[kind]
        ? [{ id: null, kind, lang: "", source: "legacy", authorship: "unknown", coverage: null, preferred: true }]
        : [];
    const of = (kind: LayerKind) => {
      const listed = layerOptions(trackLayers, kind);
      return listed.some((option) => option.source === "legacy")
        ? listed
        : [...storedOption(kind), ...listed];
    };
    return { translation: of("translation"), pronunciation: of("pronunciation") };
  }, [trackLayers, stored]);

  // The choices remembered from earlier exports, read once mounted
  const [preferences, setPreferences] = useState<Record<LayerKind, LayerPreference | null>>({
    translation: null,
    pronunciation: null,
  });
  useEffect(() => {
    setPreferences({
      translation: readLayerPreference("translation", "export"),
      pronunciation: readLayerPreference("pronunciation", "export"),
    });
  }, []);
  // What the visitor picked for this track
  const [picked, setPicked] = useState<{
    trackId: string;
    choices: Partial<Record<LayerKind, LayerSummary | null>>;
  }>({ trackId: track.id, choices: {} });

  // A kind starts as the visitor last left it: off, or the language they chose
  // last that the song has. With nothing remembered (or none of those
  // languages), it is the text stored with the lyrics, as exports always were.
  const choiceOf = (kind: LayerKind): LayerSummary | null => {
    const own = picked.trackId === track.id ? picked.choices : {};
    if (kind in own) return own[kind] ?? null;
    const list = options[kind];
    const preference = preferences[kind];
    if (preference && !preference.on) return null;
    const remembered = preference?.langs.length
      ? initialChoice(list, { on: true, langs: preference.langs }, [])
      : null;
    if (remembered) return remembered;
    return list.find((option) => option.source === "legacy") ?? null;
  };
  const choices: Record<LayerKind, LayerSummary | null> = {
    translation: choiceOf("translation"),
    pronunciation: choiceOf("pronunciation"),
  };

  const choose = (kind: LayerKind, choice: LayerSummary | null) => {
    setPicked((prev) => ({
      trackId: track.id,
      choices: { ...(prev.trackId === track.id ? prev.choices : {}), [kind]: choice },
    }));
    saveLayerPreference(kind, choice, "export");
    setPreferences((prev) => ({ ...prev, [kind]: readLayerPreference(kind, "export") }));
  };

  // What to ask the API for: a chosen layer, "none" for a kind turned off, or
  // nothing for the stored text
  const request: LayerRequest = {
    translation: null,
    pronunciation: null,
  };
  for (const kind of LAYER_KINDS) {
    const choice = choices[kind];
    if (choice?.id) request[kind] = { layerId: choice.id };
    else if (!choice && stored[kind]) request[kind] = "none";
  }
  const requestQuery = layerRequestQuery(request);
  const requestKey = synced && requestQuery ? `${track.id}?${requestQuery}` : null;

  const [layered, setLayered] = useState<{
    key: string;
    lyrics: SyncedLyricsPayload | null;
  } | null>(null);
  useEffect(() => {
    if (!open || !requestKey) return;
    let cancelled = false;
    void fetchLyricsForRequest(track.id, request).then((lyrics) => {
      if (!cancelled) setLayered({ key: requestKey, lyrics });
    });
    return () => {
      cancelled = true;
    };
    // `request` is described in full by `requestKey`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, requestKey]);
  const layeredReady = requestKey !== null && layered?.key === requestKey;
  const layersLoading = requestKey !== null && !layeredReady;
  const layersFailed = layeredReady && !layered?.lyrics;
  const shownLyrics =
    requestKey === null ? rawLyrics : layeredReady && layered?.lyrics ? layered.lyrics : null;

  // The API tab's command, with the chosen languages by name
  const apiLayerQuery = useMemo(() => {
    const params = new URLSearchParams();
    for (const kind of LAYER_KINDS) {
      const choice = choices[kind];
      if (choice?.lang) params.set(kind, choice.lang);
      else if (!choice && options[kind].length > 0) params.set(kind, "none");
    }
    return params.toString();
  }, [choices.translation, choices.pronunciation, options]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasLayerOptions = LAYER_KINDS.some((kind) => options[kind].length > 0);
  const showLayerPicker = Boolean(synced) && hasLayerOptions && tab !== "metadata";

  const code = useMemo(() => {
    if (tab === "api") return "";
    if (tab === "metadata") return JSON.stringify(track, null, 2);
    if (!rawLyrics) return "";
    if (typeof rawLyrics === "string") {
      return rawLyrics.trim().startsWith("<") || tab === "ttml"
        ? formatXml(rawLyrics)
        : rawLyrics;
    }
    if (!shownLyrics || typeof shownLyrics === "string") return "";
    return formatLyricsOnClient(
      shownLyrics,
      tab,
      {
        title: track.title,
        artist: track.artists?.join(", "),
        album: track.album || undefined,
      },
      {
        translation: choices.translation?.lang || undefined,
        pronunciation: choices.pronunciation?.lang || undefined,
      },
    );
  }, [rawLyrics, shownLyrics, tab, track, choices.translation?.lang, choices.pronunciation?.lang]);

  const handleDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 120 || info.velocity.y > 600) onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            onClick={onClose}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
          />

          <motion.div
            key="sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Get lyrics"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={spring.soft}
            drag="y"
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.05, bottom: 0.8 }}
            onDragEnd={handleDragEnd}
            className="relative flex h-[86dvh] w-full max-w-4xl flex-col rounded-t-(--site-r) bg-zinc-900/85 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-2xl"
          >
            {/* Grab area: dragging here pulls the sheet down */}
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="flex cursor-grab touch-none flex-col gap-4 px-5 pt-2.5 pb-4 active:cursor-grabbing"
            >
              <div className="mx-auto h-1.5 w-10 rounded-full bg-white/25" />
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold tracking-tight">
                    Get lyrics
                  </h2>
                  <p className="text-xs text-white/55">
                    Copy or download in any format, or call the API
                  </p>
                </div>
                <motion.button
                  ref={closeRef}
                  type="button"
                  whileTap={press}
                  transition={spring.snappy}
                  onClick={onClose}
                  onPointerDown={(e) => e.stopPropagation()}
                  aria-label="Close"
                  className="flex size-9 items-center justify-center rounded-full bg-white/10 text-white/70 transition-colors hover:bg-white/20 hover:text-white cursor-pointer"
                >
                  <X className="size-4" />
                </motion.button>
              </div>
            </div>

            {/* Segmented control with a sliding selection pill */}
            <div className="px-5">
              <div
                role="tablist"
                aria-label="Format"
                className="flex gap-1 overflow-x-auto rounded-full bg-white/5 p-1 ring-1 ring-white/10"
              >
                {TABS.map((item) => {
                  const disabled = item.needsLyrics && !hasLyrics;
                  const selected = tab === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      disabled={disabled}
                      onClick={() => setTab(item.key)}
                      className={cn(
                        "relative shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold tracking-wide transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-35",
                        selected
                          ? "text-black"
                          : "text-white/65 hover:text-white",
                      )}
                    >
                      {selected && (
                        <motion.span
                          layoutId="export-sheet-tab"
                          transition={spring.snappy}
                          className="absolute inset-0 rounded-full bg-white shadow-sm"
                        />
                      )}
                      <span className="relative">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Which translation and pronunciation the lyrics carry */}
            {showLayerPicker && (
              <div className="relative flex min-h-8 flex-wrap items-center gap-2 px-5 pt-3 phone:grid phone:grid-cols-2">
                {NO_LAYER_FORMATS.includes(tab) ? (
                  <p className="text-xs text-white/50">
                    {tab.toUpperCase()} has no translation or pronunciation lines. Pick
                    TTML, LRC, ESLRC, ASS or JSON to include them.
                  </p>
                ) : (
                  <>
                    {LAYER_KINDS.map(
                      (kind) =>
                        options[kind].length > 0 && (
                          <LayerDropdown
                            key={kind}
                            kind={kind}
                            options={options[kind]}
                            choice={choices[kind]}
                            onChoose={(choice) => choose(kind, choice)}
                          />
                        ),
                    )}
                    {layersLoading && (
                      <span className="text-xs text-white/45" aria-live="polite">
                        Loading…
                      </span>
                    )}
                    {layersFailed && (
                      <span className="text-xs text-red-300/80" aria-live="polite">
                        Couldn&apos;t load these languages
                      </span>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="min-h-0 flex-1 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={tab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full"
                >
                  {tab === "api" ? (
                    <ApiSnippet trackId={track.id} layerQuery={apiLayerQuery} />
                  ) : (
                    <LyricsCodeViewer
                      format={tab}
                      code={code}
                      track={track}
                      className="h-full border-white/10"
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
