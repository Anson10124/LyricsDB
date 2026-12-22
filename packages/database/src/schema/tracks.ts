import type {
  ArtworkMetadata,
  LyricLayerAuthorship,
  LyricLayerKind,
  LyricLayerLine,
  LyricLayerMeta,
  LyricLayerSourceLine,
  LyricLayerStatus,
  LyricsType,
  PlatformIdKind,
  StoredLyricLayerKind,
  SyncedLyricsPayload,
} from "@repo/types";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const tracks = pgTable(
  "tracks",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    // International Standard Recording Code (12 chars standard)
    isrc: varchar("isrc", { length: 12 }),

    // External Streaming Platform IDs
    spotifyId: varchar("spotify_id", { length: 64 }),
    appleMusicId: varchar("apple_music_id", { length: 64 }),
    deezerId: varchar("deezer_id", { length: 64 }),
    neteaseId: varchar("netease_id", { length: 64 }),
    qqMusicId: varchar("qq_music_id", { length: 64 }),
    // Always a song (YouTube Music art track); music videos are only ever aliases
    youtubeId: varchar("youtube_id", { length: 64 }),

    // Track Metadata
    title: varchar("title", { length: 500 }).notNull(),
    artists: jsonb("artists").$type<string[]>().default([]).notNull(),
    album: varchar("album", { length: 500 }),
    durationMs: integer("duration_ms").notNull(),
    artwork: jsonb("artwork").$type<ArtworkMetadata>(),

    // Lyrics Content & Sync Type & Provider
    // lyricsType: 'word' | 'line' | 'plain' | null
    // lyrics: JSONB structured payload or string (null if offloaded to object storage)
    // lyricsStoragePath: object storage key path (e.g. 'lyrics/UUID.json')
    // lyricsProvider: 'netease-yrc' | 'lrclib' | etc.
    lyricsType: varchar("lyrics_type", { length: 20 }).$type<LyricsType>(),
    lyrics: jsonb("lyrics").$type<
      SyncedLyricsPayload | string | Record<string, unknown>
    >(),
    lyricsStoragePath: text("lyrics_storage_path"),
    lyricsProvider: varchar("lyrics_provider", { length: 100 }),

    // Translation and Romaji (Romanization) Metadata
    hasTranslation: boolean("has_translation").default(false).notNull(),
    hasRomaji: boolean("has_romaji").default(false).notNull(),

    // The lyrics' own language as a BCP-47 tag ('en', 'ja', 'ko', 'zh'), detected
    // from the lyrics (detectLyricsLanguage); null until detected or when unclear
    lyricsLanguage: varchar("lyrics_language", { length: 35 }),

    // Verification Flag (defaults to false for human review)
    isVerified: boolean("is_verified").default(false).notNull(),

    // Imported (from AMLL TTML DB) without platform metadata such as artwork or
    // the real duration; the first request fills it in with a live resolve
    needsEnrichment: boolean("needs_enrichment").default(false).notNull(),

    // Popularity: Deezer's own track rank (0 to 1,000,000, higher is more
    // played), a tie-breaker in the track search. Null until asked for; the
    // check time tells "not asked yet" from "Deezer has no rank for it".
    deezerRank: integer("deezer_rank"),
    deezerRankCheckedAt: timestamp("deezer_rank_checked_at", {
      withTimezone: true,
    }),

    // The track search's normalized text (lowercase, no accents, no apostrophes,
    // other punctuation as spaces): the title alone, and title + artists +
    // album. Kept up to date by the database itself (trigger
    // tracks_search_columns, migration 0003) on every insert and update, so
    // whatever a write sends here is replaced. Never sent by the API.
    searchTitle: text("search_title").default("").notNull(),
    searchText: text("search_text").default("").notNull(),

    // Timestamps
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Unique Partial Indexes: Indexes non-null values for fast O(1) lookups
    uniqueIndex("idx_tracks_isrc").on(table.isrc),
    uniqueIndex("idx_tracks_spotify_id").on(table.spotifyId),
    uniqueIndex("idx_tracks_apple_music_id").on(table.appleMusicId),
    uniqueIndex("idx_tracks_deezer_id").on(table.deezerId),
    uniqueIndex("idx_tracks_netease_id").on(table.neteaseId),
    uniqueIndex("idx_tracks_qq_music_id").on(table.qqMusicId),
    uniqueIndex("idx_tracks_youtube_id").on(table.youtubeId),

    // Search index on title
    index("idx_tracks_title").on(table.title),

    // Trigram indexes for substring searches (ILIKE '%q%'); a B-tree can't serve a
    // pattern with a leading wildcard. Only the title one is still searched: album
    // and artists moved to search_text below. Needs the pg_trgm extension (created
    // by migration 0000, and by scripts/prepare-db.mjs before db:push).
    index("idx_tracks_title_trgm").using("gin", table.title.op("gin_trgm_ops")),
    index("idx_tracks_album_trgm").using("gin", table.album.op("gin_trgm_ops")),
    index("idx_tracks_artists_trgm").using(
      "gin",
      sql`(${table.artists}::text) gin_trgm_ops`,
    ),

    // The track search (TrackLookupService.searchRows): each word of a query
    // against search_text, and short queries against whole titles
    index("idx_tracks_search_text_trgm").using(
      "gin",
      table.searchText.op("gin_trgm_ops"),
    ),
    index("idx_tracks_search_title").on(table.searchTitle),

    // Previous/next track and the newest tracks, in (createdAt, id) order. Not
    // partial: nearly every track is synced, and a parameterized lyrics_type
    // filter couldn't be matched against a partial index's predicate anyway.
    index("idx_tracks_created_at_id").on(table.createdAt, table.id),
  ],
);

