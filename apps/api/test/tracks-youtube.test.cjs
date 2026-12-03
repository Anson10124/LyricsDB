const assert = require("node:assert/strict");
const { test } = require("node:test");
const { validate } = require("class-validator");
const { plainToInstance } = require("class-transformer");
const { trackPlatformIds } = require("@repo/database");
const { createTracks } = require("./helpers/tracks.cjs");
const { TrackQueryDto } = require("../dist/tracks/dto/track-query.dto.js");
const { sendLyricsResponse } = require("../dist/tracks/lyrics-response.js");
const { TrackEditService } = require("../dist/tracks/track-edit.service.js");
const { TracksController } = require("../dist/tracks/tracks.controller.js");

const VIDEO = "9bZkp7q19f0";
const SONG = "4AgDYTuZWOw";
const TRACK_ID = "791f8b9b-9593-46ce-9852-b1801d88a5d1";

function track(overrides = {}) {
  return {
    id: TRACK_ID,
    title: "Gangnam Style",
    artists: ["Psy"],
    durationMs: 219000,
    isVerified: false,
    needsEnrichment: false,
    youtubeId: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ...overrides,
  };
}

// What the resolver returns for the 253 s music video: the 220 s song
const source = {
  platform: "youtube",
  id: VIDEO,
  kind: "omv",
  timingReliable: false,
};
const songLink = {
  platform: "youtube",
  id: SONG,
  isVerified: true,
  score: 1,
  matchReason: "fuzzy",
  matched: { title: "Gangnam Style", durationMs: 220000 },
};
const spotifyLink = {
  platform: "spotify",
  id: "7tVsrYuRjvGei6hDOUjdPh",
  isVerified: true,
  score: 1,
  matchReason: "fuzzy",
  matched: { title: "Gangnam Style", durationMs: 219000 },
};

function resolvedVideo(overrides = {}) {
  return {
    source,
    metadata: {
      title: "Gangnam Style",
      artist: "Psy",
      artists: ["Psy"],
      durationMs: 220000,
    },
    links: { youtube: songLink, spotify: spotifyLink },
    ...overrides,
  };
}

// A sync against stored rows and the tracks that own each ID. Records what is saved.
function syncing(resolved, rows, owners, rejected = new Map()) {
  const s = createTracks(
    { select: () => ({ from: () => ({ where: async () => rows }) }) },
    { resolveUrl: async () => resolved },
  );
  s.sync.resolveAndStoreLyrics = async () => ({
    lyricsType: null,
    lyrics: null,
    lyricsStoragePath: null,
    lyricsProvider: null,
  });
  s.platformIds.findPlatformIdOwners = async () => owners;
  s.platformIds.loadRejectedIds = async () => rejected;
  const result = {};
  s.sync.safeSaveTrack = async (data) => {
    result.saved = { id: "new-track", ...data };
    return result.saved;
  };
  s.platformIds.recordPlatformIds = async (trackId, ids) => {
    result.recorded = { trackId, ids };
  };
  return {
    result,
    run: () => s.sync.executeSyncAndStore(`https://youtu.be/${VIDEO}`),
  };
}

const ownedBy = (entries) =>
  new Map(Object.entries(entries).map(([key, id]) => [key, new Set([id])]));

test("a music video lands on the song's track, as a mapping without reliable timing", async () => {
  const { result, run } = syncing(
    resolvedVideo(),
    [track({ spotifyId: spotifyLink.id })],
    ownedBy({ [`spotify:${spotifyLink.id}`]: TRACK_ID }),
  );
  await run();

  assert.equal(result.saved.id, TRACK_ID);
  assert.equal(result.saved.durationMs, 219000);
  assert.equal(result.saved.youtubeId, SONG);
  assert.equal(result.recorded.trackId, TRACK_ID);
  const youtube = result.recorded.ids.filter((id) => id.platform === "youtube");
  assert.deepEqual(youtube, [
    { platform: "youtube", platformId: SONG },
    { platform: "youtube", platformId: VIDEO, kind: "omv", timingReliable: false },
  ]);
});

test("a new track from a music video gets the song's ID, never the video's", async () => {
  for (const links of [{ youtube: songLink }, { youtube: null }]) {
    const { result, run } = syncing(resolvedVideo({ links }), [], new Map());
    await run();
    assert.equal(result.saved.youtubeId, links.youtube ? SONG : undefined);
    assert.equal(result.saved.durationMs, 220000);
    assert.ok(
      result.recorded.ids.some((id) => id.platformId === VIDEO && id.kind === "omv"),
    );
  }
});

