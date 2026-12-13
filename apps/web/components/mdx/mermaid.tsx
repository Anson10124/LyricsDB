"use client";

import { use, useEffect, useId, useState } from "react";

export function Mermaid({ chart }: { chart: string }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) return null;
  return <MermaidContent chart={chart} />;
}

const cache = new Map<string, Promise<unknown>>();

function cachePromise<T>(
  key: string,
  setPromise: () => Promise<T>,
): Promise<T> {
  const cached = cache.get(key);
  if (cached) return cached as Promise<T>;

  const promise = setPromise();
  cache.set(key, promise);
  return promise;
}

function MermaidContent({ chart }: { chart: string }) {
  const id = useId();
  const { default: mermaid } = use(
    cachePromise("mermaid", () => import("mermaid")),
  );

  // The site is dark only
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "loose",
    fontFamily: "inherit",
    themeCSS: "margin: 1.5rem auto 0;",
    theme: "dark",
    // Mermaid 12 defaults to the ELK layout and the "neo" look; keep the
    // diagrams looking as they did on Mermaid 11
    layout: "dagre",
    look: "classic",
  });

  const sanitizedId = `mermaid-${id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  const { svg, bindFunctions } = use(
    cachePromise(chart, () => {
      return mermaid.render(sanitizedId, chart.replaceAll("\\n", "\n"));
    }),
  );

  return (
    <div
      className="my-6 flex justify-center overflow-x-auto rounded-xl border border-border/50 bg-card/40 p-4 shadow-sm backdrop-blur-sm"
      ref={(container) => {
        if (container) bindFunctions?.(container);
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
