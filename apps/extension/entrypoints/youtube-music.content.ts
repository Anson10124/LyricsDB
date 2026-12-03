import { defineContentScript } from "#imports";
import { SITE_MATCHES } from "@/lib/sites";
import { runController } from "@/lib/controller";
import { createYouTubeMusicAdapter } from "@/lib/adapters/youtube-music";

export default defineContentScript({
  matches: SITE_MATCHES.youtubeMusic,
  runAt: "document_idle",
  main(ctx) {
    void runController(createYouTubeMusicAdapter(), ctx);
  },
});
