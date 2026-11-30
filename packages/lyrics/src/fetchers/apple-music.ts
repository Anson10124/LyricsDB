import { getAppleMusicToken, refreshAppleMusicToken } from "@repo/database";

const API_BASE = "https://amp-api.music.apple.com";
const ISRC_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

// How long an account's storefront, and so the check that its token still works,
// is trusted, and how long a rejected token is left alone
const STOREFRONT_TTL_MS = 30 * 60 * 1000;
const REJECTED_TOKEN_TTL_MS = 10 * 60 * 1000;

// Chinese, like the translations of the other sources
const LYRICS_PARAMS = "l%5Blyrics%5D=zh-Hans-CN&extend=ttmlLocalizations";

export interface AppleMusicLyricsQuery {
  appleMusicId?: string;
  isrc?: string;
}

export interface AppleMusicFetchOptions {
  env?: Record<string, string | undefined>;
  timeout?: number;
  getDeveloperToken?: (forceRefresh: boolean) => Promise<string>;
}

/**
 * Thrown when Apple Music refuses or throttles us, so the provider limiter counts
 * it as a failure instead of treating it as "no lyrics". Refusals carry no status:
 * the limiter would take a 401 or 403 for a healthy answer.
 */
export class AppleMusicBlockedError extends Error {
  constructor(
    message: string,
    public status?: number,
    public retryAfter?: string,
    // Set for refusals: 401 for the developer token, 403 for the user's
    public refusal?: 401 | 403,
  ) {
    super(message);
    this.name = "AppleMusicBlockedError";
  }
}

interface StorefrontEntry {
  userToken: string;
  // Rejects when Apple refused the token
  storefront: Promise<string>;
  expireAt: number;
}

let storefrontEntry: StorefrontEntry | null = null;

function userTokenFrom(env: Record<string, string | undefined>): string {
  return env.APPLE_MUSIC_USER_TOKEN?.trim() ?? "";
}

export function canFetchAppleMusicLyrics(
  query: AppleMusicLyricsQuery,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(userTokenFrom(env) && (songId(query) || songIsrc(query)));
}

// Word-synced lyrics are only given to subscribers, so this needs a subscriber's
// media-user-token next to the web player's own developer token.
export async function fetchAppleMusicTtml(
  query: AppleMusicLyricsQuery,
  options: AppleMusicFetchOptions = {},
): Promise<string | null> {
  const env = options.env ?? process.env;
  if (!canFetchAppleMusicLyrics(query, env)) return null;

  const userToken = userTokenFrom(env);
  const get = createApiClient(userToken, options);
  // Songs are only found in the account's own storefront
  const storefront = await getStorefront(userToken, get);
  const catalog = `/v1/catalog/${storefront}/songs`;

  const getTtml = async (id: string): Promise<string | null> => {
    const data = await readJson<LyricsAnswer>(
      await get(`${catalog}/${id}/syllable-lyrics?${LYRICS_PARAMS}`),
    );
    const attributes = data?.data?.[0]?.attributes;
    const ttml = attributes?.ttmlLocalizations ?? attributes?.ttml;
    return ttml && /<\s*(?:[\w.-]+:)?tt(?:\s|>)/i.test(ttml)
      ? keepChineseTranslations(ttml)
      : null;
  };

  const id = songId(query);
  const ttml = id ? await getTtml(id) : null;
  if (ttml) return ttml;

  const isrc = songIsrc(query);
  if (!isrc) return null;
  const songs = await readJson<SongsAnswer>(
    await get(`${catalog}?filter%5Bisrc%5D=${isrc}`),
  );
  // One recording is often listed on many albums, sharing the same lyrics
  const match = songs?.data?.find(
    (song) =>
      song.id !== id &&
      /^\d+$/.test(song.id) &&
      song.attributes?.hasTimeSyncedLyrics,
  );
  return match ? getTtml(match.id) : null;
}

// For lyrics in Traditional Chinese, Apple sends the same text in Simplified as a
// "replacement", which would be shown as a translation
function keepChineseTranslations(ttml: string): string {
  return ttml.replace(
    /<translation\b[^>]*?(?:\/>|>[\s\S]*?<\/translation>)/g,
    (translation) => {
      const tag = translation.slice(0, translation.indexOf(">"));
      const isChinese = /\bxml:lang="zh\b/.test(tag);
      return isChinese && /\btype="subtitle"/.test(tag) ? translation : "";
    },
  );
}

