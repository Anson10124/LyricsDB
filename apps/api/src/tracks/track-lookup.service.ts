import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  and,
  asc,
  DatabaseClient,
  desc,
  eq,
  getTableColumns,
  inArray,
  isPlatformIdKey,
  like,
  or,
  PLATFORM_ID_COLUMNS,
  sql,
  type SQL,
  Track,
  trackColumnsWithoutLyrics,
  trackPlatformIds,
  tracks,
} from "@repo/database";
import { normalizePlatform, YOUTUBE_ID_REGEX } from "@repo/music-resolver";
import type { SanitizedTrack } from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { TrackLyricsService } from "./track-lyrics.service";
import { askedVersion, HAS_LYRICS, versionPenalty } from "./track-search";
import { TrackSyncService } from "./track-sync.service";

export interface TrackSearchOptions {
  // Only tracks with stored lyrics, and no closest-spelling fallback: for
  // GET /api/lyrics?q=, which answers with one track's lyrics
  withLyricsOnly?: boolean;
}

// As TrackSearchQueryDto allows
const MAX_QUERY_LENGTH = 200;
// Each word is one more condition to check; past this many the rest add little
const MAX_QUERY_WORDS = 12;
// Rows ranked in SQL per result returned, so versionPenalty has room to reorder
const CANDIDATES_PER_RESULT = 3;
// The most matching rows a search scores (see searchRows)
const MAX_SCORED_ROWS = 2000;
// Deezer ranks run up to about 1,000,000
const DEEZER_RANK_SCALE = 1_000_000;

// How well a track matches the normalized query `norm` (split into `words`),
// about 0 to 7:
//   3    the title is the query
//   2.5  the query is the title plus something before or after it (the artist)
//   1.5  the title starts with the query
//   0-2  how much of the query the title, artists and album cover
//        (word_similarity)
//   0-1  the share of query words that are whole words of the title, artists
//        or album ("queen" in "Queen", not in "McQueen")
//   +0.3 word-synced lyrics, +0.2 line-synced, +0.1 plain; -1 none
//   0-0.8 Deezer rank: decides between equal matches ("Love Story" has many),
//        too small to lift a weaker match over a better one
function searchScore(norm: string, words: string[]): SQL<number> {
  const title = tracks.searchTitle;
  const spaced = sql`(' ' || ${tracks.searchText} || ' ')`;
  const wholeWords = sql.join(
    words.map((w) => sql`(${spaced} like ${`% ${w} %`})::int`),
    sql` + `,
  );
  return sql<number>`(
    case
      when ${title} = ${norm} then 3
      when starts_with(${norm}, ${title} || ' ')
        or right(${norm}, length(${title}) + 1) = ' ' || ${title} then 2.5
      when starts_with(${title}, ${norm}) then 1.5
      else 0
    end
    + 2 * word_similarity(${norm}, ${tracks.searchText})
    + (${wholeWords})::float8 / ${words.length}
    + case
        when not ${HAS_LYRICS} then -1
        when ${tracks.lyricsType} = 'word' then 0.3
        when ${tracks.lyricsType} = 'line' then 0.2
        else 0.1
      end
    + 0.8 * least(coalesce(${tracks.deezerRank}, 0), ${DEEZER_RANK_SCALE})::float8 / ${DEEZER_RANK_SCALE}
  )`;
}

// Same ID shapes the track lookup accepts
function isStoredId(platform: string, id: string): boolean {
  switch (platform) {
    case "spotify":
      return /^[a-zA-Z0-9]{22}$/.test(id);
    case "apple":
    case "deezer":
    case "netease":
      return /^\d{1,19}$/.test(id);
    case "qq":
      return /^(?:\d{1,19}|[0-9a-zA-Z]{14})$/.test(id);
    case "youtube":
      return YOUTUBE_ID_REGEX.test(id);
    case "isrc":
      return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(id);
    default:
      return false;
  }
}

