import type { SiteAdapter } from "../adapter";
import { listenToMainWorld } from "../main-bridge";

export const YOUTUBE_MUSIC_CHANNEL = "youtube-music";

const LYRICS_PAGE_TYPE = "MUSIC_PAGE_TYPE_TRACK_LYRICS";
// Player page states in which its tabs are on screen
const OPEN_STATES = new Set(["PLAYER_PAGE_OPEN", "FULLSCREEN", "MINIPLAYER_IN_PLAYER_PAGE"]);

// The Lyrics tab header (Up next, Lyrics, Related)
function lyricsTabHeader(): HTMLElement | null {
  const tabs = document.querySelectorAll<HTMLElement>(
    "ytmusic-player-page .tab-header, ytmusic-player-page tp-yt-paper-tab",
  );
  return tabs[1] ?? null;
}

/**
 * YouTube Music. The song and position come from the page's player
 * (#movie_player, read in the main world). The lyrics live in the player
 * page's #tab-renderer, which Up next and Related share: it is only touched
 * while its page type is the lyrics one.
 */
export function createYouTubeMusicAdapter(): SiteAdapter {
  let bridge: ReturnType<typeof listenToMainWorld> | null = null;

  return {
    site: "youtubeMusic",
    start(onChange) {
      bridge = listenToMainWorld(YOUTUBE_MUSIC_CHANNEL, onChange);
      // YouTube Music disables the Lyrics tab for songs it has no lyrics for,
      // which LyricsDB may still have
      const enableTab = setInterval(() => {
        const tab = lyricsTabHeader();
        if (tab?.hasAttribute("disabled")) {
          tab.removeAttribute("disabled");
          tab.setAttribute("aria-disabled", "false");
        }
      }, 1000);
      return () => {
        clearInterval(enableTab);
        bridge?.stop();
      };
    },
    getTrack: () => bridge?.track() ?? null,
    getPlayback: () => bridge?.playback() ?? null,
    seek: (positionMs) => bridge?.seek(positionMs),
    findLyricsHost() {
      const page = document.querySelector<HTMLElement>("ytmusic-player-page#player-page, ytmusic-player-page");
      const state = page?.getAttribute("player-ui-state");
      if (!page || (state && !OPEN_STATES.has(state))) return null;
      const host = page.querySelector<HTMLElement>("#tab-renderer");
      if (host?.getAttribute("page-type") !== LYRICS_PAGE_TYPE) return null;
      return host.offsetParent !== null ? host : null;
    },
  };
}
