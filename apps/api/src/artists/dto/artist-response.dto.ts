import { ApiProperty } from "@nestjs/swagger";
import { ARTIST_PLATFORMS } from "@repo/database";
import { TrackMetadataDto } from "../../tracks/dto/track-response.dto";

export class ArtistPlatformDto {
  @ApiProperty({ example: "deezer", enum: ARTIST_PLATFORMS })
  platform!: string;

  @ApiProperty({
    example: "6160",
    description: "The artist's ID on this platform",
  })
  id!: string;

  @ApiProperty({ example: "https://www.deezer.com/artist/6160" })
  url!: string;

  @ApiProperty({
    example: "Rick Astley",
    description: "The name as this platform spells it",
  })
  name!: string;

  @ApiProperty({
    example: true,
    description:
      "Platforms sometimes give one artist several pages; this marks the one most of their songs use",
  })
  isMain!: boolean;

  @ApiProperty({
    example: 24,
    description: "How many of the artist's stored tracks credit this page",
  })
  trackCount!: number;
}

export class ArtistDto {
  @ApiProperty({
    example: "5b1f6d0e-3c55-4a52-9d0f-0b9f6f3f3c11",
    description: "LyricsDB's own ID of the artist (a UUID)",
  })
  id!: string;

  @ApiProperty({ example: "Rick Astley" })
  name!: string;

  @ApiProperty({
    example:
      "https://cdn-images.dzcdn.net/images/artist/abc/1000x1000-000000-80-0-0.jpg",
    description: "A picture of the artist, when there is one",
    required: false,
    nullable: true,
    type: String,
  })
  imageUrl!: string | null;

  @ApiProperty({
    example: 24,
    description: "Stored tracks the artist is credited on",
  })
  trackCount!: number;

  @ApiProperty({
    type: [ArtistPlatformDto],
    description: "The artist's pages on each platform, the main one first",
  })
  platforms!: ArtistPlatformDto[];
}

export class ArtistTracksDto {
  @ApiProperty({
    example: 24,
    description: "How many stored tracks the artist has in all",
  })
  total!: number;

  @ApiProperty({
    type: [TrackMetadataDto],
    description: "This page of them, the most popular first",
  })
  tracks!: TrackMetadataDto[];
}
