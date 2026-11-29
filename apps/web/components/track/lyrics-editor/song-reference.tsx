"use client";

import { Music2 } from "lucide-react";
import type { SanitizedTrack, TrackRecord } from "@repo/types";
import { CoverImage } from "@/components/cover-image";
import { formatArtworkUrl } from "@/lib/artwork";
import { formatDuration, uniqueArtists } from "@/lib/utils";

// The song every ID should match: a card beside the list, a strip on phones
export function SongReference({ track }: { track: SanitizedTrack<TrackRecord> }) {
  const coverUrl = formatArtworkUrl(track.artwork, 400);
  const artists = uniqueArtists(track.artists).join(", ");
  const details = [track.album, formatDuration(track.durationMs)].filter(Boolean);

  return (
    <aside
      aria-label="The song these IDs should point to"
      className="flex items-center gap-3 rounded-2xl bg-white/[0.03] p-3 ring-1 ring-white/10 sm:sticky sm:top-0 sm:w-56 sm:shrink-0 sm:flex-col sm:items-stretch"
    >
      <div className="relative size-14 shrink-0 overflow-hidden rounded-xl bg-white/5 sm:aspect-square sm:h-auto sm:w-full">
        {coverUrl ? (
          <CoverImage
            src={coverUrl}
            alt={track.album || track.title}
            sizes="(min-width: 640px) 224px, 56px"
          />
        ) : (
          <div className="flex size-full items-center justify-center text-white/30">
            <Music2 className="size-6 sm:size-10" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1 sm:px-1 sm:pb-1">
        <p className="truncate font-semibold sm:line-clamp-2 sm:whitespace-normal">
          {track.title}
        </p>
        <p className="truncate text-sm text-white/60">{artists || "Unknown artist"}</p>
        {details.length > 0 && (
          <p className="mt-0.5 truncate text-xs text-white/40">{details.join(" · ")}</p>
        )}
      </div>
    </aside>
  );
}
