// Messages between a site's main-world script (which can see the page's own
// player objects) and the extension's isolated content script, over
// window.postMessage. Kept free of extension APIs: the main world has none.
//
// The page could read or fake these, but they only describe the page's own
// player, which it controls anyway.

import type { Playback, TrackInfo } from "./adapter";

const TAG = "__lyricsdbBridge";

export interface BridgeState {
  track: TrackInfo | null;
  playback: Playback | null;
}

type BridgeMessage =
  | { [TAG]: string; kind: "state"; state: BridgeState }
  | { [TAG]: string; kind: "seek"; positionMs: number };

function isBridgeMessage(data: unknown, channel: string): data is BridgeMessage {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as Record<string, unknown>)[TAG] === channel
  );
}

// ---- Main world ----

export function publishState(channel: string, state: BridgeState) {
  window.postMessage({ [TAG]: channel, kind: "state", state }, location.origin);
}

export function onSeekCommand(channel: string, handler: (positionMs: number) => void) {
  window.addEventListener("message", (event) => {
    if (event.source !== window || !isBridgeMessage(event.data, channel)) return;
    if (event.data.kind === "seek") handler(event.data.positionMs);
  });
}

// ---- Isolated world ----

/**
 * The latest state the main-world script reported, stamped with when it came
 * so the position can be carried forward between reports.
 */
export function listenToMainWorld(channel: string, onState: () => void) {
  let latest: (BridgeState & { at: number }) | null = null;
  const onMessage = (event: MessageEvent) => {
    if (event.source !== window || !isBridgeMessage(event.data, channel)) return;
    if (event.data.kind !== "state") return;
    const previous = latest;
    latest = { ...event.data.state, at: performance.now() };
    const changed =
      previous?.track?.id !== latest.track?.id ||
      previous?.playback?.playing !== latest.playback?.playing ||
      // A jump that elapsed time can't explain is a seek
      Math.abs(
        (latest.playback?.positionMs ?? 0) -
          ((previous?.playback?.positionMs ?? 0) +
            (previous?.playback?.playing ? latest.at - previous.at : 0)),
      ) > 1000;
    if (changed) onState();
  };
  window.addEventListener("message", onMessage);

  return {
    track: () => latest?.track ?? null,
    playback: (): Playback | null => {
      if (!latest?.playback) return null;
      const { positionMs, playing } = latest.playback;
      return {
        positionMs: playing ? positionMs + (performance.now() - latest.at) : positionMs,
        playing,
      };
    },
    seek: (positionMs: number) => {
      window.postMessage({ [TAG]: channel, kind: "seek", positionMs }, location.origin);
    },
    stop: () => window.removeEventListener("message", onMessage),
  };
}
