# LyricsDB Navidrome plugin

Looks up **stored** LyricsDB lyrics for a Navidrome track and returns TTML. It never asks LyricsDB to live-fetch a missing song.

Requires Navidrome 0.63 or newer, with plugins enabled.

## Lookup order

1. Read the track's ISRC from Navidrome tags.
2. If an ISRC is present, `GET /api/tracks?platform=isrc&id=…`. Use the track only when `hasLyrics` is true.
3. Otherwise search stored tracks with `GET /api/tracks/search?q={artist} {title}` and keep the closest duration that has lyrics.
4. Fetch `GET /api/tracks/{id}/lyrics?format=ttml`.
5. If nothing stored matches, return no lyrics.

The plugin does not call `/api/lyrics/fuzzy` or `/api/lyrics?platform=isrc`.

## Install

1. Download `lyricsdb.ndp` from the [Navidrome plugin page](https://lyricsdb.kollod.dev/plugin/navidrome) or a [GitHub release](https://github.com/Anson10124/LyricsDB/releases).
2. Copy it into Navidrome's plugins folder. The filename is the plugin ID, so keep `lyricsdb.ndp`.
3. Enable plugins:

```toml
[Plugins]
Enabled = true
```

4. Add the plugin to lyrics priority, after local files:

```toml
LyricsPriority = ".ttml,.yaml,.yml,.elrc,.lrc,.srt,.txt,embedded,lyricsdb"
```

5. Restart Navidrome. Plugin lyrics show in Subsonic clients. Navidrome 0.64's web UI does not display plugin lyrics.

### Public API

The default LyricsDB URL is `https://lyricsdb.kollod.dev/api`. No API key is needed.

### Self-hosted LyricsDB

In the plugin settings, set **LyricsDB API URL** to your instance, for example `http://10.0.0.5:4000/api`.

Navidrome blocks HTTP to private addresses unless they are allowed. This plugin's manifest already allows `"*"`, because the URL is user-configured. If you tighten `requiredHosts`, list the hostname **and** the private IP or CIDR.

## Build

Needs Go 1.25+, Git, and [TinyGo](https://tinygo.org/). If TinyGo is missing, the build uses the `tinygo/tinygo` Docker image, then plain Go's `wasip1` target.

```bash
pnpm --filter navidrome-plugin build
```

The package is written to `apps/navidrome-plugin/dist/lyricsdb.ndp`.

```bash
go test ./...
```

from this directory runs the cache-only lookup tests.
