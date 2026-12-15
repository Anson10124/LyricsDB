"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  embedMsg,
  parseHostMessage,
  type EmbedBackground,
  type EmbedMessageBody,
  type EmbedState,
} from "@repo/embed-protocol";
import { AmllPlayer, type PlayerSyncPoint } from "@/components/amll-player";
import { optimizedCoverUrl } from "@/components/cover-image";
import { TrackBackground } from "@/components/track/track-background";
import { setApiClientTag } from "@/lib/api-client";
import { parseLanguageList, type HostLayerSetting } from "@/lib/lyric-layers";
import { resolveTrackArtwork } from "@/lib/artwork";
import {
  resolveSong,
  songKey,
  SongResolveError,
  type ResolvedSong,
  type SongRequest,
} from "@/lib/embed/resolve-song";

interface EmbedViewProps {
  initialRequest: SongRequest | null;
  initialBackground: EmbedBackground;
  initialOffsetMs: number;
  // From the `translation=` / `pronunciation=` URL parameters
  initialTranslation: HostLayerSetting;
  initialPronunciation: HostLayerSetting;
  // Set when the browser extension frames the player, e.g. "extension/0.1.0"
  client?: string;
}

// The last position the host reported, stamped on this frame's own clock
interface HostTime {
  positionMs: number;
  playing: boolean;
  atPerfMs: number;
}

// Lets the host page's own background show through. Browsers paint an opaque
// backdrop behind a frame whose color-scheme differs from the page framing it,
// and the theme sets "dark" on <html> inline, so the scheme is put back to the
// default too (!important outranks the inline style).
const TRANSPARENT_PAGE_CSS =
  "html,body{background:transparent!important;color-scheme:normal!important}";

function post(body: EmbedMessageBody) {
  if (window.parent === window) return;
  // Nothing in these messages is private, and any page may embed the player
  window.parent.postMessage(embedMsg(body), "*");
}

function statusTarget(request: SongRequest | null) {
  return request?.kind === "platform"
    ? { platform: request.platform, id: request.id }
    : {};
}

/**
 * The lyrics player on its own, for an iframe. The page around it names the
 * song and reports where playback is (see @repo/embed-protocol); without a
 * host it plays the song named in the URL on its own clock.
 */
