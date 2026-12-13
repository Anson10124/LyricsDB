"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Check, Copy, ExternalLink, ImageOff } from "lucide-react";
import { toast } from "sonner";
import type { ArtworkMetadata, SanitizedTrack, TrackRecord } from "@repo/types";
import Image from "next/image";
import { artworkSizing, formatArtworkUrl } from "@/lib/artwork";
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

/** What each colour is for, as Apple describes them */
const ROLES: Record<ColourKey, string> = {
  bgColor: "Background - the cover's average colour",
  textColor1: "Primary text",
  textColor2: "Secondary text",
  textColor3: "Tertiary text",
  textColor4: "Quaternary text",
};

// Apple makes textColor3 and textColor4 by laying textColor1 and textColor2
// over bgColor at part opacity (80% so far)
const BLEND_SOURCE: Partial<Record<ColourKey, ColourKey>> = {
  textColor3: "textColor1",
  textColor4: "textColor2",
};

const CHANNELS = [0, 1, 2] as const;

/**
 * How opaque `top` is when laid over `bg` to give `result`, from 0 to 1, or
 * null if `result` isn't such a blend.
 */
function blendAlpha(result: string, top: string, bg: string): number | null {
  const [r, t, b] = [rgb(result), rgb(top), rgb(bg)];
  // Measured on the channel where top and bg differ most: the least rounding
  const widest = CHANNELS.reduce((best, c) =>
    Math.abs(t[c] - b[c]) > Math.abs(t[best] - b[best]) ? c : best,
  );
  const span = t[widest] - b[widest];
  if (Math.abs(span) < 24) return null;
  const alpha = (r[widest] - b[widest]) / span;
  if (alpha <= 0.05 || alpha >= 0.99) return null;
  const fits = CHANNELS.every(
    (c) => Math.abs(b[c] + (t[c] - b[c]) * alpha - r[c]) <= 2,
  );
  return fits ? alpha : null;
}

/** The WCAG level a contrast ratio reaches, worded for the badge */
function contrastLevel(ratio: number) {
  if (ratio >= 7) {
    return { label: "AAA", dot: "bg-allo-green", note: "Fine for any text" };
  }
  if (ratio >= 4.5) {
    return { label: "AA", dot: "bg-allo-green", note: "Fine for body text" };
  }
  if (ratio >= 3) {
    return {
      label: "Large",
      dot: "bg-allo-orange",
      note: "Fine for large or bold text only",
    };
  }
  return { label: "Low", dot: "bg-rose-400", note: "Too faint for text" };
}

/** "4:46" from milliseconds */
function formatDuration(ms: number) {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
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
              title="Square - Album"
              size={[videoSize(artwork.squareVideoUrl), "Apple Music"]
                .filter(Boolean)
                .join(" - ")}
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
              title="Tall - Now Playing"
              size={[videoSize(artwork.tallVideoUrl), "Apple Music"]
                .filter(Boolean)
                .join(" - ")}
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
                  ? "9:16 loop - Spotify"
                  : "9:16 image - Spotify"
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
  // The pixel size of a single stored image, read off it once it loads
  const [measured, setMeasured] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);

  const hasTemplate = Boolean(artwork.templateUrl);
  // Deezer, Spotify, NetEase, QQ Music and YouTube Music write the size into
  // the link itself; other sizes come from rewriting it
  const sizing = hasTemplate ? null : artworkSizing(artwork.url);
  const full = artwork.width && artwork.height ? artwork.width : null;
  const original = hasTemplate
    ? formatArtworkUrl(artwork, full ?? 3000)
    : (sizing?.largest ?? artwork.url);
  if (!original) return null;

  // Apple Music: any size; the others: the sizes their links offer
  const sizes: readonly number[] = hasTemplate
    ? SIZES
    : sizing
      ? (sizing.fixedSizes ?? SIZES.filter((s) => s <= sizing.maxSize))
      : [];

  // Stored with the artwork (Apple Music), known for the platform, or
  // measured from the single stored file
  const size =
    full && artwork.height
      ? { width: full, height: artwork.height }
      : sizing?.largestSize
        ? { width: sizing.largestSize, height: sizing.largestSize }
        : measured?.src === original
          ? measured
          : null;

  const hint = hasTemplate
    ? "Any size from one template URL"
    : sizing
      ? sizing.fixedSizes
        ? `The sizes ${sizing.source} offers`
        : `Any size from the ${sizing.source} link`
      : "Only one size is stored for this track";

  return (
    <section>
      <SectionTitle title="Cover image" hint={hint} />
      <div className={`${card} flex flex-col gap-4 p-4`}>
        {sizes.length > 0 && (
          <div className="flex flex-wrap items-end justify-center gap-4">
            {sizes.map((size) => {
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
                    className="rounded-(--site-thumb-r) bg-white/10 ring-1 ring-white/10 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-105"
                  />
                  {size}×{size}
                </a>
              );
            })}
          </div>
        )}
        {sizes.length === 0 && (
          // A link from elsewhere, in one size only: shown as it is, not
          // resized, so its own size can be read once it loads
          <a
            href={original}
            target="_blank"
            rel="noreferrer"
            className="group mx-auto"
          >
            <Image
              src={original}
              alt="Cover image, full size"
              width={128}
              height={128}
              unoptimized
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth && img.naturalHeight) {
                  setMeasured({
                    src: original,
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  });
                }
              }}
              className="size-32 rounded-(--site-thumb-r) bg-white/10 object-cover ring-1 ring-white/10 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-105"
            />
          </a>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
          <span className="text-xs text-white/55">
            Original
            {size ? ` - ${size.width}×${size.height}` : ""}
          </span>
          <OpenLink href={original} label="Open full size" />
        </div>
      </div>
    </section>
  );
}

