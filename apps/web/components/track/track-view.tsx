"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import dynamic from "next/dynamic";
import {
  AnimatePresence,
  motion,
  useAnimate,
  useReducedMotion,
} from "motion/react";
import {
  ArrowLeft,
  BadgeCheck,
  CircleCheck,
  Ellipsis,
  ExternalLink,
  FileDown,
  Music2,
  PencilLine,
} from "lucide-react";
import type {
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import { resolveTrackArtwork } from "@/lib/artwork";
import { CoverImage, optimizedCoverUrl } from "@/components/cover-image";
import { uniqueArtists } from "@/lib/utils";
import { easeOutExpo, hover, press, rise, spring, stagger } from "@/lib/motion";
import { AmllPlayer, type LyricsRenderProps } from "@/components/amll-player";
import { SyncedLyrics } from "@/components/track/synced-lyrics";
import { trackTheme } from "@/lib/palette";
import { ArtworkPanel, hasArtwork } from "@/components/track/artwork-panel";
import { isFlightIncoming, useFlightLanding } from "@/lib/artwork-flight";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";

// The export sheet carries every lyrics format converter (TTML, XML, LRC…), so
// it is only fetched once someone opens it
const ExportSheet = dynamic(
  () => import("@/components/track/export-sheet").then((mod) => mod.ExportSheet),
  { ssr: false },
);

type TrackTab = "lyrics" | "artwork";

const renderSyncedLyrics = (props: LyricsRenderProps) => (
  <SyncedLyrics {...props} />
);

// How far a view slides as it leaves or arrives
const SWAP_SLIDE_PX = 40;

/** +1 when going to the right-hand tab (Artwork), -1 back to Lyrics */
const pageDirection = (to: TrackTab) => (to === "artwork" ? 1 : -1);

const TRACK_TABS: { key: TrackTab; label: string }[] = [
  { key: "lyrics", label: "Lyrics" },
  { key: "artwork", label: "Artwork" },
];

/** Lyrics / Artwork switch above the right column, with a springing pill */
function TrackTabs({
  tab,
  onChange,
}: {
  tab: TrackTab;
  onChange: (tab: TrackTab) => void;
}) {
  return (
    // Glides to the middle of its new column when the layout changes
    <motion.div layout="position" transition={spring.smooth} className="pointer-events-auto">
      <SegmentedTabs
        items={TRACK_TABS}
        value={tab}
        onChange={onChange}
        label="Track view"
        tone="glass"
        tabId={(key) => `track-tab-${key}`}
        panelId={(key) => `track-panel-${key}`}
      />
    </motion.div>
  );
}

interface TrackViewProps {
  track: SanitizedTrack<TrackRecord>;
  rawLyrics?: SyncedLyricsPayload | string | null;
  onBack?: () => void;
  onMarkCorrect?: () => void;
  isMarkingCorrect?: boolean;
  onEdit?: () => void;
  // Something outside this view, such as the editor, is on top of it
  covered?: boolean;
}

const glassButton =
  "rond-hover inline-flex items-center justify-center gap-2 rounded-full bg-white/10 text-sm font-semibold text-white/90 ring-1 ring-white/15 backdrop-blur-xl transition-colors hover:bg-white/20 hover:text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";

// The call to action: yellow, or the cover's own colour when it has a palette
const primaryButton =
  "rond-hover inline-flex items-center justify-center gap-2 rounded-full bg-(--track-lit,var(--primary)) font-bold text-(--track-on-lit,var(--primary-foreground)) shadow-lg shadow-black/25 transition-[filter] hover:brightness-110 cursor-pointer";

function platformLinks(track: SanitizedTrack<TrackRecord>) {
  return [
    track.spotifyId && {
      label: "Spotify",
      href: `https://open.spotify.com/track/${track.spotifyId}`,
    },
    track.appleMusicId && {
      label: "Apple Music",
      href: `https://music.apple.com/song/${track.appleMusicId}`,
    },
    track.deezerId && {
      label: "Deezer",
      href: `https://www.deezer.com/track/${track.deezerId}`,
    },
    track.youtubeId && {
      label: "YouTube Music",
      href: `https://music.youtube.com/watch?v=${track.youtubeId}`,
    },
  ].filter(Boolean) as { label: string; href: string }[];
}

function PlatformLinks({ track }: { track: SanitizedTrack<TrackRecord> }) {
  const links = platformLinks(track);
  if (links.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {links.map((link) => (
        <motion.a
          key={link.label}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          whileHover={hover}
          whileTap={press}
          transition={spring.bouncy}
          className="rond-hover inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--lyric-lit)_10%,transparent)] px-3 py-1.5 text-xs font-bold text-(--lyric-soft) transition-colors hover:bg-[color-mix(in_srgb,var(--lyric-lit)_18%,transparent)] hover:text-(--lyric-lit)"
        >
          {link.label}
          <ExternalLink className="size-3" />
        </motion.a>
      ))}
    </div>
  );
}

const menuItem =
  "flex w-full items-center gap-3 rounded-(--site-row-r) px-3 py-2.5 text-left text-sm font-medium text-white/90 transition-colors hover:bg-white/10 focus-visible:bg-white/10 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";

/** Phones: what doesn't fit next to the title, behind one button */
function MoreMenu({
  track,
  onMarkCorrect,
  isMarkingCorrect,
  onEdit,
}: {
  track: SanitizedTrack<TrackRecord>;
  onMarkCorrect?: () => void;
  isMarkingCorrect: boolean;
  onEdit?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const links = platformLinks(track);
  // Verified tracks are locked, so they can't be edited either
  const canMark = Boolean(onMarkCorrect) && !track.isVerified;
  const canEdit = Boolean(onEdit) && !track.isVerified;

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

  if (!canMark && !canEdit && links.length === 0) return null;

  return (
    <div ref={rootRef} className="relative">
      {/* Takes the tap that closes the menu, which would otherwise seek to the
          lyric line under it */}
      {open && <div className="fixed inset-0" onClick={() => setOpen(false)} />}
      <motion.button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        whileHover={hover}
        whileTap={press}
        transition={spring.bouncy}
        aria-label="More"
        aria-expanded={open}
        className={`${glassButton} size-10`}
      >
        {isMarkingCorrect ? (
          <CircleCheck className="size-4 animate-pulse" />
        ) : (
          <Ellipsis className="size-4" />
        )}
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
            transition={{ ...spring.pop, opacity: { duration: 0.15 } }}
            // Opens over the lyrics, never over the YouTube player
            className="absolute top-full right-0 mt-2 max-h-[calc(100svh-21.5rem)] w-56 origin-top-right overflow-y-auto rounded-(--site-card-r) phone-wide:max-h-none bg-popover/90 p-(--site-gutter) shadow-2xl shadow-black/50 ring-1 ring-white/15 backdrop-blur-2xl phone-wide:top-auto phone-wide:right-auto phone-wide:bottom-0 phone-wide:left-full phone-wide:mt-0 phone-wide:ml-3 phone-wide:origin-bottom-left"
          >
            {canMark && (
              <button
                type="button"
                disabled={isMarkingCorrect}
                onClick={() => {
                  setOpen(false);
                  onMarkCorrect?.();
                }}
                className={menuItem}
              >
                <CircleCheck className="size-4 text-white/60" />
                {isMarkingCorrect ? "Verifying…" : "Mark as correct"}
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                disabled={isMarkingCorrect}
                onClick={() => {
                  setOpen(false);
                  onEdit?.();
                }}
                className={menuItem}
              >
                <PencilLine className="size-4 text-white/60" />
                Edit lyrics
              </button>
            )}
            {(canMark || canEdit) && links.length > 0 && (
              <div className="mx-3 my-1 h-px bg-white/10" />
            )}
            {links.map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                onClick={() => setOpen(false)}
                className={menuItem}
              >
                <ExternalLink className="size-4 text-white/60" />
                {link.label}
              </a>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * The cover art. Plays the Apple Music animated cover when the track has one
 * (muted, looping, paused along with playback), otherwise the still image.
 */
function TrackCover({
  imageCover,
  posterCover,
  videoCover,
  playing,
  alt,
}: {
  /** The cover's original URL */
  imageCover?: string;
  /** An optimized copy of the cover, for the video's poster */
  posterCover?: string;
  videoCover?: string;
  playing: boolean;
  alt: string;
}) {
  const reduceMotion = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const showVideo = Boolean(videoCover) && !videoFailed && !reduceMotion;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!playing) {
      video.pause();
      return;
    }
    // Autoplay can be refused (e.g. battery saver); the poster stays visible
    const resume = () => {
      if (document.visibilityState === "visible") video.play().catch(() => {});
    };
    resume();
    // Browsers pause muted videos on hidden tabs; pick up again on return
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [playing, showVideo]);

  if (showVideo) {
    return (
      <video
        ref={videoRef}
        key={videoCover}
        src={videoCover}
        poster={posterCover}
        aria-label={alt}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        onError={() => setVideoFailed(true)}
        className="size-full object-cover"
      />
    );
  }

  if (imageCover) {
    return (
      // The cover box is at most 400px wide (260px below the lg breakpoint)
      // and is on screen as the page opens, so it's preloaded
      <CoverImage
        key={imageCover}
        src={imageCover}
        alt={alt}
        sizes="(min-width: 1024px) 400px, 260px"
        preload
        // Fades in once decoded instead of popping in line by line
        onLoad={(e) => (e.currentTarget.style.opacity = "1")}
        style={{ opacity: 0 }}
        className="object-cover transition-opacity duration-700 ease-out"
      />
    );
  }

  return (
    <div className="flex size-full items-center justify-center text-white/50">
      <Music2 className="size-1/3" />
    </div>
  );
}

function PlainLyrics({ text }: { text: string }) {
  return (
    <div className="lyrics-mask h-full overflow-y-auto px-2 py-[18%]">
      <p className="whitespace-pre-line text-2xl font-extrabold leading-snug tracking-tight text-(--lyric-lit) sm:text-3xl font-lyrics">
        {text}
      </p>
    </div>
  );
}

function NoLyrics() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-white/70">
      <motion.span
        initial={{ scale: 0.5, rotate: -20, opacity: 0 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ ...spring.pop, delay: 0.3 }}
        className="flex size-16 items-center justify-center rounded-full bg-white/10"
      >
        <Music2 className="size-8" strokeWidth={2.25} />
      </motion.span>
      <p className="text-base font-semibold">
        We couldn&apos;t find lyrics for this track.
      </p>
    </div>
  );
}

export function TrackView({
  track,
  rawLyrics,
  onBack,
  onMarkCorrect,
  isMarkingCorrect = false,
  onEdit,
  covered = false,
}: TrackViewProps) {
  const [playing, setPlaying] = useState(true);
  const [coverBox, setCoverBox] = useState<HTMLElement | null>(null);
  // A cover flying in from the page before (see lib/artwork-flight) lands in
  // the cover box, which then starts in place and keeps its image hidden until
  // the copy hands over
  const [flightOnArrival] = useState(() => isFlightIncoming(track.id));
  const coverConcealed = useFlightLanding(track.id, coverBox);
  // The YouTube player takes the cover's place while audio is on
  const [showVideo, setShowVideo] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Mounted from the first open on, so later closes still animate out
  const [sheetLoaded, setSheetLoaded] = useState(false);
  if (sheetOpen && !sheetLoaded) setSheetLoaded(true);
  const closeSheet = useCallback(() => setSheetOpen(false), []);
  // The tab picked in the switcher, and the one laid out: they differ while
  // the old view blurs away
  const [tab, setTab] = useState<TrackTab>("lyrics");
  const [view, setView] = useState<TrackTab>("lyrics");
  // Another song (the fullscreen player's previous/next keep this view
  // mounted) starts on its lyrics again
  const [tabTrackId, setTabTrackId] = useState(track.id);
  if (tabTrackId !== track.id) {
    setTabTrackId(track.id);
    setTab("lyrics");
    setView("lyrics");
  }
  const showTabs = hasArtwork(track.artwork);
  const artworkOpen = showTabs && view === "artwork";

  // Switching tabs, Apple style, paging the way the switcher reads: towards
  // Artwork (the right-hand tab) the old view slides out to the left as it
  // blurs and fades, the layout swaps, and the new one slides in from the
  // right into focus; back to Lyrics it all runs the other way. The pill
  // moves at once.
  const reduceMotion = useReducedMotion();
  const [swapScope, animateSwap] = useAnimate<HTMLDivElement>();
  const wantedTab = useRef<TrackTab>("lyrics");
  const leaving = useRef(false);
  const [swapCount, setSwapCount] = useState(0);
  // Keep up with the reset to lyrics on another song
  useEffect(() => {
    wantedTab.current = "lyrics";
  }, [track.id]);

  const switchTab = async (next: TrackTab) => {
    if (next === wantedTab.current) return;
    wantedTab.current = next;
    setTab(next);
    // A click during the fade-out: that fade lands on the latest pick
    if (leaving.current) return;
    leaving.current = true;
    try {
      await animateSwap(
        "[data-swap]",
        reduceMotion
          ? { opacity: 0 }
          : {
              opacity: 0,
              filter: "blur(14px)",
              x: -pageDirection(next) * SWAP_SLIDE_PX,
            },
        { duration: reduceMotion ? 0.12 : 0.2, ease: [0.4, 0, 1, 1] },
      );
    } finally {
      leaving.current = false;
    }
    setView(wantedTab.current);
    setSwapCount((count) => count + 1);
  };

  // Once the new layout is in place, before it paints
  useLayoutEffect(() => {
    if (swapCount === 0) return;
    const reveal = animateSwap(
      "[data-swap]",
      reduceMotion
        ? { opacity: [0, 1] }
        : {
            opacity: [0, 1],
            filter: ["blur(14px)", "blur(0px)"],
            // In from the side the old view left towards
            x: [pageDirection(view) * SWAP_SLIDE_PX, 0],
          },
      { duration: reduceMotion ? 0.2 : 0.5, ease: easeOutExpo },
    );
    // A leftover filter or transform would trap the fixed-position layers
    // inside (the phone menu's backdrop), so clear them once in focus. A
    // frame later, as Motion writes its final frame after the promise settles.
    let frame = 0;
    reveal.then(() => {
      frame = requestAnimationFrame(() => {
        swapScope.current
          ?.querySelectorAll<HTMLElement>("[data-swap]")
          .forEach((el) => {
            el.style.filter = "";
            el.style.transform = "";
          });
      });
    });
    return () => {
      reveal.stop();
      cancelAnimationFrame(frame);
    };
  }, [swapCount, view, animateSwap, reduceMotion, swapScope]);

  // How far down the window the artwork panel sits. Its scroll area reaches
  // up to the window's top edge, as it does down to the bottom one, so
  // content fades out at the top of the window. Measured from the tab row and
  // the grid, which never animate (the panel slides in), before the panel
  // paints and again on resize (phones space the rows differently).
  const tabRowRef = useRef<HTMLDivElement | null>(null);
  const [panelTop, setPanelTop] = useState(0);
  useLayoutEffect(() => {
    if (!artworkOpen) return;
    const measure = () => {
      const row = tabRowRef.current;
      const grid = swapScope.current;
      if (!row || !grid) return;
      const rowGap = parseFloat(getComputedStyle(grid).rowGap) || 0;
      setPanelTop(
        Math.round(
          row.getBoundingClientRect().bottom -
            grid.getBoundingClientRect().top +
            rowGap,
        ),
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [artworkOpen, swapScope]);

  const artwork = resolveTrackArtwork(track.artwork, 1000);
  const videoCover = artwork.videoCover;
  // The still cover goes through next/image, which picks its own size. The
  // video poster needs a plain URL: 400px is the cover's widest size.
  const posterCover = artwork.imageCover
    ? optimizedCoverUrl(artwork.imageCover, 400)
    : undefined;
  // The cover's palette, made readable on the page's dark background. Without
  // one the page keeps the site's white text and yellow buttons.
  const theme = trackTheme(track.artwork);
  const themeStyle = {
    "--lyric-lit": theme?.lit ?? "#ffffff",
    "--lyric-soft": theme?.soft ?? "rgb(255 255 255 / 0.68)",
    ...(theme && { "--track-lit": theme.lit, "--track-on-lit": "#111111" }),
  } as React.CSSProperties;
  const artistLine =
    uniqueArtists(track.artists).join(", ") || "Unknown Artist";
  const isSynced = Array.isArray(rawLyrics);
  // TTML strings have no player here; the sheet shows them as code
  const plainText =
    typeof rawLyrics === "string" && !rawLyrics.trim().startsWith("<")
      ? rawLyrics
      : null;

  return (
    <div
      style={themeStyle}
      className="dark relative h-svh overflow-hidden bg-background text-white"
    >

      {/* Fixed to one screen: details take what they need, lyrics fill the
          rest. The artwork tab has the whole width to itself. The tab switcher
          has a row of its own across both columns, so it stays in the middle
          of the page in either tab; with one column it sits under the details. */}
      <div
        ref={swapScope}
        className={
          artworkOpen
            ? "relative z-10 mx-auto grid h-full w-full max-w-6xl grid-rows-[auto_minmax(0,1fr)] gap-4 px-5 pt-24 pb-6 lg:pb-8 phone:gap-2 phone:pt-16 phone:pb-3"
            : showTabs
              ? "relative z-10 mx-auto grid h-full w-full max-w-6xl grid-rows-[auto_auto_minmax(0,1fr)] gap-x-6 gap-y-4 px-5 pt-24 pb-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-14 lg:pb-8 phone:gap-y-2 phone:pt-16 phone:pb-3 phone-wide:grid-cols-[280px_minmax(0,1fr)] phone-wide:grid-rows-[auto_minmax(0,1fr)]"
              : "relative z-10 mx-auto grid h-full w-full max-w-6xl grid-rows-[auto_minmax(0,1fr)] gap-6 px-5 pt-24 pb-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:grid-rows-1 lg:gap-14 lg:pb-8 phone:gap-2 phone:pt-16 phone:pb-3 phone-wide:grid-cols-[280px_minmax(0,1fr)] phone-wide:grid-rows-1 phone-wide:gap-6"
        }
      >
        {/* Above the artwork panel's scroll area, which reaches up behind it;
            only the switch itself takes the pointer, so the wheel scrolls the
            panel from either side of it */}
        {showTabs && (
          <div
            ref={tabRowRef}
            className="pointer-events-none relative z-20 order-2 flex justify-center lg:order-first lg:col-span-full phone-wide:order-first phone-wide:col-span-full"
          >
            <TrackTabs tab={tab} onChange={switchTab} />
          </div>
        )}

        {/* Left: artwork and details */}
        <motion.aside
          data-swap
          variants={stagger(0.06, 0.1)}
          initial="hidden"
          animate="show"
          // Phones: the cover centred, with the title and the buttons in a row
          // under it. It is the same with and without audio, so turning it on
          // doesn't move anything. Above the lyrics, which the menu opens over.
          // Hidden, not unmounted, in the artwork tab: the cover box anchors
          // the YouTube player
          className={
            artworkOpen
              ? "hidden"
              : "order-1 flex flex-col gap-5 lg:justify-center phone:relative phone:z-30 phone:grid phone:grid-cols-[minmax(0,1fr)_auto] phone:content-start phone:items-center phone:gap-x-3 phone:gap-y-4 phone-wide:content-center"
          }
        >
          {onBack && (
            <motion.button
              variants={rise}
              type="button"
              onClick={onBack}
              whileHover={hover}
              whileTap={press}
              title="Search another song"
              // Phones: in the free space left of the cover
              className={`${glassButton} w-fit px-3.5 py-1.5 text-xs phone:absolute phone:top-0 phone:left-0 phone:size-9 phone:p-0`}
            >
              <ArrowLeft className="size-3.5 phone:size-4" />
              <span className="phone:sr-only">Search another song</span>
            </motion.button>
          )}

          <div className="flex items-center gap-4 lg:flex-col lg:items-stretch lg:gap-6 phone:contents">
            {/* Apple Music-style: the cover recedes when playback pauses. The
                YouTube player doesn't, and needs at least 200px each way. */}
            <motion.div
              ref={setCoverBox}
              initial={flightOnArrival ? false : { opacity: 0, scale: 0.88, y: 16 }}
              animate={{
                opacity: 1,
                scale: playing || showVideo ? 1 : 0.9,
                y: 0,
              }}
              transition={{ ...spring.soft, opacity: { duration: 0.6 } }}
              className={`relative shrink-0 overflow-hidden rounded-(--site-card-r) bg-white/10 shadow-2xl shadow-black/40 ring-1 ring-white/10 lg:rounded-(--site-r) phone:col-span-2 phone:size-[clamp(200px,27svh,260px)] phone:justify-self-center phone:rounded-(--site-r) ${
                showVideo
                  ? "size-[200px] lg:size-[clamp(225px,calc(100svh-21rem),400px)]"
                  : "aspect-square w-24 sm:w-32 lg:w-full"
              }`}
            >
              <div
                className="relative size-full"
                style={{ visibility: coverConcealed ? "hidden" : "visible" }}
              >
                <TrackCover
                  imageCover={artwork.imageCover}
                  posterCover={posterCover}
                  videoCover={videoCover}
                  playing={playing && !showVideo && !artworkOpen}
                  alt={track.album || track.title}
                />
              </div>
            </motion.div>

            <motion.div variants={rise} className="flex min-w-0 flex-col gap-1">
              <h1
                // One size with and without audio, so turning it on moves nothing
                className="line-clamp-3 text-lg font-black leading-[1.05] tracking-tight text-balance wrap-anywhere text-(--lyric-lit) sm:text-2xl phone:line-clamp-2 phone:text-xl"
                title={track.title}
              >
                {track.title}
              </h1>
              <div className="flex min-w-0 items-center gap-1.5">
                {/* Here rather than after the title, which can be cut off */}
                {onMarkCorrect && track.isVerified && (
                  <BadgeCheck
                    role="img"
                    aria-label="Verified"
                    className="hidden size-4 shrink-0 text-allo-green phone:block"
                  />
                )}
                <p className="truncate text-base font-bold text-(--lyric-soft) sm:text-lg phone:text-sm">
                  {artistLine}
                </p>
              </div>
            </motion.div>
          </div>

          <motion.div variants={rise} className="phone:hidden">
            <PlatformLinks track={track} />
          </motion.div>

          <motion.div
            variants={rise}
            className="hidden items-center gap-2 phone:flex"
          >
            <motion.button
              type="button"
              onClick={() => setSheetOpen(true)}
              whileHover={hover}
              whileTap={press}
              transition={spring.bouncy}
              aria-label="Get lyrics"
              title="Get lyrics"
              className={`${primaryButton} size-10`}
            >
              <FileDown className="size-4" />
            </motion.button>
            <MoreMenu
              track={track}
              onMarkCorrect={onMarkCorrect}
              isMarkingCorrect={isMarkingCorrect}
              onEdit={onEdit}
            />
          </motion.div>

          <motion.div
            variants={rise}
            className="flex flex-wrap items-center gap-2 phone:hidden"
          >
            <motion.button
              type="button"
              onClick={() => setSheetOpen(true)}
              whileHover={hover}
              whileTap={press}
              transition={spring.bouncy}
              title="Get lyrics"
              className={`${primaryButton} h-10 px-5 text-sm`}
            >
              <FileDown className="size-4" />
              Get lyrics
            </motion.button>

            {onMarkCorrect &&
              (track.isVerified ? (
                <span
                  title="This track has been confirmed correct"
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-allo-green/15 px-4 text-sm font-bold text-allo-green ring-1 ring-allo-green/30 backdrop-blur-xl"
                >
                  <BadgeCheck className="size-4" />
                  Verified
                </span>
              ) : (
                <motion.button
                  type="button"
                  onClick={onMarkCorrect}
                  disabled={isMarkingCorrect}
                  whileHover={hover}
                  whileTap={press}
                  transition={spring.bouncy}
                  title="Confirm this track's metadata and lyrics are correct"
                  className={`${glassButton} h-10 px-4`}
                >
                  <CircleCheck
                    className={`size-4 ${isMarkingCorrect ? "animate-pulse" : ""}`}
                  />
                  {isMarkingCorrect ? "Verifying…" : "Mark as correct"}
                </motion.button>
              ))}

            {/* Verified tracks are locked, so they can't be edited either */}
            {onEdit && !track.isVerified && (
              <motion.button
                type="button"
                onClick={onEdit}
                disabled={isMarkingCorrect}
                whileHover={hover}
                whileTap={press}
                transition={spring.bouncy}
                aria-label="Edit lyrics"
                title="Edit or refetch lyrics, or fix platform IDs"
                className={`${glassButton} size-10`}
              >
                <PencilLine className="size-4" />
              </motion.button>
            )}
          </motion.div>
        </motion.aside>

        {/* Right: lyrics, or the artwork when that tab is picked */}
        <motion.section
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...spring.soft, delay: 0.2 }}
          aria-label={artworkOpen ? "Artwork" : "Lyrics"}
          className="order-3 flex h-full min-h-0 flex-col"
        >
          <div
            data-swap
            id="track-panel-lyrics"
            className="relative min-h-0 flex-1"
          >
            {/* Synced lyrics stay mounted (hidden) under the artwork, so the
                position is kept and the audio preview plays on */}
            {isSynced ? (
              <AmllPlayer
                track={track}
                rawLyrics={rawLyrics as SyncedLyricsPayload}
                renderLyrics={renderSyncedLyrics}
                onPlayingChange={setPlaying}
                videoAnchor={coverBox}
                onVideoChange={setShowVideo}
                // Paused as soon as Artwork is picked, before it is hidden
                videoCovered={
                  sheetOpen || covered || artworkOpen || tab === "artwork"
                }
                hidden={artworkOpen}
              />
            ) : artworkOpen ? null : plainText ? (
              <PlainLyrics text={plainText} />
            ) : rawLyrics ? (
              <div className="flex h-full flex-col items-center justify-center gap-4 text-center text-white/70">
                <p className="text-sm">
                  These lyrics are only available as a file.
                </p>
                <motion.button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  whileHover={hover}
                  whileTap={press}
                  transition={spring.bouncy}
                  className={`${primaryButton} h-10 px-5 text-sm`}
                >
                  <FileDown className="size-4" />
                  Open lyrics
                </motion.button>
              </div>
            ) : (
              <NoLyrics />
            )}

            {/* Fades in and out with the lyrics area around it. Its scroll
                area reaches past this column to both sides of the window,
                down to its bottom edge (the grid's pb) and up to its top edge
                (--panel-top, measured above), so it scrolls from anywhere,
                the scrollbar sits at the window's edge and content fades out
                at the top and bottom of the window; the panel lines its
                content back up with this column. */}
            {artworkOpen && (
              <div
                id="track-panel-artwork"
                role="tabpanel"
                aria-labelledby="track-tab-artwork"
                style={{ "--panel-top": `${panelTop}px` } as React.CSSProperties}
                className="absolute -top-(--panel-top) right-[calc(50%-50vw)] -bottom-6 left-[calc(50%-50vw)] z-10 lg:-bottom-8 phone:-bottom-3"
              >
                <ArtworkPanel track={track} />
              </div>
            )}
          </div>
        </motion.section>
      </div>

      {sheetLoaded && (
        <ExportSheet
          open={sheetOpen}
          onClose={closeSheet}
          track={track}
          rawLyrics={rawLyrics}
        />
      )}
    </div>
  );
}
