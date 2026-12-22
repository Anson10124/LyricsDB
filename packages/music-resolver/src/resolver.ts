import { AppleMusicAdapter } from "./adapters/apple-music.js";
import { DeezerAdapter } from "./adapters/deezer.js";
import { NeteaseAdapter } from "./adapters/netease.js";
import { QQMusicAdapter } from "./adapters/qq-music.js";
import { SpotifyAdapter } from "./adapters/spotify.js";
import { YouTubeAdapter } from "./adapters/youtube.js";
import { AppleMusicParser } from "./parsers/apple-music.js";
import { DeezerParser } from "./parsers/deezer.js";
import { NeteaseParser } from "./parsers/netease.js";
import { QQMusicParser } from "./parsers/qq-music.js";
import { SpotifyParser } from "./parsers/spotify.js";
import { YouTubeParser } from "./parsers/youtube.js";
import type {
  EnrichedMusixmatchMetadata,
  MusicAdapter,
  MusicParser,
  ResolveOptions,
  ResolverConfig,
  ResolveResult,
  ResolvedLink,
  TrackMetadata,
  TrackSource,
} from "./types.js";
import {
  isTrustedMusixmatchMatch,
  matchTrackWithMusixmatch,
} from "./utils/musixmatch-matcher.js";
import { fetchAppleArtworkMetadata } from "./utils/apple-animated-artwork.js";
import { HttpClient } from "./utils/http.js";
import { isShortLink, normalizePlatform } from "./utils/platforms.js";
import {
  globalProviderLimiter,
  ProviderRateLimitedError,
} from "./utils/provider-limiter.js";
import { backfillIsrc } from "./utils/isrc.js";
import {
  isConfidentTitle,
  rankMatches,
  type ScoredCandidateResult,
} from "./utils/string-similarity.js";
import {
  cleanSearchQuery,
  isSameVersion,
  normalizeSongTitle,
  normalizeArtistName,
  splitArtists,
} from "./utils/query.js";

export class MusicResolver {
  private parsers = new Map<string, MusicParser>();
  private adapters = new Map<string, MusicAdapter>();
  private musixmatchConfig?: ResolverConfig["musixmatch"];
  private appleMusicConfig?: ResolverConfig["appleMusic"];
  private deezerConfig?: ResolverConfig["deezer"];

  constructor(config?: ResolverConfig) {
    this.musixmatchConfig = config?.musixmatch;
    this.appleMusicConfig = config?.appleMusic;
    this.deezerConfig = config?.deezer;

    // Register built-in default parsers
    this.registerParser(
      new AppleMusicParser({
        lookupUrl: config?.appleMusic?.lookupUrl,
        country: config?.appleMusic?.country,
        apiUrl: config?.appleMusic?.apiUrl,
        getToken: config?.appleMusic?.getToken,
      }),
    );
    this.registerParser(new SpotifyParser());
    this.registerParser(new DeezerParser());
    this.registerParser(new NeteaseParser());
    this.registerParser(new QQMusicParser());
    this.registerParser(new YouTubeParser());

    // Register built-in default adapters
    this.registerAdapter(
      new AppleMusicAdapter({
        apiUrl: config?.appleMusic?.apiUrl,
        country: config?.appleMusic?.country,
        getToken: config?.appleMusic?.getToken,
      }),
    );
    this.registerAdapter(
      new SpotifyAdapter({
        apiUrl: config?.spotify?.apiUrl,
        baseUrl: config?.spotify?.baseUrl,
        getToken: config?.spotify?.getToken,
      }),
    );
    this.registerAdapter(
      new DeezerAdapter({
        apiUrl: config?.deezer?.apiUrl,
      }),
    );
    this.registerAdapter(
      new NeteaseAdapter({
        apiUrl: config?.netease?.apiUrl,
      }),
    );
    this.registerAdapter(
      new QQMusicAdapter({
        apiUrl: config?.qqMusic?.apiUrl,
      }),
    );
    this.registerAdapter(new YouTubeAdapter());
  }