export type Track = typeof tracks.$inferSelect;
export type NewTrack = typeof tracks.$inferInsert;

// Every platform ID (and ISRC) ever seen for a track. The per-platform columns on
// `tracks` hold one primary ID each; catalogs list the same recording many times
// (single, album, compilation, re-uploads), so the other IDs resolve through here.
export const trackPlatformIds = pgTable(
  "track_platform_ids",
  {
    // normalizePlatform() names: 'spotify' | 'apple' | 'deezer' | 'netease' | 'qq' | 'youtube' | 'isrc'
    platform: varchar("platform", { length: 16 }).notNull(),
    platformId: varchar("platform_id", { length: 64 }).notNull(),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    // What the ID is: the recording itself ('song'), or an official music video of it ('omv')
    kind: varchar("kind", { length: 16 })
      .$type<PlatformIdKind>()
      .default("song")
      .notNull(),
    // False when the track's lyric times may not fit this ID's audio, such as a
    // music video with an intro
    timingReliable: boolean("timing_reliable").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // One ID belongs to exactly one track; doubles as the lookup index
    primaryKey({ columns: [table.platform, table.platformId] }),
    index("idx_track_platform_ids_track_id").on(table.trackId),
  ],
);

export type TrackPlatformId = typeof trackPlatformIds.$inferSelect;
export type NewTrackPlatformId = typeof trackPlatformIds.$inferInsert;

// What a track looked like before a community edit, so a bad edit can be rolled
// back (see apps/api/scripts/revert-track-edit.mts). Written before the edit is saved.
export interface TrackRevisionSnapshot {
  lyrics: SyncedLyricsPayload | string | Record<string, unknown> | null;
  lyricsType: LyricsType | null;
  lyricsProvider: string | null;
  hasTranslation: boolean;
  hasRomaji: boolean;
  isVerified: boolean;
  ids: {
    isrc: string | null;
    spotifyId: string | null;
    appleMusicId: string | null;
    deezerId: string | null;
    neteaseId: string | null;
    qqMusicId: string | null;
    // Missing from snapshots taken before YouTube was supported
    youtubeId?: string | null;
  };
  // The community layers (people's own translations and pronunciations) the
  // edit replaced, by kind and language; sourceLines null when there was none.
  // A revert puts them back.
  layers?: Array<{
    kind: LyricLayerKind;
    lang: string;
    sourceLines: LyricLayerSourceLine[] | null;
  }>;
}