// Reads and flags tracks that are already stored
@Injectable()
export class TrackLookupService {
  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
    private readonly ipRateLimiter: IpRateLimiterService,
    private readonly trackLyrics: TrackLyricsService,
    private readonly trackSync: TrackSyncService,
  ) {}

  // Find a track by internal database UUID (fast cache -> 60 RPM per IP).
  // Without `withLyrics` the lyrics are left out (see trackColumnsWithoutLyrics);
  // TrackLyricsService.resolveTrackLyrics() still loads them when asked.
  async findById(
    id: string,
    clientIp = "127.0.0.1",
    { withLyrics = true }: { withLyrics?: boolean } = {},
  ): Promise<Track> {
    this.ipRateLimiter.consume(clientIp, "cached");

    const result = await this.db
      .select(withLyrics ? getTableColumns(tracks) : trackColumnsWithoutLyrics)
      .from(tracks)
      .where(eq(tracks.id, id))
      .limit(1);

    if (result.length === 0 || !result[0]) {
      throw new NotFoundException(`Track with id ${id} not found.`);
    }

    this.trackSync.enrichInBackground(result[0], clientIp);
    return result[0];
  }

  // The synced-lyrics tracks added just before and after this one. Ordered by
  // (createdAt, id) because bulk imports share one timestamp, and compared
  // inside SQL since a JS Date would drop Postgres' microseconds.
  async findNeighbors(
    id: string,
    clientIp = "127.0.0.1",
  ): Promise<{ prev: string | null; next: string | null }> {
    this.ipRateLimiter.consume(clientIp, "cached");

    const exists = await this.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(eq(tracks.id, id))
      .limit(1);
    if (exists.length === 0) {
      throw new NotFoundException(`Track with id ${id} not found.`);
    }

    const position = sql`(select ${tracks.createdAt}, ${tracks.id} from ${tracks} where ${tracks.id} = ${id})`;
    const synced = inArray(tracks.lyricsType, ["word", "line"]);

    const [prev, next] = await Promise.all([
      this.db
        .select({ id: tracks.id })
        .from(tracks)
        .where(
          and(synced, sql`(${tracks.createdAt}, ${tracks.id}) < ${position}`),
        )
        .orderBy(desc(tracks.createdAt), desc(tracks.id))
        .limit(1),
      this.db
        .select({ id: tracks.id })
        .from(tracks)
        .where(
          and(synced, sql`(${tracks.createdAt}, ${tracks.id}) > ${position}`),
        )
        .orderBy(asc(tracks.createdAt), asc(tracks.id))
        .limit(1),
    ]);

    return { prev: prev[0]?.id ?? null, next: next[0]?.id ?? null };
  }

  // Search tracks by title, artist or album in database, best match first
  // (fast cache -> 60 RPM per IP)
  async search(
    query: string,
    limit = 20,
    clientIp = "127.0.0.1",
    options: TrackSearchOptions = {},
  ): Promise<Array<SanitizedTrack<Track>>> {
    const results = await this.searchRows(query, limit, clientIp, options);
    return results.map((t) => this.trackLyrics.sanitizeTrack(t));
  }

  // The stored rows behind search(), best match first.
  //
  // The query and the stored text are compared in one normalized form
  // (tracks.search_title / search_text, from lyricsdb_search_norm in
  // migration 0003): lowercase, no accents, no
  // apostrophes, other punctuation as spaces. A track matches when each word
  // of the query is somewhere in its title, artists or album, in any order, so
  // "taylor swift love story" finds "Love Story" by Taylor Swift. When no track
  // has every word (a typo, or CJK typed without spaces), the closest ones by
  // trigram word similarity are used instead, except withLyricsOnly. A query
  // whose words are all one or two characters long ("u2", "晴天") is too short
  // for the trigram index as substrings, so it matches whole words only.
  //
  // Ranking (see SEARCH_SCORE): the title being the query, or the query being
  // the title plus artist, counts most; then how much of the query the title
  // and artists cover, whether the track has lyrics, and its Deezer rank as a
  // tie-breaker. Versions the query didn't ask for (karaoke, live, remix...)
  // drop below the original (versionPenalty), applied to a few times more rows
  // than asked for so the cut doesn't keep a penalized one over a better one.
  async searchRows(
    query: string,
    limit = 20,
    clientIp = "127.0.0.1",
    { withLyricsOnly = false }: TrackSearchOptions = {},
  ): Promise<Track[]> {
    if (!query || query.trim().length === 0) {
      return [];
    }

    this.ipRateLimiter.consume(clientIp, "cached");
    const pageSize = Math.min(Math.max(Math.trunc(limit) || 20, 1), 50);

    // Normalized by Postgres itself, so the words are exactly what the index holds
    const [normalized] = await this.db.execute<{ norm: string | null }>(
      sql`select lyricsdb_search_norm(${query.slice(0, MAX_QUERY_LENGTH)}) as norm`,
    );
    const norm = normalized?.norm ?? "";
    // Only punctuation: nothing in the index to look for
    if (!norm) return [];
    const words = [...new Set(norm.split(" "))].slice(0, MAX_QUERY_WORDS);
    const indexable = words.some((w) => [...w].length >= 3);

    const searchText = tracks.searchText;
    const lyricsFilter = withLyricsOnly ? HAS_LYRICS : undefined;
    const run = (match: SQL) => {
      // Scoring is the costly part, so a query matching a large share of the
      // table ("a", "the") scores only its exact titles and most popular
      // tracks. Most queries match far fewer than this and lose nothing.
      const candidates = this.db
        .select({ id: tracks.id })
        .from(tracks)
        .where(and(match, lyricsFilter))
        .orderBy(
          sql`(${tracks.searchTitle} = ${norm}) desc`,
          sql`${tracks.deezerRank} desc nulls last`,
        )
        .limit(MAX_SCORED_ROWS);
      return this.db
        .select({
          track: trackColumnsWithoutLyrics,
          searchScore: searchScore(norm, words).mapWith(Number).as("search_score"),
        })
        .from(tracks)
        .where(inArray(tracks.id, candidates))
        .orderBy(
          sql`search_score desc`,
          sql`${tracks.deezerRank} desc nulls last`,
          asc(tracks.id),
        )
        .limit(Math.min(pageSize * CANDIDATES_PER_RESULT, 150));
    };

    let rows;
    if (indexable) {
      // Each word is letters and digits only, so it can't be a LIKE wildcard
      rows = await run(
        and(...words.map((w) => sql`${searchText} like ${`%${w}%`}`))!,
      );
      // Not for a single answer (withLyricsOnly): for a song that isn't stored,
      // the closest by spelling is often another song ("adele hello again" ->
      // Neil Diamond's "Hello Again"), as likely as a typo's right one
      if (rows.length === 0 && !withLyricsOnly) {
        // word_similarity(norm, text) over pg_trgm's threshold (0.6), in the
        // form (%>) the index serves
        rows = await run(sql`${searchText} %> ${norm}`);
      }
    } else {
      // Too short for the trigram index as substrings, but whole words are
      // indexable: the query as a title, or as a phrase among the words of
      // the title, artists or album ("u2", "iu", "ac/dc", "王菲")
      rows = await run(
        or(
          eq(tracks.searchTitle, norm),
          eq(searchText, norm),
          like(searchText, `${norm} %`),
          like(searchText, `% ${norm}`),
          like(searchText, `% ${norm} %`),
        )!,
      );
    }

    const asked = askedVersion(query);
    return rows
      .map(({ track, searchScore }) => ({
        track: track as Track,
        score: searchScore - versionPenalty(asked, track.title),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, pageSize)
      .map(({ track }) => track);
  }

  // Which of these platform IDs are stored, and whether that track has lyrics.
  // Checks the primary ID columns and the alias table, so any ID the database
  // knows for a track matches.
  async findExistingIds(
    refs: Array<{ platform: string; id: string }>,
    clientIp = "127.0.0.1",
  ): Promise<
    Array<{ platform: string; id: string; trackId: string; hasLyrics: boolean }>
  > {
    this.ipRateLimiter.consume(clientIp, "cached");

    const wanted = new Map<string, { platform: string; id: string }>();
    for (const ref of refs) {
      const platform = normalizePlatform(ref.platform);
      if (!isPlatformIdKey(platform)) {
        throw new BadRequestException(
          `Unknown platform "${ref.platform}".`,
        );
      }
      const id = platform === "isrc" ? ref.id.trim().toUpperCase() : ref.id.trim();
      if (!isStoredId(platform, id)) {
        throw new BadRequestException(
          `"${ref.id}" is not a valid ${platform} ID.`,
        );
      }
      wanted.set(`${platform}:${id}`, { platform, id });
    }
    if (wanted.size === 0) return [];

    const pairs = [...wanted.values()];
    const owners = new Map<string, string>();

    const aliases = await this.db
      .select({
        platform: trackPlatformIds.platform,
        platformId: trackPlatformIds.platformId,
        trackId: trackPlatformIds.trackId,
      })
      .from(trackPlatformIds)
      .where(
        or(
          ...pairs.map((pair) =>
            and(
              eq(trackPlatformIds.platform, pair.platform),
              eq(trackPlatformIds.platformId, pair.id),
            ),
          ),
        ),
      );
    for (const row of aliases) {
      owners.set(`${row.platform}:${row.platformId}`, row.trackId);
    }

    const missing = pairs.filter(
      (pair) => !owners.has(`${pair.platform}:${pair.id}`),
    );
    const byPlatform = new Map<string, string[]>();
    for (const pair of missing) {
      const ids = byPlatform.get(pair.platform) ?? [];
      ids.push(pair.id);
      byPlatform.set(pair.platform, ids);
    }
    for (const [platform, ids] of byPlatform) {
      if (!isPlatformIdKey(platform)) continue;
      const column = PLATFORM_ID_COLUMNS[platform];
      const rows = await this.db
        .select({ id: tracks.id, platformId: column })
        .from(tracks)
        .where(inArray(column, ids));
      for (const row of rows) {
        if (row.platformId) owners.set(`${platform}:${row.platformId}`, row.id);
      }
    }

    const trackIds = [...new Set(owners.values())];
    if (trackIds.length === 0) return [];

    const stored = await this.db
      .select({
        id: tracks.id,
        lyricsType: tracks.lyricsType,
        lyricsStoragePath: tracks.lyricsStoragePath,
      })
      .from(tracks)
      .where(inArray(tracks.id, trackIds));
    const lyricsByTrack = new Map(
      stored.map((row) => [
        row.id,
        Boolean(row.lyricsType) ||
          Boolean(row.lyricsStoragePath && row.lyricsStoragePath.trim()),
      ]),
    );

    const found: Array<{
      platform: string;
      id: string;
      trackId: string;
      hasLyrics: boolean;
    }> = [];
    for (const pair of pairs) {
      const trackId = owners.get(`${pair.platform}:${pair.id}`);
      if (!trackId || !lyricsByTrack.has(trackId)) continue;
      found.push({
        platform: pair.platform,
        id: pair.id,
        trackId,
        hasLyrics: lyricsByTrack.get(trackId) ?? false,
      });
    }
    return found;
  }

  // Flag a track's metadata and lyrics as confirmed correct (admin only), or
  // take the flag off again so the track can be edited and refreshed
  async setVerified(id: string, isVerified: boolean): Promise<Track> {
    const result = await this.db
      .update(tracks)
      .set({ isVerified, updatedAt: new Date() })
      .where(eq(tracks.id, id))
      .returning();

    if (result.length === 0 || !result[0]) {
      throw new NotFoundException(`Track with id ${id} not found.`);
    }

    return result[0];
  }
}
