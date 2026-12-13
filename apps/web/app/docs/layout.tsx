import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ReactNode } from "react";
import { baseOptions } from "@/app/layout.config";
import { source } from "@/lib/source";
import { staticPageViewport } from "@/lib/seo";

export const viewport = staticPageViewport;

export default function Layout({ children }: { children: ReactNode }) {
  return (
    // The site is dark only; the docs' own theme provider is held to it too
    <RootProvider
      theme={{ forcedTheme: "dark", defaultTheme: "dark", enableSystem: false }}
      // Not under /api: a reverse proxy may send all of that to the API
      search={{ options: { api: "/docs-search" } }}
    >
      {/* docs-allo scopes the styles in globals.css that round fumadocs off */}
      <div className="docs-allo contents">
        <DocsLayout
          tree={source.pageTree}
          {...baseOptions}
          sidebar={{ prefetch: false }}
        >
          {children}
        </DocsLayout>
      </div>
    </RootProvider>
  );
}
