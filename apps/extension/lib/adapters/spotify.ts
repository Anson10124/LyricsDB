import type { SiteAdapter } from "../adapter";
import { listenToMainWorld } from "../main-bridge";

export const SPOTIFY_CHANNEL = "spotify";

function scrollsVertically(element: Element) {
  const { overflowY } = getComputedStyle(element);
  return overflowY === "auto" || overflowY === "scroll";
}

/**
 * Spotify. The song and position come from the main world (the hidden media
 * element, the now-playing links). The lyrics view fills the main view: the
 * player goes into its scrolling area, which has a fixed height.
 */
export function createSpotifyAdapter(): SiteAdapter {
  let bridge: ReturnType<typeof listenToMainWorld> | null = null;

  return {
    site: "spotify",
    start(onChange) {
      bridge = listenToMainWorld(SPOTIFY_CHANNEL, onChange);
      return () => bridge?.stop();
    },
    getTrack: () => bridge?.track() ?? null,
    getPlayback: () => bridge?.playback() ?? null,
    seek: (positionMs) => bridge?.seek(positionMs),
    findLyricsHost() {
      const main = document.querySelector<HTMLElement>(".main-view-container");
      if (!main) return null;
      const line = main.querySelector('[data-testid="lyrics-line"]');
      const pressed = document.querySelector('[data-testid="lyrics-button"][aria-pressed="true"]');
      if (!line && !pressed) return null;

      // The scrolling area around the lyrics (still found while they are hidden)
      for (let node = line?.parentElement; node && node !== main; node = node.parentElement) {
        if (scrollsVertically(node)) return node;
      }
      // A song without Spotify lyrics: the view's own scrolling area
      return main.querySelector<HTMLElement>(
        "[data-overlayscrollbars-viewport], .os-viewport, [data-testid='main-view-scroll']",
      );
    },
  };
}
