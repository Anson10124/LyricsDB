import type { DeezerTrack } from "@/lib/deezer";
import type { LibraryTrackMatch } from "@/lib/api-client";

/** One row in the home search dropdown, from Deezer and maybe already stored. */
export interface SearchHit {
  key: string;
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  coverUrl?: string;
  explicit?: boolean;
  library?: LibraryTrackMatch;
  deezer?: DeezerTrack;
}

function deezerCover(track: DeezerTrack): string | undefined {
  return (
    track.album?.cover_medium ||
    track.album?.cover_small ||
    track.album?.cover ||
    undefined
  );
}

function hitFromDeezer(
  track: DeezerTrack,
  library?: LibraryTrackMatch,
): SearchHit {
  return {
    key: `dz:${track.id}`,
    title: track.title || track.title_short || "",
    artist: track.artist?.name ?? "",
    album: track.album?.title,
    durationMs: track.duration ? track.duration * 1000 : undefined,
    coverUrl: deezerCover(track),
    explicit: track.explicit_lyrics,
    library,
    deezer: track,
  };
}

/**
 * Deezer's results, in Deezer's order. A stored track with the same Deezer ID
 * is the same song, so that row is marked as already in the library.
 */
export function mergeSearchResults(
  library: LibraryTrackMatch[],
  deezer: DeezerTrack[],
): SearchHit[] {
  const libraryByDeezerId = new Map<string, LibraryTrackMatch>();
  for (const track of library) {
    if (track.platform === "deezer") libraryByDeezerId.set(track.id, track);
  }

  return deezer.map((track) =>
    hitFromDeezer(track, libraryByDeezerId.get(String(track.id))),
  );
}

export interface SearchLookup {
  platform: string;
  id: string;
}

/**
 * How to open a picked row: a platform ID the lyrics stream understands,
 * preferring Deezer so a matched library song still cache-hits the same way.
 */
export function lookupForHit(
  hit: SearchHit,
): SearchLookup | { trackId: string } | null {
  if (hit.deezer) return { platform: "deezer", id: String(hit.deezer.id) };
  if (hit.library) return { trackId: hit.library.trackId };
  return null;
}
