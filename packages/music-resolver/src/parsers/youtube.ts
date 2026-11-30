import type { MetadataType, ResolveOptions, TrackMetadata } from "../types.js";
import { extractYouTubeId, isYouTubeUrl } from "../utils/platforms.js";
import { normalizeSongTitle } from "../utils/query.js";
import { getYouTubeVideo } from "../utils/youtube-client.js";
import { BaseMusicParser } from "./base.js";

export class YouTubeParser extends BaseMusicParser {
  readonly id = "youtube";
  readonly name = "YouTube Music";

  match(url: string): boolean {
    return isYouTubeUrl(url);
  }

  parse(url: string): { id: string; type?: MetadataType } {
    return { id: extractYouTubeId(url) ?? "", type: "song" };
  }

  // Unlike other parsers this never falls back to a placeholder: most of YouTube
  // isn't music, so an unrecognised video must not become a track.
  async fetchMetadata(
    id: string,
    _url: string,
    options?: ResolveOptions,
  ): Promise<TrackMetadata> {
    if (!id) {
      throw new Error("This YouTube link doesn't point to a video.");
    }

    const video = await getYouTubeVideo(id, options);
    if (!video) {
      throw new Error("This YouTube video doesn't exist or isn't available.");
    }
    if (video.kind === "ugc") {
      throw new Error(
        "This YouTube video isn't an official song or music video. Use a link to the song on YouTube Music, or its official music video.",
      );
    }

    const normalized = normalizeSongTitle(video.title);
    return {
      id,
      title: video.title,
      cleanTitle: normalized.cleanTitle,
      artist: video.artists.join(", ") || undefined,
      artists: video.artists.length > 0 ? video.artists : undefined,
      extraArtists: normalized.extraArtists,
      album: video.album,
      type: "song",
      image: video.image,
      durationMs: video.durationMs,
      ...(video.kind === "omv" ? { kind: "omv" as const } : {}),
    };
  }
}