  // Register a custom parser (e.g. for a custom streaming endpoint)
  registerParser(parser: MusicParser): this {
    this.parsers.set(parser.id, parser);
    return this;
  }

  // Register a custom adapter (e.g. for a custom streaming endpoint)
  registerAdapter(adapter: MusicAdapter): this {
    this.adapters.set(adapter.id, adapter);
    return this;
  }

  unregisterParser(id: string): boolean {
    return this.parsers.delete(id);
  }

  unregisterAdapter(id: string): boolean {
    return this.adapters.delete(id);
  }

  getAdapter(id: string): MusicAdapter | undefined {
    return this.adapters.get(id);
  }

  // The adapters to search: all, or those asked for by any name the platform goes by
  // ("apple" is the "appleMusic" adapter)
  private adapterIds(targetPlatforms?: string[]): string[] {
    const ids = Array.from(this.adapters.keys());
    if (!targetPlatforms) return ids;
    const wanted = targetPlatforms.map(normalizePlatform);
    return ids.filter((id) => wanted.includes(normalizePlatform(id)));
  }

  getParserForUrl(url: string): MusicParser | undefined {
    for (const parser of this.parsers.values()) {
      if (parser.match(url)) {
        return parser;
      }
    }
    return undefined;
  }

  // Normalizes title and splits artist strings if not already done
  private normalizeMetadata(metadata: TrackMetadata): TrackMetadata {
    if (!metadata.cleanTitle || !metadata.extraArtists) {
      const normalized = normalizeSongTitle(metadata.title);
      metadata.cleanTitle = metadata.cleanTitle || normalized.cleanTitle;
      metadata.extraArtists = metadata.extraArtists || normalized.extraArtists;
    }
    if (!metadata.artists && metadata.artist) {
      metadata.artists = splitArtists(metadata.artist);
    }
    return metadata;
  }

