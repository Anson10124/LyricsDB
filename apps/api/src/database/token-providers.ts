import {
  getAppleMusicToken,
  getDeezerJwt,
  getMusixmatchToken,
  getSpotifyToken,
  refreshAppleMusicToken,
  refreshDeezerJwt,
  refreshMusixmatchToken,
  refreshSpotifyToken,
  type DatabaseClient,
} from "@repo/database";
import { LyricsEngine, type LyricsTokenGetter } from "@repo/lyrics";

type StoredTokenFn = (
  client: DatabaseClient | undefined,
  options?: { timeout?: number },
) => Promise<string>;

// Upstream access tokens, kept in this app's database (the jwt table) so they
// outlive a restart. Every token goes through the one connection pool Nest
// provides; without a client (some tests) they are only kept in memory.
export function databaseTokenProviders(db: DatabaseClient | undefined) {
  const stored =
    (get: StoredTokenFn, refresh: StoredTokenFn): LyricsTokenGetter =>
    (options, forceRefresh) =>
      (forceRefresh ? refresh : get)(db, { timeout: options?.timeout });

  return {
    spotify: stored(getSpotifyToken, refreshSpotifyToken),
    deezer: stored(getDeezerJwt, refreshDeezerJwt),
    musixmatch: stored(getMusixmatchToken, refreshMusixmatchToken),
    appleMusic: stored(getAppleMusicToken, refreshAppleMusicToken),
  };
}

// A lyrics engine that gets its provider tokens from this app's database
export function createLyricsEngine(db: DatabaseClient | undefined): LyricsEngine {
  const { deezer, musixmatch, appleMusic } = databaseTokenProviders(db);
  return new LyricsEngine({ tokens: { deezer, musixmatch, appleMusic } });
}
