import type { Metadata } from "next";
import { HomeView } from "@/components/home/home-view";
import { JsonLd } from "@/components/json-ld";
import {
  SITE_NAME,
  absoluteUrl,
  staticPageMetadata,
  staticPageViewport,
} from "@/lib/seo";

const DESCRIPTION =
  "Search for a song or paste a Spotify, Apple Music or YouTube Music link to get word-by-word synced lyrics. Free, open database with a public API.";

export const metadata: Metadata = staticPageMetadata({
  title: "LyricsDB · Word-synced lyrics for any song",
  description: DESCRIPTION,
  path: "/",
  image: "/og/home",
  imageAlt: "LyricsDB: word-synced lyrics for any song",
});

export const viewport = staticPageViewport;

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": `${absoluteUrl("/")}#website`,
      name: SITE_NAME,
      url: absoluteUrl("/"),
      description: DESCRIPTION,
      inLanguage: "en",
      publisher: { "@id": `${absoluteUrl("/")}#organization` },
    },
    {
      "@type": "Organization",
      "@id": `${absoluteUrl("/")}#organization`,
      name: SITE_NAME,
      url: absoluteUrl("/"),
      logo: absoluteUrl("/favicon-dark.svg"),
      sameAs: ["https://github.com/Anson10124/LyricsDB"],
    },
  ],
};

export default function HomePage() {
  return (
    <>
      <JsonLd data={structuredData} />
      <HomeView />
    </>
  );
}
