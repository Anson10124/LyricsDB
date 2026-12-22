import { decodeEntities } from "../utils/plain-lyrics.js";
import { decodeQrcHex, extractLyricContent } from "../utils/qrc-decoder.js";

export interface QQMusicLyricsQueryParams {
  qqMusicId?: string;
  title?: string;
  artist?: string;
  artists?: string[];
  durationMs?: number;
}

export interface QQMusicLyricsResponse {
  qrc?: string;
  romaQrc?: string;
  lrc?: string;
  tlyric?: string;
}

export async function resolveQQNumericSongId(
  qqMusicId: string,
  options?: { timeout?: number },
): Promise<string | null> {
  const trimmed = qqMusicId.trim();
  if (!trimmed) return null;

  // Already numeric song ID
  if (/^\d+$/.test(trimmed)) {
    return trimmed;
  }

  // If alphanumeric songmid (e.g. 0039MnYb0qxYtV), resolve numeric ID directly by ID
  try {
    const payload = {
      songinfo: {
        method: "get_song_detail_yqq",
        param: { song_mid: trimmed },
        module: "music.pf_song_detail_svr",
      },
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      options?.timeout ?? 8000,
    );

    const res = await fetch(
      `https://u.y.qq.com/cgi-bin/musicu.fcg?data=${encodeURIComponent(JSON.stringify(payload))}`,
      {
        headers: {
          Referer: "https://y.qq.com",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
        },
        signal: controller.signal,
      },
    );

    clearTimeout(timeoutId);

    if (res.ok) {
      const json = (await res.json()) as {
        songinfo?: {
          data?: {
            track_info?: {
              id?: number;
            };
          };
        };
      };

      const id = json.songinfo?.data?.track_info?.id;
      if (id) {
        return String(id);
      }
    }

    // Direct single-song ID lookup fallback
    const singleRes = await fetch(
      `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=${encodeURIComponent(trimmed)}&format=json`,
      {
        headers: { Referer: "https://y.qq.com" },
      },
    );

    if (singleRes.ok) {
      const singleJson = (await singleRes.json()) as {
        data?: Array<{ id?: number }>;
      };
      if (singleJson.data?.[0]?.id) {
        return String(singleJson.data[0].id);
      }
    }

    return null;
  } catch {
    return null;
  }
}

// QQ's own player API takes named sub-requests in one call and answers each on
// its own, so one bad ID doesn't spoil the rest. It refuses a call of more
// than 30 (code 500000 for all of them), checked 2026-12-17.
const LYRIC_BATCH_SIZE = 30;
// Per-song codes meaning QQ has nothing: 24001 no lyrics, 404 unknown song
const NO_LYRICS_CODES = new Set([24001, 404]);

const QQ_HEADERS = {
  Referer: "https://y.qq.com",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
};

interface PlayLyricInfo {
  lyric?: string;
  trans?: string;
  roma?: string;
  // When QQ last saved each kind; 0 when it has none
  qrc_t?: number;
  lrc_t?: number;
}

type PlayLyricBatchAnswer = {
  code?: number;
  [key: string]: { code?: number; data?: PlayLyricInfo } | number | undefined;
};

// The lyric and roma fields are QRC encrypted as hex; the translation comes
// as base64 text. Either may be sent in the other form, so both are read.
function decodeLyricField(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return "";
  if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0) {
    const decoded = decodeQrcHex(trimmed);
    return decoded ? extractLyricContent(decoded) : "";
  }
  try {
    const bytes = Uint8Array.from(atob(trimmed), (char) => char.charCodeAt(0));
    return extractLyricContent(new TextDecoder("utf-8").decode(bytes));
  } catch {
    return "";
  }
}

