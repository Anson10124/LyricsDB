import { defineContentScript } from "#imports";
import { SITE_MATCHES } from "@/lib/sites";
import { runController } from "@/lib/controller";
import { createSpotifyAdapter } from "@/lib/adapters/spotify";

export default defineContentScript({
  matches: SITE_MATCHES.spotify,
  runAt: "document_idle",
  main(ctx) {
    void runController(createSpotifyAdapter(), ctx);
  },
});