test("a song found after its video joins the video's track", async () => {
  const { result, run } = syncing(
    resolvedVideo({
      source: undefined,
      links: { youtube: { ...songLink, matchReason: "direct" } },
    }),
    [track({ youtubeId: SONG })],
    ownedBy({ [`youtube:${SONG}`]: TRACK_ID }),
  );
  await run();
  assert.equal(result.saved.id, TRACK_ID);
});

test("a live music video stays apart from the studio track", async () => {
  const live = { title: "Gangnam Style (Live)", durationMs: 253000 };
  const { result, run } = syncing(
    resolvedVideo({
      metadata: { ...live, artist: "Psy", artists: ["Psy"] },
      links: { youtube: null, spotify: { ...spotifyLink, matched: live } },
    }),
    [track({ spotifyId: spotifyLink.id })],
    ownedBy({ [`spotify:${spotifyLink.id}`]: TRACK_ID }),
  );
  await run();
  assert.equal(result.saved.id, "new-track");
});

test("a known music video stays on its track", async () => {
  const other = track({ id: "other", spotifyId: spotifyLink.id });
  const { result, run } = syncing(
    resolvedVideo(),
    [other, track()],
    ownedBy({
      [`youtube:${VIDEO}`]: TRACK_ID,
      [`spotify:${spotifyLink.id}`]: "other",
    }),
  );
  await run();
  assert.equal(result.saved.id, TRACK_ID);
});

test("a music video a person rejected stays off that track", async () => {
  const { result, run } = syncing(
    resolvedVideo(),
    [track({ spotifyId: spotifyLink.id })],
    ownedBy({ [`spotify:${spotifyLink.id}`]: TRACK_ID }),
    new Map([[TRACK_ID, new Set([`youtube:${VIDEO}`])]]),
  );
  await run();
  assert.equal(result.saved.id, "new-track");
});

test("a music video another track owns is not recorded again", async () => {
  const { result, run } = syncing(
    resolvedVideo(),
    [track({ spotifyId: spotifyLink.id })],
    ownedBy({ [`youtube:${VIDEO}`]: "elsewhere" }),
  );
  await run();
  assert.ok(result.recorded.ids.every((id) => id.platformId !== VIDEO));
});

// Answers the alias lookup of describeSource
function describing(row) {
  const reads = [];
  const s = createTracks({
    select: () => ({
      from: (table) => ({
        where: () => ({
          limit: async () => {
            reads.push(table);
            return row ? [row] : [];
          },
        }),
      }),
    }),
  });
  return { ...s, reads };
}

test("describeSource tells a track's song from its music videos", async () => {
  const stored = track({ youtubeId: SONG });
  const s = describing({ kind: "omv", timingReliable: false });

  assert.deepEqual(
    await s.tracks.describeSource({ url: `https://youtu.be/${VIDEO}` }, stored),
    source,
  );
  assert.deepEqual(s.reads, [trackPlatformIds]);
  assert.deepEqual(
    await s.tracks.describeSource({ platform: "yt", id: SONG }, stored),
    { platform: "youtube", id: SONG, kind: "song", timingReliable: true },
  );
  assert.deepEqual(
    await s.tracks.describeSource({ platform: "spotify", id: "x" }, stored),
    { platform: "spotify", id: "x", kind: "song", timingReliable: true },
  );
  // Neither of those needed another lookup
  assert.equal(s.reads.length, 1);
  assert.equal(
    await s.tracks.describeSource({ url: "https://163cn.tv/abc" }, stored),
    null,
  );
});

test("describeSource does not vouch for an ID that was never recorded", async () => {
  const s = describing(null);
  const described = await s.tracks.describeSource(
    { platform: "youtube", id: VIDEO },
    track(),
  );
  assert.equal(described.timingReliable, false);
});

test("describeSource trusts another release of the song", async () => {
  const s = describing({ kind: "song", timingReliable: true });
  const described = await s.tracks.describeSource(
    { platform: "youtube", id: "CVxMTl6cUSE" },
    track({ youtubeId: SONG }),
  );
  assert.equal(described.kind, "song");
  assert.equal(described.timingReliable, true);
});

