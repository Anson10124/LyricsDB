const assert = require("node:assert/strict");
const { test } = require("node:test");
const { ArtistLinksService, creditsFromLinks } = require("../dist/tracks/artist-links.service.js");
const { publicResolveResult } = require("../dist/resolver/resolver.controller.js");
const { TrackSyncService } = require("../dist/tracks/track-sync.service.js");

const garrix = { id: "3968561", name: "Martin Garrix", role: "main" };
const link = (platform, id, platformArtists) => ({ platform, id, url: "u", platformArtists });

test("only artists of links trusted to be this recording are used", () => {
  const credits = creditsFromLinks(
    {
      deezer: link("deezer", "1", [garrix]),
      appleMusic: link("appleMusic", "2", [{ id: "430932944", name: "Martin Garrix" }]),
      // Not among the valid IDs: a weak match, or one a person rejected
      netease: link("netease", "3", [{ id: "9", name: "Martin Garrix" }]),
      spotify: null,
      youtube: link("youtube", "4", undefined),
    },
    { deezerId: "1", appleMusicId: "2" },
  );
  assert.deepEqual(Object.keys(credits).sort(), ["apple", "deezer"]);
  assert.deepEqual(credits.deezer, [garrix]);
});

test("a failure to link never reaches the save", async () => {
  const db = {
    transaction: async () => {
      throw new Error("permission denied for table artists");
    },
  };
  const links = new ArtistLinksService(db);
  const warnings = [];
  links.logger.warn = (message) => warnings.push(message);
  await links.linkResolved(
    { id: "t1", artists: ["Martin Garrix"] },
    { deezer: link("deezer", "1", [garrix]) },
    { deezerId: "1" },
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /t1 failed: .*permission denied/);
});

test("a saved track is linked with the links and IDs of its resolve", async () => {
  const calls = [];
  const sync = new TrackSyncService({}, {}, {}, {}, {}, {}, {}, {}, undefined, undefined, {
    linkResolved: async (...args) => calls.push(args),
  });
  const track = { id: "t1", artists: ["Martin Garrix"] };
  const links = { deezer: link("deezer", "1", [garrix]) };
  await sync.linkArtists(track, { links }, { deezerId: "1" });
  assert.deepEqual(calls, [[track, links, { deezerId: "1" }]]);
});

test("the public resolver response doesn't change", () => {
  const result = {
    metadata: { id: "1", title: "t" },
    links: { deezer: link("deezer", "1", [garrix]), spotify: null, qqMusic: { platform: "qqMusic", id: "2" } },
  };
  assert.deepEqual(publicResolveResult(result).links, {
    deezer: { platform: "deezer", id: "1", url: "u" },
    spotify: null,
    qqMusic: { platform: "qqMusic", id: "2" },
  });
  // The original, which the save uses, keeps them
  assert.deepEqual(result.links.deezer.platformArtists, [garrix]);
});
