import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  DatabaseClient,
  canvasFromArtwork,
  getSpotifyCanvas,
  isCanvasFresh,
  isSpotifyUserTokenConfigured,
} from "@repo/database";
import type { ArtworkMetadata, SanitizedTrack, TrackCanvas } from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";

type CanvasSource = {
  spotifyId?: string | null;
  artwork?: ArtworkMetadata | null;
};

// Artwork as the track API sends it: the stored Canvas as { url, type }, or null
export type PresentedArtwork = Omit<ArtworkMetadata, "canvas"> & {
  canvas: TrackCanvas | null;
};
export type PresentedTrack<T extends { lyrics?: unknown }> = Omit<
  SanitizedTrack<T>,
  "artwork"
> & { artwork: PresentedArtwork | null };

// Artwork with the stored Canvas taken out, for every response except the
// track API's. Null when nothing but a Canvas was stored.
export function artworkWithoutCanvas(
  artwork: ArtworkMetadata | null | undefined,
): ArtworkMetadata | null {
  if (!artwork) return null;
  const picture = { ...artwork };
  delete picture.canvas;
  return Object.keys(picture).length > 0 ? picture : null;
}

function toTrackCanvas(track: CanvasSource): TrackCanvas | null {
  const canvas = canvasFromArtwork(track.artwork);
  return canvas ? { url: canvas.url, type: canvas.type } : null;
}

// Spotify Canvas for the track API. The Canvas is stored in tracks.artwork.canvas,
// so responses read it from the row they already have. Spotify is only asked
// for newly added tracks, in the background; existing tracks are filled in by
// scripts/backfill-spotify-canvases.mts.
@Injectable()
export class CanvasService {
  private readonly logger = new Logger(CanvasService.name);

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  // A sanitized track with its stored Canvas put back into artwork as
  // { url, type } (or null). `raw` is the stored row. Never asks Spotify.
  present<T extends { lyrics?: unknown }>(
    sanitized: SanitizedTrack<T>,
    raw: CanvasSource,
  ): PresentedTrack<T> {
    const picture = artworkWithoutCanvas(raw.artwork);
    const canvas = toTrackCanvas(raw);
    return {
      ...sanitized,
      artwork: picture || canvas ? { ...picture, canvas } : null,
    };
  }

  // Fire-and-forget lookup when the track's stored Canvas is missing or
  // outdated. Only called for newly added tracks. Never throws.
  refreshInBackground(track: CanvasSource): void {
    if (!track.spotifyId || isCanvasFresh(track.artwork?.canvas)) return;
    const spotifyId = track.spotifyId;
    void this.lookup(track).catch((err: unknown) => {
      this.logger.warn(
        `Canvas lookup for ${spotifyId} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }

  // Asks Spotify and saves the result into the track's artwork (deduplicated
  // and spaced out by getSpotifyCanvas). Does nothing without SPOTIFY_SP_DC.
  async lookup(track: CanvasSource): Promise<void> {
    if (!isSpotifyUserTokenConfigured()) return;
    await getSpotifyCanvas(track, { db: this.db });
  }
}
