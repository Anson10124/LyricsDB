/* global process, console, URL */
// Runs before `drizzle-kit push`: creates the Postgres extensions and functions
// the schema relies on, which push itself doesn't manage. Safe to run on every start.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { config } from "dotenv";
import postgres from "postgres";

if (!process.env.DATABASE_URL && !process.env.DIRECT_URL) {
  for (const envPath of [
    resolve(process.cwd(), ".env"),
    resolve(process.cwd(), "../../.env"),
    resolve(process.cwd(), "../.env"),
  ]) {
    if (existsSync(envPath)) {
      config({ path: envPath });
      break;
    }
  }
}

const url =
  process.env.DIRECT_URL ||
  process.env.DATABASE_URL ||
  "postgres://postgres:postgres@localhost:5432/lyricsdb";
const ssl =
  process.env.DATABASE_SSL === "true" ||
  process.env.DATABASE_SSL === "require" ||
  url.includes("sslmode=require") ||
  url.includes("supabase.co") ||
  url.includes("supabase.com");

const sql = postgres(url, {
  max: 1,
  connect_timeout: 10,
  prepare: false,
  ssl: ssl ? "require" : undefined,
  onnotice: () => {},
});

try {
  // Trigram indexes behind the track search (idx_tracks_*_trgm)
  await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`;
  console.log("[db:prepare] pg_trgm extension is ready");

  // The track search's functions and the trigger that fills tracks.search_*
  // (unaccent, lyricsdb_search_*), taken from their migration so they're
  // written in one place. The trigger needs the tracks table, which push
  // creates after this runs, so db:push runs this script again afterwards.
  const searchMigration = readFileSync(
    fileURLToPath(
      new URL("../drizzle/0003_search_and_popularity.sql", import.meta.url),
    ),
    "utf8",
  );
  const [{ hasTracks }] =
    await sql`select to_regclass('public.tracks') is not null as "hasTracks"`;
  for (const statement of searchMigration.split("--> statement-breakpoint")) {
    const kind =
      /^\s*(?:--[^\n]*\n\s*)*CREATE (EXTENSION|OR REPLACE FUNCTION|OR REPLACE TRIGGER)/.exec(
        statement,
      )?.[1];
    if (kind && (kind !== "OR REPLACE TRIGGER" || hasTracks)) {
      await sql.unsafe(statement);
    }
  }
  console.log(
    `[db:prepare] search functions are ready${hasTracks ? " (and the trigger)" : ""}`,
  );
} finally {
  await sql.end();
}
