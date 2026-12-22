"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "motion/react";
import {
  HeadphoneOff,
  Headphones,
  Languages,
  LoaderCircle,
  Maximize,
  Pause,
  PictureInPicture2,
  Play,
} from "lucide-react";
import { toast } from "sonner";
import type {
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
// Subpaths, not the package roots: the root of embed-protocol brings zod (its
// message schemas) and the lyrics converter brings the TTML/XML tooling, which
// the player doesn't need
import { isDrift, positionAt } from "@repo/embed-protocol/clock";
import { convertCompactToAmllLines } from "@repo/lyrics/amll-lines";
import {
  fetchTrackNeighbors,
  fetchTrackPreview,
  PreviewRateLimitError,
  type TrackNeighbors,
  type TrackPreview,
} from "@/lib/api-client";
import { prefetchTrackData } from "@/lib/track-data";
import { spring } from "@/lib/motion";
import { useDocumentPip } from "@/lib/use-document-pip";
import { uniqueArtists } from "@/lib/utils";
import {
  YouTubePlayer,
  type YouTubePlayerHandle,
} from "@/components/youtube-player";
import { PillButton } from "@/components/pill-button";
import { LyricLayerMenu } from "@/components/lyric-layer-picker";
import {
  copyMenuStateFrom,
  LyricCopyMenu,
  type LyricCopyMenuState,
} from "@/components/lyric-copy-menu";
import {
  fetchLyricsWithLayers,
  fetchTrackLayers,
  hostChoice,
  initialChoice,
  layerOptions,
  readLayerPreference,
  saveLayerPreference,
  type LayerKind,
  type LayerPreference,
  type LayerSummary,
} from "@/lib/lyric-layers";
import "@applemusic-like-lyrics/core/style.css";

const LyricPlayer = dynamic(
  () => import("@applemusic-like-lyrics/react").then((mod) => mod.LyricPlayer),
  { ssr: false },
);

type LyricLineMouseEvent = Parameters<
  NonNullable<React.ComponentProps<typeof LyricPlayer>["onLyricLineClick"]>
>[0];

const AmllFullscreenPlayer = dynamic(
  () =>
    import("@/components/amll-fullscreen-player").then(
      (mod) => mod.AmllFullscreenPlayer,
    ),
  { ssr: false },
);

// The playback position changes every 50 ms. It lives outside React state so
// that only what shows it (the lyrics, the time and the seek bar) re-renders on
// each tick, rather than the whole player.
interface PlaybackClock {
  subscribe: (listener: () => void) => () => void;
  get: () => number;
}

function useClockTime(clock: PlaybackClock): number {
  return useSyncExternalStore(clock.subscribe, clock.get, clock.get);
}

function ClockedLyricPlayer({
  clock,
  ...props
}: { clock: PlaybackClock } & Omit<
  React.ComponentProps<typeof LyricPlayer>,
  "currentTime"
>) {
  const currentTime = useClockTime(clock);
  return <LyricPlayer {...props} currentTime={currentTime} />;
}

function ClockedFullscreenPlayer({
  clock,
  ...props
}: { clock: PlaybackClock } & Omit<
  React.ComponentProps<typeof AmllFullscreenPlayer>,
  "currentTime"
>) {
  const currentTime = useClockTime(clock);
  return <AmllFullscreenPlayer {...props} currentTime={currentTime} />;
}

interface AmllPlayerProps {
  track: SanitizedTrack<TrackRecord>;
  rawLyrics: SyncedLyricsPayload;
  // Lets the page react to playback (artwork scale, background flow)
  onPlayingChange?: (playing: boolean) => void;
  // Follow a clock kept elsewhere, such as music heard through the mic: each
  // new value moves the lyrics to positionMs as measured at atPerfMs
  // (performance.now() time) and plays or pauses them
  syncTo?: PlayerSyncPoint;
  // The audio button (default on). Plays the song on YouTube when the track has
  // a YouTube ID and there is a videoAnchor, otherwise a short NetEase clip.
  allowPreview?: boolean;
  // The cover art, which the YouTube player replaces while audio is on
  videoAnchor?: Element | null;
  onVideoChange?: (shown: boolean) => void;
  // Pauses the YouTube player because something covers it, which YouTube
  // doesn't allow while it plays
  videoCovered?: boolean;
  // Previous/next song in fullscreen move to neighbouring track pages (default on)
  allowTrackNavigation?: boolean;
  // Replaces play/pause and the seek bar, for pages where the position only
  // comes from syncTo. There is then no fullscreen, and clicking a lyric line
  // doesn't seek.
  controls?: React.ReactNode;
  // Follow syncTo without play/pause and the seek bar even when there are no
  // replacement controls (default: on when `controls` is given)
  followOnly?: boolean;
  // In follow-only mode a click on a lyric line asks for this position instead
  // of seeking, so whoever keeps the clock can move there
  onSeekRequest?: (positionMs: number) => void;
  // Set from outside, such as the embed's host page: the player follows these
  // and hides its own choice for each one given. On, it shows the first of
  // the languages there is, else the browser's, else the stored text.
  showTranslation?: boolean;
  showRomaji?: boolean;
  translationLangs?: readonly string[];
  pronunciationLangs?: readonly string[];
  // Hides the whole player, YouTube video included, but keeps it mounted and
  // laid out (AMLL measures its lines), so the position isn't lost
  hidden?: boolean;
  // The button that floats the lyrics in a small always-on-top window, where
  // the browser supports it (default on)
  allowPip?: boolean;
}

export interface PlayerSyncPoint {
  positionMs: number;
  atPerfMs: number;
  playing?: boolean;
}

// A bigger step than this in the YouTube player's position is a seek
const VIDEO_JUMP_MS = 1000;

// Volume ramps at the edges of the preview clip so it doesn't cut in or out
const CLIP_FADE_IN_MS = 600;
const CLIP_FADE_OUT_MS = 2500;
// The clip stops just short of its end so the last decoded frame isn't heard
const CLIP_END_GUARD_MS = 100;

function clipVolume(position: number, clip: TrackPreview) {
  const out = (clip.endMs - CLIP_END_GUARD_MS - position) / CLIP_FADE_OUT_MS;
  // A clip from the very start of the song needs no fade in
  const into =
    clip.startMs > 0 ? (position - clip.startMs) / CLIP_FADE_IN_MS : 1;
  const gain = Math.min(1, Math.max(0, Math.min(out, into)));
  // Squared so the fade sounds even rather than dropping off at the end
  return gain * gain;
}

// In fullscreen the YouTube player goes on AMLL's cover, or into the strip kept
// free for it where that cover is too small
function findFullscreenVideoAnchor(root: HTMLElement | null) {
  if (!root) return null;
  return (
    root.querySelector("[data-video-strip]") ??
    root.querySelector('[class*="_coverInner"]')?.parentElement ??
    null
  );
}

function formatTime(ms: number) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

// The elapsed time and seek bar, the only controls that follow the clock
function SeekControls({
  clock,
  durationMs,
  clip,
  onSeek,
}: {
  clock: PlaybackClock;
  durationMs: number;
  clip: TrackPreview | null;
  onSeek: (position: number) => void;
}) {
  const currentTime = useClockTime(clock);
  const progressPercent = Math.min(100, (currentTime / durationMs) * 100);
  return (
    <div className="flex items-center gap-2 px-2 text-[11px] font-medium tabular-nums text-white/70 max-sm:min-w-0 max-sm:flex-1">
      <span className="w-8 text-right">{formatTime(currentTime)}</span>
      {/* Drawn bar underneath, transparent native input on top for a tall hit area */}
      <div className="group relative flex h-6 items-center max-sm:min-w-0 max-sm:flex-1 sm:w-44">
        <div className="relative h-1 w-full overflow-hidden rounded-full bg-white/20 transition-[height] group-hover:h-1.5">
          {/* The stretch of the song the audio preview covers */}
          {clip && (
            <div
              className="absolute inset-y-0 rounded-full bg-white/40"
              style={{
                left: `${Math.min(100, (clip.startMs / durationMs) * 100)}%`,
                width: `${Math.max(0, (Math.min(clip.endMs, durationMs) - clip.startMs) / durationMs) * 100}%`,
              }}
            />
          )}
          {/* Yellow on the site, the cover's colour on the track page; the
              embeddable player keeps its white */}
          <div
            className="relative h-full rounded-full bg-(--track-lit,var(--primary)) in-[.embed-legacy]:bg-white/90"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
        <div
          className="pointer-events-none absolute size-3 rounded-full bg-white shadow transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-150 group-has-[:focus-visible]:ring-2 group-has-[:focus-visible]:ring-white/50"
          style={{ left: `calc(${progressPercent}% - ${progressPercent * 0.12}px)` }}
        />
        <input
          type="range"
          min={0}
          max={durationMs}
          step={100}
          value={Math.min(currentTime, durationMs)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Seek"
          aria-valuetext={`${formatTime(currentTime)} of ${formatTime(durationMs)}`}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
        />
      </div>
      <span className="w-8">{formatTime(durationMs)}</span>
    </div>
  );
}

// The floating glass bar at the bottom of the lyrics
export function PlayerBar({
  wide = false,
  children,
}: {
  // Spans the lyrics on phones
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      data-player-bar
      initial={{ opacity: 0, y: 24, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...spring.bouncy, delay: 0.35 }}
      className={`absolute bottom-3 left-1/2 z-20 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-white/10 p-1 shadow-lg shadow-black/20 ring-1 ring-white/15 backdrop-blur-2xl ${
        wide ? "max-sm:w-full" : ""
      }`}
    >
      {children}
    </motion.div>
  );
}

export function AmllPlayer({
  track,
  rawLyrics,
  onPlayingChange,
  syncTo,
  allowPreview = true,
  videoAnchor = null,
  onVideoChange,
  videoCovered = false,
  allowTrackNavigation = true,
  controls,
  followOnly: followOnlyProp,
  onSeekRequest,
  showTranslation: showTranslationProp,
  showRomaji: showRomajiProp,
  translationLangs,
  pronunciationLangs,
  hidden = false,
  allowPip = true,
}: AmllPlayerProps) {
  const followOnly = followOnlyProp ?? Boolean(controls);
  const pip = useDocumentPip();
  const [isPlaying, setIsPlaying] = useState(true);
  // See PlaybackClock
  const currentTimeRef = useRef(0);
  const clockListenersRef = useRef(new Set<() => void>());
  const setCurrentTime = useCallback((time: number) => {
    if (currentTimeRef.current === time) return;
    currentTimeRef.current = time;
    for (const listener of clockListenersRef.current) listener();
  }, []);
  const clock = useMemo<PlaybackClock>(
    () => ({
      subscribe: (listener) => {
        clockListenersRef.current.add(listener);
        return () => clockListenersRef.current.delete(listener);
      },
      get: () => currentTimeRef.current,
    }),
    [],
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const fullscreenRef = useRef<HTMLDivElement | null>(null);
  const [isClient, setIsClient] = useState(false);

  const durationMs = track.durationMs || 180000;
  const storedLines = useMemo(
    () => convertCompactToAmllLines(rawLyrics),
    [rawLyrics],
  );
  const hasTranslation = useMemo(
    () => storedLines.some((line) => line.translatedLyric),
    [storedLines],
  );
  const hasRomaji = useMemo(
    () => storedLines.some((line) => line.romanLyric),
    [storedLines],
  );

  // Translations and pronunciations to choose from. A kind set from outside
  // (the embed's host page) follows it and isn't in the menu.
  const hostSet: Record<LayerKind, boolean> = {
    translation: showTranslationProp !== undefined,
    pronunciation: showRomajiProp !== undefined,
  };
  const [layerList, setLayerList] = useState<{
    trackId: string;
    layers: LayerSummary[] | null;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetchTrackLayers(track.id).then((layers) => {
      if (!cancelled) setLayerList({ trackId: track.id, layers });
    });
    return () => {
      cancelled = true;
    };
  }, [track.id]);
  const trackLayers = layerList?.trackId === track.id ? layerList.layers : null;
  const options = useMemo(() => {
    // Until the list comes (or when it can't), the stored text is the one option
    const stored = (kind: LayerKind, has: boolean): LayerSummary[] =>
      has
        ? [{ id: null, kind, lang: "", source: "legacy", authorship: "unknown", coverage: null, preferred: true }]
        : [];
    const of = (kind: LayerKind, has: boolean) => {
      const listed = layerOptions(trackLayers, kind);
      return listed.length > 0 ? listed : stored(kind, has);
    };
    return {
      translation: of("translation", hasTranslation),
      pronunciation: of("pronunciation", hasRomaji),
    };
  }, [trackLayers, hasTranslation, hasRomaji]);

  // The choice remembered from earlier songs, read once mounted (there's no
  // storage during server rendering)
  const [preferences, setPreferences] = useState<Record<LayerKind, LayerPreference | null>>({
    translation: null,
    pronunciation: null,
  });
  const [browserLanguages, setBrowserLanguages] = useState<readonly string[]>([]);
  useEffect(() => {
    setPreferences({
      translation: readLayerPreference("translation"),
      pronunciation: readLayerPreference("pronunciation"),
    });
    setBrowserLanguages(navigator.languages ?? []);
  }, []);
  // What the visitor picked on this song; other songs start from preferences
  const [picked, setPicked] = useState<{
    trackId: string;
    choices: Partial<Record<LayerKind, LayerSummary | null>>;
  }>({ trackId: track.id, choices: {} });
  const hostLangs: Record<LayerKind, readonly string[]> = {
    translation: translationLangs ?? [],
    pronunciation: pronunciationLangs ?? [],
  };
  const hostOn: Record<LayerKind, boolean | undefined> = {
    translation: showTranslationProp,
    pronunciation: showRomajiProp,
  };
  const choiceOf = (kind: LayerKind): LayerSummary | null => {
    if (hostSet[kind]) {
      return hostOn[kind] ? hostChoice(options[kind], kind, hostLangs[kind], browserLanguages) : null;
    }
    const own = picked.trackId === track.id ? picked.choices : {};
    if (kind in own) return own[kind] ?? null;
    return initialChoice(options[kind], preferences[kind], browserLanguages);
  };
  const translationChoice = choiceOf("translation");
  const pronunciationChoice = choiceOf("pronunciation");
  // What the menu's "On" turns on: the remembered language, else the browser's,
  // else the stored text, else the first
  const onChoiceOf = (kind: LayerKind): LayerSummary | null =>
    initialChoice(options[kind], { on: true, langs: preferences[kind]?.langs ?? [] }, browserLanguages) ??
    options[kind][0] ??
    null;
  const choose = useCallback(
    (kind: LayerKind, choice: LayerSummary | null) => {
      setPicked((prev) => ({
        trackId: track.id,
        choices: { ...(prev.trackId === track.id ? prev.choices : {}), [kind]: choice },
      }));
      // The stored-text stand-in has no language to remember
      if (choice === null || choice.lang) {
        saveLayerPreference(kind, choice);
        setPreferences((prev) => ({ ...prev, [kind]: readLayerPreference(kind) }));
      }
    },
    [track.id],
  );

  const showTranslation = translationChoice !== null;
  const showRomaji = pronunciationChoice !== null;

  // Chosen layers come in the lyrics' own slots, filled in by the API so they
  // match the stored lines. Until they arrive, the stored lyrics show.
  const layerIds = [
    showTranslation ? translationChoice?.id : null,
    showRomaji ? pronunciationChoice?.id : null,
  ].filter((id): id is string => Boolean(id));
  const layerKey = layerIds.length > 0 ? `${track.id}:${layerIds.join(",")}` : null;
  const [layeredLyrics, setLayeredLyrics] = useState<{
    key: string;
    lyrics: SyncedLyricsPayload | null;
  } | null>(null);
  useEffect(() => {
    if (!layerKey) return;
    let cancelled = false;
    const [trackId, ids] = [layerKey.slice(0, layerKey.indexOf(":")), layerKey.slice(layerKey.indexOf(":") + 1)];
    void fetchLyricsWithLayers(trackId, ids.split(",")).then((lyrics) => {
      if (!cancelled) setLayeredLyrics({ key: layerKey, lyrics });
    });
    return () => {
      cancelled = true;
    };
  }, [layerKey]);
  const shownLyrics =
    layerKey && layeredLyrics?.key === layerKey && layeredLyrics.lyrics
      ? layeredLyrics.lyrics
      : null;
  const sourceLines = useMemo(
    () => (shownLyrics ? convertCompactToAmllLines(shownLyrics) : storedLines),
    [shownLyrics, storedLines],
  );
  // The core LyricPlayer has no switch for these, so blank them out instead
  const lyricLines = useMemo(
    () =>
      sourceLines.map((line) => ({
        ...line,
        translatedLyric: showTranslation ? line.translatedLyric : "",
        romanLyric: showRomaji ? line.romanLyric : "",
      })),
    [sourceLines, showTranslation, showRomaji],
  );

  const playbackStartTimeRef = useRef<number | null>(null);
  const playbackStartOffsetRef = useRef<number>(0);

  // Switching songs keeps this component mounted, so restart playback for the
  // new track. Done during render so the new lyrics never get the old position.
  const [playbackTrackId, setPlaybackTrackId] = useState(track.id);
  if (playbackTrackId !== track.id) {
    setPlaybackTrackId(track.id);
    // Not setCurrentTime: listeners can't be told during render. Everything
    // showing the time re-renders with this component anyway.
    currentTimeRef.current = 0;
    setIsPlaying(true);
  }
  // Re-anchor the timer before its next tick so it counts from 0 again
  useLayoutEffect(() => {
    playbackStartTimeRef.current = performance.now();
    playbackStartOffsetRef.current = 0;
  }, [track.id]);

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  // Audio: nothing is downloaded until the visitor turns it on. It then stays
  // on across track switches until turned off again.
  const [audioOn, setAudioOn] = useState(false);
  const youtubeId = (allowPreview && videoAnchor && track.youtubeId) || null;
  const canPreviewNetease = allowPreview && Boolean(track.neteaseId);
  const canPreview = Boolean(youtubeId) || canPreviewNetease;
  // The last video that couldn't be played here, so NetEase takes over
  const [failedVideoId, setFailedVideoId] = useState<string | null>(null);
  const videoFailed = youtubeId !== null && youtubeId === failedVideoId;
  const videoId = audioOn && !videoFailed ? youtubeId : null;
  const showVideo = videoId !== null;
  const useNetease = audioOn && !showVideo && canPreviewNetease;
  const youtubeRef = useRef<YouTubePlayerHandle | null>(null);
  // While the video is ready it is the clock, and the timer below rests
  const [videoReady, setVideoReady] = useState(false);
  const videoIsClock = showVideo && videoReady;
  // Downloaded clip, tagged with its track so a switch drops the old one
  const [preview, setPreview] = useState<
    (TrackPreview & { trackId: string }) | null
  >(null);
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const [previewStatus, setPreviewStatus] = useState<{
    trackId: string;
    state: "loading" | "none" | "failed";
  } | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const clip = useNetease && preview?.trackId === track.id ? preview : null;
  const clipRef = useRef(clip);
  clipRef.current = clip;
  const previewState = !audioOn
    ? "off"
    : showVideo
      ? videoReady
        ? "ready"
        : "loading"
      : !useNetease
        ? "failed"
        : clip
          ? "ready"
          : previewStatus?.trackId === track.id
            ? previewStatus.state
            : "loading";
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Set when the visitor presses the button, so only that load reports back
  const announcePreviewRef = useRef(false);

  useEffect(() => {
    if (!useNetease || previewRef.current?.trackId === track.id) {
      return;
    }
    const trackId = track.id;
    const controller = new AbortController();
    setPreviewStatus({ trackId, state: "loading" });
    fetchTrackPreview(trackId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) {
          if (result) URL.revokeObjectURL(result.url);
          return;
        }
        if (result) {
          // The notice is shown once the clip starts playing
          setPreview({ ...result, trackId });
          setPreviewStatus(null);
          return;
        }
        setPreviewStatus({ trackId, state: "none" });
        if (announcePreviewRef.current) {
          toast("No audio preview for this song");
        }
        announcePreviewRef.current = false;
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setPreviewStatus({ trackId, state: "failed" });
        if (error instanceof PreviewRateLimitError) {
          // Shown even for automatic loads, since it explains the silence. One
          // id so quick track switches don't stack copies of it.
          const wait = error.retryAfterSec;
          toast.error("Audio preview limit reached", {
            id: "preview-rate-limit",
            description: `Previews are limited to 2 a minute. ${
              wait ? `Try again in ${wait}s.` : "Try again shortly."
            }`,
          });
        } else if (announcePreviewRef.current) {
          toast.error("Couldn't load the audio preview");
        }
        announcePreviewRef.current = false;
      });
    return () => controller.abort();
  }, [useNetease, track.id, previewAttempt]);

  // Free the downloaded clip once it is replaced or the player goes away
  const previewUrl = preview?.url;
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Starts, moves or stops the clip so it matches the lyrics position, fading
  // it at its edges. The clip only covers part of the song; outside it the
  // lyrics run on silently.
  const syncAudio = useCallback((position: number, playing: boolean) => {
    const audio = audioRef.current;
    const current = clipRef.current;
    if (!audio || !current) return;

    const inClip =
      position >= current.startMs &&
      position < current.endMs - CLIP_END_GUARD_MS;
    if (!playing || !inClip) {
      if (!audio.paused) audio.pause();
      return;
    }

    audio.volume = clipVolume(position, current);
    const target = (position - current.startMs) / 1000;
    if (Math.abs(audio.currentTime - target) > 0.25) {
      audio.currentTime = target;
    }
    if (audio.paused) {
      audio.play().catch((error: unknown) => {
        // Sound can't start before the visitor interacts with the page:
        // pause so their next press of Play starts everything together
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          setIsPlaying(false);
        }
      });
    }
  }, []);

  const handleAudioError = useCallback(() => {
    setPreview(null);
    setPreviewStatus({ trackId: track.id, state: "failed" });
  }, [track.id]);

  useEffect(() => {
    setIsClient(true);
  }, []);

  // Fullscreen has its own background, so the page one can rest meanwhile
  useEffect(() => {
    onPlayingChange?.(isPlaying && !isFullscreen);
  }, [isPlaying, isFullscreen, onPlayingChange]);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, [isFullscreen]);

  // Main playback timer loop based on high-resolution performance.now()
  useEffect(() => {
    if (videoIsClock) return;
    if (!isPlaying) {
      playbackStartTimeRef.current = null;
      syncAudio(currentTimeRef.current, false);
      return;
    }

    playbackStartTimeRef.current = performance.now();
    playbackStartOffsetRef.current = currentTimeRef.current;

    const intervalId = setInterval(() => {
      if (playbackStartTimeRef.current === null) return;
      const audio = audioRef.current;
      const current = clipRef.current;
      let nextTime: number;
      if (audio && current && !audio.paused) {
        // While the clip plays it is the clock, so the lyrics match what is
        // heard even when the audio buffers
        nextTime = current.startMs + audio.currentTime * 1000;
        playbackStartTimeRef.current = performance.now();
        playbackStartOffsetRef.current = nextTime;
      } else {
        const elapsed = performance.now() - playbackStartTimeRef.current;
        nextTime = playbackStartOffsetRef.current + elapsed;
      }
      syncAudio(nextTime, true);

      if (nextTime >= durationMs) {
        setCurrentTime(durationMs);
        setIsPlaying(false);
      } else {
        setCurrentTime(nextTime);
      }
    }, 50);

    return () => {
      clearInterval(intervalId);
    };
  }, [isPlaying, durationMs, syncAudio, videoIsClock, setCurrentTime]);

  // Flag a jump for one frame so AMLL drops any manual scroll and re-centres
  // on the new line instead of animating through everything in between.
  // Counted instead of flagged: a flag set while its reset was still pending
  // (dragging the seek bar) stayed true, as true -> true changes nothing and
  // schedules no reset, so every tick then counted as a jump and cancelled any
  // manual scroll. Each seek changes the count, so the reset always follows.
  const [seekCount, setSeekCount] = useState(0);
  const [settledSeekCount, setSettledSeekCount] = useState(0);
  const isSeeking = seekCount !== settledSeekCount;
  const markSeek = useCallback(() => setSeekCount((count) => count + 1), []);
  useEffect(() => {
    if (seekCount === settledSeekCount) return;
    const frame = requestAnimationFrame(() => setSettledSeekCount(seekCount));
    return () => cancelAnimationFrame(frame);
  }, [seekCount, settledSeekCount]);

  const handleSeek = useCallback(
    (position: number) => {
      playbackStartTimeRef.current = performance.now();
      playbackStartOffsetRef.current = position;
      markSeek();
      setCurrentTime(position);
      syncAudio(position, isPlayingRef.current);
      youtubeRef.current?.seek(position);
    },
    [syncAudio, setCurrentTime, markSeek],
  );

  // The lyrics follow the YouTube player, which the visitor can also pause and
  // seek with its own controls. They wait while it loads.
  useEffect(() => {
    if (!videoIsClock) return;
    const intervalId = setInterval(() => {
      const position = youtubeRef.current?.getPosition() ?? null;
      if (position === null) return;
      const next = Math.min(durationMs, position);
      if (Math.abs(next - currentTimeRef.current) > VIDEO_JUMP_MS) {
        markSeek();
      }
      setCurrentTime(next);
    }, 50);
    return () => clearInterval(intervalId);
  }, [videoIsClock, durationMs, setCurrentTime, markSeek]);

  useEffect(() => {
    if (!videoIsClock) return;
    if (isPlaying) youtubeRef.current?.play();
    else youtubeRef.current?.pause();
  }, [isPlaying, videoIsClock]);

  useEffect(() => {
    if (showVideo && videoCovered) setIsPlaying(false);
  }, [showVideo, videoCovered]);

  useEffect(() => {
    onVideoChange?.(showVideo);
    return () => onVideoChange?.(false);
  }, [showVideo, onVideoChange]);

  // A player that goes away (audio off, next song has no video) starts over
  useEffect(() => {
    if (!showVideo) setVideoReady(false);
  }, [showVideo]);

  const handleVideoEnd = useCallback(() => {
    setCurrentTime(durationMs);
    setIsPlaying(false);
  }, [durationMs, setCurrentTime]);

  const handleVideoFail = useCallback(() => {
    setFailedVideoId(videoId);
    if (!canPreviewNetease) toast.error("YouTube can't play this song here");
  }, [videoId, canPreviewNetease]);

  // Runs after the track-switch reset above, so a new song starts at the synced
  // position rather than at 0. A sync point that only corrects drift in the
  // timer nudges it quietly, so frequent updates don't make the lyrics jump.
  const syncedTrackIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!syncTo) return;
    const now = performance.now();
    const playing = syncTo.playing ?? true;
    const reported = {
      positionMs: Math.min(
        durationMs,
        positionAt(
          { positionMs: syncTo.positionMs, atMs: syncTo.atPerfMs, playing },
          now,
        ),
      ),
      playing,
    };
    // The first sync point for a song always lands as a seek
    const sameTrack = syncedTrackIdRef.current === track.id;
    syncedTrackIdRef.current = track.id;
    const timerStart = playbackStartTimeRef.current;
    const local = {
      positionMs:
        isPlayingRef.current && timerStart !== null
          ? playbackStartOffsetRef.current + now - timerStart
          : currentTimeRef.current,
      playing: isPlayingRef.current,
    };
    if (sameTrack && !videoIsClock && isDrift(local, reported)) {
      if (playing) {
        playbackStartTimeRef.current = now;
        playbackStartOffsetRef.current = reported.positionMs;
      } else {
        setCurrentTime(reported.positionMs);
      }
      return;
    }
    handleSeek(reported.positionMs);
    setIsPlaying(playing);
  }, [syncTo, track.id, durationMs, handleSeek, videoIsClock, setCurrentTime]);

  // A freshly turned-on clip plays from its start unless the lyrics are
  // already inside it
  const startedClipRef = useRef<string | null>(null);
  useEffect(() => {
    if (!clip || startedClipRef.current === clip.url) return;
    startedClipRef.current = clip.url;
    const position = currentTimeRef.current;
    if (
      position < clip.startMs ||
      position >= clip.endMs - CLIP_FADE_OUT_MS
    ) {
      handleSeek(clip.startMs);
    }
    setIsPlaying(true);

    // Tell the visitor what they're hearing when they turn audio on
    if (announcePreviewRef.current) {
      announcePreviewRef.current = false;
      const seconds = Math.round((clip.endMs - clip.startMs) / 1000);
      toast(`This is only a ${seconds}-second preview`, {
        description:
          "Audio is powered by NetEase Cloud Music (163). The lyrics keep going silently after the preview ends.",
      });
    }
  }, [clip, handleSeek]);

  const handlePreviewButton = useCallback(() => {
    if (previewState === "failed") {
      announcePreviewRef.current = true;
      setFailedVideoId(null);
      setPreviewStatus(null);
      setPreviewAttempt((n) => n + 1);
      return;
    }
    if (audioOn) {
      setAudioOn(false);
      startedClipRef.current = null;
    } else {
      announcePreviewRef.current = true;
      setAudioOn(true);
      // A clip starts playback itself once it has loaded
      if (youtubeId && !videoFailed) setIsPlaying(true);
    }
  }, [audioOn, previewState, youtubeId, videoFailed]);

  const seekToLine = useCallback(
    (lineIndex: number) => {
      const targetLine = lyricLines[lineIndex];
      if (targetLine?.startTime === undefined) return;
      if (followOnly) {
        onSeekRequest?.(targetLine.startTime);
        return;
      }
      handleSeek(targetLine.startTime);
      setIsPlaying(true);
    },
    [lyricLines, handleSeek, followOnly, onSeekRequest],
  );
  const handleLineClick = useCallback(
    (event: LyricLineMouseEvent) => seekToLine(event.lineIndex),
    [seekToLine],
  );

  // Right-clicking a line opens the copy menu. It copies from sourceLines, not
  // lyricLines, so a translation that's switched off can still be copied.
  const [copyMenu, setCopyMenu] = useState<LyricCopyMenuState | null>(null);
  const handleLineContextMenu = useCallback(
    (event: LyricLineMouseEvent) => setCopyMenu(copyMenuStateFrom(event, sourceLines)),
    [sourceLines],
  );
  const closeCopyMenu = useCallback(() => setCopyMenu(null), []);
  // A new song, or another translation, leaves an open menu out of date
  const openCopyMenu = copyMenu?.lines === sourceLines ? copyMenu : null;

  const handleOpenFullscreen = useCallback(() => {
    setIsFullscreen(true);
    try {
      if (
        !document.fullscreenElement &&
        document.documentElement.requestFullscreen
      ) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } catch {
      // Fallback to overlay fullscreen
    }
  }, []);

  const handleCloseFullscreen = useCallback(() => {
    setIsFullscreen(false);
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {
      // Fallback
    }
  }, []);

  // The synced-lyrics tracks added just before and after this one
  const [neighbors, setNeighbors] = useState<TrackNeighbors | null>(null);
  // pushState instead of a router navigation: Next keeps the page mounted and
  // the track page follows the URL, so the fullscreen player just receives the
  // new song and animates to it. Back/forward still work through the URL.
  // At the oldest track there is nothing before it, so prev restarts instead.
  const moveTo = useCallback(
    (direction: "prev" | "next", around: TrackNeighbors) => {
      const target = around[direction];
      if (target) {
        // Further presses wait for the new track's neighbours
        setNeighbors(null);
        window.history.pushState(
          null,
          "",
          `/track/${encodeURIComponent(target)}`,
        );
      } else if (direction === "prev") {
        handleSeek(0);
      }
    },
    [handleSeek],
  );

  // A press that lands before this track's neighbours are known is replayed
  // once they arrive, so quick repeated presses aren't dropped
  const pendingMoveRef = useRef<"prev" | "next" | null>(null);

  useEffect(() => {
    if (!allowTrackNavigation) return;
    let active = true;
    setNeighbors(null);
    fetchTrackNeighbors(track.id)
      .then((result) => {
        if (!active) return;
        setNeighbors(result);
        const pending = pendingMoveRef.current;
        pendingMoveRef.current = null;
        if (pending) moveTo(pending, result);
      })
      .catch(() => {
        pendingMoveRef.current = null;
      });
    return () => {
      active = false;
    };
  }, [track.id, moveTo, allowTrackNavigation]);

  // Loaded ahead while fullscreen is open so a switch is instant
  useEffect(() => {
    if (!isFullscreen || !neighbors) return;
    if (neighbors.prev) prefetchTrackData(neighbors.prev);
    if (neighbors.next) prefetchTrackData(neighbors.next);
  }, [isFullscreen, neighbors]);

  const handlePrevSong = useCallback(() => {
    if (!allowTrackNavigation) return;
    if (neighbors) moveTo("prev", neighbors);
    else pendingMoveRef.current = "prev";
  }, [neighbors, moveTo, allowTrackNavigation]);

  const handleNextSong = useCallback(() => {
    if (!allowTrackNavigation) return;
    if (neighbors) moveTo("next", neighbors);
    else pendingMoveRef.current = "next";
  }, [neighbors, moveTo, allowTrackNavigation]);

  const handleTogglePlay = useCallback(() => {
    // Pressing play after the track ended starts it over
    if (!isPlaying && currentTimeRef.current >= durationMs) {
      handleSeek(0);
    }
    setIsPlaying((prev) => !prev);
  }, [isPlaying, durationMs, handleSeek]);

  const pipButton = allowPip && pip.supported;
  const togglePip = pip.toggle;
  const handleTogglePip = useCallback(
    () => void togglePip({ width: 380, height: 540 }),
    [togglePip],
  );
  const pipTitle = track.title;
  const pipArtist = uniqueArtists(track.artists).join(", ");
  const pipWindow = pip.pipWindow;
  useEffect(() => {
    if (pipWindow) {
      pipWindow.document.title = pipArtist
        ? `${pipTitle} · ${pipArtist}`
        : pipTitle;
    }
  }, [pipWindow, pipTitle, pipArtist]);

  // AMLL places every line from sizes a ResizeObserver reports. The page's
  // observer can't be relied on to watch elements in another window (it is
  // driven by this window's rendering), which left lines misplaced, so the
  // lyrics in the floating window get the observer of that window. Core is
  // loaded on demand, as the React wrapper does.
  const [pipPlayerClass, setPipPlayerClass] = useState<
    NonNullable<React.ComponentProps<typeof LyricPlayer>["lyricPlayer"]> | null
  >(null);
  useEffect(() => {
    if (!pipWindow) {
      setPipPlayerClass(null);
      return;
    }
    let cancelled = false;
    void import("@applemusic-like-lyrics/core").then(
      ({ LyricPlayer: CorePlayer }) => {
        if (cancelled) return;
        // A function that returns an object stands in for a class under `new`
        function PipLyricPlayer() {
          const scope = globalThis as { ResizeObserver: typeof ResizeObserver };
          const own = scope.ResizeObserver;
          scope.ResizeObserver = (pipWindow as Window & typeof globalThis)
            .ResizeObserver;
          try {
            return new CorePlayer();
          } finally {
            scope.ResizeObserver = own;
          }
        }
        setPipPlayerClass(
          () => PipLyricPlayer as unknown as NonNullable<typeof pipPlayerClass>,
        );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [pipWindow]);

  // The song's colour (--track-lit, set by the track page on an ancestor)
  // doesn't reach the other document, so it is read here and handed over. A
  // song without one leaves it unset, and the buttons keep the site's yellow.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [pipTheme, setPipTheme] = useState({ lit: "", onLit: "" });
  // After every render while the window is open: the page changes the colour
  // in the same render as the song, so this sees the new one. It only sets
  // state when the colour differs, so it can't loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pipWindow || !rootRef.current) return;
    const style = getComputedStyle(rootRef.current);
    const lit = style.getPropertyValue("--track-lit").trim();
    const onLit = style.getPropertyValue("--track-on-lit").trim();
    setPipTheme((current) =>
      current.lit === lit && current.onLit === onLit ? current : { lit, onLit },
    );
  });

  // A follow-only player with nothing to toggle shows no bar at all
  // What the menu offers: the kinds not set from outside
  const menuOptions = {
    translation: hostSet.translation ? [] : options.translation,
    pronunciation: hostSet.pronunciation ? [] : options.pronunciation,
  };
  const layerButton = menuOptions.translation.length > 0 || menuOptions.pronunciation.length > 0;
  const showBar =
    !followOnly ||
    Boolean(controls) ||
    layerButton ||
    pipButton ||
    canPreview;

  if (!isClient) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <div className="size-8 animate-spin rounded-full border-2 border-white/20 border-t-white/80" />
      </div>
    );
  }

  return (
    <>
      {/* Hidden: AMLL's background-vocal lines set `visibility: visible` and
          `pointer-events: auto` themselves, which would show through and take
          clicks, so opacity (which children can't undo) and inert back up
          `invisible` */}
      <div
        ref={rootRef}
        inert={hidden}
        className={`relative h-full w-full select-none overflow-hidden text-white font-lyrics ${
          hidden ? "invisible opacity-0" : ""
        }`}
      >
        {/* AMLL handles wheel/touch scrolling itself and springs back to the active line after a few seconds */}
        <div className="lyrics-mask lyrics-interactive relative z-10 h-full w-full overflow-hidden">
          <ClockedLyricPlayer
            clock={clock}
            lyricLines={lyricLines}
            isSeeking={isSeeking}
            playing={isPlaying}
            // Doesn't animate while nobody can see it: behind the artwork, or
            // behind the fullscreen player, which has lyrics of its own
            disabled={hidden || isFullscreen}
            alignAnchor="center"
            alignPosition={0.4}
            enableSpring={true}
            enableBlur={false}
            enableScale={true}
            wordFadeWidth={0.8}
            onLyricLineClick={handleLineClick}
            onLyricLineContextMenu={handleLineContextMenu}
            className="h-full w-full"
          />
        </div>

        {showBar && (
        <PlayerBar wide={!followOnly}>
          {followOnly ? controls : controls ?? (
            <>
              <PillButton
                label={isPlaying ? "Pause" : "Play"}
                onClick={handleTogglePlay}
                prominent
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={isPlaying ? "pause" : "play"}
                    initial={{ opacity: 0, scale: 0.5, rotate: -30 }}
                    animate={{ opacity: 1, scale: 1, rotate: 0 }}
                    exit={{ opacity: 0, scale: 0.5, rotate: 30 }}
                    transition={spring.snappy}
                    className="flex"
                  >
                    {isPlaying ? (
                      <Pause className="size-4 fill-current" />
                    ) : (
                      <Play className="size-4 translate-x-px fill-current" />
                    )}
                  </motion.span>
                </AnimatePresence>
              </PillButton>
              <SeekControls
                clock={clock}
                durationMs={durationMs}
                clip={clip}
                onSeek={handleSeek}
              />
            </>
          )}
          {layerButton && (
            <LyricLayerMenu
              translation={{
                options: menuOptions.translation,
                choice: translationChoice,
                onChoice: onChoiceOf("translation"),
              }}
              pronunciation={{
                options: menuOptions.pronunciation,
                choice: pronunciationChoice,
                onChoice: onChoiceOf("pronunciation"),
              }}
              onChoose={choose}
            >
              <Languages className="size-4" />
            </LyricLayerMenu>
          )}
          {canPreview && (
            <PillButton
              label={
                {
                  off: "Play audio",
                  loading: "Loading audio",
                  ready: "Turn off audio",
                  none: "No audio for this song",
                  failed: "Audio failed, press to retry",
                }[previewState]
              }
              onClick={handlePreviewButton}
              active={previewState === "ready" || previewState === "loading"}
            >
              {previewState === "loading" ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : previewState === "none" || previewState === "failed" ? (
                <HeadphoneOff className="size-4" />
              ) : (
                <Headphones className="size-4" />
              )}
            </PillButton>
          )}
          {pipButton && (
            <div className="max-sm:hidden">
              <PillButton
                label={pipWindow ? "Close floating lyrics" : "Float lyrics"}
                onClick={handleTogglePip}
                active={Boolean(pipWindow)}
              >
                <PictureInPicture2 className="size-4" />
              </PillButton>
            </div>
          )}
          {!followOnly && (
            <div className="max-sm:hidden">
              <PillButton label="Fullscreen" onClick={handleOpenFullscreen}>
                <Maximize className="size-4" />
              </PillButton>
            </div>
          )}
        </PlayerBar>
        )}
      </div>

      {clip && (
        <audio
          key={clip.url}
          ref={audioRef}
          src={clip.url}
          preload="auto"
          onError={handleAudioError}
          className="hidden"
        />
      )}

      {videoId && (
        <YouTubePlayer
          ref={youtubeRef}
          videoId={videoId}
          title={track.title}
          getAnchor={() =>
            isFullscreen
              ? findFullscreenVideoAnchor(fullscreenRef.current)
              : videoAnchor
          }
          elevated={isFullscreen}
          hidden={hidden && !isFullscreen}
          getStart={() => ({
            // A song that already ended starts over
            positionMs:
              currentTimeRef.current >= durationMs ? 0 : currentTimeRef.current,
            playing: isPlayingRef.current,
          })}
          onReady={() => {
            // The press worked, so a later song's clip has nothing to announce
            announcePreviewRef.current = false;
            setVideoReady(true);
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnd={handleVideoEnd}
          onFail={handleVideoFail}
        />
      )}

      {/* The floating window: the same lyrics on the same clock, with its own
          play button and seek bar when this player has them */}
      {pipWindow &&
        createPortal(
          <div
            className="pip-lyrics fixed inset-0 flex flex-col overflow-hidden bg-background font-lyrics text-white select-none"
            style={
              pipTheme.lit
                ? ({
                    "--track-lit": pipTheme.lit,
                    "--track-on-lit": pipTheme.onLit || "#111111",
                  } as React.CSSProperties)
                : undefined
            }
          >
            <div className="shrink-0 px-5 pt-4 pb-1">
              <p className="font-round truncate text-[15px] leading-tight font-bold">
                {pipTitle}
              </p>
              {pipArtist && (
                <p className="truncate text-xs font-medium text-white/60">
                  {pipArtist}
                </p>
              )}
            </div>
            <div className="lyrics-mask lyrics-interactive relative min-h-0 flex-1 overflow-hidden">
              {pipPlayerClass && (
                <ClockedLyricPlayer
                  clock={clock}
                  lyricPlayer={pipPlayerClass}
                  lyricLines={lyricLines}
                  isSeeking={isSeeking}
                  playing={isPlaying}
                  alignAnchor="center"
                  alignPosition={0.4}
                  enableSpring={true}
                  enableBlur={false}
                  enableScale={true}
                  wordFadeWidth={0.8}
                  onLyricLineClick={handleLineClick}
                  onLyricLineContextMenu={handleLineContextMenu}
                  className="h-full w-full"
                />
              )}
            </div>
            {!followOnly && (
              <div className="flex shrink-0 items-center justify-center gap-1 px-3 pt-1 pb-3">
                <PillButton
                  label={isPlaying ? "Pause" : "Play"}
                  onClick={handleTogglePlay}
                  prominent
                >
                  {isPlaying ? (
                    <Pause className="size-4 fill-current" />
                  ) : (
                    <Play className="size-4 translate-x-px fill-current" />
                  )}
                </PillButton>
                <SeekControls
                  clock={clock}
                  durationMs={durationMs}
                  clip={clip}
                  onSeek={handleSeek}
                />
              </div>
            )}
          </div>,
          pipWindow.document.body,
        )}

      {/* Portaled so no ancestor stacking context (page header, grid) can sit above it */}
      {isFullscreen &&
        createPortal(
          <ClockedFullscreenPlayer
            clock={clock}
            rootRef={fullscreenRef}
            showVideo={showVideo}
            track={track}
            lyricLines={lyricLines}
            isPlaying={isPlaying}
            durationMs={durationMs}
            onClose={handleCloseFullscreen}
            onTogglePlay={handleTogglePlay}
            onSeek={handleSeek}
            onPrevSong={handlePrevSong}
            onNextSong={handleNextSong}
            onLineContextMenu={handleLineContextMenu}
          />,
          document.body,
        )}

      <LyricCopyMenu state={openCopyMenu} onClose={closeCopyMenu} />
    </>
  );
}
