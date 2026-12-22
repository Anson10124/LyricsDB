import assert from "node:assert/strict";
import { it } from "node:test";
import type { SyncedLyricsPayload } from "@repo/types";
import { isSelectableLayer } from "../src/utils/layer-select.js";
import { projectLayer } from "../src/utils/layers.js";

const lyricsOf = (texts: string[]): SyncedLyricsPayload =>
  texts.map((text, i) => [[1, 10_000 + i * 20_000, 3000, `${text} `]]);

// The coverage of a translation of these lines only, by index, and whether a
// request for its language gets it
function translated(texts: string[], indexes: number[]) {
  const { coverage } = projectLayer(lyricsOf(texts), {
    kind: "translation",
    sourceLines: indexes.map((i) => ({
      startMs: 10_000 + i * 20_000,
      text: `Translation${i}`,
      originalText: texts[i]!,
    })),
  });
  return { coverage, chosen: isSelectableLayer({ status: "ok", source: "netease", coverage }) };
}

const HALF_ENGLISH = ["오늘 밤 너와 함께 있고 싶어", "Baby I love you", "Oh my darling", "시간이 멈췄으면 좋겠어", "Never let me go"];

it("a K-pop song's translation isn't thin for leaving the English lines out", () => {
  assert.deepEqual(translated(HALF_ENGLISH, [0, 3]), { coverage: 1, chosen: true });
});

it("a translation that misses lines it should have still is", () => {
  const korean = ["오늘 밤 너와 함께 있고 싶어", "시간이 멈췄으면 좋겠어", "다시 만날 때까지", "Baby I love you"];
  assert.deepEqual(translated(korean, [0]), { coverage: 1 / 3, chosen: false });
  const english = ["I will always love you", "Walking down the empty street", "Nothing left to say", "Goodbye my old friend"];
  assert.deepEqual(translated(english, [0]), { coverage: 0.25, chosen: false });
});
