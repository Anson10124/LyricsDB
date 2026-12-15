"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Document Picture-in-Picture (Chromium): a small always-on-top window that
// holds normal page content. Not in TypeScript's DOM types yet.
interface DocumentPipApi {
  window: Window | null;
  requestWindow(options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
  }): Promise<Window>;
}

function getApi(): DocumentPipApi | null {
  if (typeof window === "undefined") return null;
  return (
    (window as unknown as { documentPictureInPicture?: DocumentPipApi })
      .documentPictureInPicture ?? null
  );
}

// The floating window starts empty, so the page's styles, fonts (the classes
// on <html> and <body> carry the font variables) and theme go in first
function copyPageStyles(target: Window) {
  const from = document;
  const to = target.document;
  to.documentElement.lang = from.documentElement.lang;
  to.documentElement.className = from.documentElement.className;
  const style = from.documentElement.getAttribute("style");
  if (style) to.documentElement.setAttribute("style", style);
  to.body.className = from.body.className;
  const loading: Promise<void>[] = [];
  for (const node of from.head.querySelectorAll(
    'link[rel="stylesheet"], style',
  )) {
    const copy = node.cloneNode(true);
    if (copy instanceof HTMLLinkElement) {
      loading.push(
        new Promise<void>((resolve) => {
          copy.addEventListener("load", () => resolve(), { once: true });
          copy.addEventListener("error", () => resolve(), { once: true });
        }),
      );
    }
    to.head.append(copy);
  }
  // Content measured before the styles arrive has the wrong sizes. Not
  // waited on for long, so a stuck request can't keep the window empty.
  return Promise.race([
    Promise.all(loading).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 1500)),
  ]);
}

/**
 * Opens and closes a Picture-in-Picture window. Render into
 * `pipWindow.document.body` with a portal while it is set.
 */
export function useDocumentPip() {
  const [supported, setSupported] = useState(false);
  const [pipWindow, setPipWindow] = useState<Window | null>(null);
  const windowRef = useRef<Window | null>(null);

  useEffect(() => {
    // Not from inside a frame (the embeddable player): it isn't allowed there
    setSupported(getApi() !== null && window.self === window.top);
  }, []);

  const close = useCallback(() => {
    windowRef.current?.close();
  }, []);

  // Must be called from a click or key press: the browser asks for a gesture
  const toggle = useCallback(
    async (size: { width: number; height: number }) => {
      const api = getApi();
      if (!api) return;
      if (windowRef.current) {
        windowRef.current.close();
        return;
      }
      try {
        const win = await api.requestWindow(size);
        windowRef.current = win;
        win.addEventListener(
          "pagehide",
          () => {
            if (windowRef.current === win) windowRef.current = null;
            setPipWindow((current) => (current === win ? null : current));
          },
          { once: true },
        );
        await copyPageStyles(win);
        // Closed while the styles loaded
        if (windowRef.current === win) setPipWindow(win);
      } catch {
        // Refused (no gesture, or the browser has it turned off)
      }
    },
    [],
  );

  // The window goes with the page that owns it
  useEffect(() => () => windowRef.current?.close(), []);

  return { supported, pipWindow, toggle, close };
}
