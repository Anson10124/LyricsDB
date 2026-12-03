import { publishState, onSeekCommand, type BridgeState } from "./main-bridge";

// Main-world helper: reports the player's state on every change and a few
// times a second while it plays, and carries out seek commands
export function runMainWorldReporter(
  channel: string,
  read: () => BridgeState,
  seek: (positionMs: number) => void,
  { intervalMs = 250 }: { intervalMs?: number } = {},
) {
  let last = "";
  const report = () => {
    let state: BridgeState;
    try {
      state = read();
    } catch {
      state = { track: null, playback: null };
    }
    const key = JSON.stringify([
      state.track?.id,
      state.playback?.playing,
      // Rounded so a steadily playing song doesn't count as a change every time
      Math.round((state.playback?.positionMs ?? 0) / 1000),
    ]);
    // Always sent while playing, to keep the isolated side's estimate fresh
    if (key !== last || state.playback?.playing) {
      last = key;
      publishState(channel, state);
    }
  };
  setInterval(report, intervalMs);
  onSeekCommand(channel, (positionMs) => {
    try {
      seek(positionMs);
    } catch {
      // The player went away; the next report says so
    }
    setTimeout(report, 50);
  });
  return report;
}
