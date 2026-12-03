CREATE TABLE IF NOT EXISTS "spotify_canvases" (
  "spotify_id" varchar(64) PRIMARY KEY NOT NULL,
  "canvas_url" text,
  "canvas_type" varchar(16),
  "canvas_uri" text,
  "checked_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_spotify_canvases_checked_at" ON "spotify_canvases" ("checked_at");
