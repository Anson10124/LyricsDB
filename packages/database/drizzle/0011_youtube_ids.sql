ALTER TABLE "tracks" ADD COLUMN IF NOT EXISTS "youtube_id" varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS "idx_tracks_youtube_id" ON "tracks" USING btree ("youtube_id");

ALTER TABLE "track_platform_ids" ADD COLUMN IF NOT EXISTS "kind" varchar(16) DEFAULT 'song' NOT NULL;
ALTER TABLE "track_platform_ids" ADD COLUMN IF NOT EXISTS "timing_reliable" boolean DEFAULT true NOT NULL;
