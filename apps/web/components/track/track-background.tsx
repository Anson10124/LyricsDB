"use client";

import dynamic from "next/dynamic";
import { motion } from "motion/react";

const BackgroundRender = dynamic(
  () =>
    import("@applemusic-like-lyrics/react").then((mod) => mod.BackgroundRender),
  { ssr: false },
);

/**
 * A static, tileable grey noise texture. The filters on the canvas squeeze the
 * gradient into few colour levels and the blur wipes out the renderer's own
 * dithering, so on its own the background shows bands. A faint layer of this
 * noise on top, after the filters, breaks the bands up. The -0.3 offset centres
 * the noise on a dark grey (about the background's level) so it doesn't lift
 * the brightness.
 */
const GRAIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><filter id="n" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="1 0 0 0 -0.3 1 0 0 0 -0.3 1 0 0 0 -0.3 0 0 0 0 1"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`;
const GRAIN_URL = `url("data:image/svg+xml,${encodeURIComponent(GRAIN_SVG)}")`;

interface TrackBackgroundProps {
  imageCover?: string;
  videoCover?: string;
  playing: boolean;
}

/**
 * Full-page flowing gradient sampled from the album art (one WebGL renderer for
 * the whole page). Falls back to a static amber wash when there's no artwork.
 */
export function TrackBackground({
  imageCover,
  videoCover,
  playing,
}: TrackBackgroundProps) {
  // The gradient is sampled from a single frame, so a video adds nothing but
  // a slower load. Use the still image and keep the video for the cover.
  const album = imageCover || videoCover;
  const albumIsVideo = !imageCover && Boolean(videoCover);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-0">
      <motion.div
        initial={{ opacity: 0, scale: 1.08 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1.6, ease: [0.16, 1, 0.3, 1] }}
        className="absolute inset-0"
      >
        {album && (
          <>
            <BackgroundRender
              album={album}
              albumIsVideo={albumIsVideo}
              playing={playing}
              fps={60}
              flowSpeed={1.5}
              renderScale={0.5}
              className="size-full *:saturate-55 *:brightness-75"
            />
            {/* A sibling, not a child: the `*:` filters above must not touch it */}
            <div
              className="absolute inset-0 opacity-[0.04]"
              style={{ backgroundImage: GRAIN_URL }}
            />
          </>
        )}
      </motion.div>
    </div>
  );
}