  // Replaces a music video's details with those of the song it is of, so that the
  // rest of the resolve is about the song. When the platform has no such song, the
  // video's details stay without its length, which says nothing about the song's.
  private async resolveVideoToSong(
    platformId: string,
    video: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<{ metadata: TrackMetadata; link: ResolvedLink | null }> {
    const match = await this.adapters
      .get(platformId)
      ?.findSong?.(video, options)
      // Other platforms can still identify the song
      .catch(() => null);
    if (!match) {
      return {
        metadata: { ...video, kind: undefined, durationMs: undefined },
        link: null,
      };
    }

    const { candidate, link } = match;
    return {
      metadata: this.normalizeMetadata({
        id: candidate.id ?? video.id,
        type: video.type,
        title: candidate.title,
        artist: candidate.artist ?? video.artist,
        artists: candidate.artists ?? video.artists,
        album: candidate.album,
        durationMs: candidate.durationMs,
        image: candidate.artworkUrl ?? video.image,
      }),
      link,
    };
  }

  // A credit given as one text ("Earth, Wind & Fire") is split at every comma and
  // "&", which also cuts band names apart. A platform that matched the song and lists
  // its artists one by one, in the same words, knows where one name really ends.
  private artistsFromLinks(
    metadata: TrackMetadata,
    links: Array<ResolvedLink | null | undefined>,
  ): string[] | undefined {
    const credit = normalizeArtistName(metadata.artist ?? "");
    if (!credit) return undefined;
    for (const link of links) {
      if (!link?.isVerified) continue;
      const names = link.platformArtists?.map((artist) => artist.name) ?? [];
      if (normalizeArtistName(names.join("")) === credit) return names;
    }
    return undefined;
  }

  // A song's length according to the platforms that matched it, for when the source
  // didn't have it. Their searches had no length to go by either, so only matches
  // that are sure of the title and version count.
  private lengthFromLinks(
    metadata: TrackMetadata,
    links: Record<string, ResolvedLink | null>,
  ): number | undefined {
    for (const platformId of this.adapters.keys()) {
      const link = links[platformId];
      if (
        link?.isVerified &&
        link.matched?.durationMs &&
        isSameVersion(link.matched, metadata) &&
        (link.matchReason === "isrc" || isConfidentTitle(link.breakdown))
      ) {
        return link.matched.durationMs;
      }
    }
    return undefined;
  }

  // Queries Musixmatch to cross-reference platform IDs and fill in missing fields (ISRC, Spotify, Apple)
  private async enrichMetadata(
    metadata: TrackMetadata,
    sourcePlatform: string,
    sourceId: string,
    options?: ResolveOptions,
  ): Promise<EnrichedMusixmatchMetadata | null> {
    if (!globalProviderLimiter.isAvailable("musixmatch")) {
      return null;
    }
    try {
      const params: Parameters<typeof matchTrackWithMusixmatch>[0] = {};

      const normSource = sourcePlatform.toLowerCase();
      if (normSource === "spotify") {
        params.spotifyId = sourceId;
      } else if (normSource === "applemusic" || normSource === "apple") {
        params.appleMusicId = sourceId;
      } else if (metadata.isrc) {
        params.isrc = metadata.isrc;
      } else {
        params.title = metadata.cleanTitle || metadata.title;
        params.artist = metadata.artist || metadata.artists?.[0];
        params.durationMs = metadata.durationMs;
      }

      const enriched = await matchTrackWithMusixmatch(params, {
        ...options,
        apiUrl: this.musixmatchConfig?.apiUrl,
        getToken: this.musixmatchConfig?.getToken,
      });

      if (enriched && !isTrustedMusixmatchMatch(enriched, metadata)) {
        return null;
      }

      if (enriched) {
        // Fill missing ISRC in metadata
        if (!metadata.isrc && enriched.isrc) {
          metadata.isrc = enriched.isrc;
        }
        // Fill missing Album in metadata
        if (!metadata.album && enriched.album) {
          metadata.album = enriched.album;
        }
      }

      return enriched;
    } catch {
      return null;
    }
  }

  // Executes primary search and falls back to cleanTitle + primary artist if unverified
  private async queryAdapterWithFallback(
    adapter: MusicAdapter,
    query: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
  ): Promise<ResolvedLink | null> {
    try {
      let result = await adapter.search(query, metadata, options);

      // If primary search yielded no verified match, try fallback with raw title + primary artist
      if (
        (!result || !result.isVerified) &&
        metadata.cleanTitle &&
        metadata.cleanTitle !== metadata.title
      ) {
        const fallbackQuery = cleanSearchQuery(
          metadata.artist
            ? `${metadata.cleanTitle} ${metadata.artist}`
            : metadata.cleanTitle,
        );
        if (fallbackQuery !== query) {
          const fallbackResult = await adapter.search(
            fallbackQuery,
            metadata,
            options,
          );
          if (
            fallbackResult &&
            (fallbackResult.score || 0) > (result?.score || 0)
          ) {
            result = fallbackResult;
          }
        }
      }

      return result;
    } catch {
      return null;
    }
  }

  // Resolves a streaming service link across all (or selected) registered platforms.
  async resolve(
    requestedUrl: string,
    targetPlatforms?: string[],
    options?: ResolveOptions,
  ): Promise<ResolveResult> {
    // A share link's code is not the song's ID: open it for the song's own link
    let url = requestedUrl;
    if (isShortLink(url)) {
      url = await HttpClient.resolveRedirect(url);
      if (isShortLink(url)) {
        throw new Error(
          "This short link couldn't be opened. Use the song's full link instead.",
        );
      }
    }

    const parser = this.getParserForUrl(url);
    if (!parser) {
      throw new Error(`No parser found for URL: ${url}`);
    }

    const parsedInfo = parser.parse(url);
    const sourceId = parsedInfo.id;
    const resolveOpts: ResolveOptions = {
      ...options,
      preferredCountry:
        options?.preferredCountry ||
        (parsedInfo as { storefront?: string }).storefront,
    };

    options?.onProgress?.({
      stage: "resolving",
      step: "extracting_metadata",
      platform: parser.id,
      id: sourceId,
    });

    const metadataStartedAt = Date.now();
    const rawMetadata = await parser.fetchMetadata(sourceId, url, resolveOpts);
    const splitCredit = !rawMetadata.artists;
    let metadata = this.normalizeMetadata(rawMetadata);
    // The source's artists belong with its link, like every other platform's
    const { platformArtists } = metadata;
    delete metadata.platformArtists;

    // For the source platform itself, set the direct link as verified
    let sourceLink: ResolvedLink | null = {
      platform: parser.id,
      url,
      id: sourceId,
      isVerified: true,
      score: 1,
      matchReason: "direct",
      ...(platformArtists ? { platformArtists } : {}),
    };

    // A music video is not the recording, so it is never the platform's link: that
    // is the song it is of, if there is one
    let source: TrackSource | undefined;
    const videoDurationMs = metadata.durationMs;
    if (metadata.kind === "omv") {
      source = {
        platform: parser.id,
        id: sourceId,
        kind: "omv",
        timingReliable: false,
      };
      const song = await this.resolveVideoToSong(
        parser.id,
        metadata,
        resolveOpts,
      );
      metadata = song.metadata;
      sourceLink = song.link;
    }

    options?.onProgress?.({
      stage: "resolving",
      step: "parsed_metadata",
      data: {
        title: metadata.title,
        artist: metadata.artist,
        artists: metadata.artists,
        album: metadata.album,
        isrc: metadata.isrc,
        durationMs: metadata.durationMs,
        artworkUrl: metadata.image,
        // How long the source platform took to answer (and the video's song, if any)
        elapsedMs: Date.now() - metadataStartedAt,
      },
    });

    // Cross-platform metadata enrichment via Musixmatch (fills ISRC and Album if missing)
    const enrichAvailable = globalProviderLimiter.isAvailable("musixmatch");
    const enrichStartedAt = Date.now();
    if (enrichAvailable) {
      options?.onProgress?.({
        stage: "resolving",
        step: "enriching_metadata",
        platform: "musixmatch",
      });
    }
    const enriched = await this.enrichMetadata(
      metadata,
      parser.id,
      sourceId,
      resolveOpts,
    );
    if (enrichAvailable) {
      options?.onProgress?.({
        stage: "resolving",
        step: "enriched_metadata",
        platform: "musixmatch",
        data: {
          elapsedMs: Date.now() - enrichStartedAt,
          outcome: enriched ? "matched" : "miss",
        },
      });
    }
    if (enriched?.isrc && !rawMetadata.isrc) {
      options?.onProgress?.({
        stage: "resolving",
        step: "enriched_isrc",
        data: {
          isrc: enriched.isrc,
        },
      });
    }

    const query = parser.buildSearchQuery(metadata);
    const platformKeys = this.adapterIds(targetPlatforms);
    const links: Record<string, ResolvedLink | null> = {};

    links[parser.id] = sourceLink;
    if (sourceLink) {
      options?.onProgress?.({
        stage: "platform_matched",
        platform: parser.id,
        id: sourceLink.id,
        score: sourceLink.score,
      });
    }

    // Query all other requested adapters concurrently
    const adapterPromises = platformKeys
      .filter(
        (platformId) =>
          platformId !== parser.id && this.adapters.has(platformId),
      )
      .map(async (platformId) => {
        if (!globalProviderLimiter.isAvailable(platformId)) {
          options?.onProgress?.({
            stage: "resolving",
            step: "adapter_rate_limited",
            platform: platformId,
          });
          links[platformId] = null;
          return;
        }

        const adapter = this.adapters.get(platformId)!;
        options?.onProgress?.({
          stage: "resolving",
          step: "searching_adapter",
          platform: platformId,
        });

        const searchStartedAt = Date.now();
        let res: ResolvedLink | null;
        try {
          res = await this.queryAdapterWithFallback(
            adapter,
            query,
            metadata,
            resolveOpts,
          );
        } catch (error) {
          options?.onProgress?.({
            stage: "resolving",
            step: "adapter_done",
            platform: platformId,
            data: { elapsedMs: Date.now() - searchStartedAt, outcome: "error" },
          });
          throw error;
        }
        links[platformId] = res;

        const matched = Boolean(res?.isVerified || (res?.score || 0) >= 0.8);
        // Every search reports how long it took and how it went, matched or not
        options?.onProgress?.({
          stage: "resolving",
          step: "adapter_done",
          platform: platformId,
          id: res?.id,
          score: res?.score,
          data: {
            elapsedMs: Date.now() - searchStartedAt,
            outcome: matched ? "matched" : res ? "weak" : "miss",
          },
        });

        if (matched) {
          options?.onProgress?.({
            stage: "platform_matched",
            platform: platformId,
            id: res?.id,
            score: res?.score,
          });
        }
      });

    await Promise.all(adapterPromises);

    if (splitCredit) {
      metadata.artists =
        this.artistsFromLinks(
          metadata,
          platformKeys.filter((id) => id !== parser.id).map((id) => links[id]),
        ) ?? metadata.artists;
    }

    // Fill in the Spotify link from Musixmatch's mapping if the search found no
    // verified match. Only for ID lookups: a title search may be another track.
    // It is labelled a fuzzy match and carries the Musixmatch entry it came from,
    // so callers still check it is the same recording.
    if (
      enriched?.spotifyId &&
      enriched.matchedBy !== "title" &&
      (!links["spotify"] || !links["spotify"].isVerified) &&
      this.adapters.has("spotify") &&
      parser.id !== "spotify"
    ) {
      links["spotify"] = {
        platform: "spotify",
        url: `https://open.spotify.com/track/${enriched.spotifyId}`,
        id: enriched.spotifyId,
        isVerified: true,
        score: 0.95,
        matchReason: "fuzzy",
        matched: {
          title: enriched.title || metadata.title,
          album: enriched.album,
          durationMs: enriched.durationMs,
        },
      };
      options?.onProgress?.({
        stage: "platform_matched",
        platform: "spotify",
        id: enriched.spotifyId,
        score: 0.95,
        data: { via: "musixmatch" },
      });
    }

    await backfillIsrc(
      metadata,
      links,
      {
        deezer: this.deezerConfig,
        appleMusic: this.appleMusicConfig,
      },
      resolveOpts,
    );

    // The video's own length is better than none, but only as a last resort
    if (source && !metadata.durationMs) {
      metadata.durationMs =
        this.lengthFromLinks(metadata, links) ?? videoDurationMs;
    }

    // If metadata.album is still missing, backfill from verified adapter candidates
    if (!metadata.album) {
      for (const link of Object.values(links)) {
        const rawAlbum = (link?.raw as { album?: string })?.album;
        if (
          link?.isVerified &&
          rawAlbum &&
          typeof rawAlbum === "string" &&
          rawAlbum.trim()
        ) {
          metadata.album = rawAlbum.trim();
          break;
        }
      }
    }

    // Ensure metadata.artwork exists if metadata.image exists
    if (!metadata.artwork && metadata.image) {
      metadata.artwork = { url: metadata.image };
    }

    // Backfill rich artwork & animated video from Apple Music if available
    if (this.appleMusicConfig?.getToken) {
      const appleKey = links["appleMusic"] ? "appleMusic" : "applemusic";
      const appleLink = links[appleKey];
      const appleId =
        appleLink?.isVerified || (appleLink?.score || 0) >= 0.8
          ? appleLink?.id
          : undefined;

      const needsArtworkBackfill =
        !metadata.artwork?.templateUrl ||
        (!metadata.artwork?.squareVideoUrl && !metadata.artwork?.tallVideoUrl);

      if (appleId && /^\d+$/.test(appleId) && needsArtworkBackfill) {
        try {
          const appleArtwork = await fetchAppleArtworkMetadata(
            appleId,
            metadata.type === "album"
              ? "album"
              : metadata.type === "artist"
                ? "artist"
                : "song",
            {
              country:
                resolveOpts.preferredCountry || this.appleMusicConfig.country,
              apiUrl: this.appleMusicConfig.apiUrl,
              getToken: this.appleMusicConfig.getToken,
              timeout: resolveOpts.timeout,
            },
          );
          if (appleArtwork) {
            metadata.artwork = {
              ...metadata.artwork,
              ...appleArtwork,
            };
            if (appleArtwork.url && !metadata.image) {
              metadata.image = appleArtwork.url;
            }
          }
        } catch {
          // Ignore errors
        }
      }
    }

    return {
      sourceUrl: requestedUrl,
      sourcePlatform: parser.id,
      sourceId,
      ...(source ? { source } : {}),
      metadata,
      query,
      links,
    };
  }

  /**
   * Searches one platform for a track and returns its catalog entries scored
   * against it, best first, for a person to choose from. Runs the title + artist
   * query, then the cleaned-title fallback when that found no confident match.
   * Throws when the platform is cooling down or its search fails, so "no results"
   * and "the platform failed" stay distinguishable. `platformId` is an adapter id
   * (spotify, appleMusic, deezer, netease, qqMusic).
   */
  async searchPlatform(
    platformId: string,
    metadata: TrackMetadata,
    options?: ResolveOptions,
    limit = 10,
  ): Promise<ScoredCandidateResult[]> {
    const adapter = this.adapters.get(platformId);
    if (!adapter?.searchCandidates) {
      throw new Error(`Platform "${platformId}" can't be searched.`);
    }
    const limiter = globalProviderLimiter.getLimiter(platformId);
    if (!limiter.isAvailable()) {
      throw new ProviderRateLimitedError(
        platformId,
        limiter.getMetrics().remainingCooldownSeconds ?? 60,
      );
    }

    const target = this.normalizeMetadata({ ...metadata });
    const artist = target.artist || target.artists?.[0];
    const withArtist = (title: string) =>
      cleanSearchQuery(artist ? `${title} ${artist}` : title);

    const query = withArtist(target.title);
    const candidates = await adapter.searchCandidates(query, target, options);

    const confident = rankMatches(candidates, target, 1)[0]?.isVerified;
    const fallback = target.cleanTitle ? withArtist(target.cleanTitle) : query;
    if (!confident && fallback !== query) {
      try {
        candidates.push(
          ...(await adapter.searchCandidates(fallback, target, options)),
        );
      } catch {
        // The first query's results still stand
      }
    }

    return rankMatches(candidates, target, limit);
  }

  // Search across all platforms with a raw query and metadata object
  async searchAcross(
    query: string,
    metadata: TrackMetadata,
    targetPlatforms?: string[],
    options?: ResolveOptions,
  ): Promise<Record<string, ResolvedLink | null>> {
    const normalizedMeta = this.normalizeMetadata(metadata);

    // Enrich metadata if ISRC missing
    await this.enrichMetadata(normalizedMeta, "", "", options);

    const platformKeys = this.adapterIds(targetPlatforms);
    const links: Record<string, ResolvedLink | null> = {};

    const adapterPromises = platformKeys
      .filter((platformId) => this.adapters.has(platformId))
      .map(async (platformId) => {
        if (!globalProviderLimiter.isAvailable(platformId)) {
          links[platformId] = null;
          return;
        }
        const adapter = this.adapters.get(platformId)!;
        links[platformId] = await this.queryAdapterWithFallback(
          adapter,
          query,
          normalizedMeta,
          options,
        );
      });

    await Promise.all(adapterPromises);
    await backfillIsrc(
      normalizedMeta,
      links,
      {
        deezer: this.deezerConfig,
        appleMusic: this.appleMusicConfig,
      },
      options,
    );
    return links;
  }
}
