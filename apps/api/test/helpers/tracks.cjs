const { PlatformIdService } = require("../../dist/tracks/platform-id.service.js");
const { TrackLyricsService } = require("../../dist/tracks/track-lyrics.service.js");
const { TrackSyncService } = require("../../dist/tracks/track-sync.service.js");
const { TracksService } = require("../../dist/tracks/tracks.service.js");

// Lets a test replace only members the service really has, so a stub left behind
// by a rename or move fails here instead of silently replacing nothing
function guarded(service) {
  return new Proxy(service, {
    set(target, name, value) {
      if (!(name in target)) {
        throw new Error(
          `${target.constructor.name} has no "${String(name)}" to stub`,
        );
      }
      target[name] = value;
      return true;
    },
  });
}

// The track services wired together like in TracksModule. Stub the service that
// owns a method; `tracks` is only the entry point and can't be stubbed.
function createTracks(
  db = {},
  resolverService = {},
  storageService = {},
  ipRateLimiter = {},
  activityService = {},
) {
  const platformIds = guarded(new PlatformIdService(db));
  const trackLyrics = new TrackLyricsService(storageService);
  const sync = guarded(
    new TrackSyncService(
      db,
      resolverService,
      storageService,
      ipRateLimiter,
      activityService,
      platformIds,
      trackLyrics,
    ),
  );
  const tracks = new TracksService(
    db,
    resolverService,
    ipRateLimiter,
    {},
    platformIds,
    trackLyrics,
    sync,
  );
  return {
    platformIds,
    sync,
    lyricsQuery: guarded(tracks),
    tracks: new Proxy(tracks, {
      set: (_target, name) => {
        throw new Error(`Stub "${String(name)}" on the service that owns it`);
      },
    }),
  };
}

module.exports = { createTracks };
