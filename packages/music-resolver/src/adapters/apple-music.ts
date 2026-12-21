import type {
  MatchCandidate,
  MusicAdapter,
  ResolveOptions,
  ResolvedLink,
  TrackMetadata,
} from "../types.js";
import { HttpClient } from "../utils/http.js";
import {
  fetchAppleSongsByIsrc,
  type AppleCatalogTokenGetter,
} from "../utils/apple-catalog.js";
import { toPlatformArtists } from "../utils/platform-artists.js";
import { isSameRecording } from "../utils/query.js";
import { findBestMatch, scoreCandidate } from "../utils/string-similarity.js";

interface ITunesSearchResultItem {
  wrapperType?: string;
  kind?: string;
  artistName?: string;
  collectionName?: string;
  trackName?: string;
  collectionCensoredName?: string;
  trackCensoredName?: string;
  trackId?: number;
  collectionId?: number;
  artistId?: number;
  trackViewUrl?: string;
  collectionViewUrl?: string;
  artistViewUrl?: string;
  artistLinkUrl?: string;
  trackTimeMillis?: number;
  isrc?: string;
  artworkUrl100?: string;
}

interface ITunesSearchResponse {
  resultCount: number;
  results: ITunesSearchResultItem[];
}

const ITUNES_SEARCH_ENTITIES: Record<string, string> = {
  song: "song",
  album: "album",
  artist: "musicArtist",
  playlist: "song",
};

function cleanAppleUrl(url?: string): string {
  if (!url) return "";
  return url.replace(/[?&]uo=\d+/i, "");
}

// The search API returns 100px covers; the same path serves any size
function largerArtwork(url?: string): string | undefined {
  return url?.replace(/\/\d+x\d+(bb)?\.(jpg|png|webp)$/i, "/400x400bb.$2") || undefined;
}

// iTunes gives one artist ID beside the whole credit ("Martin Garrix & Aitana"),
// so the ID is only matched to an artist when the credit is that one artist
function iTunesArtist(item: ITunesSearchResultItem) {
  return toPlatformArtists([{ id: item.artistId, name: item.artistName }]);
}

export class AppleMusicAdapter implements MusicAdapter {
  readonly id = "appleMusic";
  readonly name = "Apple Music";

  private apiUrl: string;
  private country: string;
  private catalogUrl?: string;
  private getToken?: AppleCatalogTokenGetter;

  constructor(options?: {
    apiUrl?: string;
    country?: string;
    // The Apple Music catalog API, used for ISRC lookups (needs getToken)
    catalogUrl?: string;
    getToken?: AppleCatalogTokenGetter;
  }) {
    this.apiUrl = options?.apiUrl || "https://itunes.apple.com/search";
    this.country = options?.country || "us";
    this.catalogUrl = options?.catalogUrl;
    this.getToken = options?.getToken;
  }

