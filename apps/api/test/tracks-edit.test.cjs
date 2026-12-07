const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  trackPlatformIds,
  trackRejectedPlatformIds,
  trackRevisions,
  tracks,
} = require("@repo/database");
const { TrackEditService } = require("../dist/tracks/track-edit.service.js");
const { TracksController } = require("../dist/tracks/tracks.controller.js");
const { createTracks } = require("./helpers/tracks.cjs");

const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";
const OTHER_ID = "11111111-2222-4333-8444-555555555555";
const UPDATED_AT = new Date("2026-11-25T10:00:00.000Z");
const lyrics = [
  [[1, 1000, 500, "Hello "], [1, 1500, 500, "world "], "Bonjour"],
  [[1, 3000, 1000, "Second line "]],
];

function baseTrack(overrides = {}) {
  return {
    id: TRACK_ID,
    title: "Example",
    durationMs: 180000,
    needsEnrichment: false,
    isVerified: false,
    lyrics,
    lyricsStoragePath: null,
    lyricsType: "word",
    lyricsProvider: "netease-yrc",
    hasTranslation: true,
    hasRomaji: false,
    isrc: "USRC17607839",
    spotifyId: "4cOdK2wGLETKBW3PvgPWqT",
    appleMusicId: null,
    deezerId: null,
    neteaseId: null,
    qqMusicId: null,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

// Records every write in order. `selects` answers each select() in turn.
function fakeDb({ track, selects = [] }) {
  const log = [];
  const answers = [[track].filter(Boolean), ...selects];
  const query = (result) => {
    const q = {
      from: () => q,
      orderBy: () => q,
      where: () => q,
      limit: async () => result,
      then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
    };
    return q;
  };
  const db = {
    log,
    select: () => query(answers.shift() ?? []),
    insert: (table) => ({
      values: (values) => {
        log.push({ op: "insert", table, values });
        return {
          returning: async () => [{ id: "rev-1", ...values }],
          onConflictDoNothing: async () => {},
        };
      },
    }),
    update: (table) => ({
      set: (values) => ({
        where: (condition) => ({
          returning: async () => {
            log.push({ op: "update", table, values, condition });
            // Set updateMatches = false to act as if another save changed the row first
            return db.updateMatches === false ? [] : [{ ...track, ...values }];
          },
        }),
      }),
    }),
    delete: (table) => ({
      where: async () => log.push({ op: "delete", table }),
    }),
    // Writes made in a transaction that throws are undone (moved to rolledBack)
    rolledBack: [],
    transaction: async (fn) => {
      const start = log.length;
      try {
        return await fn(db);
      } catch (err) {
        db.rolledBack.push(...log.splice(start));
        throw err;
      }
    },
  };
  return db;
}

const storage = { isConfigured: () => false, getLyrics: async () => null };
const limiter = { consume: () => {}, tryConsume: () => true };

function editService(db) {
  return new TrackEditService(db, storage, limiter, {});
}

test("a lyrics edit saves a revision first, then the lyrics", async () => {
  const db = fakeDb({ track: baseTrack() });
  const edited = [
    [[1, 1200, 500, "Hello "], [1, 1700, 500, "there "], "", "romaji"],
  ];

  const saved = await editService(db).editTrack(TRACK_ID, {
    baseUpdatedAt: UPDATED_AT.toISOString(),
    lyrics: edited,
  });

  const [revision, update] = db.log;
  assert.equal(revision.op, "insert");
  assert.equal(revision.table, trackRevisions);
  assert.deepEqual(revision.values.previous.lyrics, lyrics);
  assert.equal(revision.values.previous.isVerified, false);
  assert.deepEqual(revision.values.changed, ["lyrics"]);
  assert.match(revision.values.editorHash, /^[0-9a-f]{64}$/);

  assert.equal(update.op, "update");
  assert.equal(update.table, tracks);
  assert.deepEqual(update.values.lyrics, edited);
  assert.equal(update.values.lyricsProvider, "community");
  assert.equal(update.values.hasTranslation, false);
  assert.equal(update.values.hasRomaji, true);
  assert.equal(saved.lyricsProvider, "community");
});

test("a verified track can't be edited", async () => {
  const db = fakeDb({ track: baseTrack({ isVerified: true }) });
  await assert.rejects(
    editService(db).editTrack(TRACK_ID, {
      lyrics: [[[1, 0, 100, "x "]]],
      ids: { spotifyId: "7GhIk7Il098yCjg4BQjzvb" },
    }),
    (err) => err.getStatus() === 409 && /verified/.test(err.message),
  );
  assert.equal(db.log.length, 0);
});

test("with object storage, the old lyrics are snapshotted and the edit gets its own object", async () => {
  const track = baseTrack({ lyrics: null, lyricsStoragePath: "lyrics/old.json" });
  const db = fakeDb({ track });
  const saves = [];
  const s3 = {
    isConfigured: () => true,
    getLyrics: async (path) => (path === "lyrics/old.json" ? lyrics : null),
    saveLyrics: async (key, payload) => {
      saves.push({ key, payload });
      return `lyrics/${key}.json`;
    },
  };
  const edited = [[[1, 1000, 500, "Edited "]]];

  await new TrackEditService(db, s3, limiter).editTrack(TRACK_ID, { lyrics: edited });

  const [revision, update] = db.log;
  assert.deepEqual(revision.values.previous.lyrics, lyrics);
  assert.equal(saves.length, 1);
  // Named after the revision saved with it
  assert.match(revision.values.id, /^[0-9a-f-]{36}$/);
  assert.equal(saves[0].key, `${TRACK_ID}_edit_${revision.values.id}`);
  assert.deepEqual(saves[0].payload, edited);
  assert.equal(update.values.lyrics, null);
  assert.equal(
    update.values.lyricsStoragePath,
    `lyrics/${TRACK_ID}_edit_${revision.values.id}.json`,
  );
});

test("invalid lyrics edits are refused before anything is written", async () => {
  const cases = [
    [baseTrack(), [], /empty/],
    [baseTrack(), [[[9, 0, 100, "x"]]], /invalid word/],
    // Ends long after the 3 minute song
    [baseTrack(), [[[1, 400000, 1000, "late "]]], /past the end/],
  ];
  for (const [track, edited, message] of cases) {
    const db = fakeDb({ track });
    await assert.rejects(
      editService(db).editTrack(TRACK_ID, { lyrics: edited }),
      (err) => err.getStatus() === 400 && message.test(err.message),
    );
    assert.equal(db.log.length, 0);
  }
});

test("a track without synced lyrics can be given some", async () => {
  for (const current of [null, "plain text lyrics"]) {
    const db = fakeDb({
      track: baseTrack({ lyrics: current, lyricsType: current && "plain" }),
    });
    await editService(db).editTrack(TRACK_ID, { lyrics });
    const [revision, update] = db.log;
    assert.deepEqual(revision.values.previous.lyrics, current);
    assert.deepEqual(update.values.lyrics, lyrics);
    assert.equal(update.values.lyricsType, "line");
  }
});

test("the timing type follows lyrics replaced by another source's", async () => {
  const words = [
    [[1, 1000, 500, "Hello "], [1, 1500, 500, "world "]],
    [[1, 3000, 500, "Second "], [1, 3500, 500, "line "]],
  ];
  const lines = [[[1, 1000, 1000, "Hello world "]], [[1, 3000, 1000, "Second line "]]];
  const cases = [
    [lines, "line", words, "word"],
    [words, "word", lines, "line"],
    // Same timing, so the stored type stays whatever it was
    [lines, "word", [lines[0]], "word"],
  ];
  for (const [current, lyricsType, edited, expected] of cases) {
    const db = fakeDb({ track: baseTrack({ lyrics: current, lyricsType }) });
    await editService(db).editTrack(TRACK_ID, { lyrics: edited });
    assert.equal(db.log[1].values.lyricsType, expected);
  }
});

test("stored lyrics that can't be loaded are not replaced", async () => {
  const track = baseTrack({ lyrics: null, lyricsStoragePath: "lyrics/old.json" });
  const db = fakeDb({ track });
  await assert.rejects(
    editService(db).editTrack(TRACK_ID, { lyrics }),
    (err) => err.getStatus() === 503,
  );
  assert.equal(db.log.length, 0);

  // Fixing an ID doesn't need them
  const idsDb = fakeDb({ track, selects: [[], []] });
  await editService(idsDb).editTrack(TRACK_ID, { ids: { isrc: "" } });
  assert.ok(idsDb.log.some((entry) => entry.op === "update"));
});

test("the save only updates the version of the track that was read", async () => {
  // drizzle-orm is a dependency of @repo/database, not of the API
  const { PgDialect } = require(
    require.resolve("drizzle-orm/pg-core", { paths: [require.resolve("@repo/database")] }),
  );
  const db = fakeDb({ track: baseTrack() });
  await editService(db).editTrack(TRACK_ID, {
    baseUpdatedAt: UPDATED_AT.toISOString(),
    lyrics: [[[1, 1200, 500, "Hello "]]],
  });
  const update = db.log.find((entry) => entry.op === "update");
  const query = new PgDialect().sqlToQuery(update.condition);
  // Postgres keeps microseconds, the Date read back only milliseconds
  assert.match(query.sql, /date_trunc\('milliseconds', "tracks"\."updated_at"\) = \$\d+::timestamptz/);
  assert.ok(query.params.includes(TRACK_ID));
  assert.ok(query.params.includes(UPDATED_AT.toISOString()));
});

test("an edit that loses a race with another save is refused and leaves nothing behind", async () => {
  const track = baseTrack({ lyrics: null, lyricsStoragePath: "lyrics/old.json" });
  const db = fakeDb({ track, selects: [[], []] });
  db.updateMatches = false;
  const deleted = [];
  const s3 = {
    isConfigured: () => true,
    getLyrics: async () => lyrics,
    saveLyrics: async (key) => `lyrics/${key}.json`,
    deleteLyrics: async (path) => deleted.push(path),
  };

  await assert.rejects(
    new TrackEditService(db, s3, limiter).editTrack(TRACK_ID, {
      baseUpdatedAt: UPDATED_AT.toISOString(),
      lyrics: [[[1, 1200, 500, "Hello "]]],
      ids: { spotifyId: "7GhIk7Il098yCjg4BQjzvb" },
    }),
    (err) => err.getStatus() === 409 && /changed after you opened the editor/.test(err.message),
  );
  // The revision is written in the same transaction, so it's undone too
  assert.deepEqual(db.log, []);
  const revision = db.rolledBack.find((e) => e.table === trackRevisions);
  assert.ok(revision, "the revision was part of the transaction");
  // The uploaded file belonged only to this edit
  assert.deepEqual(deleted, [`lyrics/${TRACK_ID}_edit_${revision.values.id}.json`]);
  // The ID swap never ran: it comes after the guarded update
  assert.equal(db.rolledBack.some((e) => e.table === trackPlatformIds), false);
});

test("an edit based on an older version is refused", async () => {
  const db = fakeDb({ track: baseTrack() });
  await assert.rejects(
    editService(db).editTrack(TRACK_ID, {
      baseUpdatedAt: "2026-11-01T00:00:00.000Z",
      lyrics: [[[1, 0, 100, "x "]]],
    }),
    (err) => err.getStatus() === 409,
  );
  assert.equal(db.log.length, 0);
});

test("saving with nothing changed is refused", async () => {
  const db = fakeDb({ track: baseTrack() });
  await assert.rejects(
    editService(db).editTrack(TRACK_ID, {
      lyrics,
      ids: { spotifyId: "4cOdK2wGLETKBW3PvgPWqT" },
    }),
    (err) => err.getStatus() === 400 && /Nothing/.test(err.message),
  );
});

test("fixing an ID swaps the alias and remembers the wrong one", async () => {
  // Selects after the track: column owner check, alias owner check
  const db = fakeDb({ track: baseTrack(), selects: [[], []] });

  await editService(db).editTrack(TRACK_ID, {
    ids: { spotifyId: "7GhIk7Il098yCjg4BQjzvb", isrc: "" },
  });

  const update = db.log.find((entry) => entry.op === "update");
  assert.equal(update.values.spotifyId, "7GhIk7Il098yCjg4BQjzvb");
  assert.equal(update.values.isrc, null);
  // An ID-only edit doesn't touch the lyrics, so a refresh can still fetch them
  assert.equal(update.values.lyricsProvider, undefined);

  const rejected = db.log
    .filter((e) => e.op === "insert" && e.table === trackRejectedPlatformIds)
    .map((e) => `${e.values.platform}:${e.values.platformId}`);
  assert.deepEqual(rejected.sort(), [
    "isrc:USRC17607839",
    "spotify:4cOdK2wGLETKBW3PvgPWqT",
  ]);
  const added = db.log.filter(
    (e) => e.op === "insert" && e.table === trackPlatformIds,
  );
  assert.deepEqual(added.map((e) => e.values.platformId), [
    "7GhIk7Il098yCjg4BQjzvb",
  ]);
  assert.ok(db.log.some((e) => e.op === "delete" && e.table === trackPlatformIds));
});

test("a new Spotify ID clears the old Canvas and looks nothing up", async () => {
  // drizzle-orm is a dependency of @repo/database, not of the API
  const { PgDialect } = require(
    require.resolve("drizzle-orm/pg-core", { paths: [require.resolve("@repo/database")] }),
  );
  const artworkSql = (db) => {
    const update = db.log.find((entry) => entry.op === "update");
    return update.values.artwork === undefined
      ? undefined
      : new PgDialect().sqlToQuery(update.values.artwork).sql;
  };

  // The new ID isn't looked up here (TrackEditService has no Canvas lookups):
  // with the canvas key gone, the backfill script picks the track up
  const changed = fakeDb({ track: baseTrack(), selects: [[], []] });
  await editService(changed).editTrack(TRACK_ID, {
    ids: { spotifyId: "7GhIk7Il098yCjg4BQjzvb" },
  });
  // Only the canvas key is dropped, the rest of the artwork stays
  assert.match(artworkSql(changed), /- 'canvas'/);

  const lyricsDb = fakeDb({ track: baseTrack() });
  await editService(lyricsDb).editTrack(TRACK_ID, {
    lyrics: [[[1, 1000, 500, "Changed "]]],
  });
  assert.equal(artworkSql(lyricsDb), undefined, "other edits leave artwork alone");

  const removedDb = fakeDb({ track: baseTrack(), selects: [[], []] });
  await editService(removedDb).editTrack(TRACK_ID, { ids: { spotifyId: "" } });
  assert.match(artworkSql(removedDb), /- 'canvas'/, "removing the ID clears the old Canvas too");
});

test("an ID that belongs to another track is refused with that track's ID", async () => {
  const db = fakeDb({ track: baseTrack(), selects: [[{ id: OTHER_ID }]] });
  await assert.rejects(
    editService(db).editTrack(TRACK_ID, {
      ids: { spotifyId: "7GhIk7Il098yCjg4BQjzvb" },
    }),
    (err) =>
      err.getStatus() === 409 && err.getResponse().trackId === OTHER_ID,
  );
  assert.equal(db.log.length, 0);
});

test("an ID taken by a racing save is refused with 409, also when drizzle wraps the error", async () => {
  // drizzle-orm is a dependency of @repo/database, not of the API
  const { DrizzleQueryError } = require(
    require.resolve("drizzle-orm", { paths: [require.resolve("@repo/database")] }),
  );
  const duplicate = Object.assign(new Error("duplicate key value violates unique constraint"), {
    code: "23505",
  });
  for (const error of [
    duplicate,
    new DrizzleQueryError('update "tracks" set "spotify_id" = $1', ["x"], duplicate),
  ]) {
    const db = fakeDb({ track: baseTrack(), selects: [[], []] });
    db.transaction = async () => {
      throw error;
    };
    await assert.rejects(
      editService(db).editTrack(TRACK_ID, {
        ids: { spotifyId: "7GhIk7Il098yCjg4BQjzvb" },
      }),
      (err) => typeof err.getStatus === "function" && err.getStatus() === 409,
    );
  }
});

test("malformed IDs are refused", async () => {
  for (const ids of [
    { spotifyId: "https://open.spotify.com/track/abc" },
    { deezerId: "12ab" },
    { isrc: "not-an-isrc" },
  ]) {
    const db = fakeDb({ track: baseTrack() });
    await assert.rejects(
      editService(db).editTrack(TRACK_ID, { ids }),
      (err) => err.getStatus() === 400,
    );
  }
});

test("the edit endpoint checks Turnstile before saving", async () => {
  let saved = false;
  const controller = new TracksController(
    {},
    {
      verify: async (token, action) => {
        assert.equal(action, "edit-track");
        const err = new Error("Human verification failed.");
        throw err;
      },
    },
    {
      editTrack: async () => {
        saved = true;
      },
    },
  );
  await assert.rejects(
    controller.edit(TRACK_ID, { lyrics }, "1.2.3.4"),
    /Human verification failed/,
  );
  assert.equal(saved, false);
});

// ---------- Refresh after an edit ----------

const refreshQuery = {
  platform: "spotify",
  id: "4cOdK2wGLETKBW3PvgPWqT",
  format: "json",
  forceRefresh: true,
};

async function runStream(s, query = refreshQuery) {
  const events = [];
  await s.lyricsQuery.runLyricsStream(query, (event) => events.push(event), "1.2.3.4");
  return events;
}

test("a refresh can't replace community-edited lyrics", async () => {
  let resolved = false;
  const s = createTracks({}, { resolveUrl: async () => (resolved = true) }, {}, limiter, {});
  s.platformIds.findByPlatformId = async () =>
    baseTrack({ isVerified: false, lyricsProvider: "community" });

  const last = (await runStream(s)).at(-1);
  assert.equal(resolved, false);
  assert.equal(last.stage, "error");
  assert.match(last.data.error, /edited by the community/);
});

test("a refresh after an ID fix doesn't bring the wrong ID back", async () => {
  const fixed = baseTrack({
    isVerified: false,
    spotifyId: "7GhIk7Il098yCjg4BQjzvb",
    isrc: null,
  });
  const s = createTracks(
    {},
    {
      // The resolver still believes the old, wrong match
      resolveUrl: async () => ({
        metadata: {
          title: "Example",
          artist: "Someone",
          durationMs: 180000,
          isrc: "USRC17607839",
        },
        links: {
          spotify: {
            platform: "spotify",
            id: "4cOdK2wGLETKBW3PvgPWqT",
            isVerified: true,
          },
        },
      }),
    },
    {},
    limiter,
    {},
  );
  s.platformIds.findByPlatformId = async () => fixed;
  s.platformIds.findExistingTrackByPlatformLinks = async () => fixed;
  s.platformIds.loadRejectedIds = async () =>
    new Map([
      [
        TRACK_ID,
        new Set(["spotify:4cOdK2wGLETKBW3PvgPWqT", "isrc:USRC17607839"]),
      ],
    ]);
  let lyricsLookup;
  s.sync.resolveAndStoreLyrics = async (meta, validIds) => {
    lyricsLookup = { isrc: meta.isrc, spotifyId: validIds.spotifyId };
    return { lyricsType: "word", lyrics, resolvedRawLyrics: lyrics };
  };
  let savedWith;
  s.sync.saveTrackWithPlatformIds = async (data, validIds, isrc) => {
    savedWith = { data, validIds, isrc };
    return fixed;
  };
  s.lyricsQuery.lyricsEngine = { formatLyrics: () => ({ content: lyrics }) };

  const events = await runStream(s, { ...refreshQuery, id: "7GhIk7Il098yCjg4BQjzvb" });
  assert.equal(events.at(-1).stage, "done");
  assert.deepEqual(lyricsLookup, {
    isrc: undefined,
    spotifyId: "7GhIk7Il098yCjg4BQjzvb",
  });
  assert.equal(savedWith.validIds.spotifyId, "7GhIk7Il098yCjg4BQjzvb");
  assert.equal(savedWith.isrc, undefined);
  assert.equal(savedWith.data.spotifyId, "7GhIk7Il098yCjg4BQjzvb");
  assert.ok(!savedWith.data.isrc);
});

test("the version history lists replaced versions newest first, without who edited", async () => {
  const older = [[[1, 900, 500, "Hello "], [1, 1400, 500, "word "]]];
  const db = fakeDb({
    track: baseTrack({ lyricsProvider: "community" }),
    selects: [
      [
        // An IDs-only edit: its snapshot holds the same lyrics as the live ones
        {
          id: "rev-new",
          previous: { lyrics, lyricsType: "word", lyricsProvider: "community", hasTranslation: true, hasRomaji: false, isVerified: false, ids: {} },
          changed: ["ids"],
          editorHash: "a".repeat(64),
          createdAt: new Date("2026-12-02T00:00:00.000Z"),
        },
        {
          id: "rev-old",
          previous: { lyrics: older, lyricsType: "word", lyricsProvider: "musixmatch", hasTranslation: false, hasRomaji: false, isVerified: false, ids: {} },
          changed: ["lyrics"],
          editorHash: "b".repeat(64),
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      ],
    ],
  });

  const { versions } = await editService(db).listVersions(TRACK_ID);
  assert.deepEqual(versions, [
    {
      id: "rev-new",
      replacedAt: "2026-12-02T00:00:00.000Z",
      changed: ["ids"],
      lyricsProvider: "community",
      lyricsType: "word",
      lineCount: 2,
      hasTranslation: true,
      hasRomaji: false,
      sameLyricsAsNewer: true,
      // Same as the live lyrics, so not sent again
      lyrics: null,
    },
    {
      id: "rev-old",
      replacedAt: "2026-12-01T00:00:00.000Z",
      changed: ["lyrics"],
      lyricsProvider: "musixmatch",
      lyricsType: "word",
      lineCount: 1,
      hasTranslation: false,
      hasRomaji: false,
      sameLyricsAsNewer: false,
      lyrics: older,
    },
  ]);
  for (const version of versions) assert.ok(!("editorHash" in version));
});

test("the version history of an unknown track is a 404", async () => {
  const db = fakeDb({ track: null });
  await assert.rejects(editService(db).listVersions(TRACK_ID), { status: 404 });
});

test("a version gives its lyrics, and none when they weren't synced", async () => {
  const row = (lyricsValue) => ({
    id: "rev-1",
    previous: { lyrics: lyricsValue, lyricsType: "line", lyricsProvider: "lrclib", hasTranslation: false, hasRomaji: false, isVerified: false, ids: {} },
    editorHash: "c".repeat(64),
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
  });

  const synced = await editService(fakeDb({ track: row(lyrics) })).getVersion(TRACK_ID, "rev-1");
  assert.deepEqual(synced.lyrics, lyrics);
  assert.equal(synced.lyricsProvider, "lrclib");
  assert.ok(!("editorHash" in synced));

  const plain = await editService(fakeDb({ track: row("Just some text") })).getVersion(TRACK_ID, "rev-1");
  assert.equal(plain.lyrics, null);

  await assert.rejects(
    editService(fakeDb({ track: null })).getVersion(TRACK_ID, "rev-2"),
    { status: 404 },
  );
});
