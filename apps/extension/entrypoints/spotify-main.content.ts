// Main world on Spotify, from the very start of the page. Spotify plays through
// a media element it creates but never adds to the page, so createElement is
// wrapped to catch it; that element gives an exact position. Under Spotify
// Connect (playing on another device) there is none, and the seek bar is read.
import { defineContentScript } from "#imports";
import { SITE_MATCHES } from "@/lib/sites";
import { runMainWorldReporter } from "@/lib/poll-main";
import { SPOTIFY_CHANNEL } from "@/lib/adapters/spotify";

const TRACK_ID = /^[A-Za-z0-9]{22}$/;

// The ID from a link to a track: /track/<id>, or a spotify:track:<id> URI in its query
function trackIdFromHref(href: string | null): string | null {
  if (!href) return null;
  try {
    const url = new URL(href, location.origin);
    for (const value of url.searchParams.values()) {
      const match = /spotify:track:([A-Za-z0-9]{22})/.exec(value);
      if (match?.[1]) return match[1];
    }
    const path = /\/track\/([A-Za-z0-9]{22})/.exec(url.pathname);
    return path?.[1] ?? null;
  } catch {
    return null;
  }
}

function nowPlayingWidget(): Element | null {
  return document.querySelector(
    '[data-testid="now-playing-widget"], [data-testid="now-playing-widget-v2"]',
  );
}

function nowPlayingTitle(): string | null {
  const widget = nowPlayingWidget();
  const title = widget?.querySelector(
    '[data-testid="context-item-info-title"], [data-testid="context-item-link"]',
  );
  return title?.textContent?.trim() || null;
}

function nowPlayingArtist(): string | null {
  const artists = nowPlayingWidget()?.querySelectorAll(
    '[data-testid="context-item-info-artist"], [data-testid="context-item-info-subtitles"] a',
  );
  if (!artists?.length) return null;
  return [...new Set([...artists].map((a) => a.textContent?.trim()).filter(Boolean))].join(", ");
}

function progressInput(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(
    '[data-testid="playback-progressbar"] input[type="range"]',
  );
}

export default defineContentScript({
  matches: SITE_MATCHES.spotify,
  world: "MAIN",
  runAt: "document_start",
  main() {
    // ---- The media element ----
    let media: HTMLMediaElement | null = null;
    const created = new WeakSet<HTMLMediaElement>();
    const watch = (element: HTMLMediaElement) => {
      if (created.has(element)) return;
      created.add(element);
      // Spotify makes probe elements too; the one that plays is the player
      element.addEventListener("play", () => {
        media = element;
        report();
      });
      for (const type of ["pause", "seeked", "ended", "loadedmetadata"]) {
        element.addEventListener(type, () => {
          if (media === element) report();
        });
      }
    };
    const originalCreate = Document.prototype.createElement;
    Document.prototype.createElement = function createElement(
      this: Document,
      tagName: string,
      options?: ElementCreationOptions,
    ) {
      const element = originalCreate.call(this, tagName, options);
      if (element instanceof HTMLMediaElement) watch(element);
      return element;
    } as typeof Document.prototype.createElement;

    // ---- The song ID ----
    // From the now-playing links when they name the track. Otherwise from the
    // lyrics request Spotify makes for the song on screen, kept only while
    // the song shown in the player stays the same.
    let lyricsRequest: { id: string; title: string | null } | null = null;
    const originalFetch = window.fetch;
    window.fetch = function fetch(this: typeof window, ...args: Parameters<typeof window.fetch>) {
      try {
        const input = args[0];
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const match = /\/color-lyrics\/v2\/track\/([A-Za-z0-9]{22})/.exec(url);
        if (match?.[1]) lyricsRequest = { id: match[1], title: nowPlayingTitle() };
      } catch {
        // Never get in the way of the request
      }
      return originalFetch.apply(this, args);
    } as typeof window.fetch;

    const trackId = (): string | null => {
      const widget = nowPlayingWidget();
      const links = widget
        ? [
            ...widget.querySelectorAll<HTMLAnchorElement>(
              'a[data-testid="context-link"], a[data-testid="cover-art-link"], a[href*="track"]',
            ),
          ]
        : [];
      const contextLink = document.querySelector<HTMLAnchorElement>('[data-testid="context-link"]');
      if (contextLink) links.unshift(contextLink);
      for (const link of links) {
        const id = trackIdFromHref(link.getAttribute("href"));
        if (id) return id;
      }
      if (lyricsRequest && lyricsRequest.title === nowPlayingTitle()) return lyricsRequest.id;
      return null;
    };

    // ---- Playing state without a local element ----
    // The play/pause button's label is translated, but its icon isn't
    const pauseIconShown = () => {
      const path = document
        .querySelector('[data-testid="control-button-playpause"] svg path')
        ?.getAttribute("d");
      return Boolean(path && (path.startsWith("M2.7 1a.7.7") || path.startsWith("M5.7 3a")));
    };

    const report = runMainWorldReporter(
      SPOTIFY_CHANNEL,
      () => {
        const id = trackId();
        if (!id || !TRACK_ID.test(id)) return { track: null, playback: null };
        const input = progressInput();
        const local = media && !media.ended && Number.isFinite(media.currentTime) ? media : null;
        const positionMs = local ? local.currentTime * 1000 : Number(input?.value ?? 0);
        const durationMs = local && Number.isFinite(local.duration)
          ? local.duration * 1000
          : Number(input?.max) || undefined;
        return {
          track: {
            platform: "spotify",
            id,
            title: nowPlayingTitle() ?? undefined,
            artist: nowPlayingArtist() ?? undefined,
            durationMs,
          },
          playback: {
            positionMs,
            playing: local ? !local.paused : pauseIconShown(),
          },
        };
      },
      (positionMs) => {
        if (media && !media.ended) {
          media.currentTime = positionMs / 1000;
          return;
        }
        // Spotify Connect: move the seek bar the way a drag would
        const input = progressInput();
        if (!input) return;
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setValue?.call(input, String(Math.round(positionMs)));
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      },
    );
  },
});
