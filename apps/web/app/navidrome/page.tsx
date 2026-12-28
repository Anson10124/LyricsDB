import type { Metadata } from "next";
import Link from "next/link";
import {
  AudioLines,
  Download,
  ExternalLink,
  Search,
  Server,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Reveal, RevealItem } from "@/components/ui/reveal";
import { SiteHeader } from "@/components/site-header";
import { JsonLd } from "@/components/json-ld";
import {
  SITE_NAME,
  absoluteUrl,
  staticPageMetadata,
  staticPageViewport,
} from "@/lib/seo";
import {
  NAVIDROME_PLUGIN_RELEASES_URL,
  NAVIDROME_PLUGIN_REPO,
  getLatestNavidromePluginRelease,
} from "@/lib/navidrome-plugin-release";

const DESCRIPTION =
  "Free Navidrome plugin that looks up stored LyricsDB lyrics by ISRC, then title, artist and duration, and returns TTML to Subsonic clients.";

export const metadata: Metadata = staticPageMetadata({
  title: "Navidrome lyrics plugin - LyricsDB",
  description: DESCRIPTION,
  path: "/navidrome",
  image: "/og/navidrome",
  imageAlt: "LyricsDB Navidrome plugin: stored TTML lyrics for Subsonic clients",
});

export const viewport = staticPageViewport;

const FEATURES: { title: string; body: string; Icon: LucideIcon; accent: string }[] = [
  {
    Icon: Search,
    accent: "yellow",
    title: "ISRC, then title and artist",
    body: "Looks up the track ISRC first. If that misses, it searches stored songs by artist and title and keeps the closest duration.",
  },
  {
    Icon: Server,
    accent: "teal",
    title: "Public API or your own",
    body: "Leave the default public API, or point the plugin at a self-hosted LyricsDB instance on your network.",
  },
];

const INSTALL_STEPS = [
  <>Download <Code>lyricsdb.ndp</Code> and copy it into Navidrome&apos;s plugins folder. Keep the filename, because Navidrome uses it as the plugin ID.</>,
  <>
    Enable plugins with <Code>Enabled = true</Code> under <Code>[Plugins]</Code>.
  </>,
  <>
    Add <Code>lyricsdb</Code> to <Code>LyricsPriority</Code>, after local lyric files. Full steps are in the{" "}
    <Link href="/docs/navidrome" className="underline underline-offset-2 hover:text-foreground">
      Navidrome plugin docs
    </Link>
  </>,
  <>Restart Navidrome and play a song in a Subsonic client.</>,
];

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-md bg-white/8 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
      {children}
    </code>
  );
}

const releasedOn = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export default async function NavidromePage() {
  const release = await getLatestNavidromePluginRelease();

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${SITE_NAME} Navidrome plugin`,
    url: absoluteUrl("/navidrome"),
    description: DESCRIPTION,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Navidrome 0.63+",
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    ...(release && {
      softwareVersion: release.version,
      downloadUrl: release.downloadUrl,
    }),
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <JsonLd data={structuredData} />
      <SiteHeader />
      <Reveal className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 pt-24 pb-12">
        <RevealItem className="flex flex-col gap-5">
        <header className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <h1 className="text-4xl font-black sm:text-5xl">
              Navidrome plugin
            </h1>
            <p className="max-w-2xl text-base font-medium text-muted-foreground sm:text-lg">
              Stored LyricsDB lyrics for Navidrome, looked up by ISRC or by
              title, artist and duration.
            </p>
          </div>

          {release ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={release.downloadUrl}
                  className={`rond-hover inline-flex h-14 items-center gap-2.5 rounded-full bg-primary px-7 text-base font-bold text-primary-foreground shadow-lg shadow-black/30 hover:brightness-105 active:scale-95`}
                >
                  <Download className="size-5" strokeWidth={2.5} />
                  Download lyricsdb.ndp
                </a>
                <span className="text-sm text-muted-foreground">
                  Version {release.version} - released{" "}
                  {releasedOn.format(release.publishedAt)} - Navidrome 0.63+
                </span>
              </div>
              <a
                href={release.releaseUrl}
                className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                <ShieldCheck className="size-3.5" />
                Built on GitHub from the public source - view release
                <ExternalLink className="size-3" />
              </a>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex h-14 items-center gap-2.5 rounded-full bg-card px-7 text-base font-bold text-muted-foreground ring-1 ring-white/8">
                <Download className="size-4" />
                Coming soon
              </span>
              <a
                href={NAVIDROME_PLUGIN_RELEASES_URL}
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                Check releases on GitHub
                <ExternalLink className="size-3" />
              </a>
            </div>
          )}
        </header>
        </RevealItem>

        <RevealItem>
        <section className="grid gap-3 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <Card key={feature.title} className={`gap-2 px-5`}>
              <span
                className="flex size-10 items-center justify-center rounded-full"
                style={{
                  color: `var(--allo-${feature.accent})`,
                  backgroundColor: `color-mix(in oklab, var(--allo-${feature.accent}) 15%, transparent)`,
                }}
              >
                <feature.Icon className="size-5" strokeWidth={2.5} />
              </span>
              <h2 className="text-base font-bold">{feature.title}</h2>
              <p className="text-muted-foreground">{feature.body}</p>
            </Card>
          ))}
        </section>
        </RevealItem>

        <RevealItem>
        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-2xl font-extrabold">
              How to install
            </h2>
            <p className="text-sm text-muted-foreground">
              Needs Navidrome 0.63 or newer. Plugin lyrics show in Subsonic
              clients. The Navidrome 0.64 web UI does not display plugin lyrics.
            </p>
          </div>

          <Card className="px-4">
            <ol className="flex flex-col gap-3">
              {INSTALL_STEPS.map((step, i) => (
                <li key={i} className="flex gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-black text-primary-foreground">
                    {i + 1}
                  </span>
                  <span className="pt-1 leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
          </Card>

          <div className="flex gap-3 rounded-(--site-card-r) bg-card p-5 text-sm ring-1 ring-white/6">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-allo-green" strokeWidth={2.5} />
            <div className="flex min-w-0 flex-col gap-2 text-muted-foreground">
              <p>
                <span className="font-medium text-foreground">
                  Check where the package came from.
                </span>{" "}
                Every release is built by GitHub Actions from this
                repository&apos;s source and signed with a build provenance
                attestation. With the{" "}
                <a
                  href="https://cli.github.com"
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  GitHub CLI
                </a>{" "}
                installed, run:
              </p>
              <pre className="overflow-x-auto rounded-(--site-row-r) bg-background px-4 py-3 font-mono text-xs text-foreground">
                {`gh attestation verify lyricsdb.ndp --repo ${NAVIDROME_PLUGIN_REPO}`}
              </pre>
            </div>
          </div>
        </section>
        </RevealItem>
      </Reveal>
    </main>
  );
}
