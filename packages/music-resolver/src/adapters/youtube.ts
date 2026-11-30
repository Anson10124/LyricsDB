import type {
  MatchCandidate,
  MusicAdapter,
  ResolveOptions,
  ResolvedLink,
  SongMatch,
  TrackMetadata,
} from "../types.js";
import {
  cleanSearchQuery,
  isSameRecording,
  isSameVersion,
} from "../utils/query.js";
import {
  findBestMatch,
  isConfidentTitle,
  rankMatches,
  toResolvedLink,
} from "../utils/string-similarity.js";
import { searchYouTubeSongs } from "../utils/youtube-client.js";

export class YouTubeAdapter implements MusicAdapter {
  readonly id = "youtube";
  readonly name = "YouTube Music";

  // ISRC searches by the track they are for: the resolver may search twice for one
  private isrcSearches = new WeakMap<TrackMetadata, Promise<MatchCandidate[]>>();

  async search(
    query: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<ResolvedLink | null> {
    try {
      const candidates = await this.searchCandidates(query, metadata, options);
      const found = rankMatches(candidates, metadata).some(
        (match) =>
          match.isVerified && isSameRecording(match.candidate, metadata),
      );
      if (!found) {
        candidates.push(...(await this.searchByIsrc(metadata, options)));
      }

      // YouTube never says what ISRC a song has, so a match is always by title;
      // one of another version or length is no use when the right one is here
      const same = candidates.filter((c) => isSameRecording(c, metadata));
      return findBestMatch(
        same.length > 0 ? same : candidates,
        metadata,
        this.id,
      ).bestMatch;
    } catch {
      return null;
    }
  }

  async searchCandidates(
    query: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]> {
    if (metadata.type !== "song") return [];
    return searchYouTubeSongs(query, options);
  }

  /**
   * The song an official music video is of. Lengths are not compared, since
   * videos add intros and skits: the title, artist and version must agree instead,
   * and the length only chooses between songs that fit equally well.
   */
  async findSong(
    video: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<SongMatch | null> {
    const target = { ...video, durationMs: undefined };
    const artist = video.artists?.[0] ?? video.artist;
    const title = video.cleanTitle || video.title;
    const candidates = await this.searchCandidates(
      cleanSearchQuery(artist ? `${title} ${artist}` : title),
      target,
      options,
    );

    const lengthGap = (c: MatchCandidate) =>
      Math.abs((c.durationMs ?? 0) - (video.durationMs ?? 0));
    const best = rankMatches(candidates, target)
      .filter(
        (match) =>
          match.isVerified &&
          isConfidentTitle(match.breakdown) &&
          isSameVersion(match.candidate, video),
      )
      .sort(
        (a, b) =>
          b.score - a.score || lengthGap(a.candidate) - lengthGap(b.candidate),
      )[0];
    return best
      ? { candidate: best.candidate, link: toResolvedLink(best, this.id) }
      : null;
  }

  // Finds songs listed under a different title. Extra results, so a failure is none.
  private searchByIsrc(
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<MatchCandidate[]> {
    const isrc = metadata.isrc?.trim();
    if (!isrc) return Promise.resolve([]);
    let search = this.isrcSearches.get(metadata);
    if (!search) {
      search = this.searchCandidates(isrc, metadata, options).catch(() => []);
      this.isrcSearches.set(metadata, search);
    }
    return search;
  }
}