test("track responses say how the requested ID relates to the track", async () => {
  const controller = new TracksController(
    {
      getOrSyncTrack: async () => track(),
      describeSource: async () => source,
      presentTrack: async (t) => ({ ...t, canvas: null }),
    },
    {},
    {},
    {},
  );
  const query = { url: `https://youtu.be/${VIDEO}` };
  assert.deepEqual((await controller.getTrack(query, "ip")).source, source);
  assert.deepEqual((await controller.postTrack(query, "ip")).source, source);
});

test("lyrics for a music video are sent with a timing warning", async () => {
  const lyricsFor = async (row) => {
    const s = describing(row);
    s.sync.getOrSyncTrack = async () =>
      track({ lyrics: [[[1, 0, 100, "Oppa "]]], lyricsType: "word" });
    return s.tracks.getLyrics({ platform: "youtube", id: VIDEO, format: "lrc" });
  };
  const headersOf = (result) => {
    const headers = {};
    sendLyricsResponse(result, {
      setHeader: (name, value) => (headers[name] = value),
      send: () => {},
    });
    return headers;
  };

  const video = await lyricsFor({ kind: "omv", timingReliable: false });
  assert.equal(headersOf(video)["X-Lyrics-Timing-Reliable"], "false");
  const song = await lyricsFor({ kind: "song", timingReliable: true });
  assert.equal("X-Lyrics-Timing-Reliable" in headersOf(song), false);
});

test("YouTube IDs and links are accepted, and only well-formed ones", async () => {
  const errorsOf = async (query) =>
    (await validate(plainToInstance(TrackQueryDto, query))).length;
  assert.equal(await errorsOf({ platform: "youtube", id: "a-b_c456789" }), 0);
  assert.equal(await errorsOf({ platform: "ytmusic", id: VIDEO }), 0);
  assert.equal(await errorsOf({ url: `https://music.youtube.com/watch?v=${VIDEO}` }), 0);
  assert.equal(await errorsOf({ url: `https://youtu.be/${VIDEO}` }), 0);
  assert.notEqual(await errorsOf({ platform: "youtube", id: "short" }), 0);
  assert.notEqual(await errorsOf({ url: `https://notyoutube.com/watch?v=${VIDEO}` }), 0);
});

// An edit that sets the YouTube ID, with YouTube's answer about it
function editing(lookup) {
  const stored = track({ title: "Example", lyrics: null });
  const answers = [[stored]];
  const written = [];
  const query = (result) => {
    const q = {
      from: () => q,
      where: () => q,
      limit: async () => result,
    };
    return q;
  };
  const db = {
    select: () => query(answers.shift() ?? []),
    insert: (table) => ({
      values: (values) => {
        written.push({ table, values });
        return {
          returning: async () => [{ id: "rev-1" }],
          onConflictDoNothing: async () => {},
        };
      },
    }),
    update: () => ({
      set: (values) => ({
        where: () => ({ returning: async () => [{ ...stored, ...values }] }),
      }),
    }),
    delete: () => ({ where: async () => {} }),
    transaction: async (fn) => fn(db),
  };
  const service = new TrackEditService(
    db,
    { isConfigured: () => false },
    { consume: () => {} },
    { getYouTubeVideo: lookup },
  );
  return {
    written,
    run: (youtubeId) => service.editTrack(TRACK_ID, { ids: { youtubeId } }),
  };
}

test("an edit accepts a YouTube song", async () => {
  const edit = editing(async (id) => ({ id, kind: "song" }));
  assert.equal((await edit.run(SONG)).youtubeId, SONG);
  const revision = edit.written[0].values;
  assert.equal(revision.previous.ids.youtubeId, null);
});

test("an edit refuses anything on YouTube that is not a song", async () => {
  const cases = [
    [async () => ({ kind: "omv" }), 400, /music video/],
    [async () => ({ kind: "ugc" }), 400, /isn't an official song/],
    [async () => null, 400, /doesn't exist/],
    [
      async () => {
        throw new Error("down");
      },
      503,
      /Couldn't check/,
    ],
  ];
  for (const [lookup, status, message] of cases) {
    const edit = editing(lookup);
    await assert.rejects(
      edit.run(VIDEO),
      (err) => err.getStatus() === status && message.test(err.message),
    );
    assert.equal(edit.written.length, 0);
  }
});

test("removing a YouTube ID or sending a malformed one asks YouTube nothing", async () => {
  let asked = 0;
  const lookup = async () => {
    asked++;
    return { kind: "song" };
  };
  await assert.rejects(editing(lookup).run("nope"), /doesn't look right/);
  await assert.rejects(editing(lookup).run(null), /Nothing was changed/);
  assert.equal(asked, 0);
});