interface LyricsAnswer {
  data?: Array<{
    attributes?: { ttml?: string; ttmlLocalizations?: string };
  }>;
}

interface SongsAnswer {
  data?: Array<{ id: string; attributes?: { hasTimeSyncedLyrics?: boolean } }>;
}

function songId({ appleMusicId }: AppleMusicLyricsQuery): string | null {
  const id = appleMusicId?.trim();
  return id && /^\d+$/.test(id) ? id : null;
}

function songIsrc({ isrc }: AppleMusicLyricsQuery): string | null {
  const normalized = isrc?.trim().toUpperCase();
  return normalized && ISRC_PATTERN.test(normalized) ? normalized : null;
}

type ApiGet = (path: string) => Promise<Response>;

function createApiClient(
  userToken: string,
  {
    timeout = 8000,
    getDeveloperToken = storedDeveloperToken,
  }: AppleMusicFetchOptions,
): ApiGet {
  const request = async (path: string, forceRefresh: boolean) => {
    const developerToken = await getDeveloperToken(forceRefresh);
    return fetch(`${API_BASE}${path}`, {
      headers: {
        Authorization: `Bearer ${developerToken}`,
        "media-user-token": userToken,
        // The developer token is only accepted from the web player's origin
        Origin: "https://music.apple.com",
        "User-Agent": USER_AGENT,
      },
      signal: AbortSignal.timeout(timeout),
    });
  };

  return async (path) => {
    let response = await request(path, false);
    // The developer token was replaced before its expiry date
    if (response.status === 401) response = await request(path, true);

    if (response.status === 429) {
      throw new AppleMusicBlockedError(
        "Apple Music rate limited the request (HTTP 429)",
        429,
        response.headers.get("retry-after") ?? undefined,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppleMusicBlockedError(
        `Apple Music refused the request (HTTP ${response.status})`,
        undefined,
        undefined,
        response.status,
      );
    }
    return response;
  };
}

function storedDeveloperToken(forceRefresh: boolean): Promise<string> {
  return forceRefresh ? refreshAppleMusicToken() : getAppleMusicToken();
}

async function readJson<T>(response: Response): Promise<T | null> {
  if (!response.ok) return null;
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

// Asked before any lyrics because it is the only place a bad user token shows:
// the lyrics endpoint answers those with the same 404 as a song without lyrics
function getStorefront(userToken: string, get: ApiGet): Promise<string> {
  if (
    storefrontEntry?.userToken === userToken &&
    storefrontEntry.expireAt > Date.now()
  ) {
    return storefrontEntry.storefront;
  }

  const entry: StorefrontEntry = {
    userToken,
    storefront: fetchStorefront(get),
    expireAt: Date.now() + STOREFRONT_TTL_MS,
  };
  storefrontEntry = entry;
  entry.storefront.catch((error: unknown) => {
    const refused =
      error instanceof AppleMusicBlockedError && error.refusal === 403;
    if (!refused) {
      // Any other problem says nothing about the user's token
      if (storefrontEntry === entry) storefrontEntry = null;
      return;
    }
    entry.expireAt = Date.now() + REJECTED_TOKEN_TTL_MS;
    console.warn(
      "[apple-music] Apple Music refused APPLE_MUSIC_USER_TOKEN, so its lyrics are unavailable. The token has probably expired: copy a new one from music.apple.com.",
    );
  });
  return entry.storefront;
}

async function fetchStorefront(get: ApiGet): Promise<string> {
  const response = await get("/v1/me/storefront");
  const data = await readJson<{ data?: Array<{ id?: string }> }>(response);
  const storefront = data?.data?.[0]?.id;
  if (!storefront || !/^[a-z]{2}$/.test(storefront)) {
    throw new Error(
      `Apple Music did not return a storefront (HTTP ${response.status})`,
    );
  }
  return storefront;
}

// Forgets the account's storefront and any rejected token (used by tests)
export function resetAppleMusicStorefront(): void {
  storefrontEntry = null;
}
