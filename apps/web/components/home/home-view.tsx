"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import type {
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import { InputBar } from "@/components/input-bar";
import { ResolveTimeline } from "@/components/resolve-timeline";
import { SiteHeader } from "@/components/site-header";
import { LibraryShowcase } from "@/components/home/library-showcase";
import { KaraokeHeadline } from "@/components/home/karaoke-headline";
import {
  PICKED_FLIGHT_KEY,
  PickedSong,
  type PickedStatus,
} from "@/components/home/picked-song";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { cancelFlight, launchFlight } from "@/lib/artwork-flight";
import { lyricsFromJson, seedTrackData } from "@/lib/track-data";
import { fade, rise, spring, stagger } from "@/lib/motion";
import { LiveActivityToaster } from "@/components/live-activity-toaster";
import type { DeezerTrack } from "@/lib/deezer";

import { getLyricsStreamUrl } from "@/lib/api-client";

// The player only shows once a song is looked up, so its code (AMLL, the
// player controls) is fetched then rather than with the search page
const loadTrackView = () =>
  import("@/components/track/track-view").then((mod) => mod.TrackView);
const TrackView = dynamic(loadTrackView, { ssr: false });
import {
  applyStreamEvent,
  completeProgress,
  initialProgress,
  type TaskProgressState,
} from "@/lib/stream-progress";

