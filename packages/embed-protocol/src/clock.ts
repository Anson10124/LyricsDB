// Helpers for following a playback position reported from elsewhere, such as a
// host page's music player. Times are in milliseconds.

export interface ClockSample {
  positionMs: number;
  // When the position was true, on the local performance.now() clock
  atMs: number;
  playing: boolean;
}

// Corrections smaller than this are drift: the local clock is nudged quietly.
// Bigger ones are seeks, which make the lyrics jump to the new spot.
export const DRIFT_TOLERANCE_MS = 250;

// Where a sample says playback is at `nowMs`
export function positionAt(sample: ClockSample, nowMs: number): number {
  if (!sample.playing) return sample.positionMs;
  return sample.positionMs + Math.max(0, nowMs - sample.atMs);
}

// Whether a reported position only corrects drift in the local clock, so the
// lyrics should keep flowing instead of jumping. A change between playing and
// paused, or a large gap, is never drift.
export function isDrift(
  local: { positionMs: number; playing: boolean },
  reported: { positionMs: number; playing: boolean },
  toleranceMs = DRIFT_TOLERANCE_MS,
): boolean {
  return (
    local.playing === reported.playing &&
    Math.abs(local.positionMs - reported.positionMs) <= toleranceMs
  );
}