export function EmbedView({
  initialRequest,
  initialBackground,
  initialOffsetMs,
  initialTranslation,
  initialPronunciation,
  client,
}: EmbedViewProps) {
  // Before any effect below can call the API; setting the same value again is harmless
  if (client) setApiClientTag(client);
  const [request, setRequest] = useState<SongRequest | null>(initialRequest);
  const [song, setSong] = useState<ResolvedSong | null>(null);
  const [state, setState] = useState<EmbedState>(
    initialRequest ? "loading" : "idle",
  );
  const [syncTo, setSyncTo] = useState<PlayerSyncPoint | undefined>();
  const [background, setBackground] = useState(initialBackground);
  const [playing, setPlaying] = useState(false);
  // Left empty until the URL or the host sets them, so the player keeps its own menu
  const [translation, setTranslation] = useState(initialTranslation);
  const [pronunciation, setPronunciation] = useState(initialPronunciation);

  const offsetRef = useRef(initialOffsetMs);
  const hostTimeRef = useRef<HostTime | null>(null);
  const requestKeyRef = useRef(initialRequest ? songKey(initialRequest) : null);

  // A sync point from the host's last report, with the offset added
  const syncFromHost = useCallback((): PlayerSyncPoint | undefined => {
    const time = hostTimeRef.current;
    if (!time) return undefined;
    return {
      positionMs: Math.max(0, time.positionMs + offsetRef.current),
      atPerfMs: time.atPerfMs,
      playing: time.playing,
    };
  }, []);

  // Messages from the host page. Only the frame's parent is listened to.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || window.parent === window) return;
      const message = parseHostMessage(event.data);
      if (!message) return;

      switch (message.type) {
        case "track": {
          const next: SongRequest = {
            kind: "platform",
            platform: message.platform,
            id: message.id,
          };
          if (songKey(next) === requestKeyRef.current) return;
          requestKeyRef.current = songKey(next);
          setRequest(next);
          break;
        }
        case "clear": {
          requestKeyRef.current = null;
          setRequest(null);
          break;
        }
        case "time": {
          hostTimeRef.current = {
            positionMs: message.positionMs,
            playing: message.playing,
            atPerfMs: performance.now(),
          };
          setSyncTo(syncFromHost());
          break;
        }
        case "config": {
          if (message.offsetMs !== undefined) {
            offsetRef.current = message.offsetMs;
            setSyncTo(syncFromHost());
          }
          if (message.background) setBackground(message.background);
          // A language named without on/off turns the kind on
          const follow = (on: boolean | undefined, langs: string | undefined) =>
            (prev: HostLayerSetting): HostLayerSetting => {
              const named = langs === undefined ? prev.langs : parseLanguageList(langs);
              return {
                on: on ?? (langs !== undefined && named.length > 0 ? true : prev.on),
                langs: named,
              };
            };
          if (message.translation !== undefined || message.translationLang !== undefined) {
            setTranslation(follow(message.translation, message.translationLang));
          }
          if (message.romanization !== undefined || message.pronunciationLang !== undefined) {
            setPronunciation(follow(message.romanization, message.pronunciationLang));
          }
          break;
        }
      }
    };
    window.addEventListener("message", onMessage);
    post({ type: "ready" });
    return () => window.removeEventListener("message", onMessage);
  }, [syncFromHost]);

  // Look the song up whenever it changes. The old lyrics stay up until the new
  // ones are ready, then both the song and a fresh sync point land together so
  // the new lyrics open at the right spot.
  useEffect(() => {
    if (!request) {
      setSong(null);
      setState("idle");
      return;
    }
    let active = true;
    setState("loading");
    post({ type: "status", state: "loading", ...statusTarget(request) });

    resolveSong(request)
      .then((result) => {
        if (!active) return;
        const nextState: EmbedState = result.lyrics ? "ready" : "no-lyrics";
        setSong(result);
        setSyncTo(syncFromHost());
        setState(nextState);
        post({
          type: "status",
          state: nextState,
          timingReliable: result.timingReliable,
          ...statusTarget(request),
        });
      })
      .catch((error: unknown) => {
        if (!active) return;
        const reason = error instanceof SongResolveError ? error.reason : "error";
        setSong(null);
        setState(reason);
        post({
          type: "status",
          state: reason,
          retryAfterSec:
            error instanceof SongResolveError ? error.retryAfterSec : undefined,
          ...statusTarget(request),
        });
      });
    return () => {
      active = false;
    };
  }, [request, syncFromHost]);

  const handleSeekRequest = useCallback((positionMs: number) => {
    post({
      type: "seek",
      positionMs: Math.max(0, positionMs - offsetRef.current),
    });
  }, []);

  const track = song?.track;
  const artwork = track ? resolveTrackArtwork(track.artwork, 1000) : null;
  const showLyrics = state === "ready" && song?.lyrics && track;

  return (
    <div className="embed-legacy fixed inset-0 overflow-hidden text-white">
      {background === "transparent" && <style>{TRANSPARENT_PAGE_CSS}</style>}
      {background === "cover" && (
        <>
          <div aria-hidden className="fixed inset-0 bg-neutral-900" />
          <TrackBackground
            imageCover={
              artwork?.imageCover
                ? optimizedCoverUrl(artwork.imageCover, 128)
                : undefined
            }
            playing={playing}
          />
        </>
      )}

      <div className="relative z-10 h-full w-full">
        {showLyrics ? (
          // The text is sized to the whole frame; on a wide one the lines
          // keep to a centred column
          <div className="mx-auto h-full w-full max-w-5xl">
            <AmllPlayer
              track={track}
              rawLyrics={song.lyrics!}
              syncTo={syncTo}
              followOnly
              onSeekRequest={handleSeekRequest}
              allowPreview={false}
              allowTrackNavigation={false}
              allowPip={false}
              onPlayingChange={setPlaying}
              showTranslation={translation.on}
              showRomaji={pronunciation.on}
              translationLangs={translation.langs}
              pronunciationLangs={pronunciation.langs}
            />
          </div>
        ) : (
          <EmbedMessage state={state} song={song} />
        )}

        {showLyrics && song.timingReliable === false && (
          <p className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-black/30 px-3 py-1 text-[11px] text-white/70 backdrop-blur">
            Lyrics are timed to the song; this video may run ahead or behind
          </p>
        )}
      </div>
    </div>
  );
}

function EmbedMessage({
  state,
  song,
}: {
  state: EmbedState;
  song: ResolvedSong | null;
}) {
  if (state === "loading") {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <div className="size-8 animate-spin rounded-full border-2 border-white/20 border-t-white/80" />
      </div>
    );
  }

  const text: Record<Exclude<EmbedState, "loading" | "ready">, string> = {
    idle: "Nothing playing",
    "no-lyrics": "No synced lyrics for this song yet",
    "not-found": "This song isn't in LyricsDB",
    "rate-limited": "Too many new songs at once. Try again in a minute.",
    error: "Couldn't load the lyrics",
  };

  return (
    <div className="flex h-full w-full items-center justify-center p-6 text-center">
      <div className="flex max-w-xs flex-col gap-2 text-balance">
        {song && (
          <>
            <p className="text-xl font-bold tracking-tight">{song.track.title}</p>
            <p className="text-sm font-medium text-white/75">
              {song.track.artists?.join(", ")}
            </p>
          </>
        )}
        <p className="text-sm text-white/55">
          {state === "ready" ? text["no-lyrics"] : text[state]}
        </p>
      </div>
    </div>
  );
}
