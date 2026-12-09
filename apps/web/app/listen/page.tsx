import type { Metadata } from "next";
import { ListenView } from "@/components/listen/listen-view";
import { JsonLd } from "@/components/json-ld";
import {
  SITE_NAME,
  absoluteUrl,
  staticPageMetadata,
  staticPageViewport,
} from "@/lib/seo";

const DESCRIPTION =
  "Let LyricsDB listen through your microphone or a shared tab, recognise the song that's playing, and follow its word-synced lyrics as it plays.";

export const metadata: Metadata = staticPageMetadata({
  title: "Identify a song and follow its lyrics - LyricsDB",
  description: DESCRIPTION,
  path: "/listen",
  image: "/og/listen",
  imageAlt: "LyricsDB Listen: identify a song and follow its lyrics",
});

export const viewport = staticPageViewport;

const structuredData = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: `${SITE_NAME} Listen`,
  url: absoluteUrl("/listen"),
  description: DESCRIPTION,
  applicationCategory: "MultimediaApplication",
  operatingSystem: "Any",
  browserRequirements: "Requires a modern browser with microphone or tab audio capture",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
};

export default function ListenPage() {
  return (
    <>
      <JsonLd data={structuredData} />
      <ListenView />
    </>
  );
}
