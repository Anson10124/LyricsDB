"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Check, Copy, ExternalLink, ImageOff } from "lucide-react";
import { toast } from "sonner";
import type { ArtworkMetadata, SanitizedTrack, TrackRecord } from "@repo/types";
import Image from "next/image";
import { formatArtworkUrl } from "@/lib/artwork";
import { isOptimizableImage } from "@/lib/image-hosts";
import { cn } from "@/lib/utils";
import { CoverImage } from "@/components/cover-image";

// ---------- colour helpers ----------

const COLOUR_KEYS = [
  "bgColor",
  "textColor1",
  "textColor2",
  "textColor3",
  "textColor4",
] as const;
type ColourKey = (typeof COLOUR_KEYS)[number];

// Used when a track has artwork but no palette (e.g. not from Apple Music)
const FALLBACK_COLOURS: Record<ColourKey, string> = {
  bgColor: "#18181d",
  textColor1: "#ffffff",
  textColor2: "#d0d0d5",
  textColor3: "#a0a0a8",
  textColor4: "#707078",
};

/** "#abcdef" from "abcdef" or "#abcdef"; null for anything else */
function normalizeHex(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : null;
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21 */
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

function withAlpha(hex: string, alpha: number) {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

function resolvePalette(artwork: ArtworkMetadata) {
  const fromTrack = COLOUR_KEYS.every((key) => normalizeHex(artwork[key]));
  const palette = Object.fromEntries(
    COLOUR_KEYS.map((key) => [
      key,
      normalizeHex(artwork[key]) ?? FALLBACK_COLOURS[key],
    ]),
  ) as Record<ColourKey, string>;
  return { palette, fromTrack };
}

// ---------- media ----------

// The Spotify Canvas, in either shape it can arrive in: the track API sends
// { url, type } (or null); the stored form adds checkedAt and may hold url null.
function canvasOf(artwork: ArtworkMetadata) {
  const canvas = artwork.canvas as
    { url?: string | null; type?: string } | null | undefined;
  if (!canvas?.url) return null;
  return { url: canvas.url, type: canvas.type === "image" ? "image" : "video" };
}

/** "2048×2732" from an Apple Music file name such as …_2048x2732-.mp4 */
function videoSize(url: string) {
  const match = url.match(/_(\d+)x(\d+)-?\.mp4(?:\?|$)/i);
  return match ? `${match[1]}×${match[2]}` : null;
}

/** A muted looping clip; the still frame for visitors who prefer less motion */
function LoopVideo({
  src,
  poster,
  label,
  className,
}: {
  src: string;
  poster?: string;
  label: string;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  const ref = useRef<HTMLVideoElement | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video || reduceMotion) return;
    // Only clips on screen play: phones can decode just a few videos at once
    let onScreen = false;
    const sync = () => {
      if (onScreen && document.visibilityState === "visible") {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = Boolean(entry?.isIntersecting);
      sync();
    });
    observer.observe(video);
    // Browsers pause muted videos on hidden tabs; pick up again on return
    document.addEventListener("visibilitychange", sync);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
    };
  }, [reduceMotion, failed]);

  if ((reduceMotion || failed) && poster) {
    // Fills the frame (positioned, at most --art = 400px wide) like the clip
    return <CoverImage src={poster} alt={label} sizes="400px" />;
  }

  return (
    <video
      ref={ref}
      key={src}
      src={src}
      poster={poster}
      aria-label={label}
      muted
      loop
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
      className={cn("object-cover", className)}
    />
  );
}

// ---------- building blocks ----------

const card =
  "rounded-(--site-card-r) bg-white/5 ring-1 ring-white/10 backdrop-blur-xl";

function SectionTitle({
  title,
  hint,
}: {
  title: string;
  hint?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-1">
      <h2 className="text-sm font-semibold tracking-tight text-white/90">
        {title}
      </h2>
      {hint && <p className="text-xs text-white/45">{hint}</p>}
    </div>
  );
}

function OpenLink({ href, label = "Open" }: { href: string; label?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-xs font-medium text-white/55 transition-colors hover:text-white"
    >
      {label}
      <ExternalLink className="size-3" />
    </a>
  );
}

// ---------- sections ----------

function MotionFrame({
  title,
  size,
  aspect,
  href,
  children,
}: {
  title: string;
  size: string;
  // Width / height
  aspect: number;
  href: string;
  children: React.ReactNode;
}) {
  return (
    // As tall as the cover (--art), so every piece of artwork is one size
    <figure
      className="m-0 flex shrink-0 flex-col gap-2"
      style={{ width: `calc(var(--art) * ${aspect})` }}
    >
      <div className="relative h-(--art) w-full overflow-hidden rounded-(--site-row-r) bg-black ring-1 ring-white/10">
        {children}
      </div>
      <figcaption className="flex items-start justify-between gap-2 px-0.5">
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold text-white/85">
            {title}
          </span>
          <span className="block truncate text-[11px] text-white/45">
            {size}
          </span>
        </span>
        <OpenLink href={href} />
      </figcaption>
    </figure>
  );
}

