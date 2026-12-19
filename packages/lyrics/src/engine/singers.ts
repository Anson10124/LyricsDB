import {
  SINGERS_LAYER_KIND,
  SINGERS_LAYER_SOURCE,
  applyMusixmatchSingers,
} from "../utils/singers.js";
import type { LyricsSearch } from "./search.js";
import type { ResolvedLyricsResult } from "./types.js";

// Providers whose lyrics say who sings each line themselves (Apple's TTML
// agents, AMLL TTML DB, Lyricify's duet roles): a song without second-side
// lines there is a song sung by one, so Musixmatch's sides don't replace theirs
const OWN_SINGER_PROVIDERS = new Set(["apple-music", "amll-db", "amll", "Lyricify"]);

// Adds Musixmatch's singer tagging to the picked lyrics, whichever provider they
// came from: the duet side of each line, and the singers' names as a "singers"
// layer. Runs after the pick, so it never changes which lyrics win. Uses the
// Musixmatch response only if the search already has it.
export function withMusixmatchSingers(
  picked: ResolvedLyricsResult,
  { context, responses }: Pick<LyricsSearch, "context" | "responses">,
): ResolvedLyricsResult {
  if (!Array.isArray(picked.lyrics) || picked.lyricsType === "plain") return picked;
  const tagging = responses.peekFetchedMusixmatch()?.performers;
  if (!tagging) return picked;
  // One singer for the whole song says nothing the artist credit doesn't
  const singerKeys = new Set(
    tagging.pieces.flatMap((piece) => piece.performers.map((p) => p.id ?? p.type)),
  );
  if (singerKeys.size < 2) return picked;
  try {
    const credited = context.artists?.length
      ? context.artists
      : context.artist
        ? [context.artist]
        : [];
    const singers = applyMusixmatchSingers(picked.lyrics, tagging, credited, {
      keepSides: OWN_SINGER_PROVIDERS.has(picked.provider),
    });
    if (!singers) return picked;
    return {
      ...picked,
      ...(singers.lyrics ? { lyrics: singers.lyrics } : {}),
      layers: [
        ...(picked.layers ?? []),
        {
          kind: SINGERS_LAYER_KIND,
          lang: "und",
          sourceLang: null,
          source: SINGERS_LAYER_SOURCE,
          authorship: "human",
          sourceLines: singers.sourceLines,
          meta: { artists: tagging.artists, sidesAdded: Boolean(singers.lyrics) },
        },
      ],
    };
  } catch {
    // Singers are extra: never lose the lyrics over them
    return picked;
  }
}