function toLyricsResponse(data: PlayLyricInfo): QQMusicLyricsResponse | null {
  const response: QQMusicLyricsResponse = {};

  const content = decodeLyricField(data.lyric);
  if (content) {
    // Word-synced QRC carries (start,duration) after each word; LRC doesn't.
    // Plain text can have brackets too ("(oh-oh)"), so the numbers are checked.
    // Some songs only have untimed text, which isn't synced lyrics at all.
    if (/\(\d+,\d+\)/.test(content)) {
      response.qrc = content;
    } else if (/\[\d{1,3}:\d{2}/.test(content)) {
      response.lrc = content;
    }
  }

  const roma = decodeLyricField(data.roma);
  if (roma) response.romaQrc = roma;

  const trans = decodeLyricField(data.trans).trim();
  if (trans) response.tlyric = trans;

  if (!response.qrc && !response.lrc && !response.romaQrc && !response.tlyric) {
    return null;
  }
  return response;
}

// Lyrics for many QQ songs, keyed by the ID as given (songmid or numeric ID).
// A song QQ has no lyrics for maps to null; a song whose call failed (network
// error, timeout, QQ refusing the call) is left out, so callers can tell
// "QQ has none" from "couldn't ask".
export async function fetchQQMusicLyricsBatch(
  qqMusicIds: string[],
  options?: { timeout?: number },
): Promise<Map<string, QQMusicLyricsResponse | null>> {
  const results = new Map<string, QQMusicLyricsResponse | null>();
  const ids = [...new Set(qqMusicIds.map((id) => id?.trim()).filter(Boolean))];

  for (let offset = 0; offset < ids.length; offset += LYRIC_BATCH_SIZE) {
    const chunk = ids.slice(offset, offset + LYRIC_BATCH_SIZE);
    const payload: Record<string, unknown> = {
      comm: { ct: 24, cv: 0 },
    };
    chunk.forEach((id, index) => {
      payload[`req_${index}`] = {
        module: "music.musichallSong.PlayLyricInfo",
        method: "GetPlayLyricInfo",
        param: {
          ...(/^\d+$/.test(id) ? { songID: Number(id) } : { songMID: id }),
          qrc: 1,
          trans: 1,
          roma: 1,
        },
      };
    });

    let json = null as PlayLyricBatchAnswer | null;
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      options?.timeout ?? 8000,
    );
    try {
      const res = await fetch("https://u.y.qq.com/cgi-bin/musicu.fcg", {
        method: "POST",
        headers: { ...QQ_HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (res.ok) json = (await res.json()) as typeof json;
    } catch {
      // Network error or timeout: the chunk's songs are left out below
    } finally {
      clearTimeout(timeoutId);
    }
    if (!json || json.code !== 0) continue;

    chunk.forEach((id, index) => {
      const entry = json[`req_${index}`];
      if (!entry || typeof entry !== "object") return;
      if (entry.code === 0) {
        const data = entry.data;
        // QQ says it has lyrics but sent none: treat it as a failed call
        const hollow =
          !data ||
          (!data.lyric?.trim() &&
            ((data.qrc_t ?? 0) > 0 || (data.lrc_t ?? 0) > 0));
        if (!hollow) results.set(id, toLyricsResponse(data));
      } else if (entry.code !== undefined && NO_LYRICS_CODES.has(entry.code)) {
        results.set(id, null);
      }
      // Any other code is left out: it may be QQ refusing, not QQ having none
    });
  }

  return results;
}

export async function fetchQQMusicLyrics(
  params: QQMusicLyricsQueryParams | string,
  options?: { timeout?: number },
): Promise<QQMusicLyricsResponse | null> {
  const rawId = (
    typeof params === "string" ? params : params.qqMusicId
  )?.trim();
  if (!rawId) return null;
  const results = await fetchQQMusicLyricsBatch([rawId], options);
  return results.get(rawId) ?? null;
}

export async function fetchQQMusicFullLrc(
  songmidOrId: string,
  options?: { timeout?: number },
): Promise<string | null> {
  const trimmed = songmidOrId?.trim();
  if (!trimmed) return null;

  try {
    const isNumeric = /^\d+$/.test(trimmed);
    const paramKey = isNumeric ? "musicid" : "songmid";
    const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?${paramKey}=${encodeURIComponent(trimmed)}&format=json&nobase64=1`;

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      options?.timeout ?? 8000,
    );

    const res = await fetch(url, {
      headers: {
        Referer: "https://y.qq.com",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
      },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!res.ok) return null;
    const json = (await res.json()) as { lyric?: string };
    if (json.lyric && json.lyric.trim()) {
      // Sent with HTML entities: "Don&apos;t"
      return decodeEntities(json.lyric.trim());
    }
    return null;
  } catch {
    return null;
  }
}
