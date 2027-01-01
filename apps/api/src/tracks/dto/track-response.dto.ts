import { ApiProperty } from "@nestjs/swagger";
import { TrackSourceDto } from "../../resolver/dto/resolver-response.dto";

export class TrackCanvasDto {
  @ApiProperty({
    example:
      "https://canvaz.scdn.co/upload/licensor/5bSw7fRotCnRCcO9br14W5/video/60e9129aa6d14c5ea2ccb3626a692bb1.cnvs.mp4",
    description: "Public URL of the Canvas file (doesn't expire)",
  })
  url!: string;

  @ApiProperty({
    enum: ["video", "image"],
    example: "video",
    description: "A looping video (.mp4), or rarely a still image",
  })
  type!: "video" | "image";
}

export class SanitizedTrackDto {
  @ApiProperty({
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
    description: "Unique database identifier (UUID v4)",
  })
  id!: string;

  @ApiProperty({
    example: "USQX92504224",
    description: "International Standard Recording Code (ISRC)",
    required: false,
    nullable: true,
  })
  isrc?: string | null;

  @ApiProperty({
    example: "4cOdK2wGLETKBW3PvgPWqT",
    description: "Spotify track identifier",
    required: false,
    nullable: true,
  })
  spotifyId?: string | null;

  @ApiProperty({
    example: "1559523359",
    description: "Apple Music song identifier",
    required: false,
    nullable: true,
  })
  appleMusicId?: string | null;

  @ApiProperty({
    example: "3537337561",
    description: "Deezer track identifier",
    required: false,
    nullable: true,
  })
  deezerId?: string | null;

  @ApiProperty({
    example: "2755500197",
    description: "NetEase Cloud Music song identifier",
    required: false,
    nullable: true,
  })
  neteaseId?: string | null;

  @ApiProperty({
    example: "000f1Vqw2ACkez",
    description: "QQ Music song mid/identifier",
    required: false,
    nullable: true,
  })
  qqMusicId?: string | null;

  @ApiProperty({
    example: "lYBUbBu4W08",
    description: "YouTube Music song identifier (never a music video)",
    required: false,
    nullable: true,
  })
  youtubeId?: string | null;

  @ApiProperty({
    example: "Never Gonna Give You Up",
    description: "Track song title",
  })
  title!: string;

  @ApiProperty({
    example: ["Rick Astley"],
    description: "List of primary and featured artist names",
    type: [String],
  })
  artists!: string[];

  @ApiProperty({
    example: "Whenever You Need Somebody",
    description: "Album or release name",
    required: false,
    nullable: true,
  })
  album?: string | null;

  @ApiProperty({
    example: 213573,
    description: "Track duration in milliseconds",
  })
  durationMs!: number;

  @ApiProperty({
    description:
      "Rich artwork metadata object including parametric templateUrl, width, height, color palettes, and motion video streams",
    required: false,
    nullable: true,
  })
  artwork?: Record<string, unknown> | null;

  @ApiProperty({
    example: "word",
    enum: ["word", "line", "plain", null],
    description: "Precision level of available synchronized lyrics",
    required: false,
    nullable: true,
  })
  lyricsType?: "word" | "line" | "plain" | null;

  @ApiProperty({
    example: "amll-db",
    description:
      "Upstream lyrics provider source (amll-db, apple-music, qqmusic, deezer, netease, musixmatch, lrclib, genius)",
    required: false,
    nullable: true,
  })
  lyricsProvider?: string | null;

  @ApiProperty({
    example: true,
    description:
      "Indicates whether track metadata and platform links have been manually verified",
  })
  isVerified!: boolean;

  @ApiProperty({
    example: 813374,
    nullable: true,
    type: Number,
    description:
      "How popular the song is on Deezer, from 0 to about 1,000,000 (Deezer's own track rank). Search uses it to order equal matches. Null until looked up, or when Deezer doesn't have the song.",
  })
  deezerRank!: number | null;

  @ApiProperty({
    example: true,
    description:
      "Whether synchronized or plain text lyrics exist in the database for this track",
  })
  hasLyrics!: boolean;

