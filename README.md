<h1 align="center">LyricsDB</h1>

<p align="center">
  <strong>Word-by-word synced lyrics for almost any song, with a beautiful player, a free API and 11 export formats.</strong>
</p>

<p align="center">
  <a href="https://lyricsdb.kollod.dev">Website</a> •
  <a href="#free-public-api">Free API</a> •
  <a href="https://lyricsdb.kollod.dev/docs">Docs</a> •
  <a href="#plugins">Plugins</a> •
  <a href="#self-hosting">Self-hosting</a> •
  <a href="#development">Development</a>
</p>

<p align="center">
  <img src=".github/assets/demo.webp" alt="LyricsDB playing Jingle Bells by Gwen Stefani word by word, then switching to the fullscreen player" width="800">
</p>

## What it does

Give LyricsDB a song name, or paste a link from **Spotify**, **Apple Music**, **Deezer**, **YouTube Music**, **NetEase** or **QQ Music**. It finds the song on every platform, asks several lyrics sources at once and keeps the best result: word timing beats line timing, which beats plain text. The result is saved, so the next lookup is instant.

- **Word- and syllable-level timing**, including background vocals and duet parts
- **Translations and romanization** that you can toggle in the player
- **11 export formats**: TTML, LRC, LRCA2, YRC, QRC, ESLRC, ASS, LYL, LYS, LQE and JSON
- **Artwork tab** with cover art at any size, the colour palette, motion artwork and the Spotify Canvas
- **Listen page** that recognises a song playing near you and follows its lyrics
- **Community editor** for fixing timing, text, duets and wrong matches; every previous version is kept
- **Browser extension** for Spotify, Apple Music and YouTube Music, plus an embeddable player
- **Navidrome plugin** that serves stored TTML lyrics to Subsonic clients
- **Cheap to host**: PostgreSQL plus optional S3-compatible storage, which fits on free tiers

Lyrics come from AMLL TTML DB, QQ Music, Deezer, NetEase Cloud Music, Musixmatch and LRCLIB, plus Apple Music and Lyricify if you set them up. Genius is asked only when every other source has nothing, and only as plain text.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src=".github/assets/search.webp" alt="Home page with a search for Dreamland by Glass Animals and a list of matching versions"></td>
    <td width="50%"><img src=".github/assets/fullscreen.webp" alt="Fullscreen player with the album cover, playback controls, the current line highlighted and a background vocal under it"></td>
  </tr>
  <tr>
    <td align="center"><b>Search</b> by name, or paste a link</td>
    <td align="center"><b>Fullscreen player</b> with background vocals</td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/assets/export.webp" alt="Get lyrics sheet showing the QRC export with per-word timings, plus Copy and Download buttons"></td>
    <td width="50%"><img src=".github/assets/artwork.webp" alt="Artwork tab for Dreamland by Glass Animals with motion artwork, the Spotify Canvas, cover sizes and the colour palette"></td>
  </tr>
  <tr>
    <td align="center"><b>Get lyrics</b> in any format, or copy the API call</td>
    <td align="center"><b>Artwork</b>: motion covers, sizes and palette</td>
  </tr>
  <tr>
    <td width="50%"><img src=".github/assets/editor.webp" alt="Lyrics editor listing each line with its start time, duet and background-vocal toggles"></td>
    <td width="50%"><img src=".github/assets/stats.webp" alt="Library stats page with the number of cached tracks, a sync-type chart and a breakdown by lyrics provider"></td>
  </tr>
  <tr>
    <td align="center"><b>Editor</b>: fix timing, text, duets and matches</td>
    <td align="center"><b>Stats</b>: what's in the library right now</td>
  </tr>
</table>

## Free public API

You don't need to host anything. The public instance at **[lyricsdb.kollod.dev](https://lyricsdb.kollod.dev)** is free and needs no API key or sign-up. Its library already holds almost 90,000 songs, so most lookups come back instantly.

```bash
curl "https://lyricsdb.kollod.dev/api/lyrics?url=https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT&format=lrc"
```

By default, lyrics include the translation and pronunciation stored with them. To get only the original lyrics, add `translation=none&pronunciation=none`.

| Request                                             | What it returns                                                       |
| :-------------------------------------------------- | :-------------------------------------------------------------------- |
| `GET /api/lyrics?url=…` or `?platform=spotify&id=…` | Lyrics for a link or a platform ID                                    |
| `GET /api/lyrics/fuzzy?title=…&artist=…`            | Lyrics by title and artist, when you don't have an ID                 |
| `GET /api/tracks?url=…`                             | Track details and the song's ID on every platform                     |
| `GET /api/lyrics/stream?url=…`                      | Live progress (Server-Sent Events) while new lyrics are being fetched |

