"use client";

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  animate,
  AnimatePresence,
  cubicBezier,
  type AnimationPlaybackControls,
  motion,
  useReducedMotion,
} from "motion/react";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  type LyricsRenderProps,
  type PlaybackClock,
  type PlayerLyricLine,
} from "@/components/amll-player";
import { cn } from "@/lib/utils";
import { spring } from "@/lib/motion";

// A pause between lines at least this long gets the "instrumental" dots
const INTERLUDE_MS = 5000;
// Where the line being sung sits, as a share of the lyrics' height
const ANCHOR = 0.36;
// How the list glides to each new line
const SCROLL_GLIDE_S = 0.7;
const SCROLL_EASE = [0.65, 0, 0.35, 1] as const;
// The soft edge between sung and unsung, as a share of the text size. It
// runs across the whole line, so it spills from one word onto the next.
const FADE_WIDTH = 0.5;
// A one-word line in word-synced lyrics lights up this quickly at most
const WHOLE_LINE_SWEEP_MS = 400;
// The gap a space leaves between words, as a share of the text size
const SPACE_WIDTH = 0.26;

type LyricWord = PlayerLyricLine["words"][number];

/**
 * Where the song is, as far as the list is concerned:
 * - focus: the last main (not background-vocal) line that has started
 * - interlude: the line a running pause leads up to, or -1
 */
function positionAt(
  lines: PlayerLyricLine[],
  gaps: Map<number, { from: number; to: number }>,
  time: number,
): string {
  let focus = -1;
  lines.forEach((line, index) => {
    if (!line.isBG && line.startTime <= time) focus = index;
  });
  let interlude = -1;
  for (const [index, gap] of gaps) {
    if (time >= gap.from && time < gap.to) interlude = index;
  }
  // A string, so the list only re-renders when one of these changes
  return `${focus}|${interlude}`;
}

/**
 * The rows of the list: each main line with the background-vocal lines that
 * follow it. Background lines before any main line get a row of their own.
 */
function groupRows(lines: PlayerLyricLine[]) {
  const rows: {
    line: PlayerLyricLine;
    index: number;
    backing: { line: PlayerLyricLine; index: number }[];
  }[] = [];
  lines.forEach((line, index) => {
    const last = rows.at(-1);
    if (line.isBG && last) last.backing.push({ line, index });
    else rows.push({ line, index, backing: [] });
  });
  return rows;
}

/**
 * Whether the song has no word timing, only a time for each line. The same
 * rule as hasWordTiming in @repo/lyrics, which classifies stored lyrics.
 */
function isLineSynced(lines: PlayerLyricLine[]) {
  return (
    lines.filter(
      (line) => new Set(line.words.map((word) => word.startTime)).size > 1,
    ).length < 2
  );
}

/** Each pause long enough for dots, as the index of the line after it */
function findGaps(lines: PlayerLyricLine[]) {
  const gaps = new Map<number, { from: number; to: number }>();
  let lastEnd = 0;
  lines.forEach((line, index) => {
    if (line.isBG) {
      lastEnd = Math.max(lastEnd, line.endTime);
      return;
    }
    if (line.startTime - lastEnd >= INTERLUDE_MS) {
      gaps.set(index, { from: lastEnd, to: line.startTime });
    }
    lastEnd = Math.max(lastEnd, line.endTime);
  });
  return gaps;
}

// Chinese, Japanese and Korean script, which wraps between any two characters
const CJK = /[⺀-鿿가-힯豈-﫿＀-￯]/;

type WordPiece =
  | string
  | { parts: { index: number; core: string }[]; keepTogether: boolean };

/**
 * The words as the line should wrap them: spaces as plain text, where the
 * line can break, and between them the words' boxes. Word-synced lyrics often
 * split a word into syllables ("Re", "mem", "ber"), each its own box:
 * syllables with no space between them are kept together so the word never
 * breaks. CJK text has no spaces, so it is left free to wrap anywhere.
 */
function splitWords(words: LyricWord[]): WordPiece[] {
  const pieces: WordPiece[] = [];
  let open = false;
  words.forEach((word, index) => {
    const [, lead = "", core = "", trail = ""] =
      /^(\s*)([\s\S]*?)(\s*)$/.exec(word.word) ?? [];
    if (lead) {
      pieces.push(lead);
      open = false;
    }
    if (core) {
      const last = pieces.at(-1);
      if (open && last && typeof last !== "string") {
        last.parts.push({ index, core });
        if (CJK.test(core)) last.keepTogether = false;
      } else {
        pieces.push({ parts: [{ index, core }], keepTogether: !CJK.test(core) });
      }
      open = true;
    }
    if (trail) {
      pieces.push(trail);
      open = false;
    }
  });
  return pieces;
}

