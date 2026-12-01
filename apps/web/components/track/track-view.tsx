"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  BadgeCheck,
  CircleCheck,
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
import { optimizedCoverUrl } from "@/components/cover-image";
import { uniqueArtists } from "@/lib/utils";
import { press, rise, spring, stagger } from "@/lib/motion";
import { AmllPlayer } from "@/components/amll-player";
import { TrackBackground } from "@/components/track/track-background";
import { ExportSheet } from "@/components/track/export-sheet";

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
  "inline-flex items-center justify-center gap-2 rounded-full bg-white/10 text-sm font-medium text-white/85 ring-1 ring-white/15 backdrop-blur-xl transition-colors hover:bg-white/20 hover:text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-50";

function PlatformLinks({ track }: { track: SanitizedTrack<TrackRecord> }) {
  const links = [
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

  if (links.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {links.map((link) => (
        <motion.a
          key={link.label}
          href={link.href}
          target="_blank"
          rel="noreferrer"
          whileTap={press}
          transition={spring.snappy}
          className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white/75 transition-colors hover:bg-white/20 hover:text-white"
        >
          {link.label}
          <ExternalLink className="size-3" />
        </motion.a>
      ))}
    </div>
  );
}

/**
 * The cover art. Plays the Apple Music animated cover when the track has one
 * (muted, looping, paused along with playback), otherwise the still image.
 */
function TrackCover({
  imageCover,
  videoCover,
  playing,
  alt,
}: {
  imageCover?: string;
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
        poster={imageCover}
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
      // eslint-disable-next-line @next/next/no-img-element
      <img
        key={imageCover}
        src={imageCover}
        alt={alt}
        // Fades in once decoded instead of popping in line by line
        onLoad={(e) => (e.currentTarget.style.opacity = "1")}
        style={{ opacity: 0 }}
        className="size-full object-cover transition-opacity duration-700 ease-out"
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
      <p className="whitespace-pre-line text-2xl font-semibold leading-snug text-white/85 sm:text-3xl font-[family-name:var(--font-inter)]">
        {text}
      </p>
    </div>
  );
}

function NoLyrics() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-white/60">
      <Music2 className="size-10" />
      <p className="text-sm font-medium">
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
  // The YouTube player takes the cover's place while audio is on
  const [showVideo, setShowVideo] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const closeSheet = useCallback(() => setSheetOpen(false), []);

  // Next to the video on phones, where only their icons fit
  const actionLabel = showVideo ? "max-sm:sr-only" : undefined;
  const actionSize = showVideo ? "max-sm:size-8 max-sm:p-0" : "";

  const artwork = resolveTrackArtwork(track.artwork, 1000);
  const videoCover = artwork.videoCover;
  // The cover and the video poster share one URL (400px is the cover's
  // widest size). The background only samples colours for a blurred
  // gradient, so it gets a much smaller copy.
  const imageCover = artwork.imageCover
    ? optimizedCoverUrl(artwork.imageCover, 400)
    : undefined;
  const backgroundCover = artwork.imageCover
    ? optimizedCoverUrl(artwork.imageCover, 128)
    : undefined;
  const artistLine =
    uniqueArtists(track.artists).join(", ") || "Unknown Artist";
  const isSynced = Array.isArray(rawLyrics);
  // TTML strings have no player here; the sheet shows them as code
  const plainText =
    typeof rawLyrics === "string" && !rawLyrics.trim().startsWith("<")
      ? rawLyrics
      : null;

  return (
    <div className="dark relative h-svh overflow-hidden text-white">
      <TrackBackground
        imageCover={backgroundCover}
        videoCover={videoCover}
        playing={playing}
      />

      {/* Fixed to one screen: details take what they need, lyrics fill the rest */}
      <div
        className={`relative z-10 mx-auto grid h-full w-full max-w-6xl grid-rows-[auto_minmax(0,1fr)] gap-6 px-5 pt-24 pb-6 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:grid-rows-1 lg:gap-14 lg:pb-8 ${
          showVideo ? "max-sm:gap-4 max-sm:pt-20 max-sm:pb-3" : ""
        }`}
      >
        {/* Left: artwork and details */}
        <motion.aside
          variants={stagger(0.06, 0.1)}
          initial="hidden"
          animate="show"
          // On phones the title and the buttons go beside the video, or below
          // it where the screen is too narrow (under 360px)
          className={`flex flex-col gap-5 lg:justify-center ${
            showVideo
              ? `max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-3 min-[22.5rem]:max-sm:grid-cols-[auto_minmax(0,1fr)] min-[22.5rem]:max-sm:items-start ${
                  onBack
                    ? "min-[22.5rem]:max-sm:grid-rows-[auto_auto_1fr]"
                    : "min-[22.5rem]:max-sm:grid-rows-[auto_1fr]"
                }`
              : ""
          }`}
        >
          {onBack && (
            <motion.button
              variants={rise}
              type="button"
              onClick={onBack}
              whileTap={press}
              className={`${glassButton} w-fit px-3.5 py-1.5 text-xs ${
                showVideo ? "max-sm:col-span-2" : ""
              }`}
            >
              <ArrowLeft className="size-3.5" />
              Search another song
            </motion.button>
          )}

          <div
            className={`flex items-center gap-4 lg:flex-col lg:items-stretch lg:gap-6 ${
              showVideo ? "max-sm:contents" : ""
            }`}
          >
            {/* Apple Music-style: the cover recedes when playback pauses. The
                YouTube player doesn't, and needs at least 200px each way. */}
            <motion.div
              ref={setCoverBox}
              initial={{ opacity: 0, scale: 0.88, y: 16 }}
              animate={{
                opacity: 1,
                scale: playing || showVideo ? 1 : 0.9,
                y: 0,
              }}
              transition={{ ...spring.soft, opacity: { duration: 0.6 } }}
              className={`relative shrink-0 overflow-hidden rounded-xl bg-white/10 shadow-2xl shadow-black/40 ring-1 ring-white/10 lg:rounded-2xl ${
                showVideo
                  ? "size-[200px] max-sm:col-span-2 max-sm:h-[200px] max-sm:w-full min-[22.5rem]:max-sm:col-span-1 min-[22.5rem]:max-sm:row-span-2 min-[22.5rem]:max-sm:w-[200px] min-[23.4375rem]:max-sm:size-52 lg:size-[clamp(225px,calc(100svh-21rem),400px)]"
                  : "aspect-square w-24 sm:w-32 lg:w-full"
              }`}
            >
              <TrackCover
                imageCover={imageCover}
                videoCover={videoCover}
                playing={playing && !showVideo}
                alt={track.album || track.title}
              />
            </motion.div>

            <motion.div variants={rise} className="flex min-w-0 flex-col gap-1">
              <h1
                className={`font-bold leading-tight tracking-tight text-balance sm:text-3xl ${
                  showVideo
                    ? "line-clamp-2 text-lg wrap-anywhere min-[22.5rem]:max-sm:line-clamp-4"
                    : "line-clamp-2 text-2xl"
                }`}
                title={track.title}
              >
                {track.title}
              </h1>
              <p
                className={`font-medium text-white/75 sm:text-lg ${
                  showVideo
                    ? "line-clamp-2 text-sm sm:line-clamp-1"
                    : "truncate text-base"
                }`}
              >
                {artistLine}
              </p>
            </motion.div>
          </div>

          {/* Makes room for the lyrics under the video on phones */}
          <motion.div
            variants={rise}
            className={showVideo ? "max-sm:hidden" : undefined}
          >
            <PlatformLinks track={track} />
          </motion.div>

          <motion.div
            variants={rise}
            className={`flex flex-wrap items-center gap-2 ${
              showVideo ? "max-sm:gap-1" : ""
            }`}
          >
            <motion.button
              type="button"
              onClick={() => setSheetOpen(true)}
              whileHover={{ scale: 1.03 }}
              whileTap={press}
              transition={spring.snappy}
              title="Get lyrics"
              className={`inline-flex items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black shadow-lg shadow-black/20 transition-colors hover:bg-white/90 cursor-pointer ${actionSize}`}
            >
              <FileDown className="size-4" />
              <span className={actionLabel}>Get lyrics</span>
            </motion.button>

            {onMarkCorrect &&
              (track.isVerified ? (
                <span
                  title="This track has been confirmed correct"
                  className={`inline-flex items-center justify-center gap-1.5 rounded-full bg-emerald-400/15 px-3 py-2 text-sm font-medium text-emerald-300 ring-1 ring-emerald-300/25 backdrop-blur-xl ${actionSize}`}
                >
                  <BadgeCheck className="size-4" />
                  <span className={actionLabel}>Verified</span>
                </span>
              ) : (
                <motion.button
                  type="button"
                  onClick={onMarkCorrect}
                  disabled={isMarkingCorrect}
                  whileTap={press}
                  transition={spring.snappy}
                  title="Confirm this track's metadata and lyrics are correct"
                  className={`${glassButton} px-3.5 py-2 ${actionSize}`}
                >
                  <CircleCheck
                    className={`size-4 ${isMarkingCorrect ? "animate-pulse" : ""}`}
                  />
                  <span className={actionLabel}>
                    {isMarkingCorrect ? "Verifying…" : "Mark as correct"}
                  </span>
                </motion.button>
              ))}

            {/* Verified tracks are locked, so they can't be edited either */}
            {onEdit && !track.isVerified && (
              <motion.button
                type="button"
                onClick={onEdit}
                disabled={isMarkingCorrect}
                whileTap={press}
                transition={spring.snappy}
                aria-label="Edit lyrics"
                title="Edit or refetch lyrics, or fix platform IDs"
                className={`${glassButton} size-9 ${actionSize}`}
              >
                <PencilLine className="size-4" />
              </motion.button>
            )}
          </motion.div>
        </motion.aside>

        {/* Right: lyrics */}
        <motion.section
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...spring.soft, delay: 0.2 }}
          aria-label="Lyrics"
          className="relative h-full min-h-0"
        >
          {isSynced ? (
            <AmllPlayer
              track={track}
              rawLyrics={rawLyrics as SyncedLyricsPayload}
              onPlayingChange={setPlaying}
              videoAnchor={coverBox}
              onVideoChange={setShowVideo}
              videoCovered={sheetOpen || covered}
            />
          ) : plainText ? (
            <PlainLyrics text={plainText} />
          ) : rawLyrics ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 text-center text-white/70">
              <p className="text-sm">
                These lyrics are only available as a file.
              </p>
              <motion.button
                type="button"
                onClick={() => setSheetOpen(true)}
                whileTap={press}
                className={`${glassButton} px-4 py-2`}
              >
                <FileDown className="size-4" />
                Open lyrics
              </motion.button>
            </div>
          ) : (
            <NoLyrics />
          )}
        </motion.section>
      </div>

      <ExportSheet
        open={sheetOpen}
        onClose={closeSheet}
        track={track}
        rawLyrics={rawLyrics}
      />
    </div>
  );
}