/** The words the preview sets in the palette's colours */
type PreviewTrack = Pick<TrackRecord, "title" | "artists" | "album" | "durationMs">;

/**
 * The palette doing its job: a header painted in bgColor, set in the four
 * text colours from brightest to faintest. Hovering a colour below picks out
 * the line it colours and fades the rest.
 */
function PalettePreview({
  palette,
  cover,
  track,
  active,
}: {
  palette: Record<ColourKey, string>;
  cover?: string;
  track: PreviewTrack;
  active: ColourKey | null;
}) {
  const lines: { key: ColourKey; text: string; className: string }[] = [
    {
      key: "textColor1",
      text: track.title,
      className: "text-base font-semibold leading-snug",
    },
    {
      key: "textColor2",
      text: track.artists.join(", "),
      className: "text-sm font-medium",
    },
    { key: "textColor3", text: track.album || "Album", className: "text-xs" },
    {
      key: "textColor4",
      text: formatDuration(track.durationMs),
      className: "text-xs tabular-nums",
    },
  ];
  // Pointing at bgColor fades every line, leaving the background alone
  const faded = (key: ColourKey) => active !== null && active !== key;

  return (
    <div
      aria-hidden
      className="flex items-center gap-3 rounded-(--site-row-r) p-2 pr-4 ring-1 ring-inset ring-white/10"
      style={{ background: palette.bgColor }}
    >
      {cover && (
        <Image
          src={cover}
          alt=""
          width={80}
          height={80}
          unoptimized={!isOptimizableImage(cover)}
          className={cn(
            "size-20 shrink-0 rounded-(--site-thumb-r) shadow-lg shadow-black/25 transition-opacity duration-200",
            active !== null && "opacity-25",
          )}
        />
      )}
      <div className="flex min-w-0 flex-col">
        {lines.map((line) => (
          <span
            key={line.key}
            className={cn(
              "truncate transition-opacity duration-200",
              line.className,
              faded(line.key) && "opacity-25",
            )}
            style={{ color: palette[line.key] }}
          >
            {line.text}
          </span>
        ))}
      </div>
    </div>
  );
}

function ContrastBadge({ ratio }: { ratio: number }) {
  const level = contrastLevel(ratio);
  return (
    <span
      title={`${ratio.toFixed(2)}:1 against bgColor. ${level.note}.`}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/6 px-2 py-0.5 text-[11px] font-medium text-white/70 ring-1 ring-inset ring-white/10"
    >
      <span className={cn("size-1.5 rounded-full", level.dot)} />
      <span className="tabular-nums">{ratio.toFixed(2)}:1</span>
      <span className="text-white/45">{level.label}</span>
    </span>
  );
}

