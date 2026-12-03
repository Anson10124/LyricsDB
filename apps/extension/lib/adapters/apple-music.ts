import type { SiteAdapter } from "../adapter";
import { listenToMainWorld } from "../main-bridge";

export const APPLE_MUSIC_CHANNEL = "apple-music";

/**
 * Apple Music. The song and position come from the page's MusicKit instance
 * (read in the main world). The lyrics are drawn by an <amp-lyrics> element
 * (in a shadow root) inside the lyrics side panel or the fullscreen lyrics view;
 * the player goes beside it so the panel's own header and close button stay.
 */
export function createAppleMusicAdapter(): SiteAdapter {
  let bridge: ReturnType<typeof listenToMainWorld> | null = null;

  return {
    site: "appleMusic",
    start(onChange) {
      bridge = listenToMainWorld(APPLE_MUSIC_CHANNEL, onChange);
      return () => bridge?.stop();
    },
    getTrack: () => bridge?.track() ?? null,
    getPlayback: () => bridge?.playback() ?? null,
    seek: (positionMs) => bridge?.seek(positionMs),
    findLyricsHost() {
      const fullscreen = document.querySelector<HTMLElement>(
        '[data-testid="lyrics-fullscreen-modal"]:not(.is-lyrics-off)',
      );
      const sidebar = document.querySelector<HTMLElement>('[data-testid="lyrics-sidebar"]');
      const container = fullscreen ?? sidebar;
      if (!container || container.offsetParent === null) return null;
      const lyrics = container.querySelector("amp-lyrics");
      // Once mounted, amp-lyrics sits hidden next to the player's root
      return (lyrics?.parentElement as HTMLElement | null) ?? container;
    },
    // The lyrics sidebar takes its height from the lyrics and sits in a
    // scrolling box that stops short of the panel's bottom; the side panel
    // around both is fixed to the window's full height
    lyricsFrame: (host) =>
      host.closest<HTMLElement>('[data-testid="side-panel"]') ??
      host.closest<HTMLElement>('[data-testid="lyrics-fullscreen-modal"]'),
  };
}
