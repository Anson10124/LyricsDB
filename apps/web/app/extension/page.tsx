import type { Metadata } from "next";
import { Download, ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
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

const FEATURES = [
  {
    title: "Word-synced lyrics",
    body: "Replaces the player's own lyrics view with LyricsDB's, highlighted word by word as the song plays.",
  },
  {
    title: "Translation and pronunciation",
    body: "Show a translation and a pronunciation (romanized, kana or hangul) alongside the original, in the language you pick, where a song has them.",
  },
  {
    title: "Timing offset",
    body: "Nudge the lyrics earlier or later if your audio runs ahead of or behind them.",
  },
  {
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
    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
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
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 pt-24 pb-12">
        <header className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Browser extension
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground sm:text-base">
              Word-synced lyrics from LyricsDB, right inside the music players
              you already use.
            </p>
          </div>

          <ul className="flex flex-wrap gap-2">
            {SITES.map((site) => (
              <li
                key={site}
                className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground"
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
                  className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  <Download className="size-4" />
                  Download for Chrome
                </a>
                <span className="text-xs text-muted-foreground">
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
              <span className="inline-flex items-center gap-2 rounded-xl bg-muted px-5 py-2.5 text-sm font-semibold text-muted-foreground">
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

        <section className="grid gap-3 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <Card key={feature.title} className="gap-1.5 px-4">
              <h2 className="font-medium">{feature.title}</h2>
              <p className="text-muted-foreground">{feature.body}</p>
            </Card>
          ))}
        </section>

        <section className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold tracking-tight">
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
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
                    {i + 1}
                  </span>
                  <span className="pt-0.5 leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
          </Card>

          <div className="flex gap-3 rounded-(--site-card-r) bg-muted/60 p-4 text-sm">
            <RefreshCw className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <p className="text-muted-foreground">
              <span className="font-medium text-foreground">
                Updates aren&apos;t automatic.
              </span>{" "}
              To update, download the new zip, replace the contents of the same
              folder, then click the reload icon on the extension&apos;s card in{" "}
              <Code>chrome://extensions</Code>. Your settings are kept.
            </p>
          </div>

          <div className="flex gap-3 rounded-(--site-card-r) bg-muted/60 p-4 text-sm">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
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
              <pre className="overflow-x-auto rounded-md bg-background px-3 py-2 font-mono text-xs text-foreground">
                {`gh attestation verify lyricsdb-extension-chrome.zip --repo ${EXTENSION_REPO}`}
              </pre>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
