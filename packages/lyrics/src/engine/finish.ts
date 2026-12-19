import { compareLyricsCandidates } from "./candidates.js";
import { enrichCandidateWithTranslationsAndRomaji } from "./enrich.js";
import type { LyricsSearch } from "./search.js";
import { withMusixmatchSingers } from "./singers.js";
import type { CandidateEvaluation, ResolvedLyricsResult } from "./types.js";
import { unmaskCandidate } from "./unmask.js";
import { detectLyricsLanguage } from "../utils/language.js";
import { inlineLayerCandidates, ttmlLayerCandidates } from "../utils/layers.js";

// The best candidate, or null when none qualifies. When incomplete ones are allowed
// this sorts `candidates` itself, so unmasking then tries the best references first;
// otherwise references stay in source order.
export function pickBestCandidate(
  candidates: CandidateEvaluation[],
  needsComplete: boolean,
): ResolvedLyricsResult | null {
  const eligible = needsComplete
    ? candidates.filter((c) => c.isComplete)
    : candidates;
  eligible.sort(compareLyricsCandidates);
  return eligible[0]?.candidate ?? null;
}

// Providers whose lyrics carry their own translation and romaji, written for
// their lines (Apple Music and AMLL TTML DB come from their TTML instead)
const INLINE_LAYER_PROVIDERS = new Set(["Lyricify", "deezer"]);

// Adds the layers enrichment doesn't see to `enriched`: every translation and
// transliteration in the TTML files the search fetched (Apple Music, AMLL TTML
// DB), and the picked provider's own inline ones. Sets the lyrics' language.
// One layer per kind, language and source; the first found wins.
async function withAllLayers(
  enriched: ResolvedLyricsResult,
  unmasked: ResolvedLyricsResult,
  responses: LyricsSearch["responses"],
): Promise<ResolvedLyricsResult> {
  if (!Array.isArray(enriched.lyrics)) return enriched;
  const lyricsLanguage = detectLyricsLanguage(enriched.lyrics).language;
  const layers = [...(enriched.layers ?? [])];
  try {
    const ttml = responses.peekFetchedTtml();
    if (ttml.appleMusic) {
      layers.push(...ttmlLayerCandidates(ttml.appleMusic, "apple-music", lyricsLanguage));
    }
    if (ttml.amllDb) {
      layers.push(...ttmlLayerCandidates(ttml.amllDb, "amll-db", lyricsLanguage));
    }
    if (INLINE_LAYER_PROVIDERS.has(unmasked.provider) && Array.isArray(unmasked.lyrics)) {
      layers.push(...inlineLayerCandidates(unmasked.lyrics, unmasked.provider, lyricsLanguage));
    }
  } catch {
    // Layers are extra: never lose the lyrics over them
  }

  const seen = new Set<string>();
  return {
    ...enriched,
    lyricsLanguage,
    layers: layers.filter((layer) => {
      const key = `${layer.kind}|${layer.lang}|${layer.source}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  };
}

// Unmasks and enriches the picked lyrics, then reports them as found
export async function finishLyrics(
  picked: ResolvedLyricsResult,
  candidates: CandidateEvaluation[],
  { context, metadata, responses }: LyricsSearch,
): Promise<ResolvedLyricsResult> {
  const otherRefs = candidates
    .map((c) => c.candidate.lyrics)
    .filter((l) => l !== picked.lyrics);

  let best = await unmaskCandidate(
    picked,
    otherRefs,
    context,
    metadata,
    responses,
  );

  const unmasked = best;
  best = await enrichCandidateWithTranslationsAndRomaji(
    best,
    metadata,
    responses,
  );
  best = withMusixmatchSingers(best, { context, responses });
  best = await withAllLayers(best, unmasked, responses);

  context.onProgress?.({
    stage: "lyrics_found",
    provider: best.provider,
    lyricsType: best.lyricsType,
    status: "found",
  });
  return best;
}
