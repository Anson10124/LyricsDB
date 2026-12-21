import type {
  MatchCandidate,
  MusicAdapter,
  ResolveOptions,
  ResolvedLink,
  TrackMetadata,
} from "../types.js";
import { createHash } from "node:crypto";
import { currentAbortSignal } from "../utils/abort-context.js";
import { HttpClient } from "../utils/http.js";
import { toPlatformArtists } from "../utils/platform-artists.js";
import { findBestMatch } from "../utils/string-similarity.js";

export enum QQMusicSearchType {
  Song = 0,
  Album = 8,
  Singer = 9,
}

export interface QQMusicSinger {
  id?: number;
  mid?: string;
  name: string;
  name_hilight?: string;
}

export interface QQMusicSongItem {
  songid: number;
  songmid: string;
  songname: string;
  songname_hilight?: string;
  albumid?: number;
  albummid?: string;
  albumname?: string;
  albumname_hilight?: string;
  interval?: number; // seconds
  singer?: QQMusicSinger[];
}

export interface QQMusicAlbumItem {
  albumID: number;
  albumMID: string;
  albumName: string;
  albumName_hilight?: string;
  albumPic?: string;
  singerID?: number;
  singerMID?: string;
  singerName?: string;
  singerName_hilight?: string;
  singer_list?: Array<{ id: number; mid: string; name: string }>;
  song_count?: number;
}

export interface QQMusicSingerItem {
  singerID: number;
  singerMID: string;
  singerName: string;
  singerName_hilight?: string;
  singerPic?: string;
  songNum?: number;
  albumNum?: number;
}

export interface QQMusicSearchResponse {
  code: number;
  data?: {
    keyword?: string;
    song?: {
      curnum?: number;
      curpage?: number;
      totalnum?: number;
      list?: QQMusicSongItem[];
    };
    album?: {
      curnum?: number;
      curpage?: number;
      totalnum?: number;
      list?: QQMusicAlbumItem[];
    };
    singer?: {
      curnum?: number;
      curpage?: number;
      totalnum?: number;
      list?: QQMusicSingerItem[];
    };
  };
}

// A song as the signed musics.fcg search returns it. Other versions of the same
// song (remasters, the original album next to a soundtrack copy) are nested in grp.
export interface QQMusicSignedSongItem {
  id?: number;
  mid?: string;
  name?: string;
  title?: string;
  interval?: number; // seconds
  singer?: QQMusicSinger[];
  album?: { id?: number; mid?: string; name?: string; title?: string };
  grp?: QQMusicSignedSongItem[];
}

interface QQMusicSignedSearchResponse {
  code?: number;
  req?: {
    code?: number;
    data?: {
      body?: {
        song?: { list?: QQMusicSignedSongItem[] };
        album?: { list?: QQMusicAlbumItem[] };
        singer?: { list?: QQMusicSingerItem[] };
      };
    };
  };
}

// The signed search numbers its types differently from the old cgi
const SIGNED_SEARCH_TYPE: Record<QQMusicSearchType, number> = {
  [QQMusicSearchType.Song]: 0,
  [QQMusicSearchType.Singer]: 1,
  [QQMusicSearchType.Album]: 2,
};

const SIGNED_SEARCH_URL = "https://u.y.qq.com/cgi-bin/musics.fcg";
// Same answers and format as the old c.y.qq.com cgi, which since 2026-12-17
// only answers HTTP 500 after ~6 s
const LEGACY_SEARCH_URL =
  "https://shc.y.qq.com/soso/fcgi-bin/search_for_qq_cp";

// QQ is searched on every resolve and a slow answer holds up the whole match.
// Both searches answer in under a second when healthy, but the legacy one has
// taken up to ~5 s; past these limits it gives up, without retrying.
const SIGNED_TIMEOUT_MS = 5000;
const LEGACY_TIMEOUT_MS = 6000;

const SIGN_PART_1 = [23, 14, 6, 36, 16, 7, 19];
const SIGN_PART_2 = [16, 1, 32, 12, 19, 27, 8, 5];
const SIGN_SCRAMBLE = [
  89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133,
  143, 161, 121, 179,
];

// The "sign" query parameter y.qq.com's web player puts on musics.fcg
// requests, derived from the exact request body
export function qqMusicSign(body: string): string {
  const hash = createHash("sha1").update(body).digest("hex").toUpperCase();
  const part1 = SIGN_PART_1.map((i) => hash[i]).join("");
  const part2 = SIGN_PART_2.map((i) => hash[i]).join("");
  const scrambled = Buffer.from(
    SIGN_SCRAMBLE.map(
      (value, i) => value ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16),
    ),
  );
  const part3 = scrambled.toString("base64").replace(/[\\/+=]/g, "");
  return `zzc${part1}${part3}${part2}`.toLowerCase();
}

