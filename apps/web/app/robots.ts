import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

// Everything stays crawlable, as before. /api isn't blocked: pages fetch
// their data from it in the browser, so crawlers need it to render them
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
