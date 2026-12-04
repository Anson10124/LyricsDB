/* global process, console */
// Runs before `drizzle-kit push`: creates the Postgres extensions the schema
// relies on, which push itself doesn't manage. Safe to run on every start.
import { existsSync } from "node:fs";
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
} finally {
  await sql.end();
}
