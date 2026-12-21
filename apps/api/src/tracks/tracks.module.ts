import { Module } from "@nestjs/common";
import { ResolverModule } from "../resolver/resolver.module";
import { ActivityModule } from "../activity/activity.module";
import { TurnstileModule } from "../turnstile/turnstile.module";
import { LyricsController } from "./lyrics.controller";
import { TracksController } from "./tracks.controller";
import { TracksService } from "./tracks.service";
import { PreviewService } from "./preview.service";
import { PlatformIdService } from "./platform-id.service";
import { TrackLyricsService } from "./track-lyrics.service";
import { TrackSyncService } from "./track-sync.service";
import { TrackLookupService } from "./track-lookup.service";
import { LyricsQueryService } from "./lyrics-query.service";
import { TrackEditService } from "./track-edit.service";
import { PlatformSearchService } from "./platform-search.service";
import { LyricsCandidatesService } from "./lyrics-candidates.service";
import { CanvasService } from "./canvas.service";
import { LyricLayersService } from "./lyric-layers.service";
import { ArtistLinksService } from "./artist-links.service";

@Module({
  imports: [ResolverModule, ActivityModule, TurnstileModule],
  controllers: [LyricsController, TracksController],
  providers: [
    TracksService,
    TrackEditService,
    PlatformSearchService,
    LyricsCandidatesService,
    PreviewService,
    PlatformIdService,
    TrackLyricsService,
    TrackSyncService,
    TrackLookupService,
    LyricsQueryService,
    CanvasService,
    LyricLayersService,
    ArtistLinksService,
  ],
  exports: [TracksService],
})
export class TracksModule {}
