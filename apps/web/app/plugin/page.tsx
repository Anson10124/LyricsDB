import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  AudioLines,
  Download,
  Server,
  type LucideIcon,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Reveal, RevealItem } from "@/components/ui/reveal";
import { SiteHeader } from "@/components/site-header";
import { PluginHashRedirect } from "@/components/plugin/plugin-hash-redirect";
import { toPluginReleaseInfo } from "@/components/plugin/plugin-ui";
import { staticPageMetadata, staticPageViewport } from "@/lib/seo";
import { getLatestExtensionRelease } from "@/lib/extension-release";
import { getLatestNavidromePluginRelease } from "@/lib/navidrome-plugin-release";

const DESCRIPTION =
  "Free LyricsDB plugins: a browser extension for Spotify, Apple Music and YouTube Music, and a Navidrome plugin that serves stored TTML lyrics to Subsonic clients.";

export const metadata: Metadata = staticPageMetadata({
  title: "Plugins - LyricsDB",
  description: DESCRIPTION,
  path: "/plugin",
  image: "/og/plugin",
  imageAlt:
    "LyricsDB plugins: browser extension and Navidrome plugin for synced lyrics",
});

export const viewport = staticPageViewport;

export default async function PluginIndexPage() {
  const [extensionRelease, navidromeRelease] = await Promise.all([
    getLatestExtensionRelease(),
    getLatestNavidromePluginRelease(),
  ]);

  const browser = toPluginReleaseInfo(extensionRelease);
  const navidrome = toPluginReleaseInfo(navidromeRelease);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <PluginHashRedirect />
      <SiteHeader />
      <Reveal className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 pt-24 pb-12">
        <RevealItem>
          <header className="flex flex-col gap-2">
            <h1 className="text-4xl font-black sm:text-5xl">Plugins</h1>
            <p className="max-w-2xl text-base font-medium text-muted-foreground sm:text-lg">
              LyricsDB in the players you already use. Download a plugin here,
              then follow its install steps.
            </p>
          </header>
        </RevealItem>

        <RevealItem>
          <section className="grid gap-4 lg:grid-cols-2">
            <PluginPanel
              href="/plugin/browser"
              Icon={AudioLines}
              accent="yellow"
              title="Browser extension"
              body="Replaces the built-in lyrics on Spotify, Apple Music and YouTube Music with LyricsDB's word-synced lyrics."
              chips={["Apple Music", "Spotify", "YouTube Music"]}
              points={[
                "Word-by-word highlighting as the song plays",
                "Translation, pronunciation and timing offset",
                "Chrome, Edge, Brave and other Chromium browsers",
              ]}
              release={browser}
              downloadLabel="Download for Chrome"
              fallbackMeta="Chrome, Edge, Brave"
            />
            <PluginPanel
              href="/plugin/navidrome"
              Icon={Server}
              accent="teal"
              title="Navidrome plugin"
              body="Looks up stored LyricsDB lyrics by ISRC, then title, artist and duration, and returns TTML to Subsonic clients."
              chips={["Navidrome 0.63+", "Subsonic clients"]}
              points={[
                "ISRC first, then the closest title and artist match",
                "Public API, or your own LyricsDB server",
                "lyricsdb.ndp in Navidrome's plugins folder",
              ]}
              release={navidrome}
              downloadLabel="Download lyricsdb.ndp"
              fallbackMeta="Navidrome 0.63+"
            />
          </section>
        </RevealItem>
      </Reveal>
    </main>
  );
}

function PluginPanel({
  href,
  Icon,
  accent,
  title,
  body,
  chips,
  points,
  release,
  downloadLabel,
  fallbackMeta,
}: {
  href: string;
  Icon: LucideIcon;
  accent: string;
  title: string;
  body: string;
  chips: string[];
  points: string[];
  release: ReturnType<typeof toPluginReleaseInfo>;
  downloadLabel: string;
  fallbackMeta: string;
}) {
  return (
    <Card className="h-full gap-5 px-5">
      <div className="flex items-start gap-3">
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-full"
          style={{
            color: `var(--allo-${accent})`,
            backgroundColor: `color-mix(in oklab, var(--allo-${accent}) 15%, transparent)`,
          }}
        >
          <Icon className="size-5" strokeWidth={2.5} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-xl font-black">{title}</h2>
          <p className="text-muted-foreground">{body}</p>
        </div>
      </div>

      <ul className="flex flex-wrap gap-2">
        {chips.map((chip) => (
          <li
            key={chip}
            className="rounded-full bg-background px-3 py-1 text-xs font-bold text-foreground/80 ring-1 ring-white/8"
          >
            {chip}
          </li>
        ))}
      </ul>

      <ul className="flex flex-col gap-2 text-sm text-muted-foreground">
        {points.map((point) => (
          <li key={point} className="flex gap-2">
            <span
              aria-hidden
              className="mt-2 size-1.5 shrink-0 rounded-full bg-primary"
            />
            <span>{point}</span>
          </li>
        ))}
      </ul>

      <div className="mt-auto flex flex-col gap-3">
        {release ? (
          <a
            href={release.downloadUrl}
            className="rond-hover inline-flex h-12 w-fit items-center gap-2.5 rounded-full bg-primary px-6 text-sm font-bold text-primary-foreground shadow-lg shadow-black/30 hover:brightness-105 active:scale-95"
          >
            <Download className="size-4" strokeWidth={2.5} />
            {downloadLabel}
          </a>
        ) : (
          <span className="inline-flex h-12 w-fit items-center gap-2.5 rounded-full bg-background px-6 text-sm font-bold text-muted-foreground ring-1 ring-white/8">
            <Download className="size-4" />
            Coming soon
          </span>
        )}
        <p className="text-xs text-muted-foreground">
          {release
            ? `Version ${release.version} - released ${release.releasedOn} - ${fallbackMeta}`
            : fallbackMeta}
        </p>
        <Link
          href={href}
          className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-foreground transition-colors hover:text-primary"
        >
          Install steps
          <ArrowRight className="size-4" />
        </Link>
      </div>
    </Card>
  );
}
