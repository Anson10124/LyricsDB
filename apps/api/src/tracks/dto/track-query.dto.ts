import { ApiProperty, IntersectionType } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import {
  SEARCHABLE_PLATFORMS,
  type GetOrSyncTrackOptions,
  type LyricLayerRequest,
  type SearchablePlatform,
} from "@repo/types";
import {
  IsValidFormat,
  IsValidPlatform,
  IsValidStreamingUrl,
  IsValidTrackId,
} from "../../common/validators/validation.decorators";

export class TrackQueryDto implements GetOrSyncTrackOptions {
  @ApiProperty({
    required: false,
    description: "Platform name (spotify, apple, deezer, netease, qq, youtube, isrc)",
    example: "spotify",
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  @IsValidPlatform()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  platform?: string;

  @ApiProperty({
    required: false,
    description: "Platform-specific track ID",
    example: "4cOdK2wGLETKBW3PvgPWqT",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @IsValidTrackId()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  id?: string;

  @ApiProperty({
    required: false,
    description: "Direct song/track URL from any supported service",
    example: "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT",
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsValidStreamingUrl()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  url?: string;
}

// A language tag ("en", "zh-Hans", "ja-Latn", "zh-Latn-pinyin") or "none"
const LANGUAGE_TAG = "(?:none|[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3})";
// Up to 5 of them, comma-separated, first available wins
const LANGUAGE_LIST = new RegExp(`^${LANGUAGE_TAG}(?:,${LANGUAGE_TAG}){0,4}$`);
const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const LAYER_LIST = new RegExp(`^${UUID}(?:,${UUID})?$`);

const withoutSpaces = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.replace(/\s+/g, "") : value;

// Choosing the translation and pronunciation sent with lyrics. Without any of
// these, lyrics come with the translation and romaji stored with them.
export class LyricLayerQueryDto {
  @ApiProperty({
    required: false,
    description:
      'Translation languages to fill the translation with, as BCP 47 tags in order of preference (up to 5): the first the track has is sent. "zh" matches "zh-Hans" and "zh-Hant". "none" leaves the translation out. To get only the original lyrics, pass translation=none and pronunciation=none. Leave it out to get the translation stored with the lyrics.',
    example: "en,zh-Hans",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(withoutSpaces)
  @Matches(LANGUAGE_LIST, {
    message: "translation must be up to 5 comma-separated language tags, or none.",
  })
  translation?: string;

  @ApiProperty({
    required: false,
    description:
      'Pronunciation (romanization) languages, as BCP 47 tags naming the language read and its script, in order of preference (up to 5): "ja-Latn" is Japanese in Latin letters, "ko-Kana" Korean in Katakana. "ja" matches "ja-Latn". "none" leaves the pronunciation out. Leave it out to get the romaji stored with the lyrics.',
    example: "ja-Latn",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Transform(withoutSpaces)
  @Matches(LANGUAGE_LIST, {
    message: "pronunciation must be up to 5 comma-separated language tags, or none.",
  })
  pronunciation?: string;

  @ApiProperty({
    required: false,
    description:
      "Exact layers to send, by the IDs GET /api/tracks/{id}/layers lists: one translation and/or one pronunciation, comma-separated. Wins over translation and pronunciation.",
    example: "0b8f6c3e-2a4d-4f1e-9c7b-5d3e2f1a0b9c",
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Transform(withoutSpaces)
  @Matches(LAYER_LIST, { message: "layer must be one or two layer IDs." })
  layer?: string;
}

const splitList = (value: string | undefined) =>
  value ? [...new Set(value.split(",").filter(Boolean))] : undefined;

// The layer choices of a validated query; undefined when it makes none
export function layerRequestOf(query: Partial<LyricLayerQueryDto>): LyricLayerRequest | undefined {
  const request: LyricLayerRequest = {
    translation: splitList(query.translation),
    pronunciation: splitList(query.pronunciation),
    layerIds: splitList(query.layer?.toLowerCase()),
  };
  return request.translation || request.pronunciation || request.layerIds
    ? request
    : undefined;
}

export class TrackStreamQueryDto extends IntersectionType(TrackQueryDto, LyricLayerQueryDto) {
  @ApiProperty({
    required: false,
    description: "Output lyric format (default: json)",
    example: "json",
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsValidFormat()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  format?: string;

  @ApiProperty({
    required: false,
    type: Boolean,
    description:
      "Bypass cached database results and force live re-fetching (rejected for verified tracks)",
    example: false,
  })
  @IsOptional()
  // Read from the query as sent: `value` has been through the global pipe's
  // implicit conversion, which makes any text, "false" included, true
  @Transform(({ obj }: { obj: { forceRefresh?: unknown } }) =>
    ["true", true, "1", 1].includes(obj.forceRefresh as string | number | boolean),
  )
  @IsBoolean()
  forceRefresh?: boolean;
}

export class TrackSearchQueryDto {
  @ApiProperty({
    required: true,
    description: "Words to search for: a song title, artist or album, or several together",
    example: "Rick Astley Never Gonna Give You Up",
  })
  @IsNotEmpty({ message: 'Search query "q" cannot be empty.' })
  @IsString()
  @MinLength(1, { message: 'Search query "q" must have at least 1 character.' })
  @MaxLength(200, { message: 'Search query "q" cannot exceed 200 characters.' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  q!: string;

  @ApiProperty({
    required: false,
    description: "Maximum number of results to return (default: 20, max: 50)",
    example: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: "Search limit must be at least 1." })
  @Max(50, { message: "Search limit cannot exceed 50." })
  limit?: number = 20;
}

export class TrackExistsIdDto {
  @ApiProperty({
    description:
      "Platform the ID belongs to: spotify, apple, deezer, netease, qq, youtube, or isrc",
    example: "deezer",
  })
  @IsString()
  @IsValidPlatform()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  platform!: string;

  @ApiProperty({
    description: "The platform track ID, or the ISRC",
    example: "3135556",
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "number" || typeof value === "string"
      ? String(value).trim()
      : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  id!: string;
}

export class TrackExistsDto {
  @ApiProperty({
    description:
      "Platform IDs to look up, up to 50. Any ID stored for a track matches, including aliases.",
    type: [TrackExistsIdDto],
    maxItems: 50,
  })
  @IsArray()
  @ArrayMaxSize(50, { message: "At most 50 IDs can be checked at once." })
  @ValidateNested({ each: true })
  @Type(() => TrackExistsIdDto)
  ids!: TrackExistsIdDto[];
}

export class GetLyricsQueryDto extends IntersectionType(TrackQueryDto, LyricLayerQueryDto) {
  @ApiProperty({
    required: false,
    description:
      "Search keyword (title, artist, or album). Returns lyrics of the best indexed match with lyrics; used when no url or platform + id is given.",
    example: "Rick Astley Never Gonna Give You Up",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  q?: string;

  @ApiProperty({
    required: false,
    description: "Output lyric format (default: json)",
    example: "json",
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsValidFormat()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  format?: string = "json";
}

export class FuzzyLyricsQueryDto extends LyricLayerQueryDto {
  @ApiProperty({ required: true, description: "Song title", example: "Never Gonna Give You Up" })
  @IsNotEmpty({ message: 'Query "title" cannot be empty.' })
  @IsString()
  @MaxLength(300)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  title!: string;

  @ApiProperty({ required: false, description: "Artist name", example: "Rick Astley" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  artist?: string;

  @ApiProperty({ required: false, description: "Album title", example: "Whenever You Need Somebody" })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  album?: string;

  @ApiProperty({
    required: false,
    description: "Track length in seconds (values of 10000 or more are read as milliseconds)",
    example: 213,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(36_000_000)
  duration?: number;

  @ApiProperty({
    required: false,
    description: "Output lyric format (default: json)",
    example: "json",
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsValidFormat()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  format?: string = "json";
}

export class LyricsByIdQueryDto extends LyricLayerQueryDto {
  @ApiProperty({
    required: false,
    description: "Output lyric format (default: json)",
    example: "json",
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @IsValidFormat()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  format?: string = "json";
}

export class LayerFormatQueryDto {
  @ApiProperty({ required: false, enum: ["json", "lrc"], description: "json (default) or lrc" })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  @IsIn(["json", "lrc"])
  format?: "json" | "lrc";
}

export class PlatformSearchQueryDto {
  @ApiProperty({
    enum: SEARCHABLE_PLATFORMS,
    description: "Platform to search for this track",
    example: "deezer",
  })
  @IsIn(SEARCHABLE_PLATFORMS)
  platform!: SearchablePlatform;
}

export class EditTrackIdsDto {
  @ApiProperty({ required: false, nullable: true, example: "4cOdK2wGLETKBW3PvgPWqT" })
  spotifyId?: string | null;
  @ApiProperty({ required: false, nullable: true, example: "1559523359" })
  appleMusicId?: string | null;
  @ApiProperty({ required: false, nullable: true, example: "3135556" })
  deezerId?: string | null;
  @ApiProperty({ required: false, nullable: true, example: "5257138" })
  neteaseId?: string | null;
  @ApiProperty({ required: false, nullable: true, example: "0039MnYb0qxYhV" })
  qqMusicId?: string | null;
  @ApiProperty({
    required: false,
    nullable: true,
    example: "lYBUbBu4W08",
    description: "Must be a song on YouTube Music, not a music video",
  })
  youtubeId?: string | null;
  @ApiProperty({ required: false, nullable: true, example: "GBARL9300135" })
  isrc?: string | null;
}

export class EditTrackDto {
  @ApiProperty({
    required: false,
    description:
      "Single-use Cloudflare Turnstile token (cf-turnstile-response) for the `edit-track` action. Required when human verification is enabled.",
    example: "0.AbCdEf...",
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  turnstileToken?: string;

  @ApiProperty({
    required: false,
    description:
      "The track's `updatedAt` when the editor was opened. If the track changed since, the edit is refused with 409 so it can't overwrite someone else's.",
    example: "2026-11-25T10:00:00.000Z",
  })
  @IsOptional()
  @IsDateString()
  baseUpdatedAt?: string;

  @ApiProperty({
    required: false,
    description:
      "The full edited lyrics in the compact JSON format (the same shape `format=json` returns). Omit to leave the lyrics unchanged. A track without synced lyrics can be given some.",
    type: "array",
    items: { type: "array", items: {} },
  })
  @IsOptional()
  @IsArray()
  lyrics?: unknown[];

  @ApiProperty({
    required: false,
    type: EditTrackIdsDto,
    description:
      "Platform IDs to change. Only the fields present are changed; null or an empty string removes an ID. A removed ID is never matched to this track again.",
  })
  @IsOptional()
  @IsObject()
  ids?: Record<string, string | null>;

  @ApiProperty({
    required: false,
    description:
      "Translations and pronunciations to save as the community's own, one language each (up to 10): `kind` (`translation` or `pronunciation`), `lang` (a BCP 47 tag such as `en` or `ja-Latn`) and `lines`, one string or null per line of the lyrics the edit ends with. A community layer is chosen first for its language. All lines empty removes it. Changes to the inline translation or romaji in `lyrics` are saved the same way, in the language they're written in.",
    type: "array",
    items: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["translation", "pronunciation"] },
        lang: { type: "string", example: "en" },
        lines: { type: "array", items: { type: "string", nullable: true } },
      },
    },
  })
  @IsOptional()
  @IsArray()
  layers?: unknown[];
}
