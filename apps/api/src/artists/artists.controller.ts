import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import { parseArtistUrl } from "@repo/music-resolver";
import { CDN_POLICIES, CdnCache } from "../common/cdn-cache/cdn-cache.service";
import { ClientIp } from "../common/decorators/client-ip.decorator";
import { ErrorResponseDto } from "../common/dto/error-response.dto";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { TracksService } from "../tracks/tracks.service";
import { ArtistsService } from "./artists.service";
import { ArtistQueryDto, ArtistTracksQueryDto } from "./dto/artist-query.dto";
import { ArtistDto, ArtistTracksDto } from "./dto/artist-response.dto";

const ARTIST_ID_PARAM = {
  name: "id",
  description: "Artist internal database UUID v4",
  example: "5b1f6d0e-3c55-4a52-9d0f-0b9f6f3f3c11",
};

@ApiTags("Artists")
@Controller(["api/artists", "artists"])
export class ArtistsController {
  constructor(
    private readonly artistsService: ArtistsService,
    private readonly tracksService: TracksService,
    private readonly ipRateLimiter: IpRateLimiterService,
  ) {}

  @ApiOperation({
    summary: "Find an artist by platform ID or link",
    description:
      "Looks up a stored artist by their ID or page on Spotify, Apple Music, Deezer, NetEase or QQ Music, with their pages on the others (60 RPM/IP). Artists are added along with their songs.",
  })
  @ApiOkResponse({ type: ArtistDto, description: "The artist" })
  @ApiBadRequestResponse({
    type: ErrorResponseDto,
    description: "Missing url or platform + id, or not an artist link",
  })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "No stored artist has this ID",
  })
  @CdnCache(CDN_POLICIES.search)
  @Get()
  async findArtist(
    @Query() query: ArtistQueryDto,
    @ClientIp() clientIp: string,
  ): Promise<ArtistDto> {
    let ref =
      query.platform && query.id
        ? { platform: query.platform, id: query.id }
        : null;
    if (!ref && query.url) {
      ref = parseArtistUrl(query.url);
      if (!ref) {
        throw new BadRequestException(
          "This isn't a link to an artist on Spotify, Apple Music, Deezer, NetEase or QQ Music.",
        );
      }
    }
    if (!ref) {
      throw new BadRequestException(
        'Please provide either "url" or both "platform" and "id".',
      );
    }
    this.ipRateLimiter.consume(clientIp, "cached");
    return this.artistsService.findByPlatformId(ref.platform, ref.id);
  }

  @ApiOperation({
    summary: "Get an artist by internal database ID",
    description:
      "A stored artist with their pages on every platform (60 RPM/IP).",
  })
  @ApiParam(ARTIST_ID_PARAM)
  @ApiOkResponse({ type: ArtistDto, description: "The artist" })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Artist ID not found in database",
  })
  @CdnCache(CDN_POLICIES.search)
  @Get(":id")
  getById(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @ClientIp() clientIp: string,
  ): Promise<ArtistDto> {
    this.ipRateLimiter.consume(clientIp, "cached");
    return this.artistsService.findById(id);
  }

  @ApiOperation({
    summary: "List an artist's tracks",
    description:
      "The stored tracks an artist is credited on, featured or not, the most popular first (60 RPM/IP).",
  })
  @ApiParam(ARTIST_ID_PARAM)
  @ApiOkResponse({ type: ArtistTracksDto, description: "One page of tracks" })
  @ApiNotFoundResponse({
    type: ErrorResponseDto,
    description: "Artist ID not found in database",
  })
  @CdnCache(CDN_POLICIES.search)
  @Get(":id/tracks")
  async listTracks(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Query() query: ArtistTracksQueryDto,
    @ClientIp() clientIp: string,
  ) {
    this.ipRateLimiter.consume(clientIp, "cached");
    const { total, rows } = await this.artistsService.findTracks(
      id,
      query.limit ?? 20,
      query.offset ?? 0,
    );
    return {
      total,
      tracks: rows.map((track) => this.tracksService.presentTrack(track)),
    };
  }
}