export function HomeView() {
  const router = useRouter();
  const [viewState, setViewState] = useState<"search" | "progress" | "lyrics">(
    "search",
  );
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  // The step-by-step timeline only shows for a real lookup, not a cache hit
  const [showTimeline, setShowTimeline] = useState(false);
  // The picked song's cover, where its flight to the track page starts
  const pickedCoverRef = useRef<HTMLDivElement | null>(null);
  const [progress, setProgress] = useState<TaskProgressState>(initialProgress);
  // Local clock minus the server's, measured on a stream's first event
  const [clockOffset, setClockOffset] = useState(0);
  const clockOffsetRef = useRef<number | null>(null);
  const [result, setResult] = useState<{
    track: SanitizedTrack<TrackRecord>;
    lyrics?: SyncedLyricsPayload | string | null;
  } | null>(null);

  const isCacheHitRef = useRef<boolean>(false);
  const eventSourceRef = useRef<EventSource | null>(null);
  const doneTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const userResolvedTrackIdsRef = useRef<Set<string>>(new Set());

  const handleReset = () => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (doneTimeoutRef.current) {
      clearTimeout(doneTimeoutRef.current);
      doneTimeoutRef.current = null;
    }
    isCacheHitRef.current = false;
    cancelFlight();
    setShowTimeline(false);
    setIsDropdownOpen(false);
    setProgress(initialProgress);
    setResult(null);
    setViewState("search");
  };

  const startStream = ({
    url,
    platform,
    id,
    initialMeta,
  }: {
    url?: string;
    platform?: string;
    id?: string;
    initialMeta?: TaskProgressState["metaData"];
  }) => {
    // Start fetching the player while the lookup runs
    void loadTrackView();
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }
    if (doneTimeoutRef.current) {
      clearTimeout(doneTimeoutRef.current);
    }

    isCacheHitRef.current = false;
    clockOffsetRef.current = null;
    setViewState("progress");
    setShowTimeline(false);
    setProgress({
      ...initialProgress,
      metaStatus: "running",
      metaData: initialMeta,
    });
    setResult(null);

    const streamUrl = getLyricsStreamUrl({ url, platform, id });
    const es = new EventSource(streamUrl);
    eventSourceRef.current = es;

    es.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        const { stage, data } = payload;

        // Events are placed on the server's clock, so a proxy delivering them in
        // bursts doesn't change how long each step looks
        const serverTime =
          typeof payload.timestamp === "number" ? payload.timestamp : undefined;
        if (clockOffsetRef.current === null && serverTime !== undefined) {
          clockOffsetRef.current = Date.now() - serverTime;
          setClockOffset(clockOffsetRef.current);
        }
        const at = serverTime ?? Date.now() - (clockOffsetRef.current ?? 0);

        switch (stage) {
          case "init": {
            setProgress((prev) => applyStreamEvent(prev, stage, data, at));
            break;
          }

          case "cache_hit": {
            isCacheHitRef.current = true;
            break;
          }

          case "cache_miss": {
            isCacheHitRef.current = false;
            setShowTimeline(true);
            break;
          }

          case "resolving": {
            if (!isCacheHitRef.current) {
              setShowTimeline(true);
            }
            setProgress((prev) => applyStreamEvent(prev, stage, data, at));
            break;
          }

          case "platform_matched":
          case "lyrics_searching":
          case "lyrics_checked":
          case "lyrics_found":
          case "saving": {
            setProgress((prev) => applyStreamEvent(prev, stage, data, at));
            break;
          }

          case "done": {
            es.close();
            const track = data?.track;
            const lyrics = lyricsFromJson(data?.lyrics);

            if (track?.id) {
              userResolvedTrackIdsRef.current.add(track.id);
            }

            setResult({ track, lyrics });

            if (isCacheHitRef.current) {
              if (track?.id) {
                openTrack(track, lyrics);
              } else {
                setViewState("lyrics");
              }
            } else {
              setProgress((prev) =>
                completeProgress(prev, Boolean(track?.hasLyrics), at),
              );

              // Grace period to let the user read the finished timeline
              doneTimeoutRef.current = setTimeout(() => {
                if (track?.id) {
                  openTrack(track, lyrics);
                } else {
                  setViewState("lyrics");
                }
              }, 1200);
            }
            break;
          }

          case "error": {
            es.close();
            setShowTimeline(true);
            setProgress((prev) => applyStreamEvent(prev, stage, data, at));
            break;
          }
        }
      } catch (err) {
        console.error("Failed to parse SSE event:", err);
      }
    };

    // The request was refused (an unsupported link, too many lookups) or the
    // connection dropped. `done` and `error` close the stream before it ends, so
    // this never follows an answer.
    es.onerror = () => {
      es.close();
      const at = Date.now() - (clockOffsetRef.current ?? 0);
      setShowTimeline(true);
      setProgress((prev) => applyStreamEvent(prev, "error", {}, at));
    };
  };

  const handleSearchUrl = (url: string) => {
    startStream({ url });
  };

  // Hands the finished lookup to the track page (so it shows at once) and
  // sends the cover flying there
  const openTrack = (
    track: SanitizedTrack<TrackRecord>,
    lyrics: SyncedLyricsPayload | string | null | undefined,
  ) => {
    // A track without lyrics is looked up again by its page, so it isn't seeded
    if (track.hasLyrics) seedTrackData(track.id, { track, lyrics: lyrics ?? null });
    launchFlight(pickedCoverRef.current, track.id, { sourceKey: PICKED_FLIGHT_KEY });
    router.push(`/track/${track.id}`);
  };

  const handleSelectTrack = (track: DeezerTrack, cover: HTMLElement | null) => {
    launchFlight(cover, PICKED_FLIGHT_KEY);
    startStream({
      platform: "deezer",
      id: String(track.id),
      initialMeta: {
        title: track.title || track.title_short,
        artist: track.artist?.name,
        durationMs: track.duration ? track.duration * 1000 : undefined,
        artworkUrl:
          track.album?.cover_big ||
          track.album?.cover_medium ||
          track.album?.cover_small,
        platform: "deezer",
        id: String(track.id),
      },
    });
  };

  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
      if (doneTimeoutRef.current) {
        clearTimeout(doneTimeoutRef.current);
      }
    };
  }, []);

  const isSearching = viewState === "search";
  const pickedStatus: PickedStatus = result
    ? "found"
    : progress.finishedAt != null
      ? "failed"
      : "looking";

  return (
    <main className="relative min-h-svh overflow-x-hidden bg-background text-foreground">
      <SiteHeader tone={viewState === "lyrics" ? "overlay" : "default"} />

      <AnimatePresence mode="wait">
        {isSearching && (
          <motion.div
            key="search-view"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12, scale: 0.98, transition: { duration: 0.2 } }}
            transition={{ ...spring.smooth, opacity: fade }}
            className="relative flex min-h-svh flex-col items-center justify-center gap-10 px-4 pt-28 pb-16 phone:gap-8 phone:pt-24"
          >
            <h1 className="sr-only">LyricsDB: word-synced lyrics for any song</h1>

            {/* The headline steps back while results are open, so they stay readable */}
            <motion.div
              animate={{
                opacity: isDropdownOpen ? 0.15 : 1,
                scale: isDropdownOpen ? 0.98 : 1,
                filter: isDropdownOpen ? "blur(4px)" : "blur(0px)",
              }}
              transition={{ ...spring.smooth, opacity: fade }}
              className="flex w-full justify-center"
            >
              <KaraokeHeadline />
            </motion.div>

            <motion.div
              variants={stagger(0.08, 0.35)}
              initial="hidden"
              animate="show"
              className="relative z-30 flex w-full flex-col items-center gap-6"
            >
              <motion.p
                variants={rise}
                className="max-w-xl text-center text-lg font-medium text-balance text-muted-foreground phone:text-base"
              >
                Word-synced lyrics for any song. Search it, or paste a link from
                Spotify, Apple Music, Deezer or YouTube.
              </motion.p>

              <motion.div variants={rise} className="flex w-full justify-center">
                <InputBar
                  onSearchUrl={handleSearchUrl}
                  onSelectTrack={handleSelectTrack}
                  onOpenChange={setIsDropdownOpen}
                  isLoading={false}
                />
              </motion.div>
            </motion.div>

            <LibraryShowcase dimmed={isDropdownOpen} />
          </motion.div>
        )}

        {viewState === "progress" && (
          <motion.div
            key="progress-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.25 } }}
            transition={fade}
            className="flex min-h-svh w-full flex-col items-center gap-8 px-4 pt-28 pb-16 sm:pt-[18vh]"
          >
            <div className="flex w-full max-w-xl">
              <Button variant="ghost" size="sm" onClick={handleReset} className="-ml-3">
                <ArrowLeft strokeWidth={2.75} />
                Search again
              </Button>
            </div>

            <PickedSong
              ref={pickedCoverRef}
              title={progress.metaData?.title}
              artist={progress.metaData?.artist}
              artworkUrl={progress.metaData?.artworkUrl}
              status={pickedStatus}
            />

            <AnimatePresence>
              {showTimeline && (
                <motion.div
                  key="timeline"
                  initial={{ opacity: 0, y: 24, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...spring.bouncy, opacity: fade }}
                  className="flex w-full justify-center"
                >
                  <ResolveTimeline progress={progress} clockOffset={clockOffset} />
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}

        {viewState === "lyrics" && result && (
          <motion.div
            key="lyrics-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
            className="w-full"
          >
            <TrackView
              track={result.track}
              rawLyrics={result.lyrics}
              onBack={handleReset}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <LiveActivityToaster
        enabled={isSearching}
        ignoredTrackIds={Array.from(userResolvedTrackIdsRef.current)}
      />
    </main>
  );
}