  @ApiProperty({
    example: true,
    description:
      "Whether translated lyrics (e.g. Chinese translation) are available for this track",
    required: false,
  })
  hasTranslation?: boolean;

  @ApiProperty({
    example: true,
    description:
      "Whether romanized lyrics (e.g. Romaji / Pinyin) are available for this track",
    required: false,
  })
  hasRomaji?: boolean;

  @ApiProperty({
    example: "en",
    description:
      "The language the lyrics are written in, as a BCP-47 tag such as en, ja, ko or zh. Detected from the lyrics; null until detected or when unclear",
    required: false,
    nullable: true,
    type: String,
  })
  lyricsLanguage?: string | null;

  @ApiProperty({
    example: "2026-08-20T22:31:20.790Z",
    description: "Timestamp when this track was first indexed into PostgreSQL",
  })
  createdAt!: string;

  @ApiProperty({
    example: "2026-08-20T22:31:20.790Z",
    description: "Timestamp when this track was last synchronized",
  })
  updatedAt!: string;
}

export class TrackNeighborsDto {
  @ApiProperty({
    example: "1f0c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
    description:
      "ID of the synced-lyrics track added just before this one (null if this is the oldest)",
    nullable: true,
    type: String,
  })
  prev!: string | null;

  @ApiProperty({
    example: "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b",
    description:
      "ID of the synced-lyrics track added just after this one (null if this is the newest)",
    nullable: true,
    type: String,
  })
  next!: string | null;
}

// Artwork as the track metadata routes send it, with the Spotify Canvas
export class TrackArtworkDto {
  // Plus the other artwork fields (sizes, colours, motion artwork)
  [key: string]: unknown;

  @ApiProperty({
    required: false,
    example:
      "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/81/c5/0a/81c50ade-412c-9cde-2fc1-90864c8417ab/075679562494.jpg/1000x1000bb.jpg",
  })
  url?: string;

  @ApiProperty({
    required: false,
    example:
      "https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/81/c5/0a/81c50ade-412c-9cde-2fc1-90864c8417ab/075679562494.jpg/{w}x{h}bb.jpg",
  })
  templateUrl?: string;

  @ApiProperty({
    type: () => TrackCanvasDto,
    nullable: true,
    description:
      "The track's Spotify Canvas (the looping video Spotify shows instead of the cover art), or null when none is known. A newly added track is looked up in the background, so its Canvas appears on a later request; responses never wait for Spotify. Only the track routes and the lyrics stream's done event include it.",
  })
  canvas!: TrackCanvasDto | null;
}

// A track as the track metadata routes send it (/tracks, /tracks/:id, search,
// verify, edit): its artwork carries the Spotify Canvas
export class TrackMetadataDto extends SanitizedTrackDto {
  @ApiProperty({
    type: () => TrackArtworkDto,
    description:
      "Rich artwork metadata object including parametric templateUrl, width, height, color palettes, motion video streams, and the Spotify Canvas",
    required: false,
    nullable: true,
  })
  declare artwork?: TrackArtworkDto | null;
}

export class TrackWithSourceDto extends TrackMetadataDto {
  @ApiProperty({
    type: () => TrackSourceDto,
    nullable: true,
    description:
      "The ID the request named and how it relates to the track (null for short links)",
  })
  source!: TrackSourceDto | null;
}

export class PlatformSearchResultDto {
  @ApiProperty({ example: "3135556", description: "The track's ID on the platform" })
  id!: string;

  @ApiProperty({ example: "https://www.deezer.com/track/3135556" })
  url!: string;

  @ApiProperty({ example: "Never Gonna Give You Up" })
  title!: string;

  @ApiProperty({ example: ["Rick Astley"], type: [String] })
  artists!: string[];

  @ApiProperty({ required: false, example: "Whenever You Need Somebody" })
  album?: string;

  @ApiProperty({ required: false, example: 213000, description: "Length in ms" })
  durationMs?: number;

  @ApiProperty({ required: false, example: "GBARL9300135" })
  isrc?: string;

