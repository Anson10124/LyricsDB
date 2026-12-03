// Spotify Canvas: the short looping video (or, rarely, still image) that replaces
// the cover art on Spotify's Now Playing screen. There is no public API for it;
// both routes below are what Spotify's own clients use, and both only return
// data for a logged-in token (see fetchSpotifyUserToken in totp.ts).
//
// - canvaz-cache: protobuf in, protobuf out, up to ~50 tracks per request.
//   Tracks without a Canvas are simply missing from the response.
// - Pathfinder "canvas" persisted query: one track per request. Its hash changes
//   when Spotify ships a new web player, so it is scraped from the bundle.
//
// Canvas URLs (canvaz.scdn.co) are public, unsigned and don't expire; they only
// change when the artist replaces the Canvas.

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export const SPOTIFY_CANVAZ_URL =
  "https://spclient.wg.spotify.com/canvaz-cache/v0/canvases";
export const SPOTIFY_PATHFINDER_V2_URL =
  "https://api-partner.spotify.com/pathfinder/v2/query";
export const SPOTIFY_CANVAS_BATCH_SIZE = 50;
export const DEFAULT_SPOTIFY_CANVAS_HASH =
  process.env.SPOTIFY_CANVAS_HASH ||
  "575138ab27cd5c1b3e54da54d0a7cc8d85485402de26340c2145f0f6bb5e7a9f";
export const SPOTIFY_CANVAS_HASH_REGEX = /"canvas","query","([0-9a-f]{64})"/;

const SPOTIFY_TRACK_ID_REGEX = /^[0-9A-Za-z]{22}$/;

export type SpotifyCanvasType = "video" | "image";

export interface SpotifyCanvas {
  url: string;
  type: SpotifyCanvasType;
  // spotify:canvas:... when Spotify sends it
  canvasUri?: string;
}

export class SpotifyCanvasError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "SpotifyCanvasError";
  }

  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

export function isSpotifyTrackId(id: string): boolean {
  return SPOTIFY_TRACK_ID_REGEX.test(id);
}

export function canvasTypeFromUrl(url: string): SpotifyCanvasType {
  return /\.(jpe?g|png|webp)(\?|$)/i.test(url) ? "image" : "video";
}

// --- Minimal protobuf (only the fields canvaz-cache uses) ---

function encodeVarint(value: number, out: number[]): void {
  let v = value >>> 0;
  while (v > 0x7f) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
}

function encodeLengthDelimited(field: number, bytes: Uint8Array, out: number[]) {
  encodeVarint((field << 3) | 2, out);
  encodeVarint(bytes.length, out);
  for (const b of bytes) out.push(b);
}

// CanvasRequest { repeated Track tracks = 1; }  Track { string track_uri = 1; }
export function encodeCanvasRequest(trackUris: string[]): Uint8Array {
  const out: number[] = [];
  const encoder = new TextEncoder();
  for (const uri of trackUris) {
    const track: number[] = [];
    encodeLengthDelimited(1, encoder.encode(uri), track);
    encodeLengthDelimited(1, Uint8Array.from(track), out);
  }
  return Uint8Array.from(out);
}

type ProtoField = { field: number; wire: number; value: number | Uint8Array };

