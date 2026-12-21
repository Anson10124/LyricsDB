import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { tracks } from "./tracks.js";

// The platforms whose artist IDs are kept, in the order they're trusted when
// they disagree. Deezer is the reference: it credits featured artists on every
// song and rarely has two pages for one artist (see artist-links.ts).
export const ARTIST_PLATFORMS = [
  "deezer",
  "spotify",
  "apple",
  "netease",
  "qq",
] as const;

export type ArtistPlatform = (typeof ARTIST_PLATFORMS)[number];

// One ID per platform, such as { deezer: "11928391", apple: "1302824608" }
export type ArtistIds = Partial<Record<ArtistPlatform, string>>;

export type ArtistRole = "main" | "featured";

// One row per real artist. Names aren't unique: there are several "Lisa"s.
export const artists = pgTable("artists", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 500 }).notNull(),
  imageUrl: text("image_url"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export type Artist = typeof artists.$inferSelect;

// Which artist each platform's artist ID belongs to. An artist can have several
// on one platform, as platforms sometimes give one artist two pages.
export const artistPlatformIds = pgTable(
  "artist_platform_ids",
  {
    platform: varchar("platform", { length: 16 })
      .$type<ArtistPlatform>()
      .notNull(),
    platformId: varchar("platform_id", { length: 64 }).notNull(),
    artistId: uuid("artist_id")
      .notNull()
      .references(() => artists.id, { onDelete: "cascade" }),
    // The name as this platform spells it
    name: varchar("name", { length: 500 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.platform, table.platformId] }),
    index("idx_artist_platform_ids_artist_id").on(table.artistId),
  ],
);

export type ArtistPlatformId = typeof artistPlatformIds.$inferSelect;

// The artists credited on each track. tracks.artists stays what is shown; this
// says who those names are.
export const trackArtists = pgTable(
  "track_artists",
  {
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    artistId: uuid("artist_id")
      .notNull()
      .references(() => artists.id, { onDelete: "cascade" }),
    // Index of the name in tracks.artists
    position: integer("position").notNull(),
    // Null when no platform said
    role: varchar("role", { length: 16 }).$type<ArtistRole>(),
    // The artist's ID on each platform's copy of this very song. It shows which
    // of an artist's pages is the main one (the one most songs use), and lets
    // two rows for one artist be found and joined later.
    platformIds: jsonb("platform_ids").$type<ArtistIds>().default({}).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.trackId, table.artistId] }),
    index("idx_track_artists_artist_id").on(table.artistId),
  ],
);

export type TrackArtist = typeof trackArtists.$inferSelect;
