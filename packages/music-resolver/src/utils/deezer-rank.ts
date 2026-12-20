import type { DeezerTrack } from "@repo/types";
import { HttpClient, type HttpOptions } from "./http.js";

const DEEZER_API = "https://api.deezer.com";

// Deezer answers HTTP 200 with an error object; 800 means "no data" (no such
// track), 4 means its request quota ran out
const DEEZER_NOT_FOUND = 800;

export class DeezerQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DeezerQuotaError";
  }
}

type DeezerTrackOrError = Partial<DeezerTrack> & {
  error?: { type?: string; message?: string; code?: number };
};

// A track's popularity on Deezer: its `rank` (0 to about 1,000,000, higher is
// more played). Looked up by Deezer ID, else by ISRC. Null when Deezer has no
// such track or gives it no rank. Throws on network errors and DeezerQuotaError
// when Deezer is throttling, so the caller can try again later.
export async function fetchDeezerTrackRank(
  ref: { deezerId?: string | null; isrc?: string | null },
  options?: HttpOptions,
): Promise<number | null> {
  const key = ref.deezerId?.trim()
    ? encodeURIComponent(ref.deezerId.trim())
    : ref.isrc?.trim()
      ? `isrc:${encodeURIComponent(ref.isrc.trim().toUpperCase())}`
      : null;
  if (!key) return null;

  const track = await HttpClient.get<DeezerTrackOrError>(
    `${DEEZER_API}/track/${key}`,
    options,
  );
  if (track?.error) {
    if (track.error.code === DEEZER_NOT_FOUND) return null;
    throw new DeezerQuotaError(
      `Deezer error ${track.error.code ?? "?"}: ${track.error.message ?? "unknown"}`,
    );
  }
  return typeof track?.rank === "number" && track.rank >= 0
    ? Math.round(track.rank)
    : null;
}
