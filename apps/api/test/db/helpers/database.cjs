// Connects the database tests to a real Postgres. They empty its tables, so
// they only run against TEST_DATABASE_URL (never DATABASE_URL or .env) and
// only when that database's name ends in _test.
const { after } = require("node:test");
const { createDatabaseClient, sql } = require("@repo/database");

function testDatabaseUrl() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      "Set TEST_DATABASE_URL to a Postgres database whose name ends in _test, " +
        "with the migrations applied (DATABASE_URL=<it> pnpm db:migrate).",
    );
  }
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!name.endsWith("_test")) {
    throw new Error(
      `TEST_DATABASE_URL points at "${name}". These tests delete every track, ` +
        "so they only run on a database whose name ends in _test.",
    );
  }
  return url;
}

// One client per test file, closed when the file's tests are done
function connectTestDatabase() {
  const db = createDatabaseClient(testDatabaseUrl());
  after(() => db.$client.end());
  return db;
}

// Empties the tables the tests write to. All of them are named, rather than
// cascading from tracks, so Postgres has no notice to print for each
async function emptyTables(db) {
  const [{ tracks }] = await db.execute(
    sql`select to_regclass('public.tracks') as tracks`,
  );
  if (!tracks) {
    throw new Error(
      "The test database has no tracks table: apply the migrations first " +
        "(DATABASE_URL=$TEST_DATABASE_URL pnpm db:migrate).",
    );
  }
  await db.execute(
    sql`truncate table track_artists, artist_platform_ids, artists, track_lyric_layers, track_revisions, track_rejected_platform_ids, track_platform_ids, tracks`,
  );
}

// The rate limiter, storage and activity feed are kept out of these tests
const stubs = {
  ipRateLimiter: { consume() {}, tryConsume: () => true },
  storageService: {
    isConfigured: () => false,
    getLyrics: async () => null,
    deleteLyrics: async () => {},
  },
  activityService: { recordTrackAdded() {} },
};

module.exports = { connectTestDatabase, emptyTables, stubs };
