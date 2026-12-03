import { defineContentScript } from "#imports";
import { SITE_MATCHES } from "@/lib/sites";
import { runController } from "@/lib/controller";
import { createAppleMusicAdapter } from "@/lib/adapters/apple-music";

export default defineContentScript({
  matches: SITE_MATCHES.appleMusic,
  runAt: "document_idle",
  main(ctx) {
    void runController(createAppleMusicAdapter(), ctx);
  },
});
