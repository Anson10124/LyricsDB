"use client";

import { use, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Music2 } from "lucide-react";
import { toast } from "sonner";
import type {
  SanitizedTrack,
  SyncedLyricsPayload,
  TrackRecord,
} from "@repo/types";
import { TrackView } from "@/components/track/track-view";
import { SiteHeader } from "@/components/site-header";
import { fade, spring } from "@/lib/motion";
import { markTrackVerified } from "@/lib/api-client";
import { loadTrackData } from "@/lib/track-data";
import { getTurnstileToken } from "@/lib/turnstile";

// The editor (drag and drop, every source picker) is only fetched once someone
// opens it
const LyricsEditor = dynamic(
  () => import("@/components/track/lyrics-editor").then((mod) => mod.LyricsEditor),
  { ssr: false },
);

interface TrackPageProps {
  params: Promise<{ id: string }>;
}

export default function TrackPage({ params }: TrackPageProps) {
  const { id: routeId } = use(params);
  // The fullscreen player's previous/next buttons switch songs with
  // history.pushState, which keeps this page (and the player) mounted. The
  // URL is therefore the source of truth for which track is shown.
  const pathname = usePathname();
  const pathMatch = pathname?.match(/^\/track\/([^/]+)/);
  const id = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : routeId;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [track, setTrack] = useState<SanitizedTrack<TrackRecord> | null>(null);
  const [lyrics, setLyrics] = useState<SyncedLyricsPayload | string | null>(
    null,
  );
  const [markingCorrect, setMarkingCorrect] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  // Mounted from the first open on, so it keeps its state and close animation
  const [editorLoaded, setEditorLoaded] = useState(false);
  if (editorOpen && !editorLoaded) setEditorLoaded(true);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);

  // Only the first load blanks the page. Switching songs keeps the current
  // track on screen until the next one (and its cover) is ready, so the
  // player can animate from one to the other.
  const hasTrackRef = useRef(false);
  hasTrackRef.current = track !== null;

  useEffect(() => {
    let isMounted = true;
    setError(null);

    loadTrackData(id, { withCover: hasTrackRef.current })
      .then((data) => {
        if (!isMounted) return;
        setTrack(data.track);
        setLyrics(data.lyrics);
      })
      .catch((err) => {
        if (isMounted) {
          setTrack(null);
          setLyrics(null);
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [id]);

  const handleMarkCorrect = async () => {
    if (!track || track.isVerified || markingCorrect) return;
    const container = turnstileContainerRef.current;
    if (!container) return;

    setMarkingCorrect(true);
    try {
      // A fresh single-use challenge on every click (no-op when Turnstile is off)
      const token = await getTurnstileToken(container, "verify-track");
      const updated = await markTrackVerified(track.id, token);
      setTrack(updated);
      toast.success("Thanks! Track marked as correct.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to mark track as correct.",
      );
    } finally {
      setMarkingCorrect(false);
    }
  };

  // A fresh single-use challenge per save (undefined when Turnstile is off)
  const requestTurnstileToken = async (action: string) => {
    const container = turnstileContainerRef.current;
    if (!container) throw new Error("Human verification is not ready yet.");
    return getTurnstileToken(container, action);
  };

  const handleEdited = (
    updated: SanitizedTrack<TrackRecord>,
    editedLyrics: SyncedLyricsPayload | null,
  ) => {
    setTrack(updated);
    if (editedLyrics) setLyrics(editedLyrics);
    setEditorOpen(false);
  };

  return (
    <main className="dark relative min-h-svh bg-background text-foreground">
      <SiteHeader tone="overlay" />
      <AnimatePresence mode="wait">
        {!loading && error && (
          <motion.div
            key="error"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...spring.smooth, opacity: fade }}
            className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center"
          >
            <div className="size-16 rounded-2xl bg-muted/60 flex items-center justify-center">
              <Music2 className="size-8 text-muted-foreground/60" />
            </div>
            <h2 className="text-xl font-bold text-foreground">
              Track Not Found
            </h2>
            <p className="max-w-md text-sm text-muted-foreground">
              The track with ID <span className="font-mono text-xs">{id}</span>{" "}
              could not be found or has not been synchronized yet.
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition-colors hover:bg-white/90"
            >
              <ArrowLeft className="size-3.5" />
              <span>Back to Search</span>
            </Link>
          </motion.div>
        )}

        {!error && track && (
          <motion.div
            key="content"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={fade}
          >
            <TrackView
              track={track}
              rawLyrics={lyrics}
              onMarkCorrect={handleMarkCorrect}
              isMarkingCorrect={markingCorrect}
              onEdit={() => setEditorOpen(true)}
              covered={editorOpen}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {track && editorLoaded && (
        <LyricsEditor
          open={editorOpen}
          track={track}
          lyrics={Array.isArray(lyrics) ? lyrics : null}
          onClose={() => setEditorOpen(false)}
          onSaved={handleEdited}
          getTurnstileToken={requestTurnstileToken}
        />
      )}

      {/* Turnstile only shows here when Cloudflare needs the visitor to interact */}
      <div
        ref={turnstileContainerRef}
        className="fixed bottom-4 left-1/2 z-[60] -translate-x-1/2 empty:hidden"
      />
    </main>
  );
}
