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

export default defineContentScript({
  matches: SITE_MATCHES.appleMusic,
  world: "MAIN",
  runAt: "document_idle",
  main() {
    const music = () => window.MusicKit?.getInstance?.();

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
            positionMs: (mk.currentPlaybackTime ?? 0) * 1000,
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
    const hook = () => {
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
