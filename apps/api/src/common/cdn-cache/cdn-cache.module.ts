import { Global, Module } from "@nestjs/common";
import { CdnCacheService } from "./cdn-cache.service";

@Global()
@Module({
  providers: [CdnCacheService],
  exports: [CdnCacheService],
})
export class CdnCacheModule {}
