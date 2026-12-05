/* global process, console, URL */
// Applies the SQL migrations in ../drizzle that the database hasn't had yet.
// Safe to run on every start: migrations already applied are skipped, and a
// lock keeps two containers starting at once from applying the same one twice.
//
// Databases set up before migrations were used (by `drizzle-kit push` on every
// start) already have the tables but no migration history. For those, the
// baseline migration is recorded as applied instead of run, once the tables,
// columns and indexes have been checked against it.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));
// Where drizzle-orm keeps its history (its defaults)
const HISTORY_TABLE = "drizzle.__drizzle_migrations";
// Any fixed number; only this script takes the lock
const MIGRATION_LOCK_ID = 7_364_021;

if (!process.env.DATABASE_URL && !process.env.DIRECT_URL) {
  for (const envPath of [
    resolve(process.cwd(), ".env"),
    resolve(process.cwd(), "../../.env"),
    resolve(process.cwd(), "../.env"),
  ]) {
    if (existsSync(envPath)) {
      config({ path: envPath, quiet: true });
      break;
    }
  }
}

// The direct connection, when there is one: a transaction pooler (Supabase on
// port 6543) can't hold the session lock below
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

function readJson(path) {
  return JSON.parse(readFileSync(resolve(MIGRATIONS_FOLDER, path), "utf8"));
}

// "varchar(16)" in a drizzle snapshot is "character varying(16)" in Postgres
function postgresType(snapshotType) {
  return snapshotType.replace(/^varchar\b/, "character varying");
}

// What the live database lacks compared with the baseline snapshot: tables,
// columns (with their type and NOT NULL), indexes and the pg_trgm extension.
// Extra columns or indexes are fine.
async function differencesFromBaseline(sql, snapshot) {
  const problems = [];

  const columns = await sql`
    select c.relname as table_name,
           a.attname as column_name,
           format_type(a.atttypid, a.atttypmod) as type,
           a.attnotnull as not_null
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and a.attnum > 0 and not a.attisdropped`;
  const liveColumns = new Map(
    columns.map((col) => [`${col.table_name}.${col.column_name}`, col]),
  );
  const liveTables = new Set(columns.map((col) => col.table_name));

  const indexes = await sql`
    select indexname from pg_indexes where schemaname = 'public'`;
  const liveIndexes = new Set(indexes.map((row) => row.indexname));

  for (const table of Object.values(snapshot.tables)) {
    if (!liveTables.has(table.name)) {
      problems.push(`table "${table.name}" is missing`);
      continue;
    }
    for (const column of Object.values(table.columns)) {
      const live = liveColumns.get(`${table.name}.${column.name}`);
      if (!live) {
        problems.push(`column "${table.name}.${column.name}" is missing`);
      } else if (live.type !== postgresType(column.type)) {
        problems.push(
          `column "${table.name}.${column.name}" is ${live.type}, expected ${postgresType(column.type)}`,
        );
      } else if (live.not_null !== Boolean(column.notNull)) {
        problems.push(
          `column "${table.name}.${column.name}" should ${column.notNull ? "" : "not "}be NOT NULL`,
        );
      }
    }
    for (const index of Object.keys(table.indexes)) {
      if (!liveIndexes.has(index)) problems.push(`index "${index}" is missing`);
    }
  }

  const [trgm] = await sql`select 1 from pg_extension where extname = 'pg_trgm'`;
  if (!trgm) problems.push(`extension "pg_trgm" is not installed`);

  return problems;
}

// Records the baseline as applied on a database that already has its schema
// but no history of it. Returns false when nothing needed recording.
async function adoptExistingSchema(sql, baseline, snapshot) {
  const [{ tracks }] = await sql`select to_regclass('public.tracks') as tracks`;
  if (!tracks) return false; // An empty database: the baseline creates it all

  const [{ history }] = await sql`select to_regclass(${HISTORY_TABLE}) as history`;
  if (history) {
    const [{ last }] =
      await sql`select max(created_at) as last from drizzle.__drizzle_migrations`;
    // Already on these migrations (the baseline or a later one)
    if (last !== null && Number(last) >= baseline.when) return false;
  }

  const problems = await differencesFromBaseline(sql, snapshot);
  if (problems.length > 0) {
    throw new Error(
      [
        "This database has tables from before migrations were used, but they",
        "don't match the baseline migration, so it can't be adopted safely:",
        ...problems.map((p) => `  - ${p}`),
        "Bring it up to date once with `pnpm db:push` (or by starting the",
        "previous API image, which ran it on start), then run this again.",
      ].join("\n"),
    );
  }

  const baselineSql = readFileSync(
    resolve(MIGRATIONS_FOLDER, `${baseline.tag}.sql`),
  );
  const hash = createHash("sha256").update(baselineSql).digest("hex");
  await sql`create schema if not exists drizzle`;
  await sql`
    create table if not exists drizzle.__drizzle_migrations (
      id serial primary key,
      hash text not null,
      created_at bigint
    )`;
  await sql`
    insert into drizzle.__drizzle_migrations (hash, created_at)
    values (${hash}, ${baseline.when})`;
  return true;
}

async function appliedCount(sql) {
  const [{ history }] = await sql`select to_regclass(${HISTORY_TABLE}) as history`;
  if (!history) return 0;
  const [{ n }] = await sql`select count(*)::int as n from drizzle.__drizzle_migrations`;
  return n;
}

// One connection, so the session lock and the migrations share it
const sql = postgres(url, {
  max: 1,
  connect_timeout: 10,
  prepare: false,
  ssl: ssl ? "require" : undefined,
  onnotice: () => {},
});

try {
  const journal = readJson("meta/_journal.json");
  const baseline = journal.entries[0];
  const snapshot = readJson(
    `meta/${String(baseline.idx).padStart(4, "0")}_snapshot.json`,
  );

  await sql`select pg_advisory_lock(${MIGRATION_LOCK_ID})`;
  try {
    if (await adoptExistingSchema(sql, baseline, snapshot)) {
      console.log(
        `[db:migrate] Existing schema matches ${baseline.tag}; recorded it as applied`,
      );
    }
    const before = await appliedCount(sql);
    await migrate(drizzle(sql), { migrationsFolder: MIGRATIONS_FOLDER });
    const applied = (await appliedCount(sql)) - before;
    console.log(
      applied > 0
        ? `[db:migrate] Applied ${applied} migration${applied === 1 ? "" : "s"}`
        : "[db:migrate] The database is up to date",
    );
  } finally {
    await sql`select pg_advisory_unlock(${MIGRATION_LOCK_ID})`;
  }
} catch (err) {
  console.error(`[db:migrate] ${err instanceof Error ? err.message : err}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
