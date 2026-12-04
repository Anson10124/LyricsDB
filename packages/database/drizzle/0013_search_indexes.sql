-- Substring search (ILIKE '%q%') on title, album and artists, and the
-- (created_at, id) order used for previous/next track and the newest tracks.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS "idx_tracks_title_trgm" ON "tracks" USING gin ("title" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_tracks_album_trgm" ON "tracks" USING gin ("album" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_tracks_artists_trgm" ON "tracks" USING gin (("artists"::text) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "idx_tracks_created_at_id" ON "tracks" USING btree ("created_at", "id");
