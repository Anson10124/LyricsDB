const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createTracks } = require("./helpers/tracks.cjs");

function enrichingService(track) {
  let syncs = 0;
  const s = createTracks(
    {
      select: () => ({
        from: () => ({ where: () => ({ limit: async () => [track] }) }),
      }),
    },
    {},
    {},
    { consume: () => {}, tryConsume: () => true },
    {},
  );
  s.sync.syncDeduped = () => {
    syncs++;
    return Promise.reject(new Error("upstream down"));
  };
  return { s, syncs: () => syncs };
}

test("an imported track is served at once and enriched in the background, with backoff", async () => {
  const stub = {
    id: "stub",
    neteaseId: "2034742057",
    needsEnrichment: true,
    lyrics: [[[1, 0, 100, "Hi "]]],
  };
  const { s, syncs } = enrichingService(stub);
  assert.equal(await s.tracks.findById("stub"), stub);
  assert.equal(syncs(), 1);
  await new Promise((resolve) => setImmediate(resolve));
  await s.tracks.findById("stub");
  assert.equal(syncs(), 1, "a failed enrichment is not retried right away");

  const resolved = enrichingService({ ...stub, needsEnrichment: false });
  await resolved.s.tracks.findById("stub");
  assert.equal(resolved.syncs(), 0);
});

test("failed enrichments are forgotten once they may be retried", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_700_000_000_000 });
  const { s, syncs } = enrichingService({});
  const track = (id) => ({ id, neteaseId: id, needsEnrichment: true });
  for (let i = 0; i < 50; i++) s.sync.enrichInBackground(track(`old${i}`), "1.2.3.4");
  t.mock.timers.tick(30 * 60_000);
  s.sync.enrichInBackground(track("recent"), "1.2.3.4");
  t.mock.timers.tick(31 * 60_000);
  s.sync.enrichInBackground(track("old0"), "1.2.3.4");
  assert.deepEqual([...s.sync.enrichAttempts.keys()], ["recent", "old0"]);
  assert.equal(syncs(), 52);
  // Still backing off
  s.sync.enrichInBackground(track("recent"), "1.2.3.4");
  s.sync.enrichInBackground(track("old0"), "1.2.3.4");
  assert.equal(syncs(), 52);
});

test("a live resolve clears needsEnrichment", () => {
  const entity = createTracks({}, {}, {}, {}, {}).sync.assembleTrackEntity(
    { title: "Idol", artist: "YOASOBI", artists: ["YOASOBI"], durationMs: 213000 },
    { neteaseId: "2034742057" },
    { lyricsType: "word", lyrics: [], lyricsStoragePath: null, lyricsProvider: "amll-db" },
    { id: "stub", neteaseId: "2034742057", needsEnrichment: true, isVerified: false },
  );
  assert.equal(entity.needsEnrichment, false);
  assert.equal(entity.durationMs, 213000);
});
