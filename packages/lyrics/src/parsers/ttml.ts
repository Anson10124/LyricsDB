import { TTMLParser, toAmllLyrics } from "@applemusic-like-lyrics/ttml";
import { DOMParser } from "@xmldom/xmldom";
import type { SyncedLyricsPayload } from "@repo/types";
import { convertAmllLinesToCompact } from "../utils/converter.js";

// Parses Apple Music TTML lyrics into line-grouped compact tuple format.
export function parseTtml(
  ttmlText: string,
  metadata?: { title?: string; artist?: string },
): SyncedLyricsPayload {
  if (!ttmlText || typeof ttmlText !== "string") {
    return [];
  }

  try {
    const domParser =
      typeof globalThis.DOMParser !== "undefined"
        ? new globalThis.DOMParser()
        : (new DOMParser() as unknown as globalThis.DOMParser);

    const ttmlResult = TTMLParser.parse(ttmlText, {
      domParser: domParser as NonNullable<
        ConstructorParameters<typeof TTMLParser>[0]
      >["domParser"],
    });
    const parsed = toAmllLyrics(ttmlResult);
    return convertAmllLinesToCompact(parsed.lines, metadata);
  } catch {
    return [];
  }
}


// The text of untimed TTML (itunes:timing="None"): one line per <p>, a blank line
// between the <div> stanzas. Empty when it has none.
export function ttmlToPlainText(ttmlText: string): string {
  if (!ttmlText || typeof ttmlText !== "string") return "";
  try {
    const doc = new DOMParser().parseFromString(ttmlText, "text/xml");
    const body = doc.getElementsByTagName("body")[0];
    if (!body) return "";
    const stanzas: string[] = [];
    const divs = Array.from(body.getElementsByTagName("div"));
    for (const container of divs.length > 0 ? divs : [body]) {
      const lines = Array.from(container.getElementsByTagName("p"))
        .map((p) => (p.textContent ?? "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
      if (lines.length > 0) stanzas.push(lines.join("\n"));
    }
    return stanzas.join("\n\n");
  } catch {
    return "";
  }
}