/**
 * How far along the line the sung edge is at `time`, in px from the line's
 * start, laid out as if the line were one row. As in AMLL, the soft edge
 * starts wholly before the line and ends wholly after it: during each word it
 * moves from the end of the word before to the end of this one, half a fade
 * past it, so the next word starts to glow before it is sung.
 */
function edgeAt(
  time: number,
  words: LyricWord[],
  starts: number[],
  widths: number[],
  fade: number,
) {
  const last = words.length - 1;
  const endOf = (i: number) =>
    starts[i]! + widths[i]! + (i === last ? fade : fade / 2);
  for (let i = 0; i <= last; i++) {
    const word = words[i]!;
    if (time < word.startTime) return i === 0 ? 0 : endOf(i - 1);
    if (time < word.endTime) {
      const from = i === 0 ? 0 : endOf(i - 1);
      const progress =
        (time - word.startTime) / (word.endTime - word.startTime);
      return from + (endOf(i) - from) * progress;
    }
  }
  return Number.MAX_SAFE_INTEGER;
}

/**
 * The words of the row being sung. One soft edge sweeps along the line: lit
 * behind it, faded ahead of it, with the fade spanning about half a word.
 */
function SungWords({
  words: sourceWords,
  clock,
  playing,
}: {
  words: LyricWord[];
  clock: PlaybackClock;
  playing: boolean;
}) {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const pieces = useMemo(() => splitWords(sourceWords), [sourceWords]);
  // A line that is one word sweeps quickly instead
  const words = useMemo(
    () =>
      sourceWords.length === 1
        ? sourceWords.map((word) => ({
            ...word,
            endTime: Math.min(
              word.endTime,
              word.startTime + WHOLE_LINE_SWEEP_MS,
            ),
          }))
        : sourceWords,
    [sourceWords],
  );

  // The clock ticks every 50 ms; while playing, the time is carried forward
  // between ticks so the edge moves on every frame. Paused, it only repaints
  // on a tick (a seek). Written straight to the words' style, so React
  // doesn't re-render for it. Before the first paint, so it never shows
  // a frame in the wrong state.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const spans = Array.from(
      root.querySelectorAll<HTMLElement>("[data-word]"),
    );
    // Where each word starts along the line, measured as one row
    let starts: number[] = [];
    let widths: number[] = [];
    let fade = 0;
    const measure = () => {
      const size = parseFloat(getComputedStyle(root).fontSize) || 32;
      fade = size * FADE_WIDTH;
      root.style.setProperty("--fade", `${fade}px`);
      starts = new Array<number>(words.length).fill(0);
      widths = new Array<number>(words.length).fill(0);
      let x = 0;
      let lastIndex = -1;
      for (const span of spans) {
        const index = Number(span.dataset.word);
        // A space between this word and the last one shown
        if (lastIndex >= 0 && span.dataset.space) x += size * SPACE_WIDTH;
        starts[index] = x;
        widths[index] = span.offsetWidth;
        x += widths[index]!;
        lastIndex = index;
      }
      // Words with no text get the position of the one before
      for (let i = 1; i < words.length; i++) {
        if (!widths[i] && !starts[i]) starts[i] = starts[i - 1]! + widths[i - 1]!;
      }
    };
    measure();

    let base = clock.get();
    let at = performance.now();
    let frame = 0;
    const paint = () => {
      const time = playing ? base + Math.min(performance.now() - at, 100) : base;
      const edge = edgeAt(time, words, starts, widths, fade);
      for (const span of spans) {
        const start = starts[Number(span.dataset.word)] ?? 0;
        span.style.setProperty("--e", `${edge - start}px`);
      }
    };
    const loop = () => {
      paint();
      frame = requestAnimationFrame(loop);
    };
    const unsubscribe = clock.subscribe(() => {
      base = clock.get();
      at = performance.now();
      if (!playing) paint();
    });
    const resize = new ResizeObserver(() => {
      measure();
      paint();
    });
    resize.observe(root);
    if (playing) loop();
    else paint();
    return () => {
      unsubscribe();
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [clock, words, playing]);

  return (
    <span ref={rootRef}>
      {pieces.map((piece, key) =>
        typeof piece === "string" ? (
          piece
        ) : (
          <span
            key={key}
            className={piece.keepTogether ? "whitespace-nowrap" : undefined}
          >
            {piece.parts.map(({ index, core }, part) => (
              <span
                key={index}
                data-word={index}
                // The first box after a space
                data-space={part === 0 && key > 0 ? "" : undefined}
                className="lyric-word"
              >
                {core}
              </span>
            ))}
          </span>
        ),
      )}
    </span>
  );
}

