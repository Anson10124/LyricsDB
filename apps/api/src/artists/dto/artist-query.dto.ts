import { ApiProperty } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { ARTIST_PLATFORMS } from "@repo/database";
import { normalizePlatform } from "@repo/music-resolver";
import {
  IsValidStreamingUrl,
  IsValidTrackId,
} from "../../common/validators/validation.decorators";

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

export class ArtistQueryDto {
  @ApiProperty({
    required: false,
    description: "Platform name (spotify, apple, deezer, netease, qq)",
    example: "spotify",
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? normalizePlatform(value.trim()) : value,
  )
  @IsIn(ARTIST_PLATFORMS, {
    message: `Platform must be one of: ${ARTIST_PLATFORMS.join(", ")}`,
  })
  platform?: string;

  // Artist IDs have the same form as track IDs on every platform
  @ApiProperty({
    required: false,
    description: "The artist's ID on that platform",
    example: "0gxyHStUsqpMadRV0Di1Qt",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @IsValidTrackId({ message: "The artist ID isn't valid for this platform." })
  @Transform(trimmed)
  id?: string;

  @ApiProperty({
    required: false,
    description: "Link to the artist's page on one of those platforms",
    example: "https://open.spotify.com/artist/0gxyHStUsqpMadRV0Di1Qt",
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsValidStreamingUrl({
    message:
      "URL must be an artist link from Spotify, Apple Music, Deezer, NetEase or QQ Music.",
  })
  @Transform(trimmed)
  url?: string;
}

export class ArtistTracksQueryDto {
  @ApiProperty({
    required: false,
    description: "Maximum number of tracks to return (default: 20, max: 50)",
    example: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: "Limit must be at least 1." })
  @Max(50, { message: "Limit cannot exceed 50." })
  limit?: number = 20;

  @ApiProperty({
    required: false,
    description: "How many tracks to skip, for the next page (default: 0)",
    example: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0, { message: "Offset can't be negative." })
  @Max(100_000, { message: "Offset cannot exceed 100000." })
  offset?: number = 0;
}
