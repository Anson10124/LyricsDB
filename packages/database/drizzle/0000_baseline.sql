-- The trigram indexes on tracks (idx_tracks_*_trgm) need pg_trgm. drizzle-kit
-- does not manage extensions, so it is created here by hand.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE "track_platform_ids" (
	"platform" varchar(16) NOT NULL,
	"platform_id" varchar(64) NOT NULL,
	"track_id" uuid NOT NULL,
	"kind" varchar(16) DEFAULT 'song' NOT NULL,
	"timing_reliable" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_platform_ids_platform_platform_id_pk" PRIMARY KEY("platform","platform_id")
);
--> statement-breakpoint
CREATE TABLE "track_rejected_platform_ids" (
	"track_id" uuid NOT NULL,
	"platform" varchar(16) NOT NULL,
	"platform_id" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_rejected_platform_ids_track_id_platform_platform_id_pk" PRIMARY KEY("track_id","platform","platform_id")
);
--> statement-breakpoint
CREATE TABLE "track_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"previous" jsonb NOT NULL,
	"changed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"editor_hash" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tracks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"isrc" varchar(12),
	"spotify_id" varchar(64),
	"apple_music_id" varchar(64),
	"deezer_id" varchar(64),
	"netease_id" varchar(64),
	"qq_music_id" varchar(64),
	"youtube_id" varchar(64),
	"title" varchar(500) NOT NULL,
	"artists" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"album" varchar(500),
	"duration_ms" integer NOT NULL,
	"artwork" jsonb,
	"lyrics_type" varchar(20),
	"lyrics" jsonb,
	"lyrics_storage_path" text,
	"lyrics_provider" varchar(100),
	"has_translation" boolean DEFAULT false NOT NULL,
	"has_romaji" boolean DEFAULT false NOT NULL,
	"is_verified" boolean DEFAULT false NOT NULL,
	"needs_enrichment" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jwt" (
	"provider" varchar(64) PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"expire_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "request_stats" (
	"client" varchar(16) NOT NULL,
	"user_agent" varchar(256) DEFAULT '' NOT NULL,
	"count" bigint DEFAULT 0 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "request_stats_client_user_agent_pk" PRIMARY KEY("client","user_agent")
);
--> statement-breakpoint
ALTER TABLE "track_platform_ids" ADD CONSTRAINT "track_platform_ids_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_rejected_platform_ids" ADD CONSTRAINT "track_rejected_platform_ids_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_revisions" ADD CONSTRAINT "track_revisions_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_track_platform_ids_track_id" ON "track_platform_ids" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "idx_track_revisions_track_id" ON "track_revisions" USING btree ("track_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tracks_isrc" ON "tracks" USING btree ("isrc");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tracks_spotify_id" ON "tracks" USING btree ("spotify_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tracks_apple_music_id" ON "tracks" USING btree ("apple_music_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tracks_deezer_id" ON "tracks" USING btree ("deezer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tracks_netease_id" ON "tracks" USING btree ("netease_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tracks_qq_music_id" ON "tracks" USING btree ("qq_music_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_tracks_youtube_id" ON "tracks" USING btree ("youtube_id");--> statement-breakpoint
CREATE INDEX "idx_tracks_title" ON "tracks" USING btree ("title");--> statement-breakpoint
CREATE INDEX "idx_tracks_title_trgm" ON "tracks" USING gin ("title" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_tracks_album_trgm" ON "tracks" USING gin ("album" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_tracks_artists_trgm" ON "tracks" USING gin (("artists"::text) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "idx_tracks_created_at_id" ON "tracks" USING btree ("created_at","id");