const lineText = (line: PlayerLyricLine) =>
  line.words.map((word) => word.word).join("");

/** One line's words, then its pronunciation and translation */
function LineText({
  line,
  focused,
  browsing,
  lineSynced,
  clock,
  playing,
}: {
  line: PlayerLyricLine;
  focused: boolean;
  browsing: boolean;
  lineSynced: boolean;
  clock: PlaybackClock;
  playing: boolean;
}) {
  // Faded lines are faded by their colour alone, the same 34% the words of
  // the line being sung start from: so a line becoming current looks just
  // the same until its first word lights, and nothing flashes. The line
  // left behind fades down from lit.
  return (
    <div className={cn(line.isBG && "mt-1.5 text-[0.6em]")}>
      <p
        className={cn(
          "leading-[1.16] tracking-tight text-balance wrap-break-word transition-colors duration-500",
          line.isBG ? "font-bold" : "font-extrabold",
          focused
            ? "text-(--lyric-lit)"
            : browsing
              ? "text-[color-mix(in_srgb,var(--lyric-lit)_55%,transparent)]"
              : "text-[color-mix(in_srgb,var(--lyric-lit)_34%,transparent)]",
        )}
      >
        {/* Without word timing the whole line lights at once, by its colour */}
        {focused && !lineSynced ? (
          <SungWords words={line.words} clock={clock} playing={playing} />
        ) : (
          lineText(line)
        )}
      </p>
      {(line.romanLyric || line.translatedLyric) && (
        <div
          className={cn(
            "transition-opacity duration-500",
            focused ? "opacity-100" : browsing ? "opacity-55" : "opacity-34",
          )}
        >
          {line.romanLyric && (
            <p className="mt-1.5 text-[0.52em] font-semibold leading-snug text-(--lyric-soft)">
              {line.romanLyric}
            </p>
          )}
          {line.translatedLyric && (
            <p className="mt-1 text-[0.58em] font-bold leading-snug text-(--lyric-soft)">
              {line.translatedLyric}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A main line with the background vocals that go with it. The row is one
 * target: a click anywhere in it goes to the main line. From the moment the
 * main line starts until the next one does, every line in it is drawn word by
 * word, so a background line lighting up later doesn't swap anything out.
 */
const LyricRow = memo(function LyricRow({
  line,
  index,
  backing,
  focused,
  browsing,
  lineSynced,
  clock,
  playing,
  onClick,
}: {
  line: PlayerLyricLine;
  index: number;
  backing: { line: PlayerLyricLine; index: number }[];
  focused: boolean;
  // The visitor is scrolling: everything easier to read and pick
  browsing: boolean;
  lineSynced: boolean;
  clock: PlaybackClock;
  playing: boolean;
  onClick: (index: number) => void;
}) {
  return (
    <div
      onClick={() => onClick(index)}
      className={cn(
        "-mx-3 cursor-pointer rounded-(--site-card-r) px-3 py-2.5 text-[clamp(1.65rem,3vw,2.6rem)] transition-colors hover:bg-white/6",
        line.isDuet && "text-right",
      )}
    >
      <LineText
        line={line}
        focused={focused}
        browsing={browsing}
        lineSynced={lineSynced}
        clock={clock}
        playing={playing}
      />
      {backing.map((bg) => (
        <LineText
          key={bg.index}
          line={bg.line}
          focused={focused}
          browsing={browsing}
          lineSynced={lineSynced}
          clock={clock}
          playing={playing}
        />
      ))}
    </div>
  );
});

// The interlude dots, lit as AMLL lights them (its interlude-dots.ts)
// A pause after a line waits this long first, so the list can move on
const DOTS_ENTER_HOLD_MS = 500;
const DOTS_FADE_IN_MS = 180;
// Each dot fades in this long, this much after the one before
const DOT_FADE_IN_MS = 750;
const DOT_STAGGER_MS = 80;
// The ending: the last dot finishes lighting, then they all fade
const DOTS_EXIT_MS = 1000;
const DOTS_EXIT_FADE_MS = 250;
// The third dot finishes lighting during the ending
const DOT3_TRAILING_MS = 750;
// Every so often a little jump ripples through the dots, left to right:
// each hops this high (in em), this long, this much after the one before
const DOTS_HOP_EVERY_MS = 2000;
const DOT_HOP_MS = 480;
const DOT_HOP_STAGGER_MS = 130;
const DOT_HOP_HEIGHT = 0.08;
// A pause too short to light the dots one by one shows them all lit
const DOTS_HOLD_BELOW_MS = 3000;
const DOT_DIM = 0.2;

const lightingEase = cubicBezier(0.56, 0.01, 0.45, 1);
const fadeInEase = cubicBezier(0.59, 0.02, 0.07, 1);
const fadeOutEase = cubicBezier(0.43, 0.08, 0.83, 0.31);
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** How the dots look `elapsed` ms into a pause, or null when they're hidden */
function dotsAt(gap: { from: number; to: number }, elapsed: number) {
  // The intro needs no wait: nothing is moving yet
  const hold = gap.from === 0 ? 0 : DOTS_ENTER_HOLD_MS;
  const body = gap.to - gap.from - hold - DOTS_EXIT_MS;
  if (body < DOT_STAGGER_MS * 2 + DOT_FADE_IN_MS) return null;
  if (elapsed < hold || elapsed >= gap.to - gap.from) return null;
  const t = elapsed - hold;
  const enter = fadeInEase(clamp01(t / DOTS_FADE_IN_MS));
  const dotIn = (dot: number) =>
    clamp01((t - dot * DOT_STAGGER_MS) / DOT_FADE_IN_MS) ** 2;

  // How lit each dot is, 0 to 1: one after another, the third a little
  // short of full until the ending
  const short = body < DOTS_HOLD_BELOW_MS;
  const segment = Math.round((body + DOT3_TRAILING_MS) / 3);
  const lastLength = body - segment * 2;
  const lastTarget = short ? 1 : lastLength / segment;
  const lit = (from: number, length: number, target: number) =>
    t <= from ? 0 : lightingEase(clamp01((t - from) / length)) * target;

  let opacity = enter;
  let hops = [0, 0, 0];
  let fill: [number, number, number];
  if (t >= body) {
    const out = t - body;
    opacity =
      enter *
      (1 -
        fadeOutEase(
          clamp01((out - (DOTS_EXIT_MS - DOTS_EXIT_FADE_MS)) / DOTS_EXIT_FADE_MS),
        ));
    fill = [1, 1, lastTarget + (1 - lastTarget) * clamp01(out / DOT3_TRAILING_MS)];
  } else if (short) {
    fill = [1, 1, 1];
  } else {
    // A hop is half a sine: up and back down. The first comes once the
    // dots have faded in.
    const cycle = (t - DOT_FADE_IN_MS) % DOTS_HOP_EVERY_MS;
    hops = [0, 1, 2].map((dot) => {
      const p = (cycle - dot * DOT_HOP_STAGGER_MS) / DOT_HOP_MS;
      return t < DOT_FADE_IN_MS || p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p);
    });
    fill = [
      lit(0, segment, 1),
      lit(segment, segment, 1),
      lit(segment * 2, lastLength, lastTarget),
    ];
  }
  return {
    opacity,
    hops,
    dots: fill.map((f, dot) => (DOT_DIM + 0.7 * clamp01(f)) * dotIn(dot)),
  };
}

/** Seconds left, as a plain number */
const formatCountdown = (ms: number) => String(Math.max(0, Math.ceil(ms / 1000)));

/**
 * Three dots for an instrumental pause, as AMLL draws them: they fade in one
 * by one and light up in turn as the pause runs, with a little jump rippling
 * through them now and then, and fade as the singing comes back. A countdown to the next line
 * sits beside them. Only there while the pause runs.
 */
function InterludeDots({
  gap,
  clock,
  playing,
  duet,
}: {
  gap: { from: number; to: number };
  clock: PlaybackClock;
  playing: boolean;
  // The next line is sung on the right
  duet: boolean;
}) {
  const groupRef = useRef<HTMLDivElement | null>(null);
  const countRef = useRef<HTMLSpanElement | null>(null);

  // Drawn every frame straight to the elements, like the words
  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const dots = Array.from(group.children) as HTMLElement[];
    let base = clock.get();
    let at = performance.now();
    let frame = 0;
    const paint = () => {
      const time = playing ? base + Math.min(performance.now() - at, 100) : base;
      const look = dotsAt(gap, time - gap.from);
      group.style.opacity = String(look?.opacity ?? 0);
      dots.forEach((dot, i) => {
        dot.style.opacity = String(look?.dots[i] ?? 0);
        dot.style.transform = `translateY(${-(look?.hops[i] ?? 0) * DOT_HOP_HEIGHT}em)`;
      });
      if (countRef.current) {
        countRef.current.textContent = formatCountdown(gap.to - time);
        countRef.current.style.opacity = look ? "" : "0";
      }
    };
    const loop = () => {
      paint();
      frame = requestAnimationFrame(loop);
    };
    const unsubscribe = clock.subscribe(() => {
      base = clock.get();
      at = performance.now();
      if (!playing) paint();
    });
    if (playing) loop();
    else paint();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [clock, gap, playing]);

  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={{ duration: 0.4, ease: [0.32, 0.72, 0.24, 1] }}
      aria-hidden
      className={cn(
        "overflow-hidden text-[clamp(1.65rem,3vw,2.6rem)]",
        duet && "flex justify-end",
      )}
    >
      {/* Padded so the dots don't get clipped as they hop */}
      <div className="flex items-center gap-[0.45em] px-[0.12em] py-[0.4em]">
        <div
          ref={groupRef}
          className="flex items-center gap-[0.22em] opacity-0"
        >
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className="size-[0.4em] rounded-full bg-(--lyric-lit) opacity-0"
            />
          ))}
        </div>
        <span
          ref={countRef}
          className="text-[0.46em] font-bold tabular-nums text-(--lyric-soft) opacity-60 transition-opacity duration-300"
        />
      </div>
    </motion.div>
  );
}

