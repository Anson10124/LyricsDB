import { getTableColumns, sql } from "drizzle-orm";
import { tracks, type Track } from "./schema/tracks.js";

// Stand-in for lyrics a query left out. Non-empty, so code that only checks
// whether a track has lyrics still sees them; anything that needs the lyrics
// themselves must load them (see isLyricsOmitted).
export const LYRICS_OMITTED = "[lyrics omitted]";

// pg_column_size() reports the stored size without decompressing or fetching
// the value. Anything this small (null, [], "") is returned as it is, so an
// empty payload still reads as "no lyrics".
const SMALL_LYRICS_BYTES = 16;

/**
 * Every `tracks` column, with `lyrics` replaced by LYRICS_OMITTED unless it is
 * tiny. Word-synced lyrics are often hundreds of KB of JSONB, and Postgres only
 * fetches and decompresses them when the column is selected, so lists and
 * metadata lookups should use this instead of `select()`.
 */
export const trackColumnsWithoutLyrics = {
  ...getTableColumns(tracks),
  lyrics: sql<Track["lyrics"]>`case when ${tracks.lyrics} is null or pg_column_size(${tracks.lyrics}) <= ${sql.raw(String(SMALL_LYRICS_BYTES))} then ${tracks.lyrics} else to_jsonb(${sql.raw(`'${LYRICS_OMITTED}'`)}::text) end`
    .mapWith(tracks.lyrics)
    .as("lyrics"),
};

export function isLyricsOmitted(lyrics: unknown): boolean {
  return lyrics === LYRICS_OMITTED;
}
