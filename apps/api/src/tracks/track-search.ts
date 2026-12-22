import { and, ilike, sql, type SQL, tracks } from "@repo/database";
import {
  normalizeSongTitle,
  type TitleNormalizationResult,
} from "@repo/music-resolver";

// Has stored lyrics. Every save sets lyrics_type together with the lyrics, and
// on 2026-12-20 it agreed with TrackLyricsService.hasLyrics on every track;
// reading the lyrics themselves would load each candidate's whole payload.
export const HAS_LYRICS = sql`(${tracks.lyricsType} is not null)`;

// Finds the stored tracks with lyrics whose title contains `title`, likeliest
// first: the exact title, then the wanted artist, then the closest length. A
// common title ("Hello") has more tracks than a lookup reads, so the order
// decides which are seen at all. Text is compared in the track search's
// normalized form (migration 0003): accents, apostrophes and the way a
// character is encoded don't matter.
export function storedTitleLookup(
  title: string,
  { artist, durationMs }: { artist?: string; durationMs?: number | null } = {},
): { where: SQL; orderBy: SQL[] } {
  // A title of symbols only ("???") has no normalized form
  if (!/[\p{L}\p{N}]/u.test(title)) {
    const pattern = `%${title.trim().replace(/[%_\\]/g, "\\$&")}%`;
    return {
      where: and(ilike(tracks.title, pattern), HAS_LYRICS)!,
      orderBy: [sql`length(${tracks.title})`],
    };
  }
  // Normalized text is letters, digits and spaces: no LIKE wildcards
  const norm = (text: string) => sql`lyricsdb_search_norm(${text})`;
  const orderBy = [sql`(${tracks.searchTitle} = ${norm(title)}) desc`];
  if (artist) {
    orderBy.push(
      sql`(${tracks.searchText} like '%' || ${norm(artist)} || '%') desc`,
    );
  }
  if (durationMs) {
    orderBy.push(sql`abs(${tracks.durationMs} - ${Math.round(durationMs)}::int) nulls last`);
  }
  orderBy.push(sql`${tracks.deezerRank} desc nulls last`);
  return {
    // search_text has the trigram index; it also holds the artists and album
    where: and(
      sql`${tracks.searchText} like '%' || ${norm(title)} || '%'`,
      sql`${tracks.searchTitle} like '%' || ${norm(title)} || '%'`,
      HAS_LYRICS,
    )!,
    orderBy,
  };
}

// What kind of version a search asks for ("despacito remix" asks for a remix),
// from the same title rules the resolver matches platforms with
export function askedVersion(query: string): TitleNormalizationResult {
  return normalizeSongTitle(query);
}

// How far a track drops in the search ranking for being a version the search
// didn't ask for: karaoke, covers and tributes most, then instrumentals, live,
// remixes and acoustic takes. Zero when the search asked for that kind.
// Scores run from about 0 to 7 (see TrackLookupService.searchRows), so a
// penalty moves a version below the original without hiding it.
export function versionPenalty(
  asked: TitleNormalizationResult,
  title: string,
): number {
  const found = normalizeSongTitle(title);
  let penalty = 0;

  const askedSpecial =
    asked.isKaraoke || asked.isCover || asked.isTribute || asked.isInstrumental;
  if (!askedSpecial) {
    if (found.isKaraoke || found.isCover || found.isTribute) penalty += 1.5;
    else if (found.isInstrumental) penalty += 1;
  }
  if (found.isLive && !asked.isLive) penalty += 0.6;
  if (found.isRemix && !asked.isRemix) penalty += 0.6;
  if (found.isAcoustic && !asked.isAcoustic) penalty += 0.5;
  return penalty;
}
