import { applyDecorators } from "@nestjs/common";
import { ApiQuery } from "@nestjs/swagger";

// OpenAPI docs shared by every endpoint that sends lyrics and can choose their
// translation and pronunciation (see LyricLayerQueryDto)

export function ApiLyricLayerQueries(): MethodDecorator {
  return applyDecorators(
    ApiQuery({
      name: "translation",
      required: false,
      description:
        'Translation languages in order of preference, as BCP 47 tags (up to 5, comma-separated): the first the track has fills the translation, and TTML also carries the others it has. "zh" matches "zh-Hans" and "zh-Hant". "none" leaves it out. To get only the original lyrics, pass translation=none and pronunciation=none. When none of them is available the translation is left out, never sent in another language. Leave it out to get the translation stored with the lyrics.',
      example: "en,zh-Hans",
    }),
    ApiQuery({
      name: "pronunciation",
      required: false,
      description:
        'Pronunciation (romanization) languages in order of preference, as BCP 47 tags naming the language read and its script: "ja-Latn" is Japanese in Latin letters, "ko-Kana" Korean in Katakana. "ja" matches "ja-Latn". "none" leaves it out. Leave it out to get the romaji stored with the lyrics.',
      example: "ja-Latn",
    }),
    ApiQuery({
      name: "layer",
      required: false,
      description:
        "Exact layers to send, by the IDs GET /api/tracks/{id}/layers lists: one translation and/or one pronunciation, comma-separated. Wins over translation and pronunciation.",
    }),
  );
}

const layerHeader = (kind: string) => ({
  description: `Only sent when the request asked for a ${kind}: "<language>; source=<source>; authorship=<human|machine|unknown>; layer=<id>", "unavailable" when the track has none of the languages asked for, or "none"`,
  schema: { type: "string", example: "en; source=apple-music; authorship=human" },
});

export const LYRIC_LAYER_HEADERS_DOC = {
  "X-Lyrics-Translation": layerHeader("translation"),
  "X-Lyrics-Pronunciation": layerHeader("pronunciation"),
};
