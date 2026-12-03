import { index, pgTable, text, timestamp, varchar } from "drizzle-orm/pg-core";

// Spotify Canvas lookups, keyed by Spotify track ID (not by tracks.id) because a
// Canvas belongs to the Spotify track. Join with tracks.spotify_id.
//
// A row with canvas_url NULL means "checked, this track has no Canvas", so it
// isn't looked up again until it is due for a re-check.
export const spotifyCanvases = pgTable(
  "spotify_canvases",
  {
    spotifyId: varchar("spotify_id", { length: 64 }).primaryKey(),
    // https://canvaz.scdn.co/... (public, doesn't expire)
    canvasUrl: text("canvas_url"),
    // 'video' (.mp4) | 'image' (a still .jpg Canvas); NULL when there is none
    canvasType: varchar("canvas_type", { length: 16 }).$type<
      "video" | "image"
    >(),
    canvasUri: text("canvas_uri"),
    checkedAt: timestamp("checked_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_spotify_canvases_checked_at").on(table.checkedAt)],
);

export type SpotifyCanvasRow = typeof spotifyCanvases.$inferSelect;
export type NewSpotifyCanvasRow = typeof spotifyCanvases.$inferInsert;
