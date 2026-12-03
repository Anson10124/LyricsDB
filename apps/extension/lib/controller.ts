import { browser } from "wxt/browser";
import type { ContentScriptContext } from "#imports";
import {
  hostMsg,
  parseEmbedMessage,
  type EmbedMessage,
  type HostMessageBody,
} from "@repo/embed-protocol";
import type { SiteAdapter, TrackInfo } from "./adapter";
import { newRelayToken, relayPortName } from "./relay";
import { embedConfig, loadSettings, watchSettings, type Settings } from "./settings";

// How often the page is checked for the lyrics panel and a new song
const TICK_MS = 250;
// Position reports while playing; play, pause and seek are sent at once
const HEARTBEAT_MS = 500;
// A song is looked up only once it has been playing this long, so skipping
// through a playlist doesn't fire a lookup per song
const SETTLE_MS = 1000;

// States in which the embed has something to show; otherwise the site's own
// lyrics come back
const SHOWING = new Set(["loading", "ready"]);

const STYLE = `
.lyricsdb-host.lyricsdb-active > :not(.lyricsdb-root) { display: none !important; }
.lyricsdb-host:not(.lyricsdb-active) > .lyricsdb-root { display: none !important; }
.lyricsdb-root { position: relative; width: 100%; height: 100%; min-height: 320px; flex: 1 1 auto; }
.lyricsdb-root > iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: transparent; color-scheme: normal; }
`;

function trackKey(track: TrackInfo | null) {
  return track ? `${track.platform}:${track.id}` : null;
}

interface Mount {
  host: HTMLElement;
  root: HTMLDivElement;
  port: Browser.runtime.Port | null;
}

/**
 * Runs the extension on one music site: puts the LyricsDB player in place of
 * the site's lyrics whenever they are on screen, and keeps it told which song
 * plays and where.
 */
