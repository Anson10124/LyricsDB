import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  DatabaseClient,
  getSpotifyCanvas,
  getStoredSpotifyCanvases,
  isCanvasRowFresh,
  isSpotifyUserTokenConfigured,
  type SpotifyCanvasRow,
} from "@repo/database";
import type { TrackCanvas } from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";

type WithSpotifyId = { spotifyId?: string | null };
export type WithCanvas<T> = T & { canvas: TrackCanvas | null };

function toTrackCanvas(row: SpotifyCanvasRow | undefined): TrackCanvas | null {
  if (!row?.canvasUrl) return null;
  return { url: row.canvasUrl, type: row.canvasType ?? "video" };
}

// Spotify Canvas for track responses. Responses only ever read what is stored in
// spotify_canvases; asking Spotify happens in the background, so no request
// waits for it or fails because of it.
@Injectable()
export class CanvasService {
  private readonly logger = new Logger(CanvasService.name);
  private warnedReadFailure = false;

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  // Stored rows by Spotify ID. Never throws: a failed read (e.g. the table
  // doesn't exist yet because the migration hasn't run) counts as "nothing stored".
  async stored(
    spotifyIds: Array<string | null | undefined>,
  ): Promise<Map<string, SpotifyCanvasRow>> {
    const ids = spotifyIds.filter((id): id is string => Boolean(id));
    if (ids.length === 0) return new Map();
    try {
      return await getStoredSpotifyCanvases(ids, this.db);
    } catch (err) {
      if (!this.warnedReadFailure) {
        this.warnedReadFailure = true;
        this.logger.warn(
          `Reading stored Canvases failed, responding without them: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
      return new Map();
    }
  }

  // The stored Canvas of one track. A missing or outdated row is looked up in
  // the background, so it is there on a later request.
  async forTrack(track: WithSpotifyId): Promise<TrackCanvas | null> {
    const spotifyId = track.spotifyId;
    if (!spotifyId) return null;
    const row = (await this.stored([spotifyId])).get(spotifyId);
    if (!row || !isCanvasRowFresh(row)) this.refreshInBackground(spotifyId);
    return toTrackCanvas(row);
  }

  async withCanvas<T extends WithSpotifyId>(track: T): Promise<WithCanvas<T>> {
    return { ...track, canvas: await this.forTrack(track) };
  }

  // Many tracks at once (search results): one query, stored data only, no lookups
  async withStoredCanvases<T extends WithSpotifyId>(
    list: T[],
  ): Promise<Array<WithCanvas<T>>> {
    const rows = await this.stored(list.map((t) => t.spotifyId));
    return list.map((t) => ({
      ...t,
      canvas: t.spotifyId ? toTrackCanvas(rows.get(t.spotifyId)) : null,
    }));
  }

  // Fire-and-forget lookup, e.g. right after a track gets a Spotify ID.
  // Cheap when the stored row is fresh: getSpotifyCanvas returns it unchanged.
  refreshInBackground(spotifyId: string | null | undefined): void {
    if (!spotifyId) return;
    void this.lookup(spotifyId).catch((err: unknown) => {
      this.logger.warn(
        `Canvas lookup for ${spotifyId} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }

  // Asks Spotify and stores the result (deduplicated and spaced out by
  // getSpotifyCanvas). Does nothing without SPOTIFY_SP_DC.
  async lookup(spotifyId: string): Promise<void> {
    if (!isSpotifyUserTokenConfigured()) return;
    await getSpotifyCanvas(spotifyId, { db: this.db });
  }
}
