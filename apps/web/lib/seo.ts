import type { Metadata, Viewport } from "next";

// Metadata for the site's static pages (home, listen, stats, extension, docs).
// Track pages deliberately don't use any of this, and nothing here goes in the
// root layout, because track pages inherit whatever the root layout sets.

export const SITE_NAME = "LyricsDB";

/** Public origin, used for canonical links, Open Graph URLs and the sitemap */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://lyricsdb.kollod.dev"
).replace(/\/+$/, "");

/** The dark theme's primary yellow, oklch(0.795 0.184 86.047) */
export const THEME_COLOR = "#f0b100";

export const OG_IMAGE_SIZE = { width: 1200, height: 630 };

export const staticPageViewport: Viewport = { themeColor: THEME_COLOR };

export function absoluteUrl(path: string): string {
  return path === "/" ? `${SITE_URL}/` : `${SITE_URL}${path}`;
}

interface StaticPageMetadataInput {
  /** The full <title>, used as is */
  title: string;
  description: string;
  /** The page's path, e.g. "/extension" */
  path: string;
  /** Path of the page's share image, e.g. "/og/extension" */
  image: string;
  imageAlt: string;
  /** Open Graph type, "website" unless it's a docs article */
  type?: "website" | "article";
}

export function staticPageMetadata({
  title,
  description,
  path,
  image,
  imageAlt,
  type = "website",
}: StaticPageMetadataInput): Metadata {
  const images = [{ url: image, ...OG_IMAGE_SIZE, alt: imageAlt }];

  return {
    metadataBase: new URL(SITE_URL),
    title: { absolute: title },
    description,
    alternates: { canonical: path },
    openGraph: {
      type,
      siteName: SITE_NAME,
      locale: "en_US",
      url: path,
      title,
      description,
      images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images,
    },
  };
}
