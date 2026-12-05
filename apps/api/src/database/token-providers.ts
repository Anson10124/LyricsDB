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

type StoredTokenFn = (
  client: DatabaseClient | undefined,
  options?: { timeout?: number },
) => Promise<string>;

type TokenGetter = (
  options?: { timeout?: number },
  forceRefresh?: boolean,
) => Promise<string>;

// Upstream access tokens, kept in this app's database (the jwt table) so they
// outlive a restart. Every token goes through the one connection pool Nest
// provides; without a client (some tests) they are only kept in memory.
export function databaseTokenProviders(db: DatabaseClient | undefined) {
  const stored =
    (get: StoredTokenFn, refresh: StoredTokenFn): TokenGetter =>
    (options, forceRefresh) =>
      (forceRefresh ? refresh : get)(db, { timeout: options?.timeout });

  return {
    spotify: stored(getSpotifyToken, refreshSpotifyToken),
    deezer: stored(getDeezerJwt, refreshDeezerJwt),
    musixmatch: stored(getMusixmatchToken, refreshMusixmatchToken),
    appleMusic: stored(getAppleMusicToken, refreshAppleMusicToken),
  };
}