  @ApiProperty({
    required: false,
    example: "https://e-cdns-images.dzcdn.net/images/cover/0123/250x250.jpg",
  })
  artworkUrl?: string;

  @ApiProperty({ example: 0.97, description: "Similarity to the stored track, 0 to 1" })
  score!: number;

  @ApiProperty({
    example: true,
    description: "Close enough to be the same recording without a second look",
  })
  confident!: boolean;

  @ApiProperty({
    required: false,
    example: "11111111-2222-4333-8444-555555555555",
    description: "Set when another track already owns this ID; it can't be used here",
  })
  takenByTrackId?: string;
}

export class PlatformSearchResponseDto {
  @ApiProperty({ enum: ["spotify", "apple", "deezer", "netease", "qq", "youtube"], example: "deezer" })
  platform!: string;

  @ApiProperty({ type: [PlatformSearchResultDto], description: "Best match first" })
  results!: PlatformSearchResultDto[];
}

export class LyricsCandidateDto {
  @ApiProperty({ example: "netease-yrc", description: "The source's name, unique in the list" })
  id!: string;

  @ApiProperty({ example: "netease", description: "Provider the lyrics come from" })
  provider!: string;

  @ApiProperty({ enum: ["word", "line"], example: "word" })
  lyricsType!: string;

  @ApiProperty({
    example: 72,
    description:
      "1 to 100, from the timing precision, vocal roles, coverage and source. It does not measure how well the times fit the recording.",
  })
  score!: number;

  @ApiProperty({
    example: true,
    description: "False when the lyrics stop well before the song does",
  })
  isComplete!: boolean;

  @ApiProperty({ example: 48 })
  lineCount!: number;

  @ApiProperty({ example: true })
  hasTranslation!: boolean;

  @ApiProperty({ example: false })
  hasRomaji!: boolean;

  @ApiProperty({
    description: "The lyrics in the compact JSON format",
    type: "array",
    items: { type: "array", items: {} },
  })
  lyrics!: unknown[];
}

export class LyricsCandidatesResponseDto {
  @ApiProperty({ type: [LyricsCandidateDto], description: "Best rated first" })
  candidates!: LyricsCandidateDto[];
}

export class TrackRevisionDto {
  @ApiProperty({ example: "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a" })
  id!: string;

  @ApiProperty({
    example: ["lyrics"],
    description: "What the edit changed: lyrics, ids, and revert for an admin revert",
    type: [String],
  })
  changed!: string[];

  @ApiProperty({
    example: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    description: "Keyed hash of the editor's IP (\"admin\" for reverts), to spot repeat edits from one person",
    nullable: true,
    type: String,
  })
  editorHash!: string | null;

  @ApiProperty({ example: "2026-12-04T01:00:00.000Z" })
  createdAt!: string;
}

export class TrackVersionSummaryDto {
  @ApiProperty({
    example: "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a",
    description: "The revision that holds this version",
  })
  id!: string;

  @ApiProperty({
    example: "2026-12-04T01:00:00.000Z",
    description: "When the edit that replaced this version was saved",
  })
  replacedAt!: string;

  @ApiProperty({
    example: ["lyrics"],
    description: "What the replacing edit changed: lyrics, ids, and revert for an admin revert",
    type: [String],
  })
  changed!: string[];

  @ApiProperty({ example: "musixmatch", nullable: true, type: String })
  lyricsProvider!: string | null;

  @ApiProperty({ example: "word", enum: ["word", "line"], nullable: true })
  lyricsType!: string | null;

  @ApiProperty({ example: 42, description: "0 when the version had no synced lyrics" })
  lineCount!: number;

  @ApiProperty({ example: false })
  hasTranslation!: boolean;

  @ApiProperty({ example: false })
  hasRomaji!: boolean;

  @ApiProperty({
    example: false,
    description:
      "True when its lyrics match the version that replaced it, as when the edit changed only platform IDs",
  })
  sameLyricsAsNewer!: boolean;

  @ApiProperty({
    description:
      "The lyrics in the compact JSON format, for the 20 newest versions whose lyrics differ from the next one. Null for the others (load them by ID) and when the version had no synced lyrics.",
    type: "array",
    items: { type: "array", items: {} },
    nullable: true,
  })
  lyrics!: unknown[] | null;
}

