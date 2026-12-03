import { notFound } from "next/navigation";
import { EmbedHarness } from "@/components/embed/embed-harness";

export const metadata = { robots: { index: false, follow: false } };

// A stand-in host page for trying the embed without the browser extension
export default function EmbedTestPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <EmbedHarness />;
}
