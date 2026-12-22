# Audit, December 2026

Covers the whole repository at commit `1bd5236`: bugs, missing tests,
performance, dead code, and the website's look and feel.

Every fix has its own commit and was reproduced first, except the extension's
timing offset, which I only traced through the code. Lint, types and all tests ran
before each commit, and the database tests too unless it only touched the website
or the extension. Production data wasn't touched.

## Needs your decision

### 1. Repair songs that are already stored wrongly?

The fixes only help songs saved from now on. These older mistakes stay until
someone repairs them:

| What is wrong | Fixed for new songs in |
|---|---|
| Spaces inside words: "sex y", "cock tail" | `fix(lyrics): don't put a space inside words` |
| Capitals inside words: "CanciÓn", "ngườI" | `fix(lyrics): handle capitals in every language` |
| Sung lines removed as credits | `fix(lyrics): keep sung lines that mention...` |
| `&apos;` in lyrics from QQ Music | `fix(lyrics): decode HTML entities` |
| Translations cut in half, or missing from the menu | `fix(lyrics): keep translations whole`, `offer translations of songs...` |
| Artist names without accents, band names cut up | `fix(resolver): keep the spelling...`, `keep band names...` |
| Spotify or Deezer IDs that are short-link codes | `fix(resolver): open short links...` |
| Missing or wrong IDs for titles with "with", "ft", "feat" | `fix(resolver): don't cut song titles` |
| The same song stored twice, one copy without IDs | `fix(api): store a new song once` |

The short-link codes are easy to count, without changing anything:

```sql
select count(*) from tracks
where spotify_id !~ '^[A-Za-z0-9]{22}$' or deezer_id !~ '^[0-9]+$';
```

I'd count each kind first, then repair the common ones with a dry run. The cut
translations can be repaired without asking any music service, because their full
text is still stored.

### 2. Drop three indexes that nothing uses?

`idx_tracks_title`, `idx_tracks_album_trgm` and `idx_tracks_artists_trgm`. No
query in the code can use them since search moved to `search_text`. Dropping
them saves disk space; I measured no faster writes. It needs a migration. Check
`idx_scan` in `pg_stat_user_indexes` on production first.

### 3. Remove more dead code?

Proven unused in this repository, but left alone for the reason given:

| What | Why I left it |
|---|---|
| `TrackLookupService.search` and its constructor parameter | A script outside the repository could build this service |
| Unread fields in the unmasking matcher (`matcher.ts`) | They are part of what an exported function returns |
| Five development dependencies of the API: `source-map-support`, `ts-loader`, `ts-node`, `tsconfig-paths`, `@nestjs/testing` | Changes the lockfile; I didn't test a Docker build |
| Unused parts of the card, chart and button components, and two accent colours | They look like a design kit you may want to keep whole |
| Unused exports of the shared packages, such as `resolveQQNumericSongId` and `tryAdvanceStartTime` | Scripts outside the repository may import them |

### 4. Change how the API answers?

These are part of the public API, so I didn't touch them:

- When a platform can't be reached, the resolver answers 400 with the platform's
  own error message. A 502 would say better whose fault it is.
- An ISRC that isn't stored answers 400 "Cannot build URL for platform: isrc"
  instead of 404.
- A lookup by title and artist can answer with a remix or a sped-up version when the
  original isn't stored. Its timing is then wrong. Live versions are refused already.
  Refusing these too means some players get "not found" where they get lyrics today.
- Unsynced lyrics asked for as TTML come back as plain text labelled as XML.

### 5. Smaller things

- **Apple touch icon:** the site linked to an image that never existed. I removed
  the link. A real 180×180 PNG would be better.
- **Undocumented settings:** `SPOTIFY_TOTP_SECRET` and `SPOTIFY_CANVAS_HASH` are
  read by the code but are in no example file.
- **Website tests:** the website and the extension have no tests at all. I checked
  the website fixes in Chrome, except the editor's translation fix, which I only ran
  as a script. Nothing guards them from now on.
- **"Get lyrics" sheet:** I removed the blur behind it, as the editor already had
  none. It looks slightly different and I measured no clear gain, so undo it if you
  miss it (`apps/web/components/ui/sheet.tsx`).
- **After deploying:** paste one real `spotify.link` and one `link.deezer.com` link
  on the home page. They are opened first now, which I could only test with stand-ins.
- **Only with object storage:** if a song is verified or its IDs are edited during a
  "refresh lyrics", the new lyrics file has already replaced the old one. Known gap,
  not fixed.
- **Background vocals in one token:** "you(you)" would be merged into the
  background line. I found no source that sends lyrics like this, so I left it.

## Fixed

### Lost or wrong data

- An edit saved while a lyrics search was running was overwritten for good.
- A new song asked for twice at once was stored twice.
- Undoing an ID edit could remove the song's lyrics.
- A pasted short link stored its code as the song's Spotify or Deezer ID.
- Titles containing "with", "ft" or "feat" were cut ("Lift Me Up" became "Li"),
  so other songs' lyrics were served.
- Artist names lost their accents, and band names with a comma were cut up.
- Lyrics got spaces or capitals inside words, lost sung lines, or kept HTML codes.
- A translation was cut in half when the next line had none, and translations of songs
  that are partly in English weren't offered.
- Merged songs could end up with the wrong lyrics language.
- In the editor, a translation typed after switching to other lyrics wasn't saved,
  although the page said it was.

