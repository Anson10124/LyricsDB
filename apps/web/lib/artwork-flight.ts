"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";

/**
 * Shared-element transitions for cover art, across pages.
 *
 * A cover is "launched" from where it is (a search result, a stats row), and
 * a copy of it is drawn in a layer that stays mounted while pages change
 * (ArtworkFlightLayer, in the root layout). The copy lifts off and hovers
 * until a cover with the same key appears ("lands"), then springs into its
 * place and hands over to it. The destination may appear at once or only
 * after its data loads; the copy waits either way (up to WAIT_LIMIT_MS).
 *
 * Keys name a destination: a track id, or a placeholder like "pick" for the
 * home page's picked-song card. A flight still in the air can be given a new
 * key (relaunch), and then changes course instead of starting over.
 */

export interface FlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export type FlightStage = "waiting" | "flying" | "landed";

export interface Flight {
  id: number;
  key: string;
  /** Keys whose covers stay hidden while this flight is up: where it set off */
  sources: string[];
  src: string;
  from: FlightRect;
  to?: FlightRect;
  target?: HTMLElement;
  stage: FlightStage;
}

const WAIT_LIMIT_MS = 4000;

let current: Flight | null = null;
let nextId = 1;
let waitTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function set(flight: Flight | null) {
  current = flight;
  if (waitTimer) clearTimeout(waitTimer);
  waitTimer = null;
  if (flight?.stage === "waiting") {
    const id = flight.id;
    waitTimer = setTimeout(() => {
      if (current?.id === id && current.stage === "waiting") set(null);
    }, WAIT_LIMIT_MS);
  }
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => current;
const getServerSnapshot = () => null;

function measure(el: HTMLElement): FlightRect {
  const box = el.getBoundingClientRect();
  return {
    x: box.left,
    y: box.top,
    width: box.width,
    height: box.height,
    radius: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0,
  };
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The image an element shows: the URL already loaded, so the copy is instant */
function shownImage(el: HTMLElement): string | undefined {
  const img = el instanceof HTMLImageElement ? el : el.querySelector("img");
  return img?.currentSrc || img?.src || undefined;
}

/**
 * Sends the cover in `el` toward the cover that will register under `key`.
 * `sourceKey` is the key `el` itself was registered under, if any, so it stays
 * hidden while its copy flies off. A flight already in the air changes course
 * even without `el`: the page may move on before the cover it was heading for
 * ever appears.
 */
export function launchFlight(
  el: HTMLElement | null,
  key: string,
  { src, sourceKey }: { src?: string; sourceKey?: string } = {},
) {
  if (typeof window === "undefined" || prefersReducedMotion()) return;

  // Still in the air: change course, hovering over the new source (or where it
  // set off from) until the new destination appears
  if (current && current.stage !== "landed") {
    set({
      ...current,
      key,
      from: el ? measure(el) : current.from,
      sources: [...current.sources, current.key],
      to: undefined,
      target: undefined,
      stage: "waiting",
    });
    return;
  }

  if (!el) return;
  const image = src ?? shownImage(el);
  if (!image) return;

  const sources = sourceKey ? [sourceKey] : [];
  if (current) sources.push(current.key);
  set({
    id: nextId++,
    key,
    sources,
    src: image,
    from: measure(el),
    stage: "waiting",
  });
}

/** Ends any flight now (the copy fades where it is) */
export function cancelFlight() {
  set(null);
}

/** Called by the layer once the copy has reached its destination */
export function markFlightLanded(id: number) {
  if (current?.id === id && current.stage === "flying") {
    set({ ...current, stage: "landed" });
  }
}

/** Called by the layer once the destination shows its own image */
export function finishFlight(id: number) {
  if (current?.id === id) set(null);
}

export function useFlight(): Flight | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/**
 * Registers `el` as the cover for `key`. Returns true while a flight is
 * coming to it (or leaving from it), when it should hide its own image so
 * there's only ever one copy on screen.
 */
export function useFlightLanding(
  key: string | undefined,
  el: HTMLElement | null,
): boolean {
  const flight = useFlight();
  const incoming = Boolean(key && flight && flight.key === key);
  const outgoing = Boolean(key && flight?.sources.includes(key));

  // Wait a frame for layout (and entrance animations set to start in place)
  useLayoutEffect(() => {
    if (!incoming || !el || !flight || flight.stage !== "waiting") return;
    const id = flight.id;
    const frame = requestAnimationFrame(() => {
      const live = current;
      if (!live || live.id !== id || live.stage !== "waiting" || live.key !== key) {
        return;
      }
      set({ ...live, to: measure(el), target: el, stage: "flying" });
    });
    return () => cancelAnimationFrame(frame);
  }, [incoming, el, flight, key]);

  // A destination that goes away mid-flight ends it
  useEffect(() => {
    if (!incoming) return;
    return () => {
      const live = current;
      if (live && live.key === key && live.target === el) set(null);
    };
  }, [incoming, el, key]);

  return incoming || outgoing;
}

/** Whether a flight is heading for `key`, for a destination's first render */
export function isFlightIncoming(key: string): boolean {
  return current?.key === key;
}
