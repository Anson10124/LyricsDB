import type { EmbedPlatform } from "@repo/embed-protocol";
import type { SiteKey } from "./sites";

export interface TrackInfo {
  platform: EmbedPlatform;
  id: string;
  title?: string;
  artist?: string;
  durationMs?: number;
}

export interface Playback {
  positionMs: number;
  playing: boolean;
}

/**
 * What the extension needs from one music site. Everything that depends on the
 * site's page (selectors, player objects) stays in its adapter, so a site that
 * changes its page only needs its own adapter fixed.
 */
export interface SiteAdapter {
  site: SiteKey;
  // Starts watching the page. `onChange` is called on song change, play, pause
  // and seek, so the embed hears about them at once. Returns a stop function.
  start(onChange: () => void): () => void;
  // The song now playing, or null for nothing, an ad or a podcast
  getTrack(): TrackInfo | null;
  getPlayback(): Playback | null;
  seek(positionMs: number): void;
  // The element holding the site's own lyrics while they are on screen
  findLyricsHost(): HTMLElement | null;
  // Where the host has no height of its own once the site's lyrics are hidden:
  // a positioned ancestor (fixed, absolute or relative) whose height doesn't
  // depend on the lyrics. The player is laid over it, from the host's top-left
  // corner down to its bottom edge.
  lyricsFrame?(host: HTMLElement): HTMLElement | null;
  // Where the host scrolls its own content, so a player inside it would scroll
  // away with the lines: a positioned ancestor (not the host) to lay the player
  // over the host's own box against instead. Takes the place of lyricsFrame.
  lyricsOverlay?(host: HTMLElement): HTMLElement | null;
  // CSS custom properties for the player's root, read from the site's page
  // (the colours of its lyrics view, say), for `style` to use
  rootVars?(host: HTMLElement): Record<string, string> | null;
  // CSS added to the page with the controller's own, for a lyrics host that
  // needs more than hiding the site's lyrics and filling the space
  style?: string;
}
