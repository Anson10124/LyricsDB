import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/seo";
import { source } from "@/lib/source";

// Static pages and the docs only; track pages are left out on purpose
const STATIC_PATHS = [
  "/",
  "/listen",
  "/stats",
  "/plugin",
  "/plugin/browser",
  "/plugin/navidrome",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const docs = source.getPages().map((page) => page.url);
  return [...STATIC_PATHS, ...docs].map((path) => ({ url: absoluteUrl(path) }));
}
