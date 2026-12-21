import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  and,
  ARTIST_PLATFORMS,
  artistPlatformIds,
  artists,
  count,
  DatabaseClient,
  desc,
  eq,
  sql,
  trackArtists,
  trackColumnsWithoutLyrics,
  tracks,
  type Artist,
  type ArtistPlatform,
  type Track,
} from "@repo/database";
import { buildArtistUrl } from "@repo/music-resolver";

import { DATABASE_CONNECTION } from "../database/database.constants";

export interface ArtistPage {
  platform: ArtistPlatform;
  id: string;
  url: string;
  name: string;
  // The page most of the artist's songs use on this platform
  isMain: boolean;
  trackCount: number;
}

export interface ArtistDetails {
  id: string;
  name: string;
  imageUrl: string | null;
  trackCount: number;
  platforms: ArtistPage[];
}

// Reads the artists that tracks are linked to (see ArtistLinksService)
@Injectable()
export class ArtistsService {
  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  async findById(id: string): Promise<ArtistDetails> {
    const [artist] = await this.db
      .select()
      .from(artists)
      .where(eq(artists.id, id));
    if (!artist) throw new NotFoundException(`Artist "${id}" not found.`);
    return this.describe(artist);
  }

  async findByPlatformId(platform: string, id: string): Promise<ArtistDetails> {
    const [row] = await this.db
      .select({ artist: artists })
      .from(artistPlatformIds)
      .innerJoin(artists, eq(artists.id, artistPlatformIds.artistId))
      .where(
        and(
          eq(artistPlatformIds.platform, platform as ArtistPlatform),
          eq(artistPlatformIds.platformId, id),
        ),
      );
    if (!row) {
      throw new NotFoundException(
        `No stored artist has the ${platform} ID "${id}". Artists are added with their songs.`,
      );
    }
    return this.describe(row.artist);
  }

  // An artist's tracks, the most popular first
  async findTracks(
    id: string,
    limit: number,
    offset: number,
  ): Promise<{ total: number; rows: Track[] }> {
    const [artist] = await this.db
      .select({ id: artists.id, total: this.trackCountOf(id) })
      .from(artists)
      .where(eq(artists.id, id));
    if (!artist) throw new NotFoundException(`Artist "${id}" not found.`);

    const rows = await this.db
      .select(trackColumnsWithoutLyrics)
      .from(trackArtists)
      .innerJoin(tracks, eq(tracks.id, trackArtists.trackId))
      .where(eq(trackArtists.artistId, id))
      .orderBy(
        sql`${tracks.deezerRank} desc nulls last`,
        desc(tracks.createdAt),
        tracks.id,
      )
      .limit(limit)
      .offset(offset);
    return { total: artist.total, rows };
  }

  private trackCountOf(artistId: string) {
    return sql<number>`(${this.db
      .select({ n: count() })
      .from(trackArtists)
      .where(eq(trackArtists.artistId, artistId))})`.mapWith(Number);
  }

  private async describe(artist: Artist): Promise<ArtistDetails> {
    // How many of the artist's songs credit each of its pages
    const pages = await this.db.execute<{
      platform: ArtistPlatform;
      platform_id: string;
      name: string;
      songs: number;
    }>(sql`
      select p.platform, p.platform_id, p.name, coalesce(seen.songs, 0)::int as songs
      from artist_platform_ids p
      left join (
        select ids.key as platform, ids.value as platform_id, count(*) as songs
        from track_artists ta
        cross join lateral jsonb_each_text(ta.platform_ids) as ids
        where ta.artist_id = ${artist.id}::uuid
        group by 1, 2
      ) seen using (platform, platform_id)
      where p.artist_id = ${artist.id}::uuid
      order by songs desc, p.created_at, p.platform_id`);
    const [total] = await this.db
      .select({ n: count() })
      .from(trackArtists)
      .where(eq(trackArtists.artistId, artist.id));

    return {
      id: artist.id,
      name: artist.name,
      imageUrl: artist.imageUrl,
      trackCount: total?.n ?? 0,
      platforms: ARTIST_PLATFORMS.flatMap((platform) =>
        pages
          .filter((page) => page.platform === platform)
          .map((page, i) => ({
            platform,
            id: page.platform_id,
            url: buildArtistUrl(platform, page.platform_id),
            name: page.name,
            isMain: i === 0,
            trackCount: page.songs,
          })),
      ),
    };
  }
}