export class TrackVersionsResponseDto {
  @ApiProperty({ type: [TrackVersionSummaryDto], description: "Newest first" })
  versions!: TrackVersionSummaryDto[];
}

export class TrackVersionDto {
  @ApiProperty({ example: "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a" })
  id!: string;

  @ApiProperty({ example: "2026-12-04T01:00:00.000Z" })
  replacedAt!: string;

  @ApiProperty({ example: "musixmatch", nullable: true, type: String })
  lyricsProvider!: string | null;

  @ApiProperty({ example: "word", enum: ["word", "line"], nullable: true })
  lyricsType!: string | null;

  @ApiProperty({ example: false })
  hasTranslation!: boolean;

  @ApiProperty({ example: false })
  hasRomaji!: boolean;

  @ApiProperty({
    description: "The lyrics in the compact JSON format; null when the version had no synced lyrics",
    type: "array",
    items: { type: "array", items: {} },
    nullable: true,
  })
  lyrics!: unknown[] | null;
}

export class LyricLayerSummaryDto {
  @ApiProperty({
    example: "0b8f6c3e-2a4d-4f1e-9c7b-5d3e2f1a0b9c",
    nullable: true,
    type: String,
    description:
      "Pass it as `layer` to get exactly this layer. Null for the translation or romaji of a track saved before layers existed, which can still be chosen by language.",
  })
  id!: string | null;

  @ApiProperty({ enum: ["translation", "pronunciation"], example: "translation" })
  kind!: string;

  @ApiProperty({
    example: "en",
    description:
      'BCP 47 tag. Translations: the language ("en", "zh-Hans"). Pronunciations: the language read and the script it is written in ("ja-Latn", "ko-Kana", "zh-Latn-pinyin"). "und" when it could not be told.',
  })
  lang!: string;

  @ApiProperty({
    example: "apple-music",
    description:
      "Where it came from: apple-music, netease, qqmusic, deezer, Lyricify, amll-db, community (a person's edit), opencc (Traditional Chinese converted from a person's Simplified), or legacy (saved before sources were recorded)",
  })
  source!: string;

  @ApiProperty({
    enum: ["human", "machine", "unknown"],
    example: "human",
    description: "machine when the source marks it as machine-made",
  })
  authorship!: string;

  @ApiProperty({
    example: 0.94,
    nullable: true,
    type: Number,
    description:
      "Share of the lyrics' lines it fills, 0 to 1. In a song in another script, lines in Latin letters that it leaves empty don't count. Layers under 0.5 are listed but never chosen by language.",
  })
  coverage!: number | null;

  @ApiProperty({
    example: true,
    description:
      "True for the layer a request for this language gets (by authorship, source and coverage)",
  })
  preferred!: boolean;
}

export class TrackExistsMatchDto {
  @ApiProperty({
    example: "deezer",
    description:
      "Platform of the ID that was checked: spotify, apple, deezer, netease, qq, youtube, or isrc",
  })
  platform!: string;

  @ApiProperty({
    example: "3135556",
    description: "The platform ID, or ISRC, that was checked",
  })
  id!: string;

  @ApiProperty({
    example: "791f8b9b-9593-46ce-9852-b1801d88a5d1",
    description: "LyricsDB track ID",
  })
  trackId!: string;

  @ApiProperty({
    example: true,
    description: "Whether the stored track has lyrics",
  })
  hasLyrics!: boolean;
}

export class TrackLayersResponseDto {
  @ApiProperty({ type: [LyricLayerSummaryDto], description: "Translations first, then pronunciations, each by language" })
  layers!: LyricLayerSummaryDto[];
}

export class LyricLayerDto extends LyricLayerSummaryDto {
  @ApiProperty({
    description:
      "The layer's text for each line of the lyrics, by index (the same order as `format=json`): a string, or null where it has nothing for that line",
    type: "array",
    items: { type: "string", nullable: true },
    example: ["Never going to give you up", null],
  })
  lines!: Array<string | null>;
}