### Songs not found

- Lookups by title missed common titles and most Korean, Japanese and accented ones.
- NetEase links from the phone app, and ISRCs in small letters, weren't recognised.
- Song recognition gave up although the second service knew the song.
- Closing the page during a search put that song's next search off by an hour.
- `/api/resolver` ignored the platform names "apple" and "qq".
- Songs added on the website didn't keep their popularity, so search ranked them lower.

### API details

- `forceRefresh=false` forced a refresh.
- **Changed answer:** when `platform` and `id` come with a `url`, the `url` is now
  ignored, as the docs describe. It could hand other visitors the wrong song.
- **Changed number:** a translation's `coverage` no longer counts untranslated English
  lines in songs in another script.
- Other sites can read the `Retry-After-short` header, which the docs tell them to use.
- The guard against requests to internal addresses missed their IPv6 spelling.

### Speed and stability

Edits are now limited to 10,000 words and 100,000 characters, so one huge edit can't
slow the API down for everyone. The longest song stored has 2,869 words.

| What | Before | After |
|---|---|---|
| One line of ad-libs ("ooooh" ×14) blocked the whole API | 7.5 s | under 1 ms |
| Matching a translation to the slowest test song | 604 ms | 53 ms |
| Looking for missing platform IDs at every start | 28 s | 3 s |
| Database lookup while recognising a song ("Love") | 55 ms | 6 ms |
| Music resolver tests | 61 s | about 10 s |

Measured with invented songs on a PC, so production numbers will differ. Requests
to servers that stall are now given up on as well, and the list of failed background
lookups no longer grows until a restart.

One lookup got slower on purpose: finding songs by title now sorts all matches
instead of taking 50 at random. For one- and two-letter titles that takes about
150 ms with 200,000 songs.

### Website

- **The microphone could turn on after you left the listen page**, if you allowed it
  only then. It recorded and sent a sample for recognition.
- TTML files downloaded from the website were invalid: strict readers found no
  lines in them. The API's files were fine.
- A refused lookup left the home page on "Finding the lyrics" forever.
- Plain lyrics found from the home page showed "only available as a file".
- A search that got no answer said "No songs found".
- The keyboard left open dialogs for the page behind them, header links took two
  Tab presses, and the selected search result could scroll out of view.
- YRC lyrics were downloaded as `.txt`.
- In the extension, a negative timing offset couldn't be typed.
- Two small phone details: a stray dot in the home page's numbers, and a scrollbar
  across the format tabs.

**Smoothness.** On a normal computer the animations run at the screen's full 144 frames
per second, with one exception: the first time a blur effect is drawn in a fresh
browser, there is one hitch of up to about 0.2 seconds, mostly when switching to the
Artwork tab. After that it is smooth. Removing the blur from that switch would shorten
it, but that changes the look, so I left it.

On a simulated slow phone (processor slowed 4×):

- The stats page froze for 1.3 to 2.1 seconds in total while loading, now about 0.8.
  It also downloads 129 KB less script, because the chart loads when you scroll to it.
- The lyrics player no longer keeps animating behind the Artwork tab, which takes
  about 20% less processor time there. Opening the tab isn't measurably smoother.
- Opening the Artwork tab and the "Get lyrics" sheet still stutters on such a phone.
  Most of that is the browser drawing the page, and I found no safe fix.

### Dead code removed

- The website's unused chip component, spring easing, slide animations and colour
  variables, and an option and a check that did nothing.
- API methods nothing calls: two in the rate limiter, one for lyric layers.
- Rate limit settings for Apple Music and QQ Music under names that could never match.
  The working ones are unchanged.
- An unused TypeScript preset, the `CORS_ORIGINS` setting (nothing reads it) and the
  template README of the website.

### Tests

New tests cover what a re-sync must keep, reverting edits, verifying, object
storage, rate limits, error answers, export formats, provider budgets, and the API
started the way it is deployed. Each one was seen to fail when the code it guards
was broken on purpose. A few
repeat what older tests already caught. The website fixes have no tests, see above.

Two problems with the tests themselves are fixed too: one test called live lyrics
services, and the first test placed in a subfolder would have silently switched
off all the others.

## Ruled out

- **Generated API docs:** in sync with the code.
- **Database migrations:** safe to run twice, and the schema matches them.
- **Secrets in the git history:** none of the current secrets were ever committed.
- **Export formats losing text or times:** only where the format itself can't hold it.
- **Loading lyrics when looking up a song by ID:** costs 1 to 3 ms.
- **Other text patterns that could freeze the API:** 463 checked, one was dangerous.
- **Layout jumps, sideways scrolling, missing labels:** none on nine pages at three
  screen sizes.
- **Waiting to fill the "Get lyrics" sheet until it is open:** tried and measured. It
  made the freeze longer, so I took it out.
- **Things that look unused but aren't:** `TracksService.streamLyrics`, `zod` in the
  website, `allo-font`, and functions that only the maintenance scripts call.

## Not covered

- Real phones, Safari and Firefox. The website was checked in Chrome only.
- Real songs: the visual checks used invented songs and covers.
- YouTube playback, the floating lyrics window and the extension were read, but not
  tried in a browser.
- Answers of the live music services, since the tests never contact them.
- Not read closely: audio fingerprinting, the fullscreen player and version history.
- Docker image builds, and scripts that aren't in this repository.
