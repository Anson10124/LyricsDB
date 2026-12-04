import type { Metadata } from "next";
import { StatsView } from "@/components/stats/stats-view";
import { staticPageMetadata, staticPageViewport } from "@/lib/seo";

export const metadata: Metadata = staticPageMetadata({
  title: "Library stats · LyricsDB",
  description:
    "Live numbers from the LyricsDB library: how many tracks have synced lyrics, how they're synced (word, line or plain) and which providers they come from.",
  path: "/stats",
  image: "/og/stats",
  imageAlt: "LyricsDB library stats",
});

export const viewport = staticPageViewport;

export default function StatsPage() {
  return <StatsView />;
}