  async search(
    query: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<ResolvedLink | null> {
    try {
      // 1. An ISRC is an exact answer when the catalog knows it
      const isrcCandidates = await this.isrcCandidates(metadata, options);
      if (isrcCandidates.length > 0) {
        return findBestMatch(isrcCandidates, metadata, this.id).bestMatch;
      }

      // 2. Keyword search
      const response = await this.fetchResults(query, metadata, options);
      if (!response || !response.results || response.results.length === 0) {
        return null;
      }

      const candidates = this.toCandidates(response.results, metadata);
      if (candidates.length === 0) return null;

      const { bestMatch } = findBestMatch(candidates, metadata, this.id);
      return bestMatch;
    } catch {
      return null;
    }
  }

  async searchCandidates(
    query: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]> {
    const candidates = await this.isrcCandidates(metadata, options);
    const response = await this.fetchResults(query, metadata, options);
    if (!response || !Array.isArray(response.results)) {
      throw new Error("Apple Music returned an unreadable search response");
    }
    candidates.push(...this.toCandidates(response.results, metadata));
    return candidates;
  }

  // Catalog songs with this track's ISRC, the closest title first: one ISRC can
  // cover several releases, and findBestMatch keeps the first of equal scores.
  // Labels sometimes reuse an ISRC for another version, so a song whose length or
  // version tags (live, remix, ...) differ is left out. Empty when there is no
  // ISRC, no token, or Apple can't be asked (the keyword search then runs).
  private async isrcCandidates(
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]> {
    const isrc = metadata.isrc?.trim();
    if (metadata.type !== "song" || !isrc || !this.getToken) return [];
    try {
      const found = await fetchAppleSongsByIsrc([isrc], {
        ...options,
        getToken: this.getToken,
        apiUrl: this.catalogUrl,
        country: this.country,
      });
      const candidates: MatchCandidate[] = (found.get(isrc.toUpperCase()) ?? [])
        .filter(
          (song) =>
            song.url &&
            isSameRecording(
              { title: song.name, album: song.albumName, durationMs: song.durationMs },
              metadata,
            ),
        )
        .map((song) => ({
          title: song.name,
          artist: song.artistName,
          album: song.albumName,
          durationMs: song.durationMs,
          isrc: song.isrc,
          url: song.url!,
          id: song.id,
          artworkUrl: song.artworkUrl,
          platformArtists: song.artists,
          raw: { album: song.albumName, isrc: song.isrc },
        }));
      const closeness = (candidate: MatchCandidate) =>
        scoreCandidate({ ...candidate, isrc: undefined }, metadata).score;
      return candidates
        .map((candidate) => ({ candidate, score: closeness(candidate) }))
        .sort((a, b) => b.score - a.score)
        .map(({ candidate }) => candidate);
    } catch {
      return [];
    }
  }

  private async fetchResults(
    term: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<ITunesSearchResponse | null> {
    const params = new URLSearchParams({
      term,
      media: "music",
      entity: ITUNES_SEARCH_ENTITIES[metadata.type] || "song",
      limit: "15",
      country: options?.preferredCountry || this.country,
    });

    const url = `${this.apiUrl}?${params.toString()}`;
    let res = await HttpClient.get<ITunesSearchResponse>(url, {
      timeout: options?.timeout,
      retries: options?.retries,
      priority: options?.priority,
    });

    if (typeof res === "string") {
      try {
        res = JSON.parse((res as string).trim());
      } catch {
        // invalid json
      }
    }
    return res;
  }

  private toCandidates(
    results: ITunesSearchResultItem[],
    metadata: TrackMetadata,
  ): MatchCandidate[] {
    const candidates: MatchCandidate[] = [];

    for (const item of results) {
      if (metadata.type === "album") {
        const itemUrl = cleanAppleUrl(item.collectionViewUrl);
        const itemId = item.collectionId
          ? String(item.collectionId)
          : undefined;
        const itemTitle =
          item.collectionName || item.collectionCensoredName || "";
        if (itemUrl) {
          candidates.push({
            title: itemTitle,
            artist: item.artistName,
            album: item.collectionName,
            url: itemUrl,
            id: itemId,
            artworkUrl: largerArtwork(item.artworkUrl100),
          });
        }
      } else if (metadata.type === "artist") {
        const itemUrl = cleanAppleUrl(
          item.artistLinkUrl || item.artistViewUrl,
        );
        const itemId = item.artistId ? String(item.artistId) : undefined;
        const itemTitle = item.artistName || "";
        if (itemUrl) {
          candidates.push({
            title: itemTitle,
            url: itemUrl,
            id: itemId,
          });
        }
      } else {
        // Default: song / track
        const itemUrl = cleanAppleUrl(
          item.trackViewUrl || item.collectionViewUrl,
        );
        const itemId = item.trackId
          ? String(item.trackId)
          : item.collectionId
            ? String(item.collectionId)
            : undefined;
        const itemTitle =
          item.trackName ||
          item.trackCensoredName ||
          item.collectionName ||
          "";
        if (itemUrl) {
          candidates.push({
            title: itemTitle,
            artist: item.artistName,
            album: item.collectionName,
            durationMs: item.trackTimeMillis,
            isrc: item.isrc,
            url: itemUrl,
            id: itemId,
            artworkUrl: largerArtwork(item.artworkUrl100),
            platformArtists: iTunesArtist(item),
            raw: { album: item.collectionName, isrc: item.isrc },
          });
        }
      }
    }

    return candidates;
  }
}