function PaletteSection({
  palette,
  fromTrack,
  cover,
  track,
}: {
  palette: Record<ColourKey, string>;
  fromTrack: boolean;
  cover?: string;
  track: PreviewTrack;
}) {
  const [copied, setCopied] = useState<ColourKey | null>(null);
  const [active, setActive] = useState<ColourKey | null>(null);

  if (!fromTrack) return null;

  const copy = async (key: ColourKey) => {
    try {
      await navigator.clipboard.writeText(palette[key]);
      setCopied(key);
      setTimeout(
        () => setCopied((current) => (current === key ? null : current)),
        1500,
      );
    } catch {
      toast.error("Couldn't copy to the clipboard.");
    }
  };

  return (
    // min-w-0: free to narrow below its content, so on a phone the long
    // lines truncate instead of widening the column the cover shares
    <section className="min-w-0">
      <SectionTitle title="Palette" hint="Click a colour to copy it" />
      <div className={`${card} flex flex-col gap-1 p-2`}>
        <PalettePreview
          palette={palette}
          cover={cover}
          track={track}
          active={active}
        />
        <ul className="flex flex-col" onMouseLeave={() => setActive(null)}>
          {COLOUR_KEYS.map((key) => {
            const hex = palette[key];
            const ratio =
              key === "bgColor" ? null : contrast(hex, palette.bgColor);
            const source = BLEND_SOURCE[key];
            const alpha = source
              ? blendAlpha(hex, palette[source], palette.bgColor)
              : null;
            const role =
              source && alpha !== null
                ? `${ROLES[key]} - ${source} at ${Math.round(alpha * 100)}%`
                : ROLES[key];
            return (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => copy(key)}
                  onMouseEnter={() => setActive(key)}
                  onFocus={() => setActive(key)}
                  onBlur={() => setActive(null)}
                  aria-label={`Copy ${key}, ${hex}`}
                  className="group flex w-full cursor-pointer items-center gap-3 rounded-(--site-row-r) p-2 text-left transition-colors hover:bg-white/6 focus-visible:bg-white/6 focus-visible:ring-1 focus-visible:ring-white/25 focus-visible:outline-none"
                >
                  <span
                    className="size-9 shrink-0 rounded-(--site-thumb-r) ring-1 ring-white/15 ring-inset"
                    style={{ background: hex }}
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-sm font-medium text-white/90">
                        {key}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs text-white/60">
                        {hex}
                        {copied === key ? (
                          <Check className="size-3.5 text-allo-green" />
                        ) : (
                          <Copy className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
                        )}
                      </span>
                    </span>
                    <span className="flex items-center justify-between gap-3">
                      <span className="truncate text-xs text-white/45">
                        {role}
                      </span>
                      {ratio !== null && <ContrastBadge ratio={ratio} />}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <span aria-live="polite" className="sr-only">
          {copied ? `Copied ${copied}, ${palette[copied]}` : ""}
        </span>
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
  return <ArtworkContent artwork={track.artwork} track={track} />;
}

function ArtworkContent({
  artwork,
  track,
}: {
  artwork: ArtworkMetadata;
  track: PreviewTrack;
}) {
  const { scrollerRef, contentRef, fits } = useFitsWithoutScroll();
  const { palette, fromTrack } = resolvePalette(artwork);

  return (
    // The scroll area spans the window, top to bottom (see the track view;
    // --panel-top is how far down it the panel sits). When everything fits
    // there is nothing to scroll and nothing fades; otherwise the bottom
    // fades like the lyrics, and the top fades from the window's top edge to
    // where the content starts, so it is clear at rest. --art: the size of
    // the track page's own cover (400px), smaller on screens too short to
    // show it whole.
    <div
      ref={scrollerRef}
      className={cn(
        "h-full overscroll-contain [--art:clamp(160px,calc(100svh-16rem),400px)] [--scroll-fade-top:var(--panel-top,0px)] [scrollbar-width:thin]",
        fits ? "overflow-y-hidden" : "scroll-fade-mask overflow-y-auto",
      )}
    >
      {/* The page's own column (max-w-6xl, centred, px-5) plus the panel's
          4px inset, starting where the panel sits. Placed by the window's
          width, so a scrollbar can't shift or narrow it; no right padding, so
          nothing reaches under the scrollbar. When it scrolls, room at the
          end so the last row scrolls clear of the fade. */}
      <div
        className={cn(
          "@container ml-[calc(50vw-min(50vw,36rem))] w-[calc(min(100vw,72rem)-1.5rem)] pt-[calc(var(--panel-top,0px)+0.5rem)] pl-6",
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
            <PaletteSection
              palette={palette}
              fromTrack={fromTrack}
              // Shown at 80px; twice that for sharp screens
              cover={formatArtworkUrl(artwork, 160)}
              track={track}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
