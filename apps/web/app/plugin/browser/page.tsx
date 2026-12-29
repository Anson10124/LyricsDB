import type { Metadata } from "next";
import {
  AudioLines,
  Languages,
  RefreshCw,
  Server,
  Timer,
  type LucideIcon,
} from "lucide-react";
import { Reveal, RevealItem } from "@/components/ui/reveal";
import { SiteHeader } from "@/components/site-header";
import { JsonLd } from "@/components/json-ld";
import {
  Attestation,
  Code,
  DownloadBlock,
  FeatureGrid,
  InstallSteps,
  PluginSwitcher,
  toPluginReleaseInfo,
} from "@/components/plugin/plugin-ui";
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
  path: "/plugin/browser",
  image: "/og/plugin/browser",
  imageAlt:
    "LyricsDB browser extension: synced lyrics on Spotify, Apple Music and YouTube Music",
});

export const viewport = staticPageViewport;

const SITES = ["Apple Music", "Spotify", "YouTube Music"];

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

export default async function BrowserPluginPage() {
  const release = await getLatestExtensionRelease();

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${SITE_NAME} browser extension`,
    url: absoluteUrl("/plugin/browser"),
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
            <PluginSwitcher current="browser" />
            <div className="flex flex-col gap-2">
              <h1 className="text-4xl font-black sm:text-5xl">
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

            <DownloadBlock
              release={toPluginReleaseInfo(release)}
              downloadLabel="Download for Chrome"
              meta="Chrome, Edge, Brave and other Chromium browsers"
              releasesUrl={EXTENSION_RELEASES_URL}
            />
          </header>
        </RevealItem>

        <RevealItem>
          <FeatureGrid features={FEATURES} />
        </RevealItem>

        <RevealItem>
          <section className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-2xl font-extrabold">How to install</h2>
              <p className="text-sm text-muted-foreground">
                The extension isn&apos;t on the Chrome Web Store yet, so it&apos;s
                installed by hand. It takes about a minute.
              </p>
            </div>

            <InstallSteps steps={INSTALL_STEPS} />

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

            <Attestation
              fileLabel="zip"
              command={`gh attestation verify lyricsdb-extension-chrome.zip --repo ${EXTENSION_REPO}`}
            />
          </section>
        </RevealItem>
      </Reveal>
    </main>
  );
}
