import type { Metadata } from "next";
import {
  AudioLines,
  Download,
  ExternalLink,
  Languages,
  RefreshCw,
  Server,
  ShieldCheck,
  Timer,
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
  EXTENSION_RELEASES_URL,
  EXTENSION_REPO,
  getLatestExtensionRelease,
} from "@/lib/extension-release";

const DESCRIPTION =
  "Free browser extension that swaps the built-in lyrics on Apple Music, Spotify and YouTube Music for LyricsDB's word-by-word synced lyrics.";

export const metadata: Metadata = staticPageMetadata({
  title: "Synced lyrics browser extension - LyricsDB",
  description: DESCRIPTION,
  path: "/extension",
  image: "/og/extension",
  imageAlt:
    "LyricsDB browser extension: synced lyrics on Spotify, Apple Music and YouTube Music",
});

export const viewport = staticPageViewport;

const SITES = ["Apple Music", "Spotify", "YouTube Music"];

// Hover lift with a slight overshoot, without client-side code
const springyLift =
  "transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:-translate-y-1";

const FEATURES: { title: string; body: string; Icon: LucideIcon; accent: string }[] = [
  {
    Icon: AudioLines,
    accent: "yellow",
    title: "Word-synced lyrics",
    body: "Replaces the player's own lyrics view with LyricsDB's, highlighted word by word as the song plays.",
  },
  {
    Icon: Languages,
    accent: "teal",
    title: "Translation and pronunciation",
    body: "Show a translation and a pronunciation (romanized, kana or hangul) alongside the original, in the language you pick, where a song has them.",
  },
  {
    Icon: Timer,
    accent: "pink",
    title: "Timing offset",
    body: "Nudge the lyrics earlier or later if your audio runs ahead of or behind them.",
  },
  {
    Icon: Server,
    accent: "periwinkle",
    title: "Your own server",
    body: "Point the extension at a self-hosted copy of LyricsDB, served over HTTPS, instead of the public site.",
  },
];

const INSTALL_STEPS = [
  <>Download the zip with the button above and extract it to a folder you&apos;ll keep.</>,
  <>
    Open <Code>chrome://extensions</Code> (or <Code>edge://extensions</Code>,{" "}
    <Code>brave://extensions</Code>).
  </>,
  <>Turn on <strong>Developer mode</strong> in the top-right corner.</>,
  <>
    Click <strong>Load unpacked</strong> and choose the extracted folder (the
    one containing <Code>manifest.json</Code>).
  </>,
  <>Open one of the supported players and start a song with lyrics.</>,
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

export default async function ExtensionPage() {
  const release = await getLatestExtensionRelease();

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${SITE_NAME} browser extension`,
    url: absoluteUrl("/extension"),
    description: DESCRIPTION,
    applicationCategory: "BrowserApplication",
    operatingSystem: "Chrome, Edge, Brave",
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
            <h1 className="text-4xl font-black tracking-tight sm:text-5xl">
              Browser extension
            </h1>
            <p className="max-w-2xl text-base font-medium text-muted-foreground sm:text-lg">
              Word-synced lyrics from LyricsDB, right inside the music players
              you already use.
            </p>
          </div>

          <ul className="flex flex-wrap gap-2">
            {SITES.map((site) => (
              <li
                key={site}
                className="rounded-full bg-card px-3.5 py-1.5 text-xs font-bold text-foreground/80 ring-1 ring-white/8"
              >
                {site}
              </li>
            ))}
          </ul>

          {release ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={release.downloadUrl}
                  className={`rond-hover inline-flex h-14 items-center gap-2.5 rounded-full bg-primary px-7 text-base font-bold text-primary-foreground shadow-lg shadow-black/30 hover:brightness-105 active:scale-95 ${springyLift}`}
                >
                  <Download className="size-5" strokeWidth={2.5} />
                  Download for Chrome
                </a>
                <span className="text-sm text-muted-foreground">
                  Version {release.version} - released{" "}
                  {releasedOn.format(release.publishedAt)} - Chrome, Edge,
                  Brave and other Chromium browsers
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
                href={EXTENSION_RELEASES_URL}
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
            <Card key={feature.title} className={`gap-2 px-5 ${springyLift}`}>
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
            <h2 className="text-2xl font-extrabold tracking-tight">
              How to install
            </h2>
            <p className="text-sm text-muted-foreground">
              The extension isn&apos;t on the Chrome Web Store yet, so it&apos;s
              installed by hand. It takes about a minute.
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
            <RefreshCw className="mt-0.5 size-4 shrink-0 text-allo-sky" strokeWidth={2.5} />
            <p className="text-muted-foreground">
              <span className="font-medium text-foreground">
                Updates aren&apos;t automatic.
              </span>{" "}
              To update, download the new zip, replace the contents of the same
              folder, then click the reload icon on the extension&apos;s card in{" "}
              <Code>chrome://extensions</Code>. Your settings are kept.
            </p>
          </div>

          <div className="flex gap-3 rounded-(--site-card-r) bg-card p-5 text-sm ring-1 ring-white/6">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-allo-green" strokeWidth={2.5} />
            <div className="flex min-w-0 flex-col gap-2 text-muted-foreground">
              <p>
                <span className="font-medium text-foreground">
                  Check where the zip came from.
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
                {`gh attestation verify lyricsdb-extension-chrome.zip --repo ${EXTENSION_REPO}`}
              </pre>
            </div>
          </div>
        </section>
        </RevealItem>
      </Reveal>
    </main>
  );
}
