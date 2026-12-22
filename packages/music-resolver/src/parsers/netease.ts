import type { MetadataType, ResolveOptions, TrackMetadata } from "../types.js";
import { HttpClient } from "../utils/http.js";
import { weapiEncrypt } from "../utils/netease-crypto.js";
import { toPlatformArtists } from "../utils/platform-artists.js";
import { normalizeSongTitle, withVersionLabels } from "../utils/query.js";
import { BaseMusicParser } from "./base.js";

// Desktop links (/song?id=1, /#/song?id=1, /song/1) and the ones the phone app
// shares (y.music.163.com/m/song?id=1&...), with the ID anywhere in the query
export const NETEASE_LINK_REGEX =
  /(?:https?:\/\/)?(?:music\.163\.com|163cn\.tv)\/(?:#\/)?(?:m\/)?(song|album|artist|playlist)(?:\/|\?(?:[^#\s]*&)?id=)(\d+)/;

export class NeteaseParser extends BaseMusicParser {
  readonly id = "netease";
  readonly name = "NetEase Cloud Music";

  match(url: string): boolean {
    return (
      NETEASE_LINK_REGEX.test(url) ||
      url.includes("163.com") ||
      url.includes("163cn.tv")
    );
  }

  parse(url: string): { id: string; type?: MetadataType } {
    const match = url.match(NETEASE_LINK_REGEX);
    const rawType = match?.[1];
    const id = match?.[2] || "";

    let type: MetadataType = "song";
    if (rawType === "album") type = "album";
    else if (rawType === "artist") type = "artist";
    else if (rawType === "playlist") type = "playlist";

    return { id, type };
  }

  async fetchMetadata(
    id: string,
    url: string,
    options?: ResolveOptions,
  ): Promise<TrackMetadata> {
    const parsed = this.parse(url);
    const itemType = parsed.type || "song";

    // Fetch track detail via song/detail endpoint
    try {
      const payload = {
        c: JSON.stringify([{ id }]),
        ids: `[${id}]`,
        csrf_token: "",
      };
      const encrypted = weapiEncrypt(payload);
      const body = new URLSearchParams({
        params: encrypted.params,
        encSecKey: encrypted.encSecKey,
      });

      const res = await HttpClient.post<{
        code: number;
        songs?: Array<{
          id: number;
          name: string;
          ar?: Array<{
            id?: number;
            name: string;
            tns?: string[];
            alias?: string[];
          }>;
          al?: { name: string; picUrl?: string; tns?: string[] };
          dt?: number;
          alia?: string[];
        }>;
      }>("https://music.163.com/weapi/v3/song/detail", body, {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: "https://music.163.com",
          Cookie:
            "os=pc; osver=Microsoft-Windows-10-Professional-build-19045-64bit; appver=3.1.17.204416; channel=netease;",
          ...options?.customHeaders,
        },
        timeout: options?.timeout,
        retries: options?.retries,
      });

      if (res.code === 200 && res.songs?.[0]) {
        const song = res.songs[0];
        // Version labels live in `alia`, so "Song" + ["Live"] is "Song (Live)"
        const rawTitle = withVersionLabels(song.name, song.alia);
        const normalized = normalizeSongTitle(rawTitle);
        const artists = song.ar?.map((a) => a.name).filter(Boolean) || [];

        return {
          id,
          title: rawTitle,
          cleanTitle: normalized.cleanTitle,
          artist: artists.join(", ") || undefined,
          artists: artists.length > 0 ? artists : undefined,
          extraArtists: normalized.extraArtists,
          album: song.al?.name,
          type: itemType,
          image: song.al?.picUrl,
          durationMs: song.dt,
          platformArtists: toPlatformArtists(song.ar),
        };
      }
    } catch {
      // Fallback
    }

    return {
      id,
      title: `NetEase Track ${id}`,
      type: itemType,
    };
  }
}