export const trackRevisions = pgTable(
  "track_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    previous: jsonb("previous").$type<TrackRevisionSnapshot>().notNull(),
    // Which parts the edit changed: 'lyrics', 'ids' and/or 'layers'
    changed: jsonb("changed").$type<string[]>().default([]).notNull(),
    // Salted hash of the editor's IP, to spot repeat vandalism without storing IPs
    editorHash: varchar("editor_hash", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_track_revisions_track_id").on(table.trackId)],
);

export type TrackRevision = typeof trackRevisions.$inferSelect;

// Translations and pronunciations (and who sings each line, kind "singers"),
// one row per track, kind, language and source,
// kept apart from the lyrics so a track can have many (see @repo/types layers).
// sourceLines is what the source gave; lines is that projected onto the track's
// current lyrics by line index, valid while baseHash matches the lyrics.
export const trackLyricLayers = pgTable(
  "track_lyric_layers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 16 }).$type<StoredLyricLayerKind>().notNull(),
    // layerLanguageTag(): 'en', 'zh-Hans', 'zh-Hant', 'ja-Latn', 'zh-Latn-pinyin'
    lang: varchar("lang", { length: 35 }).notNull(),
    // The tag as the source wrote it ('es-MX', 'zh-CN'), when it wrote one
    sourceLang: varchar("source_lang", { length: 35 }),
    // LYRIC_LAYER_SOURCES; a free string so new sources need no migration
    source: varchar("source", { length: 32 }).notNull(),
    authorship: varchar("authorship", { length: 16 })
      .$type<LyricLayerAuthorship>()
      .default("unknown")
      .notNull(),
    // The layer this one was converted from (OpenCC Traditional from Simplified)
    derivedFrom: uuid("derived_from").references(
      (): AnyPgColumn => trackLyricLayers.id,
      { onDelete: "cascade" },
    ),
    status: varchar("status", { length: 16 })
      .$type<LyricLayerStatus>()
      .default("ok")
      .notNull(),
    sourceLines: jsonb("source_lines")
      .$type<LyricLayerSourceLine[]>()
      .default([])
      .notNull(),
    lines: jsonb("lines").$type<LyricLayerLine[]>().default([]).notNull(),
    // Hash of the lyrics `lines` was projected onto; null before the first projection
    baseHash: varchar("base_hash", { length: 64 }),
    // Share of the lyrics' lines that got text, 0 to 1
    coverage: real("coverage"),
    meta: jsonb("meta").$type<LyricLayerMeta>().default({}).notNull(),
    // When the source was last asked, for refreshing "absent" rows
    checkedAt: timestamp("checked_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // One layer per language from each source; doubles as the lookup by track
    uniqueIndex("idx_track_lyric_layers_track_kind_lang_source").on(
      table.trackId,
      table.kind,
      table.lang,
      table.source,
    ),
    // The derived_from foreign key cascades deletes, so every deleted layer (or
    // track) makes Postgres look for layers derived from it; without this that
    // lookup reads the whole table. Partial: only a few hundred rows are derived.
    index("idx_track_lyric_layers_derived_from")
      .on(table.derivedFrom)
      .where(sql`${table.derivedFrom} is not null`),
  ],
);

export type TrackLyricLayer = typeof trackLyricLayers.$inferSelect;
export type NewTrackLyricLayer = typeof trackLyricLayers.$inferInsert;

// Platform IDs a person removed from a track because the match was wrong. A later
// resolve never attaches them to that track again.
export const trackRejectedPlatformIds = pgTable(
  "track_rejected_platform_ids",
  {
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    // normalizePlatform() names, as in track_platform_ids
    platform: varchar("platform", { length: 16 }).notNull(),
    platformId: varchar("platform_id", { length: 64 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.trackId, table.platform, table.platformId] }),
  ],
);
