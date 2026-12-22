import assert from "node:assert/strict";
import { test } from "node:test";
import { alignRomajiTokensToLineBoundaries } from "../src/utils/translation-matcher.js";

// The letters at a line break were compared again for every possible line start
test("splitting a long pronunciation compares the letters at each break once", () => {
  const lines = Array.from({ length: 20 }, () => "ゆめひか");
  let compared = 0;
  const token = (text: string) =>
    ({
      toLowerCase: () => {
        compared++;
        return text;
      },
      toString: () => text,
    }) as unknown as string;
  const tokens = Array.from({ length: 80 }, (_, i) => token(["yu", "me", "hi", "ka"][i % 4]!));

  const parts = alignRomajiTokensToLineBoundaries(tokens, lines);

  assert.deepEqual(parts.map((part) => part.map(String).join(" ")), lines.map(() => "yu me hi ka"));
  // 20 lines x 80 tokens x 2 sides at most
  assert.ok(compared <= 3200, `compared ${compared} times`);
});
