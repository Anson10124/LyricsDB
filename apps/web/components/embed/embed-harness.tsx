"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  hostMsg,
  parseEmbedMessage,
  type HostMessageBody,
} from "@repo/embed-protocol";
import {
  YouTubePlayer,
  type YouTubePlayerHandle,
} from "@/components/youtube-player";

const HEARTBEAT_MS = 500;

/**
 * Plays a song on YouTube and drives an /embed iframe with it, the way the
 * browser extension does on a streaming site. Development only.
 */
export function EmbedHarness() {
  const [input, setInput] = useState("");
  const [videoId, setVideoId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [log, setLog] = useState<string[]>([]);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const youtubeRef = useRef<YouTubePlayerHandle | null>(null);
  const playingRef = useRef(false);
  const videoIdRef = useRef(videoId);
  videoIdRef.current = videoId;

  const send = useCallback((body: HostMessageBody) => {
    frameRef.current?.contentWindow?.postMessage(hostMsg(body), window.location.origin);
  }, []);

  const sendTime = useCallback(() => {
    const positionMs = youtubeRef.current?.getPosition();
    if (positionMs == null) return;
    send({ type: "time", positionMs, playing: playingRef.current });
  }, [send]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const message = parseEmbedMessage(event.data);
      if (!message) return;
      setLog((prev) => [JSON.stringify({ ...message, source: undefined, v: undefined }), ...prev].slice(0, 12));
      if (message.type === "ready" && videoIdRef.current) {
        send({ type: "track", platform: "youtube", id: videoIdRef.current });
        sendTime();
      }
      if (message.type === "seek") {
        youtubeRef.current?.seek(message.positionMs);
        setTimeout(sendTime, 50);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [send, sendTime]);

  useEffect(() => {
    const id = setInterval(() => {
      if (playingRef.current) sendTime();
    }, HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [sendTime]);

  useEffect(() => {
    if (videoId) send({ type: "track", platform: "youtube", id: videoId });
    else send({ type: "clear" });
  }, [videoId, send]);

  useEffect(() => {
    send({ type: "config", offsetMs: offset });
  }, [offset, send]);

  return (
    <div className="grid h-dvh grid-cols-1 gap-4 bg-neutral-950 p-4 text-sm text-white lg:grid-cols-[22rem_1fr]">
      <div className="flex min-h-0 flex-col gap-3">
        <h1 className="text-lg font-semibold">Embed test host</h1>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const id = input.trim().match(/(?:v=|youtu\.be\/)?([\w-]{11})/)?.[1];
            setVideoId(id ?? null);
          }}
        >
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="YouTube video ID or link"
            aria-label="YouTube video ID or link"
            className="min-w-0 flex-1 rounded-md bg-white/10 px-3 py-2 outline-none ring-1 ring-white/15 focus:ring-white/40"
          />
          <button type="submit" className="cursor-pointer rounded-md bg-white px-3 py-2 font-medium text-black">
            Load
          </button>
        </form>
        <label className="flex items-center gap-2 text-white/70">
          Offset
          <input
            type="number"
            step={50}
            value={offset}
            onChange={(event) => setOffset(Number(event.target.value) || 0)}
            className="w-24 rounded-md bg-white/10 px-2 py-1 ring-1 ring-white/15"
          />
          ms
        </label>
        <div ref={anchorRef} className="aspect-video w-full rounded-lg bg-white/5" />
        {videoId && (
          <YouTubePlayer
            ref={youtubeRef}
            videoId={videoId}
            title="Test song"
            getAnchor={() => anchorRef.current}
            elevated={false}
            getStart={() => ({ positionMs: 0, playing: false })}
            onReady={sendTime}
            onPlay={() => {
              playingRef.current = true;
              sendTime();
            }}
            onPause={() => {
              playingRef.current = false;
              sendTime();
            }}
            onEnd={() => {
              playingRef.current = false;
              sendTime();
            }}
            onFail={() => setLog((prev) => ["YouTube can't play this video", ...prev])}
          />
        )}
        <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-black/40 p-2 font-mono text-[11px] text-white/60">
          {log.map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </div>
      </div>
      <iframe
        ref={frameRef}
        src="/embed"
        title="LyricsDB lyrics"
        className="h-full min-h-[24rem] w-full rounded-xl ring-1 ring-white/10"
      />
    </div>
  );
}
