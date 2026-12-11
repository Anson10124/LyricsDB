CREATE TABLE "track_lyric_layers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"lang" varchar(35) NOT NULL,
	"source_lang" varchar(35),
	"source" varchar(32) NOT NULL,
	"authorship" varchar(16) DEFAULT 'unknown' NOT NULL,
	"derived_from" uuid,
	"status" varchar(16) DEFAULT 'ok' NOT NULL,
	"source_lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"base_hash" varchar(64),
	"coverage" real,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "lyrics_language" varchar(35);--> statement-breakpoint
ALTER TABLE "track_lyric_layers" ADD CONSTRAINT "track_lyric_layers_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_lyric_layers" ADD CONSTRAINT "track_lyric_layers_derived_from_track_lyric_layers_id_fk" FOREIGN KEY ("derived_from") REFERENCES "public"."track_lyric_layers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_track_lyric_layers_track_kind_lang_source" ON "track_lyric_layers" USING btree ("track_id","kind","lang","source");