function stripHighlight(str?: string): string {
  if (!str) return "";
  return str.replace(/<\/?em>/g, "").trim();
}

export class QQMusicAdapter implements MusicAdapter {
  readonly id = "qqMusic";
  readonly name = "QQ Music";

  private legacyUrl: string;

  // apiUrl replaces the legacy search used when the signed one fails
  constructor(options?: { apiUrl?: string }) {
    this.legacyUrl = options?.apiUrl || LEGACY_SEARCH_URL;
  }

  // Errors are passed on, not turned into null: the resolver then skips its
  // second, cleaned-title search, which would only wait on a failing QQ again
  async search(
    query: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<ResolvedLink | null> {
    const candidates = await this.searchCandidates(query, metadata, options);
    if (candidates.length === 0) return null;

    const { bestMatch } = findBestMatch(candidates, metadata, this.id);
    return bestMatch;
  }

  async searchCandidates(
    query: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]> {
    let searchType = QQMusicSearchType.Song;
    if (metadata.type === "album") searchType = QQMusicSearchType.Album;
    else if (metadata.type === "artist")
      searchType = QQMusicSearchType.Singer;

    try {
      return await this.searchSigned(query, searchType, options);
    } catch (error) {
      // The caller gave up (deadline or disconnect): don't start the second search
      if (currentAbortSignal()?.aborted) throw error;
      return this.searchLegacy(query, searchType, options);
    }
  }

  private async searchSigned(
    query: string,
    searchType: QQMusicSearchType,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]> {
    const body = JSON.stringify({
      comm: { ct: 11, cv: "1003006", uin: "0" },
      req: {
        method: "DoSearchForQQMusicDesktop",
        module: "music.search.SearchCgiService",
        param: {
          query,
          num_per_page: 30,
          page_num: 1,
          search_type: SIGNED_SEARCH_TYPE[searchType],
        },
      },
    });
    const url = `${SIGNED_SEARCH_URL}?_=${Date.now()}&sign=${qqMusicSign(body)}`;
    const response = await HttpClient.post<QQMusicSignedSearchResponse>(
      url,
      body,
      {
        headers: {
          Referer: "https://y.qq.com/",
          "Content-Type": "application/json",
          ...options?.customHeaders,
        },
        timeout: Math.min(options?.timeout ?? SIGNED_TIMEOUT_MS, SIGNED_TIMEOUT_MS),
        retries: 0,
        priority: options?.priority,
      },
    );

    if (typeof response !== "object" || response === null) {
      throw new Error("QQ Music signed search returned no JSON");
    }
    // A refused sign or other rejection comes back as a non-zero code
    if (response.code !== 0 || response.req?.code !== 0) {
      throw new Error(
        `QQ Music signed search failed with code ${response.code}/${response.req?.code}`,
      );
    }
    const data = response.req.data?.body;
    if (!data) return [];

    if (searchType === QQMusicSearchType.Song) {
      const candidates: MatchCandidate[] = [];
      const seen = new Set<string>();
      for (const song of data.song?.list ?? []) {
        for (const version of [song, ...(song.grp ?? [])]) {
          const candidate = signedSongCandidate(version);
          if (candidate && !seen.has(candidate.id!)) {
            seen.add(candidate.id!);
            candidates.push(candidate);
          }
        }
      }
      return candidates;
    }
    if (searchType === QQMusicSearchType.Album) {
      return albumCandidates(data.album?.list);
    }
    return singerCandidates(data.singer?.list);
  }

  private async searchLegacy(
    query: string,
    searchType: QQMusicSearchType,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]> {
    const params = new URLSearchParams({
      p: "1",
      n: "30",
      w: query,
      format: "json",
      t: String(searchType),
    });

    const url = `${this.legacyUrl}?${params.toString()}`;
    let response = await HttpClient.get<QQMusicSearchResponse>(url, {
      headers: {
        Referer: "https://y.qq.com",
        ...options?.customHeaders,
      },
      timeout: Math.min(options?.timeout ?? LEGACY_TIMEOUT_MS, LEGACY_TIMEOUT_MS),
      retries: 0,
      priority: options?.priority,
    });

    if (typeof response === "string") {
      const text = (response as string).trim();
      // Remove jsonp callback wrapper if present: callback(...) -> {...}
      const jsonMatch =
        text.match(/^callback\((.*)\)$/s) ||
        text.match(/^[a-zA-Z0-9_]+\((.*)\)$/s);
      // An unreadable answer throws: it is a platform failure, not "no results"
      response = JSON.parse(
        jsonMatch && jsonMatch[1] ? jsonMatch[1] : text,
      ) as QQMusicSearchResponse;
    }

    if (response.code !== 0) {
      throw new Error(`QQ Music search failed with code ${response.code}`);
    }
    if (!response.data) return [];

    const candidates: MatchCandidate[] = [];

    if (searchType === QQMusicSearchType.Song && response.data.song?.list) {
      for (const song of response.data.song.list) {
        const title = song.songname || stripHighlight(song.songname_hilight);
        const singers: string[] = song.singer
          ? song.singer
              .map((s) => s.name || stripHighlight(s.name_hilight))
              .filter((name): name is string => Boolean(name))
          : [];
        const artist = singers.join(", ") || undefined;
        const album =
          song.albumname || stripHighlight(song.albumname_hilight);
        const songMid = song.songmid || String(song.songid);
        if (songMid) {
          candidates.push({
            title,
            artist,
            artists: singers.length > 0 ? singers : undefined,
            album: album || undefined,
            durationMs: song.interval ? song.interval * 1000 : undefined,
            url: `https://y.qq.com/n/ryqq/songDetail/${songMid}`,
            id: songMid,
            artworkUrl: songArtworkUrl(song.albummid),
            platformArtists: singerArtists(song.singer),
          });
        }
      }
    } else if (searchType === QQMusicSearchType.Album) {
      return albumCandidates(response.data.album?.list);
    } else if (searchType === QQMusicSearchType.Singer) {
      return singerCandidates(response.data.singer?.list);
    }

    return candidates;
  }
}

function songArtworkUrl(albumMid?: string): string | undefined {
  return albumMid
    ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`
    : undefined;
}

// Singers are known by mid, as in their page's URL
function singerArtists(singers?: QQMusicSinger[]) {
  return toPlatformArtists(
    singers?.map((s) => ({
      id: s.mid,
      name: s.name || stripHighlight(s.name_hilight),
    })),
  );
}

function signedSongCandidate(
  song: QQMusicSignedSongItem,
): MatchCandidate | null {
  // The songmid, as stored and as the lyrics fetcher resolves it
  const songMid = song.mid;
  if (!songMid) return null;
  const singers = (song.singer ?? [])
    .map((s) => s.name || stripHighlight(s.name_hilight))
    .filter((name): name is string => Boolean(name));
  const album = song.album?.name || song.album?.title;
  return {
    title: song.name || song.title || "",
    artist: singers.join(", ") || undefined,
    artists: singers.length > 0 ? singers : undefined,
    album: album || undefined,
    durationMs: song.interval ? song.interval * 1000 : undefined,
    url: `https://y.qq.com/n/ryqq/songDetail/${songMid}`,
    id: songMid,
    artworkUrl: songArtworkUrl(song.album?.mid),
    platformArtists: singerArtists(song.singer),
  };
}

// Album and singer results have the same fields in both searches
function albumCandidates(list?: QQMusicAlbumItem[]): MatchCandidate[] {
  const candidates: MatchCandidate[] = [];
  for (const album of list ?? []) {
    const title = album.albumName || stripHighlight(album.albumName_hilight);
    const artist =
      album.singerName ||
      stripHighlight(album.singerName_hilight) ||
      album.singer_list?.map((s) => s.name).join(", ");
    const albumMid = album.albumMID || String(album.albumID);
    if (albumMid) {
      candidates.push({
        title,
        artist,
        url: `https://y.qq.com/n/ryqq/albumDetail/${albumMid}`,
        id: albumMid,
      });
    }
  }
  return candidates;
}

function singerCandidates(list?: QQMusicSingerItem[]): MatchCandidate[] {
  const candidates: MatchCandidate[] = [];
  for (const singer of list ?? []) {
    const title = singer.singerName || stripHighlight(singer.singerName_hilight);
    const singerMid = singer.singerMID || String(singer.singerID);
    if (singerMid) {
      candidates.push({
        title,
        url: `https://y.qq.com/n/ryqq/singer/${singerMid}`,
        id: singerMid,
      });
    }
  }
  return candidates;
}