/**
 * The track page's synced lyrics, in place of AMLL's player: big lines in the
 * cover's colours, the one being sung lit word by word (or all at once when
 * the lyrics are only synced by line). The list scrolls
 * smoothly to each new line. Scrolling it by hand stops that, until the
 * "Jump to current line" button or a line is pressed.
 */
export function SyncedLyrics({
  clock,
  lines,
  isSeeking,
  playing,
  onLineClick,
}: LyricsRenderProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const gaps = useMemo(() => findGaps(lines), [lines]);
  const rows = useMemo(() => groupRows(lines), [lines]);
  const lineSynced = useMemo(() => isLineSynced(lines), [lines]);
  const getPosition = useCallback(
    () => positionAt(lines, gaps, clock.get()),
    [lines, gaps, clock],
  );
  const positionKey = useSyncExternalStore(
    clock.subscribe,
    getPosition,
    getPosition,
  );
  const [focus, interlude] = positionKey.split("|").map(Number) as [
    number,
    number,
  ];
  // What the list lines up on: a running pause's dots, else the line
  const anchorKey =
    interlude >= 0 ? `gap-${interlude}` : `line-${Math.max(0, focus)}`;

  // Scrolled away by hand: the list stays put and offers the way back
  const [browsing, setBrowsing] = useState(false);
  // Whether the line being sung is above what's shown (for the arrow)
  const [anchorAbove, setAnchorAbove] = useState(false);

  /** Where the scroll box puts the anchor at ANCHOR of its height */
  const anchorTop = useCallback(() => {
    const scroller = scrollerRef.current;
    const target = scroller?.querySelector<HTMLElement>(
      `[data-anchor="${anchorKey}"]`,
    );
    if (!scroller || !target) return null;
    return Math.max(
      0,
      target.offsetTop +
        target.offsetHeight / 2 -
        scroller.clientHeight * ANCHOR,
    );
  }, [anchorKey]);

  // The browser's own smooth scrolling sometimes skips straight to the end,
  // so the glide is run here, with an ease in and out
  const glide = useRef<AnimationPlaybackControls | null>(null);
  const glideTarget = useRef<number | null>(null);
  const scrollToAnchor = useCallback(
    (instant: boolean) => {
      const scroller = scrollerRef.current;
      const top = anchorTop();
      if (!scroller || top === null) return;
      // Already gliding there: let it finish rather than start over
      if (!instant && glideTarget.current === top) return;
      glide.current?.stop();
      glideTarget.current = null;
      if (instant || reduceMotion) {
        scroller.scrollTop = top;
        return;
      }
      glideTarget.current = top;
      glide.current = animate(scroller.scrollTop, top, {
        duration: SCROLL_GLIDE_S,
        ease: SCROLL_EASE,
        onUpdate: (value) => {
          scroller.scrollTop = value;
        },
        onComplete: () => {
          glideTarget.current = null;
        },
      });
    },
    [anchorTop, reduceMotion],
  );
  useEffect(() => () => glide.current?.stop(), []);

  // The first placement, and every jump (seek bar, new song), lands at
  // once. A line picked in the list glides there like any line change.
  const placed = useRef(false);
  const pickedLine = useRef(false);
  useLayoutEffect(() => {
    if (browsing && !isSeeking) return;
    const jump = (isSeeking && !pickedLine.current) || !placed.current;
    if (isSeeking) pickedLine.current = false;
    scrollToAnchor(jump);
    placed.current = true;
  }, [scrollToAnchor, browsing, isSeeking]);

  // Lines change height with the window width. Kept in a ref, so the
  // observer isn't rebuilt (and fired again) on every new line.
  const followRef = useRef(scrollToAnchor);
  const browsingRef = useRef(false);
  useEffect(() => {
    followRef.current = scrollToAnchor;
    browsingRef.current = browsing;
  }, [scrollToAnchor, browsing]);
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let first = true;
    const observer = new ResizeObserver(() => {
      // Called once on observe, with nothing changed
      if (first) {
        first = false;
        return;
      }
      if (!browsingRef.current) followRef.current(true);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  // A wheel turn or a drag is the visitor's own scrolling; the list's own
  // smooth scrolling fires neither
  const startBrowsing = useCallback(() => {
    // The visitor's scrolling wins over a glide under way
    glide.current?.stop();
    glideTarget.current = null;
    setBrowsing(true);
  }, []);
  // Keeps the button's arrow pointing at the line being sung
  const handleScroll = useCallback(() => {
    if (!browsingRef.current) return;
    const top = anchorTop();
    const scroller = scrollerRef.current;
    if (top === null || !scroller) return;
    setAnchorAbove(top < scroller.scrollTop);
  }, [anchorTop]);
  useEffect(() => {
    if (browsing) handleScroll();
  }, [browsing, anchorKey, handleScroll]);

  const jumpBack = useCallback(() => setBrowsing(false), []);

  const handleLineClick = useCallback(
    (index: number) => {
      pickedLine.current = true;
      setBrowsing(false);
      onLineClick(index);
    },
    [onLineClick],
  );

  return (
    <div className="relative z-10 h-full w-full">
      <div
        ref={scrollerRef}
        onWheel={startBrowsing}
        onTouchMove={startBrowsing}
        onScroll={handleScroll}
        className="lyrics-mask relative h-full w-full overflow-y-auto overscroll-contain px-3 [overflow-anchor:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {/* The browser's scroll anchoring is off: it would shift the list
            whenever something above the view changes height (the dots
            opening), fighting the glide. Room above the first line and
            below the last, so both can sit at
            the anchor */}
        <div aria-hidden style={{ height: `${ANCHOR * 100}%` }} />
        {rows.map(({ line, index, backing }) => {
          const gap = gaps.get(index);
          return (
            <div key={index}>
              {gap && (
                <div data-anchor={`gap-${index}`}>
                  <AnimatePresence initial={false}>
                    {interlude === index && (
                      <InterludeDots
                        gap={gap}
                        clock={clock}
                        playing={playing}
                        duet={Boolean(line.isDuet)}
                      />
                    )}
                  </AnimatePresence>
                </div>
              )}
              <div data-anchor={`line-${index}`}>
                <LyricRow
                  line={line}
                  index={index}
                  backing={backing}
                  focused={focus === index && interlude < 0}
                  browsing={browsing}
                  lineSynced={lineSynced}
                  clock={clock}
                  playing={playing}
                  onClick={handleLineClick}
                />
              </div>
            </div>
          );
        })}
        <div aria-hidden style={{ height: `${(1 - ANCHOR) * 100}%` }} />
      </div>

      {/* Above the player bar */}
      <AnimatePresence>
        {browsing && (
          <motion.button
            type="button"
            onClick={jumpBack}
            initial={{ opacity: 0, y: 12, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.9, transition: { duration: 0.15 } }}
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.95 }}
            transition={spring.bouncy}
            className="rond-hover absolute bottom-20 left-1/2 z-20 inline-flex -translate-x-1/2 cursor-pointer items-center gap-1.5 rounded-full bg-(--track-lit,var(--primary)) px-4 py-2 text-sm font-bold text-(--track-on-lit,var(--primary-foreground)) shadow-lg shadow-black/30"
          >
            {anchorAbove ? (
              <ArrowUp className="size-4" />
            ) : (
              <ArrowDown className="size-4" />
            )}
            Jump to current line
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
