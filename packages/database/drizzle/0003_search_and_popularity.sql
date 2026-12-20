-- Track search: the search matches and ranks on a normalized form of the text,
-- so "beyonce" finds "Beyoncé" and "dont" finds "Don't". unaccent ships with
-- Postgres (contrib) and is a trusted extension, so the database owner can add it.
-- The functions use SQL-standard bodies: names are bound when they're created,
-- so they work under any search_path.
CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public;--> statement-breakpoint
-- Lowercase, NFKC (full-width letters to plain ones), no accents, apostrophes
-- dropped ("don't" -> "dont"), any other run of non-letters/digits as one space
CREATE OR REPLACE FUNCTION public.lyricsdb_search_norm(value text)
  RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  RETURN btrim(regexp_replace(regexp_replace(lower(public.unaccent('public.unaccent'::regdictionary, normalize(value, NFKC))), '[''’‘`ʼ´]', '', 'g'), '[^[:alnum:]]+', ' ', 'g'));--> statement-breakpoint
-- Title, artist names and album as one normalized string
CREATE OR REPLACE FUNCTION public.lyricsdb_search_text(title text, artists jsonb, album text)
  RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  BEGIN ATOMIC
    SELECT public.lyricsdb_search_norm(
      coalesce(title, '') || ' ' ||
      coalesce((SELECT string_agg(a.value, ' ') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(artists) = 'array' THEN artists ELSE '[]'::jsonb END) AS a(value)), '') || ' ' ||
      coalesce(album, ''));
  END;--> statement-breakpoint
-- Keeps tracks.search_title and search_text in step with the title, artists
-- and album on every insert and update, whatever the write sent for them
CREATE OR REPLACE FUNCTION public.lyricsdb_tracks_search_columns()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
  AS $$
BEGIN
  NEW.search_title := coalesce(public.lyricsdb_search_norm(NEW.title), '');
  NEW.search_text := coalesce(public.lyricsdb_search_text(NEW.title, NEW.artists, NEW.album), '');
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "deezer_rank" integer;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "deezer_rank_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "search_title" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "search_text" text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE OR REPLACE TRIGGER tracks_search_columns
  BEFORE INSERT OR UPDATE OF title, artists, album, search_title, search_text ON "tracks"
  FOR EACH ROW EXECUTE FUNCTION public.lyricsdb_tracks_search_columns();--> statement-breakpoint
-- The tracks already stored (fires the trigger above)
UPDATE "tracks" SET "search_title" = '';--> statement-breakpoint
CREATE INDEX "idx_tracks_search_text_trgm" ON "tracks" USING gin ("search_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_tracks_search_title" ON "tracks" USING btree ("search_title");--> statement-breakpoint
ANALYZE "tracks";