function MotionSection({ artwork }: { artwork: ArtworkMetadata }) {
  const canvas = canvasOf(artwork);
  const still = formatArtworkUrl(artwork, 1000);
  const hasAny = artwork.squareVideoUrl || artwork.tallVideoUrl || canvas;

  return (
    <section>
      <SectionTitle
        title="Motion artwork"
        hint={hasAny ? "Apple Music and Spotify loops" : undefined}
      />
      {!hasAny ? (
        <div
          className={`${card} flex items-center gap-3 px-4 py-5 text-sm text-white/55`}
        >
          <ImageOff className="size-4 shrink-0" />
          This track has no motion artwork or Spotify Canvas.
        </div>
      ) : (
        <div className="-mx-1 flex items-start gap-4 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]">
          {artwork.squareVideoUrl && (
            <MotionFrame
              title="Square · Album"
              size={[videoSize(artwork.squareVideoUrl), "Apple Music"]
                .filter(Boolean)
                .join(" · ")}
              aspect={1}
              href={artwork.squareVideoUrl}
            >
              <LoopVideo
                src={artwork.squareVideoUrl}
                poster={artwork.previewFrameUrl || still}
                label="Square motion artwork"
                className="absolute inset-0 size-full"
              />
            </MotionFrame>
          )}
          {artwork.tallVideoUrl && (
            <MotionFrame
              title="Tall · Now Playing"
              size={[videoSize(artwork.tallVideoUrl), "Apple Music"]
                .filter(Boolean)
                .join(" · ")}
              aspect={3 / 4}
              href={artwork.tallVideoUrl}
            >
              <LoopVideo
                src={artwork.tallVideoUrl}
                poster={still}
                label="Tall motion artwork"
                className="absolute inset-0 size-full"
              />
            </MotionFrame>
          )}
          {canvas && (
            <MotionFrame
              title="Spotify Canvas"
              size={
                canvas.type === "video"
                  ? "9:16 loop · Spotify"
                  : "9:16 image · Spotify"
              }
              aspect={9 / 16}
              href={canvas.url}
            >
              {canvas.type === "video" ? (
                <LoopVideo
                  src={canvas.url}
                  label="Spotify Canvas"
                  className="absolute inset-0 size-full"
                />
              ) : (
                // 9:16 frame, at most 400px × 9/16 = 225px wide
                <CoverImage
                  src={canvas.url}
                  alt="Spotify Canvas"
                  sizes="225px"
                />
              )}
            </MotionFrame>
          )}
        </div>
      )}
    </section>
  );
}

const SIZES = [100, 300, 600, 1000] as const;

