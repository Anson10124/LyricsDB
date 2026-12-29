import { source } from "@/lib/source";
import { SITE_URL } from "@/lib/seo";

// What each static page's share image says. Keyed by the image's path under
// /og, e.g. "plugin" or "docs/tracks/getTrack"

export interface OgCard {
  title: string;
  subtitle: string;
}

const PAGE_CARDS: Record<string, OgCard> = {
  home: {
    title: "Word-synced lyrics for any song",
    subtitle: new URL(SITE_URL).host,
  },
  plugin: {
    title: "LyricsDB in the players you already use",
    subtitle: "Browser extension and Navidrome plugin - Free",
  },
  "plugin/browser": {
    title: "Synced lyrics on Spotify, Apple Music & YouTube Music",
    subtitle: "Browser extension - Free",
  },
  "plugin/navidrome": {
    title: "Stored TTML lyrics for Navidrome",
    subtitle: "Navidrome plugin - Free",
  },
  extension: {
    title: "Synced lyrics on Spotify, Apple Music & YouTube Music",
    subtitle: "Browser extension - Free",
  },
  navidrome: {
    title: "Stored TTML lyrics for Navidrome",
    subtitle: "Navidrome plugin - Free",
  },
  listen: {
    title: "Identify a song and follow its lyrics",
    subtitle: "Listen - LyricsDB",
  },
  stats: {
    title: "Library stats",
    subtitle: "Live numbers from the LyricsDB library",
  },
};

/** Sections of the docs that are generated API reference pages */
const API_REFERENCE_SECTIONS = new Set([
  "tracks",
  "lyrics",
  "resolver",
  "library",
  "system",
  "admin",
]);

export function isApiReference(slug: string[] | undefined): boolean {
  return API_REFERENCE_SECTIONS.has(slug?.[0] ?? "");
}

export function docsOgPath(slug: string[] | undefined): string {
  return `/og/docs${slug?.length ? `/${slug.join("/")}` : ""}`;
}

export function listOgCards(): { slug: string[]; card: OgCard }[] {
  const pages = Object.entries(PAGE_CARDS).map(([key, card]) => ({
    slug: key.split("/"),
    card,
  }));
  const docs = source.getPages().map((page) => ({
    slug: ["docs", ...page.slugs],
    card: {
      title: page.slugs.length ? page.data.title : "Documentation",
      subtitle: isApiReference(page.slugs) ? "LyricsDB API Docs" : "LyricsDB Docs",
    },
  }));
  return [...pages, ...docs];
}

export function getOgCard(slug: string[]): OgCard | undefined {
  const key = slug.join("/");
  return listOgCards().find((entry) => entry.slug.join("/") === key)?.card;
}
