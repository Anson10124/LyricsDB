// Main world on Apple Music: reads the page's MusicKit instance
import { defineContentScript } from "#imports";
import { SITE_MATCHES } from "@/lib/sites";
import { runMainWorldReporter } from "@/lib/poll-main";
import { APPLE_MUSIC_CHANNEL } from "@/lib/adapters/apple-music";

interface MusicKitItem {
  id?: string;
  type?: string;
  title?: string;
  artistName?: string;
  playbackDuration?: number;
  attributes?: {
    name?: string;
    artistName?: string;
    durationInMillis?: number;
    playParams?: { id?: string; catalogId?: string; kind?: string; isLibrary?: boolean };
  };
}

interface MusicKitInstance {
  nowPlayingItem?: MusicKitItem | null;
  currentPlaybackTime?: number;
  isPlaying?: boolean;
  seekToTime?: (seconds: number) => Promise<void>;
  addEventListener?: (name: string, handler: () => void) => void;
}

declare global {
  interface Window {
    MusicKit?: { getInstance?: () => MusicKitInstance | undefined };
  }
}

// The catalog ID LyricsDB knows the song by. Songs from the listener's own
// library have an "i.…" ID of their own and carry the catalog one alongside.
function catalogId(item: MusicKitItem): string | null {
  const params = item.attributes?.playParams;
  if (params?.catalogId) return params.catalogId;
  const id = params?.id ?? item.id;
  if (!id || id.startsWith("i.") || !/^\d+$/.test(id)) return null;
  // Music videos and other kinds aren't songs
  const kind = params?.kind ?? item.type;
  if (kind && kind !== "song" && kind !== "songs") return null;
  return id;
}

// MusicKit rounds currentPlaybackTime to whole seconds, which makes the lyrics
// jump back and forth. The <audio> element it plays through has the exact time.
function mediaElement(): HTMLMediaElement | null {
  return (
    document.querySelector<HTMLMediaElement>("#apple-music-player") ??
    document.querySelector<HTMLMediaElement>("audio, video")
  );
}

// If the element and MusicKit disagree by more than rounding can explain, the
// element is playing something else (or not this song's timeline)
const MAX_ELEMENT_GAP_S = 1.5;

export default defineContentScript({
  matches: SITE_MATCHES.appleMusic,
  world: "MAIN",
  runAt: "document_idle",
  main() {
    const music = () => window.MusicKit?.getInstance?.();

    // Position in seconds: the element's when it agrees with MusicKit, else
    // MusicKit's rounded one carried forward smoothly so it doesn't wobble
    let coarse: { seconds: number; at: number; playing: boolean } | null = null;
    const positionSeconds = (mk: MusicKitInstance, playing: boolean): number => {
      const rounded = mk.currentPlaybackTime ?? 0;
      const element = mediaElement();
      if (
        element &&
        Number.isFinite(element.currentTime) &&
        Math.abs(element.currentTime - rounded) <= MAX_ELEMENT_GAP_S
      ) {
        coarse = null;
        return element.currentTime;
      }
      const now = performance.now();
      if (coarse && coarse.playing === playing) {
        const estimate = coarse.seconds + (playing ? (now - coarse.at) / 1000 : 0);
        // Within rounding of the estimate: keep the smooth estimate
        if (Math.abs(estimate - rounded) <= 0.6) {
          coarse = { seconds: estimate, at: now, playing };
          return estimate;
        }
      }
      coarse = { seconds: rounded, at: now, playing };
      return rounded;
    };

    const report = runMainWorldReporter(
      APPLE_MUSIC_CHANNEL,
      () => {
        const mk = music();
        const item = mk?.nowPlayingItem;
        const id = item ? catalogId(item) : null;
        if (!mk || !item || !id) return { track: null, playback: null };
        const durationMs =
          item.attributes?.durationInMillis ??
          (item.playbackDuration ? item.playbackDuration : undefined);
        return {
          track: {
            platform: "apple",
            id,
            title: item.attributes?.name ?? item.title,
            artist: item.attributes?.artistName ?? item.artistName,
            durationMs,
          },
          playback: {
            positionMs: positionSeconds(mk, Boolean(mk.isPlaying)) * 1000,
            playing: Boolean(mk.isPlaying),
          },
        };
      },
      (positionMs) => {
        void music()?.seekToTime?.(positionMs / 1000);
      },
    );

    // MusicKit loads lazily, after this script, and can be replaced: hook the
    // events of whichever instance is current
    let hooked: MusicKitInstance | null = null;
    // The media element too, so a seek lands at once; it can be replaced
    let hookedElement: HTMLMediaElement | null = null;
    const hook = () => {
      const element = mediaElement();
      if (element && element !== hookedElement) {
        hookedElement = element;
        for (const name of ["seeked", "play", "pause", "ratechange"]) {
          element.addEventListener(name, report);
        }
      }
      const mk = music();
      if (!mk?.addEventListener || mk === hooked) return;
      hooked = mk;
      for (const name of [
        "playbackStateDidChange",
        "nowPlayingItemDidChange",
        "metadataDidChange",
      ]) {
        mk.addEventListener(name, report);
      }
      report();
    };
    const fast = setInterval(hook, 250);
    setTimeout(() => {
      clearInterval(fast);
      setInterval(hook, 2000);
    }, 60_000);
  },
});
