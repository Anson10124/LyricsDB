import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";
import { SITE_MATCHES } from "./lib/sites";

// https://wxt.dev/api/config.html
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: "LyricsDB Lyrics",
    description:
      "Word-synced lyrics from LyricsDB in place of the built-in lyrics on Apple Music, Spotify and YouTube Music.",
    permissions: ["storage"],
    // The relay page is framed by the music sites, so it must be reachable from them
    web_accessible_resources: [
      {
        resources: ["host.html"],
        matches: Object.values(SITE_MATCHES).flat(),
      },
    ],
  },
  dev: {
    server: { port: 3100 },
  },
});
