import type { SanitizedTrack, SearchablePlatform, TrackRecord } from "@repo/types";
import type { TrackIdField } from "@/lib/api-client";

export interface IdFieldConfig {
  field: TrackIdField;
  label: string;
  placeholder: string;
  // The song's page on that platform, so a match can be checked in one click
  href?: (id: string) => string;
  // When set, an empty ID can be searched for on this platform
  platform?: SearchablePlatform;
}

export const ID_FIELDS: IdFieldConfig[] = [
  {
    field: "spotifyId",
    label: "Spotify",
    placeholder: "4cOdK2wGLETKBW3PvgPWqT",
    href: (id) => `https://open.spotify.com/track/${encodeURIComponent(id)}`,
    platform: "spotify",
  },
  {
    field: "appleMusicId",
    label: "Apple Music",
    placeholder: "1559523359",
    href: (id) => `https://music.apple.com/song/${encodeURIComponent(id)}`,
    platform: "apple",
  },
  {
    field: "deezerId",
    label: "Deezer",
    placeholder: "3135556",
    href: (id) => `https://www.deezer.com/track/${encodeURIComponent(id)}`,
    platform: "deezer",
  },
  {
    field: "neteaseId",
    label: "NetEase",
    placeholder: "5257138",
    href: (id) => `https://music.163.com/#/song?id=${encodeURIComponent(id)}`,
    platform: "netease",
  },
  {
    field: "qqMusicId",
    label: "QQ Music",
    placeholder: "0039MnYb0qxYhV",
    href: (id) => `https://y.qq.com/n/ryqq/songDetail/${encodeURIComponent(id)}`,
    platform: "qq",
  },
  {
    field: "youtubeId",
    label: "YouTube",
    placeholder: "lYBUbBu4W08",
    href: (id) =>
      `https://music.youtube.com/watch?v=${encodeURIComponent(id)}`,
    platform: "youtube",
  },
  { field: "isrc", label: "ISRC", placeholder: "GBARL9300135" },
];

export function initialIds(track: SanitizedTrack<TrackRecord>) {
  return Object.fromEntries(
    ID_FIELDS.map(({ field }) => [field, track[field] ?? ""]),
  ) as Record<TrackIdField, string>;
}
