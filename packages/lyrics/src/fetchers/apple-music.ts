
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

// How far a listing may be from the track's length before others come first
const MAX_DURATION_DELTA_MS = 3000;

export interface AppleMusicLyricsQuery {
  appleMusicId?: string;
  isrc?: string;
  durationMs?: number;
}

export interface AppleMusicFetchOptions {
  env?: Record<string, string | undefined>;
  timeout?: number;
  // The web player's developer token; without a way to get one Apple Music isn't asked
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

// How Apple timed a track's lyrics: word by word, line by line, or not at all
export type AppleMusicTiming = "Word" | "Line" | "None";

const TIMING_RANK: Record<AppleMusicTiming, number> = { Word: 3, Line: 2, None: 1 };

export function appleMusicTiming(ttml: string): AppleMusicTiming | null {
  const timing = ttml.match(/<tt\s[^>]*\btiming="(Word|Line|None)"/i)?.[1];
  if (!timing) return null;
  const known = (Object.keys(TIMING_RANK) as AppleMusicTiming[]).find(
    (t) => t.toLowerCase() === timing.toLowerCase(),
  );
  return known ?? null;
}

// The TTML lyrics of a track, word-synced when Apple has them, else line-synced or
// untimed (see appleMusicTiming). Lyrics are only given to subscribers, so this
// needs a subscriber's media-user-token next to the web player's developer token.
export async function fetchAppleMusicTtml(
  query: AppleMusicLyricsQuery,
  options: AppleMusicFetchOptions = {},
): Promise<string | null> {
  const env = options.env ?? process.env;
  const { getDeveloperToken } = options;
  if (!getDeveloperToken || !canFetchAppleMusicLyrics(query, env)) return null;

  const userToken = userTokenFrom(env);
  const get = createApiClient(userToken, getDeveloperToken, options.timeout);
  // Songs are only found in the account's own storefront
  const storefront = await getStorefront(userToken, get);
  const catalog = `/v1/catalog/${storefront}/songs`;

  // A recording is listed once per album it's on, and often only some listings are
  // word-synced. This gets them all, with their lyrics, in a single request.
  const isrc = songIsrc(query);
  if (isrc) {
    const songs = await readJson<SongsAnswer>(
      await get(
        `${catalog}?filter%5Bisrc%5D=${isrc}&include=syllable-lyrics&${LYRICS_PARAMS}`,
      ),
    );
    if (!songs?.data) return null;
    // The ID is only worth a request of its own when Apple doesn't know the ISRC
    if (songs.data.length > 0) return pickListing(songs.data, query);
  }

  const id = songId(query);
  if (!id) return null;
  return lyricsTtml(
    await readJson<LyricsAnswer>(
      await get(`${catalog}/${id}/syllable-lyrics?${LYRICS_PARAMS}`),
    ),
  );
}

// Most song IDs Apple takes in one request (301 is refused with 400)
export const APPLE_MUSIC_BATCH_SIZE = 300;

export interface AppleMusicLayersBatchOptions extends AppleMusicFetchOptions {
  // The translation language to ask for, as an Apple locale ("ja-JP"); Apple
  // answers with one translation language per request
  lyricsLocale?: string;
  // The transliteration to ask for: only its script counts ("en-Kana")
  scriptLocale?: string;
}

export interface AppleMusicLayersBatch {
  // The storefront the songs were looked up in
  storefront: string;
  // TTML (with every translation and transliteration) by song ID; null when
  // the song has no lyrics with timing
  ttml: Map<string, string | null>;
  // IDs the storefront doesn't have (left out of Apple's answer)
  missing: string[];
}

// The lyrics of up to 300 songs at once, each with the one translation and the
// one transliteration asked for. Nothing is removed from the TTML, unlike
// fetchAppleMusicTtml, which keeps only Chinese translations.
export async function fetchAppleMusicLayersBatch(
  appleMusicIds: readonly string[],
  options: AppleMusicLayersBatchOptions = {},
): Promise<AppleMusicLayersBatch | null> {
  const env = options.env ?? process.env;
  const { getDeveloperToken } = options;
  const ids = [...new Set(appleMusicIds.map((id) => songId({ appleMusicId: id })).filter(
    (id): id is string => Boolean(id),
  ))];
  if (!getDeveloperToken || !userTokenFrom(env) || ids.length === 0) return null;
  if (ids.length > APPLE_MUSIC_BATCH_SIZE) {
    throw new Error(`Apple Music takes at most ${APPLE_MUSIC_BATCH_SIZE} songs a request`);
  }

  const userToken = userTokenFrom(env);
  // A 300-song answer is several megabytes
  const get = createApiClient(userToken, getDeveloperToken, options.timeout ?? 60_000);
  const storefront = await getStorefront(userToken, get);
  const params = new URLSearchParams({ ids: ids.join(","), include: "syllable-lyrics" });
  if (options.lyricsLocale) params.set("l[lyrics]", options.lyricsLocale);
  if (options.scriptLocale) params.set("l[script]", options.scriptLocale);
  params.set("extend", "ttmlLocalizations");
  const response = await get(`/v1/catalog/${storefront}/songs?${params}`);
  // Apple answers a request whose songs it has none of with 404
  if (response.status === 404) return { storefront, ttml: new Map(), missing: ids };
  const songs = await readJson<SongsAnswer>(response);
  if (!songs?.data) {
    throw new Error(`Apple Music sent no songs (HTTP ${response.status})`);
  }

  const ttml = new Map<string, string | null>();
  for (const song of songs.data) {
    const attributes = song.relationships?.["syllable-lyrics"]?.data?.[0]?.attributes;
    const text = attributes?.ttmlLocalizations ?? attributes?.ttml;
    ttml.set(song.id, text && appleMusicTiming(text) ? text : null);
  }
  return { storefront, ttml, missing: ids.filter((id) => !ttml.has(id)) };
}

// The lyrics of the listing closest to the track, the best timed first: then one of
// its length, then one with a translation, then the track's own
function pickListing(
  songs: Song[],
  query: AppleMusicLyricsQuery,
): string | null {
  let best: { ttml: string; rank: number } | null = null;
  for (const song of songs) {
    const ttml = lyricsTtml(song.relationships?.["syllable-lyrics"]);
    if (!ttml) continue;
    const durationMs = song.attributes?.durationInMillis;
    const isOtherLength =
      query.durationMs !== undefined &&
      durationMs !== undefined &&
      Math.abs(durationMs - query.durationMs) > MAX_DURATION_DELTA_MS;
    const rank =
      TIMING_RANK[appleMusicTiming(ttml)!] * 8 +
      (isOtherLength ? 0 : 4) +
      (/<translation\b/.test(ttml) ? 2 : 0) +
      (song.id === songId(query) ? 1 : 0);
    if (!best || rank > best.rank) best = { ttml, rank };
  }
  return best?.ttml ?? null;
}

function lyricsTtml(answer: LyricsAnswer | null | undefined): string | null {
  const attributes = answer?.data?.[0]?.attributes;
  const ttml = attributes?.ttmlLocalizations ?? attributes?.ttml;
  return ttml && appleMusicTiming(ttml) ? keepChineseTranslations(ttml) : null;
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

interface Song {
  id: string;
  attributes?: { durationInMillis?: number };
  relationships?: { "syllable-lyrics"?: LyricsAnswer };
}

interface SongsAnswer {
  data?: Song[];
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
  getDeveloperToken: (forceRefresh: boolean) => Promise<string>,
  timeout = 8000,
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
