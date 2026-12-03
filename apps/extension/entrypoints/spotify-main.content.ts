// Main world on Spotify, from the very start of the page. Spotify plays through
// a media element it creates but never adds to the page, so createElement is
// wrapped to catch it; that element gives an exact position. Where there is
// none to be found (Spotify Connect, playing on another device), the seek bar
// is read.
import { defineContentScript } from "#imports";
import { SITE_MATCHES } from "@/lib/sites";
import { runMainWorldReporter } from "@/lib/poll-main";
import { SPOTIFY_CHANNEL } from "@/lib/adapters/spotify";

const TRACK_ID = /^[A-Za-z0-9]{22}$/;
const TRACK_URI = /^spotify:track:([A-Za-z0-9]{22})$/;
// Lyrics requests remembered at most, for the songs queued up next
const MAX_LYRICS_REQUESTS = 50;
// Media elements remembered at most (Spotify makes a few to probe formats)
const MAX_MEDIA = 32;
// How far a media element's length may be from the song's on the seek bar
const DURATION_TOLERANCE_MS = 3000;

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

// What album covers have in common across sizes: an i.scdn.co image ID is a
// 16-character size code followed by the picture's own 24 characters
function coverKey(url: string | null | undefined): string | null {
  const match = /\/image\/([0-9a-f]{40})/.exec(url ?? "");
  return match?.[1]?.slice(16) ?? null;
}

interface Fiber {
  return: Fiber | null;
  memoizedProps: unknown;
}

// A spotify:track: URI anywhere in a React component's props, searched to a
// limited depth and size
function findTrackUri(value: unknown, depth: number, budget: { left: number }): string | null {
  if (--budget.left < 0) return null;
  if (typeof value === "string") return TRACK_URI.exec(value)?.[1] ?? null;
  if (!value || typeof value !== "object" || depth > 8 || "$$typeof" in value) return null;
  for (const [key, child] of Object.entries(value)) {
    if (key === "children" || key === "_owner") continue;
    const id = findTrackUri(child, depth + 1, budget);
    if (id) return id;
  }
  return null;
}

// The song the now-playing widget was drawn for, from the React components
// around it (it names the song for Spotify's own usage logging)
function trackIdFromReact(widget: Element): string | null {
  const key = Object.keys(widget).find((name) => name.startsWith("__reactFiber$"));
  let fiber = key ? (widget as unknown as Record<string, Fiber | undefined>)[key] : undefined;
  const budget = { left: 2000 };
  for (let level = 0; fiber && level < 8; level++, fiber = fiber.return ?? undefined) {
    try {
      const id = findTrackUri(fiber.memoizedProps, 0, budget);
      if (id) return id;
    } catch {
      // A getter that throws: look further up
    }
  }
  return null;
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
    '[data-testid="context-item-info-artist"], [data-testid="context-item-info-subtitles"] a, [data-testid="now-playing-widget-v2-byline"] a',
  );
  if (!artists?.length) return null;
  return [...new Set([...artists].map((a) => a.textContent?.trim()).filter(Boolean))].join(", ");
}

function progressInput(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(
    '[data-testid="playback-progressbar"] input[type="range"]',
  );
}

// The song's length in ms, from the seek bar
function songLengthMs(): number {
  return Number(progressInput()?.max) || 0;
}