Choose the output with `format=` (see the [format guide](https://lyricsdb.kollod.dev/docs/formats)). Rate limits are per IP address: **60 requests a minute** for songs already in the library, **6 a minute** for new songs, and a burst limit of 15 a second per endpoint. If you go over, you get an HTTP `429` with a `Retry-After` header.

More: [interactive API reference](https://lyricsdb.kollod.dev/api/docs) · [code examples](https://lyricsdb.kollod.dev/docs/examples) · [all endpoints](https://lyricsdb.kollod.dev/docs/api-overview) · [rate limits](https://lyricsdb.kollod.dev/docs/rate-limits)

## Plugins

The **LyricsDB Lyrics** extension replaces the built-in lyrics on **Spotify**, **Apple Music** and **YouTube Music** (on the web) with LyricsDB's word-synced lyrics. It works in Chrome, Brave and other Chromium browsers. It isn't on the Chrome Web Store yet: download the zip from the [browser extension page](https://lyricsdb.kollod.dev/plugin/browser) or the [latest release](https://github.com/Anson10124/LyricsDB/releases/latest), then load it unpacked from `chrome://extensions`.

To show the player on your own site, use the [embeddable player](https://lyricsdb.kollod.dev/docs/embed).

The **LyricsDB** plugin for Navidrome 0.63+ looks up stored lyrics by ISRC, then by title, artist and duration, and returns TTML. It uses the public API by default, or a self-hosted instance if you set one. Download `lyricsdb.ndp` from the [Navidrome plugin page](https://lyricsdb.kollod.dev/plugin/navidrome), copy it into Navidrome's plugins folder, enable plugins, and add `lyricsdb` to `LyricsPriority`. Details are in the [Navidrome plugin docs](https://lyricsdb.kollod.dev/docs/navidrome).

## Self-hosting

> **Good to know:** your own instance **starts with an empty library**. Every song is fetched live from the lyrics sources the first time someone asks for it, so for most uses the free public API is the easier choice.

With [Docker](https://docs.docker.com/get-docker/) installed:

```bash
git clone https://github.com/Anson10124/LyricsDB.git
cd LyricsDB
cp .env.example .env
docker compose up -d
```

Then open **http://localhost:3000**. To use the lyrics editor locally, add `TURNSTILE_DISABLED=true` to `.env`.

The **[self-hosting guide](https://lyricsdb.kollod.dev/docs/self-hosting)** covers everything else: running on a server or with Coolify, Supabase and Cloudflare R2, Cloudflare caching, the optional Apple Music and Lyricify sources, undoing edits, and every [environment variable](https://lyricsdb.kollod.dev/docs/self-hosting#environment-variables). All settings are optional and are also listed in [`.env.example`](.env.example).

## Development

You'll need Node.js 22.12 or newer, [pnpm](https://pnpm.io/installation) 9, and Docker for the local database.

```bash
git clone https://github.com/Anson10124/LyricsDB.git
cd LyricsDB
pnpm install
cp .env.example .env
pnpm db:up      # start a local PostgreSQL
pnpm db:migrate # create the tables
pnpm dev        # API on http://localhost:4000, website on http://localhost:3000
```

<details>
<summary><b>Project layout and scripts</b></summary>

<br>

LyricsDB is a [Turborepo](https://turbo.build/) monorepo:

```
apps/
├── api/                 # NestJS backend: REST API, SSE streaming, Swagger docs
├── web/                 # Next.js website: search, player, artwork, listen, stats and docs
├── extension/           # WXT browser extension for Spotify, Apple Music and YouTube Music
└── navidrome-plugin/    # Navidrome lyrics plugin that returns stored LyricsDB TTML
packages/
├── database/            # Drizzle ORM schema, migrations and PostgreSQL client
├── lyrics/              # Lyrics fetching, matching and format conversion
├── music-resolver/      # Cross-platform link and ISRC resolver
├── embed-protocol/      # postMessage types shared by the embed and the extension
├── audio-fingerprint/   # Shazam and NetEase fingerprints (WebAssembly) for the Listen page
└── types/, eslint-config/, typescript-config/
```

| Command                          | What it does                                                            |
| :------------------------------- | :---------------------------------------------------------------------- |
| `pnpm dev`                       | Run the API and website with hot reload                                 |
| `pnpm dev:api` / `pnpm dev:web`  | Run just one of them                                                    |
| `pnpm build`                     | Build everything for production                                         |
| `pnpm db:up` / `pnpm db:down`    | Start or stop the local PostgreSQL container                            |
| `pnpm db:migrate`                | Apply the SQL migrations (the api container does this on start)         |
| `pnpm db:generate`               | Write a SQL migration from schema changes; commit it with them          |
| `pnpm db:push`                   | Push schema changes straight to a local database, for quick experiments |
| `pnpm db:studio`                 | Browse the database in Drizzle Studio                                   |
| `pnpm lint` / `pnpm check-types` | Lint and type-check the whole repo                                      |
| `pnpm test`                      | Run every package's tests                                               |
| `pnpm --filter api test:db`      | Test the API on a real, emptied `*_test` DB in `TEST_DATABASE_URL`      |
| `pnpm --filter extension dev`    | Run the browser extension with hot reload                               |
| `pnpm --filter navidrome-plugin build` | Build `lyricsdb.ndp` for Navidrome                                 |
| `pnpm --filter web generate:api` | Rebuild the API reference pages in the docs                             |

</details>

## License

[MIT](LICENSE) © [LyricsDB Contributors](https://github.com/Anson10124/LyricsDB)
