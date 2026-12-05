import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module";
import { ActivityModule } from "../activity/activity.module";
import { RequestStatsMiddleware } from "./request-stats.middleware";
import { RequestStatsService } from "./request-stats.service";
import { StatsController } from "./stats.controller";
import { StatsService } from "./stats.service";

@Module({
  // ActivityModule's own ActivityService, so stats hear about added tracks
  imports: [DatabaseModule, ActivityModule],
  controllers: [StatsController],
  providers: [StatsService, RequestStatsService],
})
export class StatsModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Every route in the app, not only this module's
    consumer.apply(RequestStatsMiddleware).forRoutes("{*path}");
  }
}
