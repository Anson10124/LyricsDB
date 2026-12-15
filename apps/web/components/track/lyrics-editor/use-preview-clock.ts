"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Playback starts this long before the first line, so the intro isn't waited out
export const PREVIEW_LEAD_IN_MS = 2000;

// A bigger step than this in the video's position is a seek
const VIDEO_JUMP_MS = 1000;

/**
 * What a video has to offer to be the clock: it plays, pauses and seeks, and
 * says where it is (null while that isn't known, such as when it is loading).
 */
export interface PreviewVideoDriver {
  play: () => void;
  pause: () => void;
  seek: (positionMs: number) => void;
  getPosition: () => number | null;
}

/**
 * A playback position for lyrics previews. It plays from `startMs`, silently, and
 * several previews can follow the same one to be compared. A video can take over
 * as the clock (see `attachVideo`), which makes the previews follow the song
 * itself. With `autoPlay` off it waits at `startMs` for the visitor to press play,
 * so a song on YouTube doesn't start by itself.
 */
export function usePreviewClock(
  startMs: number,
  endMs: number,
  { autoPlay = true }: { autoPlay?: boolean } = {},
) {
  const [position, setPosition] = useState(startMs);
  const [playing, setPlaying] = useState(autoPlay);
  // Counted, not flagged: see the seek count in the AMLL player
  const [seekCount, setSeekCount] = useState(0);
  const [settledSeekCount, setSettledSeekCount] = useState(0);
  const seeking = seekCount !== settledSeekCount;
  const markSeek = useCallback(() => setSeekCount((count) => count + 1), []);
  // Set while a video is ready and is the clock, and the timer below rests
  const [driven, setDriven] = useState(false);

  const positionRef = useRef(position);
  positionRef.current = position;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const driverRef = useRef<PreviewVideoDriver | null>(null);

  // Based on performance.now(), re-anchored on every play and seek
  const anchorRef = useRef({ at: 0, position: 0 });
  useEffect(() => {
    if (!playing || driven) return;
    anchorRef.current = {
      at: performance.now(),
      position: positionRef.current,
    };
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
  }, [playing, driven, endMs]);

  // The video also moves when the visitor presses on it, so it is read, not told
  useEffect(() => {
    if (!driven) return;
    const id = setInterval(() => {
      const reported = driverRef.current?.getPosition() ?? null;
      if (reported === null) return;
      const next = Math.min(endMs, reported);
      if (Math.abs(next - positionRef.current) > VIDEO_JUMP_MS) markSeek();
      setPosition(next);
    }, 50);
    return () => clearInterval(id);
  }, [driven, endMs, markSeek]);

  useEffect(() => {
    if (!driven) return;
    if (playing) driverRef.current?.play();
    else driverRef.current?.pause();
  }, [playing, driven]);

  // Flag a jump for one frame so AMLL re-centres instead of scrolling through
  useEffect(() => {
    if (seekCount === settledSeekCount) return;
    const frame = requestAnimationFrame(() => setSettledSeekCount(seekCount));
    return () => cancelAnimationFrame(frame);
  }, [seekCount, settledSeekCount]);

  const seek = useCallback(
    (next: number) => {
      anchorRef.current = { at: performance.now(), position: next };
      markSeek();
      setPosition(next);
      driverRef.current?.seek(next);
    },
    [markSeek],
  );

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

  // Hands the clock to a video that is ready, or back to the timer with null
  const attachVideo = useCallback((video: PreviewVideoDriver | null) => {
    driverRef.current = video;
    setDriven(video !== null);
  }, []);

  // The video's own controls started or stopped it
  const setPlayingFromVideo = useCallback((next: boolean) => {
    setPlaying(next);
  }, []);

  const finish = useCallback(() => {
    setPosition(endMs);
    setPlaying(false);
  }, [endMs]);

  return {
    position,
    playing,
    seeking,
    seek,
    playFrom,
    togglePlay,
    // For a video
    attachVideo,
    setPlayingFromVideo,
    finish,
    getStart: () => ({
      // A song that already ended starts over
      positionMs: positionRef.current >= endMs ? startMs : positionRef.current,
      playing: playingRef.current,
    }),
  };
}
