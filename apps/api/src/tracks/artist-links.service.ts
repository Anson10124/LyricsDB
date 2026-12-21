import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  ARTIST_PLATFORMS,
  DatabaseClient,
  linkTrackArtists,
  type ArtistPlatform,
  type CreditsByPlatform,
  type Track,
} from "@repo/database";
import { normalizePlatform, type ResolvedLink } from "@repo/music-resolver";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { PLATFORM_TRACK_FIELDS, type VerifiedPlatformIds } from "./platform-ids";

function isArtistPlatform(platform: string): platform is ArtistPlatform {
  return (ARTIST_PLATFORMS as readonly string[]).includes(platform);
}

// The artists each platform credits, from the links trusted to be this very
// recording: a weak or rejected match may be someone else's song
export function creditsFromLinks(
  links: Record<string, ResolvedLink | null | undefined>,
  validIds: VerifiedPlatformIds,
): CreditsByPlatform {
  const credits: CreditsByPlatform = {};
  for (const link of Object.values(links)) {
    if (!link?.id || !link.platformArtists) continue;
    const platform = normalizePlatform(link.platform);
    if (!isArtistPlatform(platform)) continue;
    const field = PLATFORM_TRACK_FIELDS[platform];
    if (field === "isrc" || validIds[field] !== link.id) continue;
    credits[platform] = link.platformArtists;
  }
  return credits;
}

// Says who the artists of a saved track are (see linkTrackArtists)
@Injectable()
export class ArtistLinksService {
  private readonly logger = new Logger(ArtistLinksService.name);

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  // Never throws: the track itself is already saved, and the artist backfill
  // script picks up tracks this missed
  async linkResolved(
    track: Pick<Track, "id" | "artists">,
    links: Record<string, ResolvedLink | null | undefined>,
    validIds: VerifiedPlatformIds,
  ): Promise<void> {
    try {
      await linkTrackArtists(this.db, track, creditsFromLinks(links, validIds));
    } catch (err) {
      const cause = err instanceof Error && err.cause ? err.cause : err;
      this.logger.warn(`Linking artists of track ${track.id} failed: ${cause}`);
    }
  }
}