function StillSection({ artwork }: { artwork: ArtworkMetadata }) {
  const hasTemplate = Boolean(artwork.templateUrl);
  const full = artwork.width && artwork.height ? artwork.width : null;
  const original = hasTemplate
    ? formatArtworkUrl(artwork, full ?? 3000)
    : artwork.url;
  if (!original) return null;

  return (
    <section>
      <SectionTitle
        title="Cover image"
        hint={
          hasTemplate
            ? "Any size from one template URL"
            : "Only one size is stored for this track"
        }
      />
      <div className={`${card} flex flex-col gap-4 p-4`}>
        {hasTemplate && (
          <div className="flex flex-wrap items-end justify-center gap-4">
            {SIZES.map((size) => {
              // Shown at a fixed small size; the label is the file's own size
              const shown = Math.round(24 + (size / 1000) * 72);
              const href = formatArtworkUrl(artwork, size)!;
              const thumb = formatArtworkUrl(
                artwork,
                Math.min(size, shown * 2),
              )!;
              return (
                <a
                  key={size}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="group flex flex-col items-center gap-1.5 text-[11px] text-white/50 transition-colors hover:text-white"
                >
                  <Image
                    src={thumb}
                    alt=""
                    width={shown}
                    height={shown}
                    unoptimized={!isOptimizableImage(thumb)}
                    className="rounded-md bg-white/10 ring-1 ring-white/10 transition-transform group-hover:scale-105"
                  />
                  {size}×{size}
                </a>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
          <span className="text-xs text-white/55">
            Original
            {full && artwork.height ? ` · ${full}×${artwork.height}` : ""}
          </span>
          <OpenLink href={original} label="Open full size" />
        </div>
      </div>
    </section>
  );
}

function PaletteSection({
  palette,
  fromTrack,
}: {
  palette: Record<ColourKey, string>;
  fromTrack: boolean;
}) {
  const [copied, setCopied] = useState<string | null>(null);

  if (!fromTrack) return null;

  const copy = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex);
      setCopied(hex);
      setTimeout(
        () => setCopied((current) => (current === hex ? null : current)),
        1500,
      );
    } catch {
      toast.error("Couldn't copy to the clipboard.");
    }
  };

  return (
    <section>
      <SectionTitle
        title="Palette"
        hint="Contrast against bgColor · click to copy"
      />
      <div className="grid grid-cols-2 gap-2 @lg:grid-cols-3">
        {COLOUR_KEYS.map((key) => {
          const hex = palette[key];
          const isBg = key === "bgColor";
          const ratio = isBg ? null : contrast(hex, palette.bgColor);
          const passes = ratio !== null && ratio >= 4.5;
          return (
            <button
              key={key}
              type="button"
              onClick={() => copy(hex)}
              title={`Copy ${hex}`}
              className="group flex flex-col items-start gap-1 rounded-(--site-row-r) p-3 text-left ring-1 ring-white/10 transition-transform hover:scale-[1.02] cursor-pointer"
              style={{ background: palette.bgColor }}
            >
              <span
                className="text-base font-bold leading-tight"
                style={{ color: isBg ? palette.textColor1 : hex }}
              >
                {key}
              </span>
              <span
                className="inline-flex items-center gap-1 font-mono text-[11px]"
                style={{ color: withAlpha(palette.textColor1, 0.7) }}
              >
                {hex}
                {copied === hex ? (
                  <Check className="size-3" />
                ) : (
                  <Copy className="size-3 opacity-0 transition-opacity group-hover:opacity-100" />
                )}
              </span>
              <span
                className={cn(
                  "mt-1 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                  // Solid, so they read on light and dark palettes alike
                  isBg
                    ? "bg-neutral-900/80 text-white"
                    : passes
                      ? "bg-emerald-600 text-white"
                      : "bg-rose-600 text-white",
                )}
              >
                {isBg
                  ? "Background"
                  : `${ratio!.toFixed(2)}:1 ${passes ? "AA" : "low"}`}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// ---------- panel ----------

/** Has the track any artwork worth a tab of its own? */
export function hasArtwork(artwork?: ArtworkMetadata | null) {
  return Boolean(
    artwork &&
    (artwork.templateUrl ||
      artwork.url ||
      artwork.squareVideoUrl ||
      artwork.tallVideoUrl ||
      canvasOf(artwork)),
  );
}

/**
 * Whether the content fits in its scroll area as it is, with nothing to
 * scroll. Measured before the first paint and again whenever either one
 * changes size. The content's width follows the window, not the scroll area,
 * so a scrollbar coming or going can't change the answer.
 */
function useFitsWithoutScroll() {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const measure = () => {
      // Where the content ends, counted from the top of the scroll area
      const end =
        content.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop +
        content.offsetHeight;
      // A pixel of slack for rounding
      setFits(end <= scroller.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  return { scrollerRef, contentRef, fits };
}

/**
 * Everything stored about a track's artwork: the palette applied the way
 * Apple Music uses it, the motion loops, the still at several sizes, and the
 * colours themselves.
 */
export function ArtworkPanel({
  track,
}: {
  track: SanitizedTrack<TrackRecord>;
}) {
  if (!track.artwork) return null;
  return <ArtworkContent artwork={track.artwork} />;
}

function ArtworkContent({ artwork }: { artwork: ArtworkMetadata }) {
  const { scrollerRef, contentRef, fits } = useFitsWithoutScroll();
  const { palette, fromTrack } = resolvePalette(artwork);

  return (
    // The scroll area spans the window (see the track view). When everything
    // fits there is nothing to scroll and nothing fades; otherwise the bottom
    // fades like the lyrics. --art: the size of the track page's own cover
    // (400px), smaller on screens too short to show it whole.
    <div
      ref={scrollerRef}
      className={cn(
        "h-full overscroll-contain [--art:clamp(160px,calc(100svh-16rem),400px)] [scrollbar-width:thin]",
        fits ? "overflow-y-hidden" : "scroll-fade-mask overflow-y-auto",
      )}
    >
      {/* The page's own column (max-w-6xl, centred, px-5) plus the panel's
          4px inset. Placed by the window's width, so a scrollbar can't shift
          or narrow it; no right padding, so nothing reaches under the
          scrollbar. When it scrolls, room at the end so the last row scrolls
          clear of the fade. */}
      <div
        className={cn(
          "@container ml-[calc(50vw-min(50vw,36rem))] w-[calc(min(100vw,72rem)-1.5rem)] pt-2 pl-6",
          !fits && "pb-[18svh]",
        )}
      >
        {/* No motion of its own: the track view slides, blurs and fades it
            in. Its bottom padding keeps it off the window's edge when it
            fits, and counts in the measurement. */}
        <div ref={contentRef} className="flex flex-col gap-6 pb-3">
          {!fromTrack && (
            <p className="px-1 text-xs text-white/45">
              No palette is stored for this artwork, so default colours are
              shown.
            </p>
          )}
          <MotionSection artwork={artwork} />
          <div className="grid items-start gap-6 @4xl:grid-cols-2">
            <StillSection artwork={artwork} />
            <PaletteSection palette={palette} fromTrack={fromTrack} />
          </div>
        </div>
      </div>
    </div>
  );
}
