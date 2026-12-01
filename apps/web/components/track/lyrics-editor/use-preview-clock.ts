"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Playback starts this long before the first line, so the intro isn't waited out
export const PREVIEW_LEAD_IN_MS = 2000;

/**
 * A silent playback position for lyrics previews. It plays from `startMs` on its
 * own, and several previews can follow the same one to be compared.
 */
export function usePreviewClock(startMs: number, endMs: number) {
  const [position, setPosition] = useState(startMs);
  const [playing, setPlaying] = useState(true);
  const [seeking, setSeeking] = useState(false);

  const positionRef = useRef(position);
  positionRef.current = position;

  // Based on performance.now(), re-anchored on every play and seek
  const anchorRef = useRef({ at: 0, position: 0 });
  useEffect(() => {
    if (!playing) return;
    anchorRef.current = { at: performance.now(), position: positionRef.current };
    const id = setInterval(() => {
      const { at, position: from } = anchorRef.current;
      const next = from + performance.now() - at;
      if (next >= endMs) {
        setPosition(endMs);
        setPlaying(false);
      } else {
        setPosition(next);
      }
    }, 50);
    return () => clearInterval(id);
  }, [playing, endMs]);

  // Flag a jump for one frame so AMLL re-centres instead of scrolling through
  useEffect(() => {
    if (!seeking) return;
    const frame = requestAnimationFrame(() => setSeeking(false));
    return () => cancelAnimationFrame(frame);
  }, [seeking]);

  const seek = useCallback((next: number) => {
    anchorRef.current = { at: performance.now(), position: next };
    setSeeking(true);
    setPosition(next);
  }, []);

  const playFrom = useCallback(
    (next: number) => {
      seek(next);
      setPlaying(true);
    },
    [seek],
  );

  const togglePlay = () => {
    // Pressing play at the end starts over
    if (!playing && positionRef.current >= endMs) seek(startMs);
    setPlaying((prev) => !prev);
  };

  return { position, playing, seeking, seek, playFrom, togglePlay };
}
