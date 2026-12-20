import {
  normalizeSongTitle,
  type TitleNormalizationResult,
} from "@repo/music-resolver";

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
