"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2, Music2 } from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { lookupTrack } from "@/lib/api-client";

// Friendly links by a platform's own ID, e.g. /track/apple/1814146675,
// /track/spotify/6hpuesKPNa3WhV48O7Fa47 or /track/isrc/ESUM72500492. The
// track is looked up (or synced) once, then the address is swapped for its
// canonical /track/<uuid> page.
// The folder is [id] because Next.js wants one name per level; here it holds
// the platform, and [ref] the platform's ID.
interface PlatformTrackPageProps {
  params: Promise<{ id: string; ref: string }>;
}

export default function PlatformTrackPage({ params }: PlatformTrackPageProps) {
  const { id: rawPlatform, ref: rawRef } = use(params);
  const platform = decodeURIComponent(rawPlatform).trim().toLowerCase();
  const ref = decodeURIComponent(rawRef).trim();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    setError(null);
    lookupTrack(platform, ref)
      .then((track) => {
        if (isMounted) router.replace(`/track/${track.id}`);
      })
      .catch((err) => {
        if (isMounted) {
          setError(err instanceof Error ? err.message : "An error occurred");
        }
      });
    return () => {
      isMounted = false;
    };
  }, [platform, ref, router]);

  return (
    <main className="dark relative min-h-svh bg-background text-foreground">
      <SiteHeader tone="overlay" />
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        {error ? (
          <>
            <div className="size-16 rounded-2xl bg-muted/60 flex items-center justify-center">
              <Music2 className="size-8 text-muted-foreground/60" />
            </div>
            <h2 className="text-xl font-bold text-foreground">
              Track Not Found
            </h2>
            <p className="max-w-md text-sm text-muted-foreground">
              {error}:{" "}
              <span className="font-mono text-xs">
                {platform}/{ref}
              </span>
            </p>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition-colors hover:bg-white/90"
            >
              <ArrowLeft className="size-3.5" />
              <span>Back to Search</span>
            </Link>
          </>
        ) : (
          <>
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">
              Looking up{" "}
              <span className="font-mono text-xs">
                {platform}/{ref}
              </span>
              …
            </p>
          </>
        )}
      </div>
    </main>
  );
}
