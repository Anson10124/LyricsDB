"use client";

import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  loadYouTubeApi,
  YT_STATE,
  type YouTubeApiPlayer,
} from "@/lib/youtube-player";

// YouTube asks for embedded players to be at least this big
const MIN_SIZE_PX = 200;
// Given up on when the player isn't usable by then (e.g. YouTube is blocked)
const READY_TIMEOUT_MS = 12_000;
// Dragging the seek bar moves the video at most this often
const SEEK_INTERVAL_MS = 250;
// After a jump the player reports its old position for a moment. Reports
// further than this from the target are ignored until it catches up.
const SEEK_TOLERANCE_MS = 1500;
const SEEK_SETTLE_MS = 3000;

export interface YouTubePlayerHandle {
  play: () => void;
  pause: () => void;
  seek: (positionMs: number) => void;
  // Where the song is, or null while that isn't known (loading, buffering)
  getPosition: () => number | null;
}

interface YouTubePlayerProps {
  ref: React.Ref<YouTubePlayerHandle>;
  videoId: string;
  title: string;
  // The element the player sits on top of, looked up every frame
  getAnchor: () => Element | null;
  // Above the fullscreen player rather than just the page
  elevated: boolean;
  // Kept loaded but out of sight (pause it too: YouTube won't play hidden)
  hidden?: boolean;
  // Fits the player exactly onto its anchor: with the anchor's corners, and
  // scaled down onto one under the 200px minimum rather than centred on it as
  // a 200px player that overflows it
  matchAnchor?: boolean;
  // Where a video that is being loaded starts, and whether it plays
  getStart: () => { positionMs: number; playing: boolean };
  onReady: () => void;
  onPlay: () => void;
  onPause: () => void;
  onEnd: () => void;
  // This video can't be played here
  onFail: () => void;
}

/**
 * The YouTube player with its own controls. An iframe reloads when it moves in
 * the document, so this one stays put in <body> and is laid over its anchor
 * instead, which lets it follow the cover in and out of fullscreen.
 */
