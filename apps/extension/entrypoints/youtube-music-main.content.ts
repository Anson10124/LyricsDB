// Main world on YouTube Music: reads the page's own player
import { defineContentScript } from "#imports";
import { SITE_MATCHES } from "@/lib/sites";
import { runMainWorldReporter } from "@/lib/poll-main";
import { YOUTUBE_MUSIC_CHANNEL } from "@/lib/adapters/youtube-music";

interface YouTubeMusicPlayer extends HTMLElement {
  getVideoData?: () => { video_id?: string; title?: string; author?: string };
  seekTo?: (seconds: number, allowSeekAhead: boolean) => void;
}

export default defineContentScript({
  matches: SITE_MATCHES.youtubeMusic,
  world: "MAIN",
  runAt: "document_idle",
  main() {
    const player = () => document.getElementById("movie_player") as YouTubeMusicPlayer | null;
    const video = () => player()?.querySelector("video") ?? document.querySelector("video");

    const report = runMainWorldReporter(
      YOUTUBE_MUSIC_CHANNEL,
      () => {
        const element = player();
        const media = video();
        const data = element?.getVideoData?.();
        // Ads play in the same player
        const isAd = element?.classList.contains("ad-showing") ?? false;
        if (!element || !media || !data?.video_id || isAd) {
          return { track: null, playback: null };
        }
        return {
          track: {
            platform: "youtube",
            id: data.video_id,
            title: data.title,
            artist: data.author,
            durationMs: Number.isFinite(media.duration) ? media.duration * 1000 : undefined,
          },
          playback: {
            positionMs: media.currentTime * 1000,
            playing: !media.paused && !media.ended,
          },
        };
      },
      (positionMs) => {
        const element = player();
        if (element?.seekTo) element.seekTo(positionMs / 1000, true);
        else {
          const media = video();
          if (media) media.currentTime = positionMs / 1000;
        }
      },
    );

    // Media events don't bubble, but they can be caught on the way down
    for (const type of ["play", "pause", "seeked", "loadedmetadata", "ended"]) {
      document.addEventListener(type, report, true);
    }
  },
});
