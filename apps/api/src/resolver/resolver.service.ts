import {
  Injectable,
  BadRequestException,
  Inject,
  Optional,
} from "@nestjs/common";
import {
  getYouTubeVideo,
  MusicResolver,
  type ResolveResult,
  type YouTubeVideo,
} from "@repo/music-resolver";
import {
  getAppleMusicToken,
  getMusixmatchToken,
  getSpotifyToken,
  refreshAppleMusicToken,
  refreshMusixmatchToken,
  refreshSpotifyToken,
  type DatabaseClient,
} from "@repo/database";
import { DATABASE_CONNECTION } from "../database/database.constants";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";

@Injectable()
export class ResolverService {
  private resolver: MusicResolver;

  constructor(
    @Optional()
    @Inject(DATABASE_CONNECTION)
    private readonly db?: DatabaseClient,
    @Optional()
    private readonly ipRateLimiter?: IpRateLimiterService,
  ) {
    this.resolver = new MusicResolver({
      spotify: {
        getToken: async (options, forceRefresh) => {
          if (forceRefresh) {
            return refreshSpotifyToken(this.db, { timeout: options?.timeout });
          }
          return getSpotifyToken(this.db, { timeout: options?.timeout });
        },
      },
      musixmatch: {
        getToken: async (options, forceRefresh) => {
          if (forceRefresh) {
            return refreshMusixmatchToken(this.db, {
              timeout: options?.timeout,
            });
          }
          return getMusixmatchToken(this.db, { timeout: options?.timeout });
        },
      },
      appleMusic: {
        getToken: async (options, forceRefresh) => {
          if (forceRefresh) {
            return refreshAppleMusicToken(this.db, {
              timeout: options?.timeout,
            });
          }
          return getAppleMusicToken(this.db, { timeout: options?.timeout });
        },
      },
    });
  }

  async resolveUrl(
    url: string,
    targetPlatforms?: string[],
    options?: Parameters<MusicResolver["resolve"]>[2],
    clientIp?: string,
  ): Promise<ResolveResult> {
    if (!url || typeof url !== "string") {
      throw new BadRequestException('Query parameter "url" is required.');
    }

    // Direct resolver endpoint is always live uncached resolution (6 RPM per IP).
    // Internal callers that already charged the client (e.g. TracksService) omit clientIp.
    if (clientIp) {
      this.ipRateLimiter?.consume(clientIp, "uncached");
    }

    try {
      const result = await this.resolver.resolve(
        url.trim(),
        targetPlatforms,
        options,
      );
      return result;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Failed to resolve streaming link";
      throw new BadRequestException(message);
    }
  }

  // Ranked catalog entries from one platform. Callers apply their own rate limit;
  // upstream failures throw (see MusicResolver.searchPlatform).
  searchPlatform(
    ...args: Parameters<MusicResolver["searchPlatform"]>
  ): ReturnType<MusicResolver["searchPlatform"]> {
    return this.resolver.searchPlatform(...args);
  }

  // What a YouTube ID is, or null when there is no such video. Throws when YouTube
  // can't be asked.
  getYouTubeVideo(id: string): Promise<YouTubeVideo | null> {
    return getYouTubeVideo(id, { timeout: 8000 });
  }

  async resolveSample(clientIp?: string): Promise<ResolveResult> {
    // Sample track: "Never Gonna Give You Up"
    const sampleUrl = "https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT";
    return this.resolveUrl(sampleUrl, undefined, undefined, clientIp);
  }
}
