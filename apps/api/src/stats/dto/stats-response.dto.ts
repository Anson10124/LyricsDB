import { ApiProperty } from "@nestjs/swagger";
import type {
  LibraryDailyStats,
  LibraryLanguageCount,
  LibraryLanguageStats,
  LibraryPlatform,
  LibraryPlatformStats,
  LibraryProviderStats,
  LibraryRecentTrack,
  LibraryRequestStats,
  LibraryStats,
  LibraryStatsTotals,
  RequestClient,
  RequestClientStats,
} from "@repo/types";

export class LibraryStatsTotalsDto implements LibraryStatsTotals {
  @ApiProperty({ description: "Total cached tracks", example: 1520 })
  tracks!: number;

  @ApiProperty({ description: "Tracks with any lyrics", example: 1384 })
  withLyrics!: number;

  @ApiProperty({ description: "Tracks with word-synced lyrics", example: 902 })
  word!: number;

  @ApiProperty({ description: "Tracks with line-synced lyrics", example: 431 })
  line!: number;

  @ApiProperty({ description: "Tracks with unsynced plain lyrics", example: 51 })
  plain!: number;

  @ApiProperty({ description: "Tracks without lyrics", example: 136 })
  none!: number;

  @ApiProperty({ description: "Tracks with a translation", example: 214 })
  translation!: number;

  @ApiProperty({ description: "Tracks with romanization", example: 97 })
  romaji!: number;

  @ApiProperty({ description: "Human-verified tracks", example: 12 })
  verified!: number;
}

export class LibraryProviderStatsDto implements LibraryProviderStats {
  @ApiProperty({
    description: "Lyrics provider identifier ('unknown' if not recorded)",
    example: "amll-db",
  })
  provider!: string;

  @ApiProperty({ description: "Tracks with lyrics from this provider", example: 512 })
  total!: number;

  @ApiProperty({ description: "Word-synced tracks from this provider", example: 498 })
  word!: number;

  @ApiProperty({ description: "Line-synced tracks from this provider", example: 14 })
  line!: number;

  @ApiProperty({ description: "Plain tracks from this provider", example: 0 })
  plain!: number;
}

export class LibraryPlatformStatsDto implements LibraryPlatformStats {
  @ApiProperty({
    description: "Streaming platform",
    enum: ["spotify", "appleMusic", "deezer", "netease", "qqMusic", "youtube"],
    example: "spotify",
  })
  platform!: LibraryPlatform;

  @ApiProperty({ description: "Tracks with an ID on this platform", example: 1402 })
  count!: number;
}

export class LibraryDailyStatsDto implements LibraryDailyStats {
  @ApiProperty({ description: "UTC day (YYYY-MM-DD)", example: "2026-10-24" })
  date!: string;

  @ApiProperty({ description: "Tracks added on this day", example: 37 })
  count!: number;
}

export class LibraryRecentTrackDto implements LibraryRecentTrack {
  @ApiProperty({ description: "Track ID", example: "6f1c2b9e-1d2a-4c3b-9e8f-7a6b5c4d3e2f" })
  id!: string;

  @ApiProperty({ description: "Track title", example: "Blinding Lights" })
  title!: string;

  @ApiProperty({ type: [String], example: ["The Weeknd"] })
  artists!: string[];

  @ApiProperty({ type: String, nullable: true, example: "After Hours" })
  album!: string | null;

  @ApiProperty({
    enum: ["word", "line", "plain"],
    nullable: true,
    description: "Lyrics sync type, null if the track has no lyrics",
    example: "word",
  })
  lyricsType!: LibraryRecentTrack["lyricsType"];

  @ApiProperty({
    type: Object,
    nullable: true,
    description: "Artwork metadata, if known",
  })
  artwork!: LibraryRecentTrack["artwork"];

  @ApiProperty({
    description: "UNIX millisecond timestamp when the track was added",
    example: 1787262680794,
  })
  createdAt!: number;
}

export class RequestClientStatsDto implements RequestClientStats {
  @ApiProperty({
    description:
      "Where the requests came from: the LyricsDB website, direct API use, or the browser extension",
    enum: ["web", "api", "extension"],
    example: "web",
  })
  client!: RequestClient;

  @ApiProperty({ description: "Requests from this client", example: 48210 })
  count!: number;
}

export class LibraryRequestStatsDto implements LibraryRequestStats {
  @ApiProperty({ description: "API requests counted in total", example: 91544 })
  total!: number;

  @ApiProperty({
    type: [RequestClientStatsDto],
    description: "Requests per client, always web, api and extension in that order",
  })
  clients!: RequestClientStatsDto[];
}

export class LibraryLanguageCountDto implements LibraryLanguageCount {
  @ApiProperty({
    description:
      "BCP 47 language tag ('und' when not detected), or for pronunciations the writing system: 'Latn' (romanization), 'Hang', 'Kana', 'Latn-pinyin', 'Latn-jyutping'",
    example: "zh-Hans",
  })
  code!: string;

  @ApiProperty({ description: "Tracks counted under this code", example: 7941 })
  count!: number;
}

export class LibraryLanguageStatsDto implements LibraryLanguageStats {
  @ApiProperty({
    type: [LibraryLanguageCountDto],
    description: "Tracks with lyrics, by the language the lyrics are in, most first",
  })
  lyrics!: LibraryLanguageCountDto[];

  @ApiProperty({ description: "Tracks with at least one translation", example: 8232 })
  translated!: number;

  @ApiProperty({
    type: [LibraryLanguageCountDto],
    description: "Tracks with a translation into each language, most first",
  })
  translations!: LibraryLanguageCountDto[];

  @ApiProperty({ description: "Tracks with at least one pronunciation", example: 2698 })
  pronounced!: number;

  @ApiProperty({
    type: [LibraryLanguageCountDto],
    description: "Tracks with a pronunciation in each writing system, most first",
  })
  pronunciations!: LibraryLanguageCountDto[];
}

export class LibraryStatsResponseDto implements LibraryStats {
  @ApiProperty({
    description: "UNIX millisecond timestamp when these stats were computed",
    example: 1787262680794,
  })
  generatedAt!: number;

  @ApiProperty({ type: LibraryStatsTotalsDto })
  totals!: LibraryStatsTotalsDto;

  @ApiProperty({
    type: [LibraryProviderStatsDto],
    description: "Per-provider breakdown, sorted by total descending",
  })
  providers!: LibraryProviderStatsDto[];

  @ApiProperty({ type: [LibraryPlatformStatsDto] })
  platforms!: LibraryPlatformStatsDto[];

  @ApiProperty({
    type: [LibraryDailyStatsDto],
    description: "Tracks added per UTC day over the last 30 days, oldest first",
  })
  dailyAdded!: LibraryDailyStatsDto[];

  @ApiProperty({
    type: [LibraryRecentTrackDto],
    description: "The 12 most recently added tracks, newest first",
  })
  recentlyAdded!: LibraryRecentTrackDto[];

  @ApiProperty({
    type: LibraryRequestStatsDto,
    description: "How many API requests have been served, by client",
  })
  requests!: LibraryRequestStatsDto;

  @ApiProperty({
    type: LibraryLanguageStatsDto,
    description:
      "Lyrics languages, and translation and pronunciation languages. Recounted at most every 10 minutes.",
  })
  languages!: LibraryLanguageStatsDto;
}