function readFields(buf: Uint8Array): ProtoField[] {
  const fields: ProtoField[] = [];
  let pos = 0;

  const readVarint = (): number => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (pos >= buf.length) throw new Error("Truncated protobuf varint");
      const byte = buf[pos++]!;
      // Values past 2^53 don't matter here (only tags and lengths are used)
      result += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7;
      if (shift > 63) throw new Error("Protobuf varint too long");
    }
  };

  while (pos < buf.length) {
    const tag = readVarint();
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) {
      fields.push({ field, wire, value: readVarint() });
    } else if (wire === 2) {
      const len = readVarint();
      if (pos + len > buf.length) throw new Error("Truncated protobuf field");
      fields.push({ field, wire, value: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 1) {
      pos += 8;
    } else if (wire === 5) {
      pos += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type ${wire}`);
    }
  }
  return fields;
}

// CanvasResponse { repeated Canvas canvases = 1; }
// Canvas { string id = 1; string canvas_url = 2; string track_uri = 5;
//          Artist artist = 6; string other_id = 9; string canvas_uri = 11; }
export function decodeCanvasResponse(
  buf: Uint8Array,
): Array<{ trackUri: string; url: string; canvasUri?: string }> {
  const decoder = new TextDecoder();
  const result: Array<{ trackUri: string; url: string; canvasUri?: string }> =
    [];

  for (const top of readFields(buf)) {
    if (top.field !== 1 || !(top.value instanceof Uint8Array)) continue;
    let url = "";
    let trackUri = "";
    let canvasUri: string | undefined;
    for (const f of readFields(top.value)) {
      if (!(f.value instanceof Uint8Array)) continue;
      if (f.field === 2) url = decoder.decode(f.value);
      else if (f.field === 5) trackUri = decoder.decode(f.value);
      else if (f.field === 11) canvasUri = decoder.decode(f.value);
    }
    if (url && trackUri) result.push({ trackUri, url, canvasUri });
  }
  return result;
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

async function failFromResponse(res: Response, route: string): Promise<never> {
  throw new SpotifyCanvasError(
    `Spotify ${route} answered HTTP ${res.status}`,
    res.status,
    parseRetryAfter(res.headers.get("retry-after")),
  );
}

// --- canvaz-cache (batch) ---

// Returns a Map keyed by track ID. IDs missing from the Map have no Canvas.
export async function fetchCanvasesBatch(
  token: string,
  trackIds: string[],
  options?: { timeout?: number; url?: string },
): Promise<Map<string, SpotifyCanvas>> {
  const ids = trackIds.filter(isSpotifyTrackId);
  if (ids.length > SPOTIFY_CANVAS_BATCH_SIZE) {
    throw new Error(
      `At most ${SPOTIFY_CANVAS_BATCH_SIZE} tracks per canvaz-cache request`,
    );
  }
  const found = new Map<string, SpotifyCanvas>();
  if (ids.length === 0) return found;

  const body = encodeCanvasRequest(ids.map((id) => `spotify:track:${id}`));
  const res = await fetch(options?.url ?? SPOTIFY_CANVAZ_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-protobuf",
      Accept: "application/protobuf",
      "User-Agent": USER_AGENT,
      "app-platform": "WebPlayer",
    },
    body: Buffer.from(body),
    signal: AbortSignal.timeout(options?.timeout ?? 15000),
  });
  if (!res.ok) await failFromResponse(res, "canvaz-cache");

  const canvases = decodeCanvasResponse(new Uint8Array(await res.arrayBuffer()));
  const wanted = new Set(ids);
  for (const c of canvases) {
    const id = c.trackUri.replace(/^spotify:track:/, "");
    if (!wanted.has(id)) continue;
    found.set(id, {
      url: c.url,
      type: canvasTypeFromUrl(c.url),
      canvasUri: c.canvasUri,
    });
  }
  return found;
}

// --- Pathfinder (one track) ---

interface PathfinderCanvasResponse {
  data?: {
    trackUnion?: {
      canvas?: { url?: string; uri?: string; type?: string } | null;
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

// Returns null when the track has no Canvas
export async function fetchCanvasViaPathfinder(
  token: string,
  trackId: string,
  options?: { hash?: string; timeout?: number; url?: string },
): Promise<SpotifyCanvas | null> {
  if (!isSpotifyTrackId(trackId)) return null;

  const res = await fetch(options?.url ?? SPOTIFY_PATHFINDER_V2_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json;charset=UTF-8",
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      "app-platform": "WebPlayer",
    },
    body: JSON.stringify({
      variables: { trackUri: `spotify:track:${trackId}` },
      operationName: "canvas",
      extensions: {
        persistedQuery: {
          version: 1,
          sha256Hash: options?.hash ?? DEFAULT_SPOTIFY_CANVAS_HASH,
        },
      },
    }),
    signal: AbortSignal.timeout(options?.timeout ?? 10000),
  });
  if (!res.ok) await failFromResponse(res, "Pathfinder canvas");

  const json = (await res.json()) as PathfinderCanvasResponse;
  if (json.errors?.length && !json.data) {
    // An unknown hash comes back as a GraphQL error rather than an HTTP error
    throw new SpotifyCanvasError(
      `Pathfinder canvas query failed: ${json.errors[0]?.message ?? "unknown error"}`,
    );
  }
  const canvas = json.data?.trackUnion?.canvas;
  if (!canvas?.url) return null;
  return {
    url: canvas.url,
    type:
      canvas.type === "IMAGE" || canvas.type === "STILL"
        ? "image"
        : canvasTypeFromUrl(canvas.url),
    canvasUri: canvas.uri,
  };
}

// Finds the current "canvas" persisted-query hash in the web player's scripts
export async function scrapeSpotifyCanvasHash(options?: {
  baseUrl?: string;
  timeout?: number;
}): Promise<string> {
  const baseUrl = options?.baseUrl ?? "https://open.spotify.com";
  const timeout = options?.timeout ?? 10000;
  const get = async (url: string) => {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.text();
  };

  const html = await get(baseUrl);
  const scripts = [
    ...new Set(
      [...html.matchAll(/"(https:\/\/[^" ]+\.js)"/g)].map((m) => m[1]!),
    ),
  ];
  // The main web player bundle usually has it, so look there first
  scripts.sort(
    (a, b) =>
      Number(/web-player\./.test(b)) - Number(/web-player\./.test(a)),
  );

  for (const script of scripts.slice(0, 12)) {
    try {
      const match = (await get(script)).match(SPOTIFY_CANVAS_HASH_REGEX);
      if (match?.[1]) return match[1];
    } catch {
      // Try the next script
    }
  }
  throw new Error("Could not find the Spotify canvas query hash");
}
