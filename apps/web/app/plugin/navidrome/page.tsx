import type { Metadata } from "next";
import Link from "next/link";
import { Search, Server, type LucideIcon } from "lucide-react";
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
  NAVIDROME_PLUGIN_RELEASES_URL,
  NAVIDROME_PLUGIN_REPO,
  getLatestNavidromePluginRelease,
} from "@/lib/navidrome-plugin-release";

const DESCRIPTION =
  "Free Navidrome plugin that looks up stored LyricsDB lyrics by ISRC, then title, artist and duration, and returns TTML to Subsonic clients.";

export const metadata: Metadata = staticPageMetadata({
  title: "Navidrome lyrics plugin - LyricsDB",
  description: DESCRIPTION,
  path: "/plugin/navidrome",
  image: "/og/plugin/navidrome",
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

export default async function NavidromePluginPage() {
  const release = await getLatestNavidromePluginRelease();

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: `${SITE_NAME} Navidrome plugin`,
    url: absoluteUrl("/plugin/navidrome"),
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
            <PluginSwitcher current="navidrome" />
            <div className="flex flex-col gap-2">
              <h1 className="text-4xl font-black sm:text-5xl">
                Navidrome plugin
              </h1>
              <p className="max-w-2xl text-base font-medium text-muted-foreground sm:text-lg">
                Stored LyricsDB lyrics for Navidrome, looked up by ISRC or by
                title, artist and duration.
              </p>
            </div>

            <DownloadBlock
              release={toPluginReleaseInfo(release)}
              downloadLabel="Download lyricsdb.ndp"
              meta="Navidrome 0.63+"
              releasesUrl={NAVIDROME_PLUGIN_RELEASES_URL}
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
                Needs Navidrome 0.63 or newer. Plugin lyrics show in Subsonic
                clients. The Navidrome 0.64 web UI does not display plugin lyrics.
              </p>
            </div>

            <InstallSteps steps={INSTALL_STEPS} />

            <Attestation
              fileLabel="package"
              command={`gh attestation verify lyricsdb.ndp --repo ${NAVIDROME_PLUGIN_REPO}`}
            />
          </section>
        </RevealItem>
      </Reveal>
    </main>
  );
}