export default defineContentScript({
  matches: SITE_MATCHES.spotify,
  world: "MAIN",
  runAt: "document_start",
  main() {
    // ---- The media element ----
    // The Canvas (the looping video in the Now Playing view) is a media
    // element too, but it sits in the page and lasts a few seconds; Spotify's
    // player is never added to the page and lasts as long as the song
    const created = new Set<HTMLMediaElement>();
    const watch = (element: HTMLMediaElement) => {
      if (created.has(element)) return;
      created.add(element);
      if (created.size > MAX_MEDIA) {
        const oldest = created.values().next().value;
        if (oldest) created.delete(oldest);
      }
      for (const type of ["play", "pause", "seeked", "ended", "loadedmetadata"]) {
        element.addEventListener(type, () => {
          if (element === player()) report();
        });
      }
    };
    const player = (): HTMLMediaElement | null => {
      const lengthMs = songLengthMs();
      let found: HTMLMediaElement | null = null;
      for (const element of created) {
        if (element.isConnected || element.ended || element.readyState === 0) continue;
        if (!Number.isFinite(element.duration)) continue;
        if (lengthMs > 0 && Math.abs(element.duration * 1000 - lengthMs) > DURATION_TOLERANCE_MS) {
          continue;
        }
        if (!found || (found.paused && !element.paused)) found = element;
      }
      return found;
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
    // From the now-playing links when they name the track, or else from the
    // widget's React components. Failing both, from Spotify's lyrics requests:
    // it asks for the playing song's and the next few, each with its album
    // cover, so a request whose cover is the one on screen names the song,
    // unless another song from the same album was asked for too.
    const lyricsRequests = new Map<string, string | null>();
    const originalFetch = window.fetch;
    window.fetch = function fetch(this: typeof window, ...args: Parameters<typeof window.fetch>) {
      try {
        const input = args[0];
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const match = /\/color-lyrics\/v2\/track\/([A-Za-z0-9]{22})(?:\/image\/([^?]+))?/.exec(url);
        if (match?.[1]) {
          lyricsRequests.delete(match[1]);
          lyricsRequests.set(match[1], coverKey(match[2] ? decodeURIComponent(match[2]) : null));
          if (lyricsRequests.size > MAX_LYRICS_REQUESTS) {
            const oldest = lyricsRequests.keys().next().value;
            if (oldest) lyricsRequests.delete(oldest);
          }
        }
      } catch {
        // Never get in the way of the request
      }
      return originalFetch.apply(this, args);
    } as typeof window.fetch;

    const trackIdFromLyricsRequests = (widget: Element): string | null => {
      const cover = coverKey(
        widget.querySelector<HTMLImageElement>('[data-testid="cover-art-image"]')?.src,
      );
      if (!cover) return null;
      const matches = [...lyricsRequests].filter(([, key]) => key === cover);
      return matches.length === 1 ? (matches[0]?.[0] ?? null) : null;
    };

    const trackId = (): string | null => {
      const widget = nowPlayingWidget();
      if (!widget) return null;
      const links = [
        ...widget.querySelectorAll<HTMLAnchorElement>(
          'a[data-testid="context-link"], a[data-testid="cover-art-link"], a[href*="track"]',
        ),
      ];
      const contextLink = document.querySelector<HTMLAnchorElement>('[data-testid="context-link"]');
      if (contextLink) links.unshift(contextLink);
      for (const link of links) {
        const id = trackIdFromHref(link.getAttribute("href"));
        if (id) return id;
      }
      return trackIdFromReact(widget) ?? trackIdFromLyricsRequests(widget);
    };

    // ---- Without a local media element ----
    // The play/pause button's label is translated, but its icon isn't
    const pauseIconShown = () => {
      const path = document
        .querySelector('[data-testid="control-button-playpause"] svg path')
        ?.getAttribute("d");
      return Boolean(path && (path.startsWith("M2.7 1a.7.7") || path.startsWith("M5.7 3a")));
    };

    // The seek bar's range input moves in 5-second steps, so the bar's fill is
    // read instead. While playing, Spotify sets it once a second to where the
    // song is; it is watched so the moment it changes is known exactly.
    let barValue = Number.NaN;
    let barChangedAt = 0;
    let watchedBar: Element | null = null;
    const barValueMs = (bar: HTMLElement): number | null => {
      const lengthMs = songLengthMs();
      const percent = Number.parseFloat(bar.style.getPropertyValue("--progress-bar-transform"));
      return lengthMs > 0 && Number.isFinite(percent) ? (percent / 100) * lengthMs : null;
    };
    const noteBar = (bar: HTMLElement) => {
      const value = barValueMs(bar);
      if (value !== null && value !== barValue) {
        barValue = value;
        barChangedAt = performance.now();
      }
    };
    const barObserver = new MutationObserver((records) => {
      const target = records[0]?.target;
      if (target instanceof HTMLElement) noteBar(target);
    });
    const seekBarPositionMs = (playing: boolean): number => {
      const bar = document.querySelector<HTMLElement>('[data-testid="progress-bar"]');
      if (!bar || barValueMs(bar) === null) return Number(progressInput()?.value ?? 0);
      if (bar !== watchedBar) {
        barObserver.disconnect();
        barObserver.observe(bar, { attributes: true, attributeFilter: ["style"] });
        watchedBar = bar;
      }
      noteBar(bar);
      if (!playing) return barValue;
      const stepMs = Number.parseFloat(bar.style.getPropertyValue("--progress-bar-duration")) || 0;
      // Carried forward between updates, but not past two missed ones
      return barValue + Math.min(performance.now() - barChangedAt, stepMs * 2);
    };

    const report = runMainWorldReporter(
      SPOTIFY_CHANNEL,
      () => {
        const id = trackId();
        if (!id || !TRACK_ID.test(id)) return { track: null, playback: null };
        const local = player();
        const playing = local ? !local.paused : pauseIconShown();
        const positionMs = local ? local.currentTime * 1000 : seekBarPositionMs(playing);
        const durationMs = local ? local.duration * 1000 : songLengthMs() || undefined;
        return {
          track: {
            platform: "spotify",
            id,
            title: nowPlayingTitle() ?? undefined,
            artist: nowPlayingArtist() ?? undefined,
            durationMs,
          },
          playback: { positionMs, playing },
        };
      },
      (positionMs) => {
        const local = player();
        if (local) {
          local.currentTime = positionMs / 1000;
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
