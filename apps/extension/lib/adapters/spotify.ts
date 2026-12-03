import type { SiteAdapter } from "../adapter";
import { listenToMainWorld } from "../main-bridge";

export const SPOTIFY_CHANNEL = "spotify";

// The lyrics preview card in the Now Playing view (the right-hand panel)
const PREVIEW_CARD = '[data-testid="lyrics-npv-section"]';
const LYRICS_LINE = '[data-testid="lyrics-line"]';
const SCROLL_AREA = "[data-overlayscrollbars-viewport], .os-viewport, [data-testid='main-view-scroll']";
// Set by Spotify on the full lyrics view, with the song's other lyrics colours
const BACKGROUND_VAR = "--lyrics-color-background";

function scrollsVertically(element: Element) {
  const { overflowY } = getComputedStyle(element);
  return overflowY === "auto" || overflowY === "scroll";
}

function isVisible(element: HTMLElement) {
  return element.offsetParent !== null && element.clientHeight > 0;
}

// The full lyrics view, opened with the lyrics button: its scrolling area
function fullLyricsView(): HTMLElement | null {
  const line = [...document.querySelectorAll(LYRICS_LINE)].find(
    (candidate) => !candidate.closest(PREVIEW_CARD),
  );
  const pressed = document.querySelector('[data-testid="lyrics-button"][aria-pressed="true"]');
  if (!line && !pressed) return null;

  // The scrolling area around the lyrics (still found while they are hidden)
  for (let node = line?.parentElement; node && node !== document.body; node = node.parentElement) {
    if (scrollsVertically(node)) return node;
  }
  // A song without Spotify lyrics: the view shows other things in the same
  // place, the largest scrolling area outside the library and side panels
  let largest: HTMLElement | null = null;
  for (const area of document.querySelectorAll<HTMLElement>(SCROLL_AREA)) {
    if (area.closest("nav, aside") || !isVisible(area)) continue;
    if (!largest || area.clientWidth * area.clientHeight > largest.clientWidth * largest.clientHeight) {
      largest = area;
    }
  }
  return largest;
}

// The box holding the lines in the Now Playing view's lyrics card: the card's
// child between its title and its button. It clips the lines, which sit in it
// directly in the short card and inside a taller block in the large one.
function previewCardLyrics(): HTMLElement | null {
  const card = document.querySelector<HTMLElement>(PREVIEW_CARD);
  if (!card || !isVisible(card)) return null;
  const line = card.querySelector(LYRICS_LINE);
  if (!line) return null;
  return (
    [...card.children].find(
      (child): child is HTMLElement => child instanceof HTMLElement && child.contains(line),
    ) ?? null
  );
}

/**
 * Spotify. The song and position come from the main world (the hidden media
 * element, the now-playing links). The player goes into the full lyrics view's
 * scrolling area, which has a fixed height, or else into the lyrics card of the
 * Now Playing view.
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
    findLyricsHost: () => fullLyricsView() ?? previewCardLyrics(),
    // The lyrics card's box scrolls its lines (in the large card), so the
    // player is laid over the box, positioned against the card itself
    lyricsOverlay: (host) => host.parentElement?.closest<HTMLElement>(PREVIEW_CARD) ?? null,
    // The full view's colour, which Spotify paints behind the lines
    rootVars(host) {
      const themed = host.querySelector<HTMLElement>(`[style*="${BACKGROUND_VAR}"]`);
      const background = themed && getComputedStyle(themed).getPropertyValue(BACKGROUND_VAR).trim();
      return background ? { "--lyricsdb-spotify-background": background } : null;
    },
    // The lyrics card takes its height from Spotify's lines, up to a maximum:
    // they stay in place, unseen, so the card keeps its size, and its title and
    // "Show more" button stay. The full view keeps Spotify's colour (the embed
    // keeps its lines in a centred column of its own).
    style: `
${PREVIEW_CARD} .lyricsdb-host.lyricsdb-active > :not(.lyricsdb-root) { display: block !important; visibility: hidden !important; }
.lyricsdb-host[data-overlayscrollbars-viewport] > .lyricsdb-root { background: var(--lyricsdb-spotify-background, transparent); }
`,
  };
}