export async function runController(adapter: SiteAdapter, ctx: ContentScriptContext) {
  let settings: Settings = await loadSettings();
  let mount: Mount | null = null;

  // The song as last seen, and since when, until it has settled
  let seenKey: string | null = null;
  let seenSince = 0;
  // The song the embed was told about
  let sentTrack: TrackInfo | null = null;
  let lastTimeSentAt = 0;

  const style = document.createElement("style");
  style.textContent = STYLE + (adapter.style ?? "");
  (document.head ?? document.documentElement).append(style);

  const send = (body: HostMessageBody) => {
    mount?.port?.postMessage(hostMsg(body));
  };

  const sendTime = () => {
    const playback = adapter.getPlayback();
    if (!playback || !sentTrack) return;
    lastTimeSentAt = performance.now();
    send({
      type: "time",
      positionMs: Math.max(0, playback.positionMs),
      playing: playback.playing,
    });
  };

  const sendConfig = () => {
    send(embedConfig(settings));
  };

  const sendTrack = () => {
    if (sentTrack) {
      const { platform, id, title, artist, durationMs } = sentTrack;
      send({ type: "track", platform, id, title, artist, durationMs });
      sendTime();
    } else {
      send({ type: "clear" });
    }
  };

  const setShowing = (showing: boolean) => {
    mount?.host.classList.toggle("lyricsdb-active", showing);
    fitHeight();
  };

  // Where the site's lyrics host has no height of its own, lay the player over
  // the frame the adapter names: from the host's top-left corner down to the
  // frame's bottom, positioned against the frame itself so a scrolling box in
  // between can't cut it off. Where the host scrolls its own lines, lay it
  // over the host's box instead, positioned against the ancestor named.
  const fitHeight = () => {
    if (!mount || (!adapter.lyricsFrame && !adapter.lyricsOverlay)) return;
    const { root, host } = mount;
    const active = host.classList.contains("lyricsdb-active");
    const overlay = active ? (adapter.lyricsOverlay?.(host) ?? null) : null;
    const frame = active && !overlay ? (adapter.lyricsFrame?.(host) ?? null) : null;
    const anchor = overlay ?? frame;
    const set = (name: string, value: string | null) => {
      if (value === null) root.style.removeProperty(name);
      else if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
    };
    const reset = () => {
      for (const name of ["position", "top", "left", "width", "bottom", "height", "min-height"]) {
        set(name, null);
      }
    };
    if (!anchor) {
      reset();
      return;
    }

    set("position", "absolute");
    if (root.offsetParent === anchor) {
      const a = anchor.getBoundingClientRect();
      const h = host.getBoundingClientRect();
      set("top", `${Math.round(h.top - a.top - anchor.clientTop)}px`);
      set("left", `${Math.round(h.left - a.left - anchor.clientLeft)}px`);
      set("width", `${Math.round(h.width)}px`);
      set("bottom", overlay ? "auto" : "0px");
      set("height", overlay ? `${Math.round(h.height)}px` : "auto");
      set("min-height", "0px");
      return;
    }

    reset();
    if (overlay) return;
    // Something positioned sits in between: stay in the flow and reach down
    // to the frame's bottom (or the window's) instead
    if (!frame) return;
    const bottom = Math.min(frame.getBoundingClientRect().bottom, window.innerHeight);
    const height = Math.max(200, Math.round(bottom - root.getBoundingClientRect().top));
    set("height", `${height}px`);
    set("min-height", "0px");
  };

  // Custom properties the adapter reads from the site's page, kept up to date
  // on the player's root for the adapter's own CSS
  let rootVarNames: string[] = [];
  const applyRootVars = () => {
    if (!mount || !adapter.rootVars) return;
    const { root, host } = mount;
    const vars = adapter.rootVars(host) ?? {};
    for (const [name, value] of Object.entries(vars)) {
      if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
    }
    for (const name of rootVarNames) {
      if (!(name in vars)) root.style.removeProperty(name);
    }
    rootVarNames = Object.keys(vars);
  };

  const onEmbedMessage = (message: EmbedMessage) => {
    switch (message.type) {
      case "ready":
        sendConfig();
        sendTrack();
        break;
      case "status": {
        // A late answer about an earlier song is ignored
        if (
          message.id &&
          trackKey(sentTrack) !== `${message.platform}:${message.id}`
        ) {
          return;
        }
        setShowing(SHOWING.has(message.state));
        break;
      }
      case "seek":
        adapter.seek(message.positionMs);
        ctx.setTimeout(sendTime, 150);
        break;
    }
  };

  const unmount = () => {
    if (!mount) return;
    mount.port?.disconnect();
    mount.root.remove();
    mount.host.classList.remove("lyricsdb-host", "lyricsdb-active");
    mount = null;
    rootVarNames = [];
  };

  const mountInto = (host: HTMLElement) => {
    const token = newRelayToken();
    const root = document.createElement("div");
    root.className = "lyricsdb-root";
    const frame = document.createElement("iframe");
    frame.title = "LyricsDB lyrics";
    frame.src = `${browser.runtime.getURL("/host.html")}#${token}`;
    root.append(frame);

    const current: Mount = { host, root, port: null };
    mount = current;
    host.classList.add("lyricsdb-host");
    host.prepend(root);

    // The relay page listens as soon as it has loaded
    frame.addEventListener("load", () => {
      if (mount !== current) return;
      current.port?.disconnect();
      const port = browser.runtime.connect({ name: relayPortName(token) });
      current.port = port;
      port.onMessage.addListener((data: unknown) => {
        const message = parseEmbedMessage(data);
        if (message && mount === current) onEmbedMessage(message);
      });
      port.onDisconnect.addListener(() => {
        if (current.port === port) current.port = null;
      });
      sendConfig();
      sendTrack();
    });
  };

  const tick = () => {
    if (!settings.sites[adapter.site]) {
      unmount();
      return;
    }

    // Follow the lyrics panel, which the site may open, close or re-render
    const host = adapter.findLyricsHost();
    if (mount && (mount.host !== host || !mount.host.isConnected || !mount.root.isConnected)) {
      unmount();
    }
    if (host && !mount) mountInto(host);
    fitHeight();
    applyRootVars();

    // Tell the embed about a new song once it has settled
    const track = adapter.getTrack();
    const key = trackKey(track);
    const now = performance.now();
    if (key !== seenKey) {
      seenKey = key;
      seenSince = now;
    }
    if (key !== trackKey(sentTrack) && now - seenSince >= SETTLE_MS) {
      sentTrack = track;
      // Nothing to show until the embed answers for the new song
      setShowing(false);
      sendTrack();
    }

    if (adapter.getPlayback()?.playing && now - lastTimeSentAt >= HEARTBEAT_MS) {
      sendTime();
    }
  };

  const stopAdapter = adapter.start(() => {
    sendTime();
  });
  const interval = ctx.setInterval(tick, TICK_MS);
  ctx.addEventListener(window, "resize", fitHeight);
  tick();

  const stopWatching = watchSettings((next) => {
    const serverChanged = next.serverUrl !== settings.serverUrl;
    settings = next;
    sendConfig();
    // A different server needs a fresh relay page
    if (serverChanged) unmount();
    tick();
  });

  ctx.onInvalidated(() => {
    clearInterval(interval);
    stopAdapter();
    stopWatching();
    unmount();
    style.remove();
  });
}
