import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import type { SyncedLyricsPayload } from "@repo/types";
import { formatLyricsPayload } from "../src/utils/converter.js";

const page = globalThis as Record<string, unknown>;
afterEach(() => {
  delete page.document;
  delete page.XMLSerializer;
});

// The website makes its TTML in the browser. Chrome's own DOM wrote
// <body xmlns="">, so no line was in the TTML namespace.
it("makes the same TTML in a browser as on the server", () => {
  const lyrics: SyncedLyricsPayload = [
    [[1, 1000, 500, "Hello "], [1, 1500, 500, "world"]],
    [[3, 3000, 500, "Again"]],
  ];
  const onServer = formatLyricsPayload(lyrics, "ttml", { title: "Song" }).content;

  const unused = () => {
    throw new Error("used the browser's DOM");
  };
  page.document = { implementation: { createDocument: unused } };
  page.XMLSerializer = class {
    serializeToString = unused;
  };
  assert.equal(formatLyricsPayload(lyrics, "ttml", { title: "Song" }).content, onServer);
  assert.doesNotMatch(String(onServer), /xmlns=""/);
});