export function YouTubePlayer(props: YouTubePlayerProps) {
  const { ref, videoId, title, elevated, hidden = false } = props;
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });

  const layerRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  // Set once the player is ready to take commands
  const playerRef = useRef<YouTubeApiPlayer | null>(null);
  const loadedIdRef = useRef<string | null>(null);
  // From loading a video until it starts. The one before it still reports that
  // it was paused, which isn't the visitor pausing this one.
  const loadingRef = useRef(false);
  const pendingSeekRef = useRef<{ target: number; until: number } | null>(null);
  const seekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSeekRef = useRef(0);
  const [ready, setReady] = useState(false);

  const loadRef = useRef((player: YouTubeApiPlayer, id: string) => {
    const { positionMs, playing } = propsRef.current.getStart();
    // A seek still waiting to be sent was for the previous video
    if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
    seekTimerRef.current = null;
    loadedIdRef.current = id;
    loadingRef.current = true;
    pendingSeekRef.current = {
      target: positionMs,
      until: performance.now() + SEEK_SETTLE_MS,
    };
    const video = { videoId: id, startSeconds: positionMs / 1000 };
    if (playing) player.loadVideoById(video);
    else player.cueVideoById(video);
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let active = true;
    let player: YouTubeApiPlayer | null = null;
    const fail = () => {
      if (active) propsRef.current.onFail();
    };
    const timeout = setTimeout(fail, READY_TIMEOUT_MS);

    loadYouTubeApi()
      .then((api) => {
        if (!active) return;
        // The API replaces this element with its iframe
        const target = document.createElement("div");
        host.appendChild(target);
        const created = new api.Player(target, {
          videoId: propsRef.current.videoId,
          width: "100%",
          height: "100%",
          playerVars: {
            playsinline: 1,
            controls: 0,
            rel: 0,
            fs: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (!active) return;
              clearTimeout(timeout);
              playerRef.current = created;
              loadRef.current(created, propsRef.current.videoId);
              setReady(true);
              propsRef.current.onReady();
            },
            onStateChange: ({ data }) => {
              if (!active || !playerRef.current) return;
              if (data === YT_STATE.PLAYING || data === YT_STATE.CUED) {
                loadingRef.current = false;
              }
              if (loadingRef.current) return;
              if (data === YT_STATE.PLAYING) propsRef.current.onPlay();
              else if (data === YT_STATE.PAUSED) propsRef.current.onPause();
              else if (data === YT_STATE.ENDED) propsRef.current.onEnd();
            },
            onError: fail,
            // Sound was refused; YouTube's own play button is still there
            onAutoplayBlocked: () => {
              if (active) propsRef.current.onPause();
            },
          },
        });
        player = created;
      })
      .catch(fail);

    return () => {
      active = false;
      clearTimeout(timeout);
      if (seekTimerRef.current) clearTimeout(seekTimerRef.current);
      seekTimerRef.current = null;
      playerRef.current = null;
      loadedIdRef.current = null;
      player?.destroy();
      host.replaceChildren();
    };
  }, []);

  // Another song: the same player loads its video
  useEffect(() => {
    const player = playerRef.current;
    if (player && loadedIdRef.current !== videoId) {
      loadRef.current(player, videoId);
    }
  }, [videoId]);

  // Lays the player over its anchor, following its size and animations
  useEffect(() => {
    let frame = 0;
    let last = "";
    const place = (start: number, size: number, own: number, max: number) =>
      Math.round(Math.max(0, Math.min(max - own, start + (size - own) / 2)));
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const layer = layerRef.current;
      const anchor = propsRef.current.getAnchor();
      const rect = anchor?.getBoundingClientRect();
      if (!layer || !anchor || !rect || rect.width === 0 || rect.height === 0) {
        return;
      }
      const matchAnchor = propsRef.current.matchAnchor;
      const width = Math.round(Math.max(MIN_SIZE_PX, rect.width));
      const height = Math.round(Math.max(MIN_SIZE_PX, rect.height));
      // Smaller than YouTube allows: the player keeps its real size, which it
      // needs to start playing, and is scaled down onto the anchor
      const shrink = matchAnchor && (rect.width < width || rect.height < height);
      const scaleX = shrink ? rect.width / width : 1;
      const scaleY = shrink ? rect.height / height : 1;
      const left = shrink
        ? Math.round(rect.left)
        : place(rect.left, rect.width, width, window.innerWidth);
      const top = shrink
        ? Math.round(rect.top)
        : place(rect.top, rect.height, height, window.innerHeight);
      const next = `${left},${top},${width},${height},${scaleX},${scaleY}`;
      if (next === last) return;
      last = next;
      layer.style.left = `${left}px`;
      layer.style.top = `${top}px`;
      layer.style.width = `${width}px`;
      layer.style.height = `${height}px`;
      layer.style.transformOrigin = "top left";
      layer.style.transform = shrink ? `scale(${scaleX}, ${scaleY})` : "";
      if (matchAnchor) {
        // The anchor's corners, which the player's own classes don't know. Once
        // scaled they are divided by the scale to come out the same.
        const radius =
          parseFloat(getComputedStyle(anchor).borderTopLeftRadius) || 0;
        layer.style.borderRadius = `${radius / scaleX}px / ${radius / scaleY}px`;
      }
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, []);

  useImperativeHandle(ref, () => {
    const sendSeek = () => {
      seekTimerRef.current = null;
      const pending = pendingSeekRef.current;
      if (!pending) return;
      lastSeekRef.current = performance.now();
      playerRef.current?.seekTo(pending.target / 1000, true);
    };
    return {
      play: () => {
        const player = playerRef.current;
        if (!player) return;
        const state = player.getPlayerState();
        if (state === YT_STATE.PLAYING || state === YT_STATE.BUFFERING) return;
        player.playVideo();
      },
      pause: () => {
        const player = playerRef.current;
        if (!player) return;
        const state = player.getPlayerState();
        if (
          state === YT_STATE.PAUSED ||
          state === YT_STATE.ENDED ||
          state === YT_STATE.CUED
        ) {
          return;
        }
        player.pauseVideo();
      },
      seek: (positionMs) => {
        if (!playerRef.current) return;
        pendingSeekRef.current = {
          target: positionMs,
          until: performance.now() + SEEK_SETTLE_MS,
        };
        if (seekTimerRef.current) return;
        const wait = lastSeekRef.current + SEEK_INTERVAL_MS - performance.now();
        if (wait <= 0) sendSeek();
        else seekTimerRef.current = setTimeout(sendSeek, wait);
      },
      getPosition: () => {
        const player = playerRef.current;
        if (!player || loadingRef.current) return null;
        const state = player.getPlayerState();
        if (state !== YT_STATE.PLAYING && state !== YT_STATE.PAUSED) {
          return null;
        }
        const position = player.getCurrentTime() * 1000;
        const pending = pendingSeekRef.current;
        if (pending) {
          if (
            Math.abs(position - pending.target) > SEEK_TOLERANCE_MS &&
            performance.now() < pending.until
          ) {
            return null;
          }
          // One still waiting to be sent keeps its target
          if (!seekTimerRef.current) pendingSeekRef.current = null;
        }
        return position;
      },
    };
  }, []);

  return createPortal(
    <div
      ref={layerRef}
      role="region"
      aria-label={`${title} on YouTube`}
      // Rounded like the cover, which shows through until the player has loaded
      className={`fixed overflow-hidden rounded-(--site-card-r) bg-black lg:rounded-(--site-r) phone:rounded-(--site-r) ${elevated ? "z-[55]" : "z-30"} ${
        ready && !hidden ? "" : "invisible"
      }`}
    >
      <div ref={hostRef} className="size-full [&>iframe]:block" />
    </div>,
    document.body,
  );
}
