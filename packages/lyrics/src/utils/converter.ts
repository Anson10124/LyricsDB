import {
  stringifyAss,
  stringifyEslrc,
  stringifyLqe,
  stringifyLrc,
  stringifyLrcA2,
  stringifyLyl,
  stringifyLys,
  stringifyQrc,
  stringifyYrc,
  type LyricLine,
  type LyricWord,
} from "@applemusic-like-lyrics/lyric";
import { TTMLGenerator, toTTMLResult } from "@applemusic-like-lyrics/ttml";
import type {
  LyricLayerLine,
  CompactLyricLine,
  CompactLyricWord,
  FormattedLyricsResult,
  SupportedLyricFormat,
  SyncedLyricsPayload,
  VocalType,
} from "@repo/types";
import { DOMImplementation, XMLSerializer } from "@xmldom/xmldom";

import { stripInfoLines, type LyricsMetadata } from "./info-lines.js";
import { fixExplicitLyrics } from "./explicit.js";
import { extractBackgroundVocals } from "./background-vocals.js";
import { standardizeSyllables } from "./syllable-sanitizer.js";
import { normalizeCapitalization } from "./capitalization.js";
import { alignAndUnmaskLyrics } from "./matcher.js";
import { convertCompactToAmllLines } from "./amll-lines.js";
import {
  optimizeTiming,
  type OptimizeTimingOptions,
} from "./timing-optimizer.js";

export { convertCompactToAmllLines } from "./amll-lines.js";

export {
  optimizeTiming,
  cleanUnintentionalOverlaps,
  convertExcessiveBackgroundLines,
  tryAdvanceStartTime,
  type OptimizeTimingOptions,
} from "./timing-optimizer.js";

export function optimizeLyricsPayload(
  payload: SyncedLyricsPayload,
  metadata?: LyricsMetadata,
  references?: Array<SyncedLyricsPayload | string | null | undefined>,
  timingOptions?: OptimizeTimingOptions,
  preserveAuthoredStructure = false,
): SyncedLyricsPayload {
  let result = payload;
  result = stripInfoLines(result, metadata);
  if (references && references.length > 0) {
    const unmasked = alignAndUnmaskLyrics(result, references);
    result = unmasked.lyrics as SyncedLyricsPayload;
  }
  result = fixExplicitLyrics(result);
  if (preserveAuthoredStructure) return result;
  result = extractBackgroundVocals(result);
  result = standardizeSyllables(result);
  result = normalizeCapitalization(result);
  result = optimizeTiming(result, timingOptions);
  return result;
}

// Converts AMLL LyricLine array to our compact line-grouped format:
// [
//   [ [1, startMs, lengthMs, "word "], ..., "translation", "romaji" ], // Line 1
//   [ [1, startMs, lengthMs, "word "], ..., "", "" ]  // Line 2
// ]
export function convertAmllLinesToCompact(
  rawLines: LyricLine[],
  metadata?: LyricsMetadata,
  preserveAuthoredStructure = false,
): SyncedLyricsPayload {
  if (!rawLines || !Array.isArray(rawLines)) {
    return [];
  }

  const lines: CompactLyricLine[] = [];

  for (const rawLine of rawLines) {
    // Vocal role resolution:
    // 1: Main Lead, 2: Main Background, 3: Secondary Lead, 4: Secondary Background
    let vocalType: VocalType = 1;
    if (rawLine.isDuet && rawLine.isBG) {
      vocalType = 4;
    } else if (rawLine.isDuet) {
      vocalType = 3;
    } else if (rawLine.isBG) {
      vocalType = 2;
    }

    if (rawLine.words && rawLine.words.length > 0) {
      const lineWords: CompactLyricWord[] = [];
      const lineTranslation = rawLine.translatedLyric || "";
      const lineRomaji = rawLine.romanLyric || "";

      for (let i = 0; i < rawLine.words.length; i++) {
        const w = rawLine.words[i]!;
        const lengthMs = Math.max(0, w.endTime - w.startTime);
        let text = w.word;

        // Ensure trailing space on final word of the line if missing
        const isLastInLine = i === rawLine.words.length - 1;
        if (isLastInLine && !text.endsWith(" ")) {
          text = text + " ";
        }

        lineWords.push([vocalType, w.startTime, lengthMs, text]);
      }

      if (lineWords.length > 0) {
        if (lineTranslation || lineRomaji) {
          lines.push([...lineWords, lineTranslation, lineRomaji]);
        } else {
          lines.push(lineWords);
        }
      }
    }
  }

  return optimizeLyricsPayload(
    lines,
    metadata,
    undefined,
    undefined,
    preserveAuthoredStructure,
  );
}

interface TtmlParagraph {
  line: LyricLine;
  bg?: LyricLine;
}

// Mirrors toTTMLResult: a background line nests inside the preceding main
// line's <p> unless that one already has a background, in which case it gets
// its own <p>. AMLL numbers itunes:key per <p>, so paragraph i is L{i + 1}.
function groupTtmlParagraphs(lines: LyricLine[]): TtmlParagraph[] {
  const paragraphs: TtmlParagraph[] = [];
  let currentMain: TtmlParagraph | undefined;

  for (const line of lines) {
    if (line.isBG && currentMain && !currentMain.bg) {
      currentMain.bg = line;
    } else if (line.isBG) {
      paragraphs.push({ line });
    } else {
      currentMain = { line };
      paragraphs.push(currentMain);
    }
  }

  return paragraphs;
}

const TTM_NS = "http://www.w3.org/ns/ttml#metadata";
const TTS_NS = "http://www.w3.org/ns/ttml#styling";

function getTtmRole(el: Element): string | null {
  return el.getAttribute("ttm:role") || el.getAttributeNS(TTM_NS, "role");
}

// Moves the space between word spans into the spans themselves, so the word
// boundaries survive formatXml collapsing whitespace between tags.
function applyWordSpacing(container: Element, words: LyricWord[]): Element[] {
  for (const node of Array.from(container.childNodes)) {
    if (node.nodeType === 3 && (node.textContent || "").trim() === "") {
      container.removeChild(node);
    }
  }

  const childSpans = Array.from(container.childNodes).filter(
    (node): node is Element => node.nodeType === 1 && node.nodeName === "span",
  );
  const wordSpans = childSpans.filter((span) => {
    const role = getTtmRole(span);
    return role !== "x-translation" && role !== "x-roman" && role !== "x-bg";
  });

  for (let wIdx = 0; wIdx < wordSpans.length; wIdx++) {
    const span = wordSpans[wIdx]!;
    const origWord = words[wIdx];
    if (!origWord) continue;

    const rawWord = origWord.word || "";
    const hasTrailingSpace = rawWord.endsWith(" ");
    const isLastLyricWord = wIdx === wordSpans.length - 1;

    const rubyBase = span.getElementsByTagName("span")[0];
    const targetEl =
      rubyBase &&
      (rubyBase.getAttribute("tts:ruby") === "base" ||
        rubyBase.getAttributeNS(TTS_NS, "ruby") === "base")
        ? rubyBase
        : span;

    const currentText = (targetEl.textContent || "").trimEnd();

    if (hasTrailingSpace && !isLastLyricWord) {
      targetEl.textContent = currentText + " ";
    } else {
      targetEl.textContent = currentText;
    }
  }

  return childSpans;
}

export function formatXml(xml: string, indent = "  "): string {
  if (!xml || typeof xml !== "string") return "";

  const cleanXml = xml
    .replace(/>\s*</g, "><")
    .replace(/\r\n|\r/g, "\n")
    .trim();

  let formatted = "";
  let pad = 0;

  const tokens = cleanXml.match(/(<[^>]+>|[^<]+)/g) || [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!.trim();
    if (!token) continue;

    if (
      token.startsWith("<") &&
      !token.startsWith("</") &&
      !token.endsWith("/>") &&
      !token.startsWith("<?") &&
      !token.startsWith("<!--")
    ) {
      const match = token.match(/^<([a-zA-Z0-9_:-]+)/);
      const tagName = match ? match[1] : null;

      if (tagName && i + 2 < tokens.length) {
        const nextToken = tokens[i + 1]!;
        const nextNextToken = tokens[i + 2]!.trim();

        if (!nextToken.startsWith("<") && nextNextToken === `</${tagName}>`) {
          formatted += `${indent.repeat(pad)}${token}${nextToken}${nextNextToken}\n`;
          i += 2;
          continue;
        }
      }
    }

    if (
      token.startsWith("<?") ||
      token.startsWith("<!") ||
      token.startsWith("<!--")
    ) {
      formatted += `${indent.repeat(pad)}${token}\n`;
    } else if (token.startsWith("</")) {
      pad = Math.max(0, pad - 1);
      formatted += `${indent.repeat(pad)}${token}\n`;
    } else if (
      token.startsWith("<") &&
      (token.endsWith("/>") || token.endsWith("/ >"))
    ) {
      formatted += `${indent.repeat(pad)}${token}\n`;
    } else if (token.startsWith("<")) {
      formatted += `${indent.repeat(pad)}${token}\n`;
      pad += 1;
    } else {
      formatted += `${indent.repeat(pad)}${token}\n`;
    }
  }

  return formatted.trim();
}

export type { SupportedLyricFormat, FormattedLyricsResult } from "@repo/types";

// A translation or pronunciation beyond the one in the inline slots: one entry
// per stored line, as a layer's projection
export interface ExtraLayer {
  lang: string;
  lines: readonly LyricLayerLine[];
}

// Languages of the inline translation and romaji, when a request chose them,
// and further languages it asked for. TTML labels the inline ones (it assumes
// Simplified Chinese and Japanese romaji otherwise) and writes the extras
// beside them; LQE and ASS name the inline ones; other formats ignore this.
export interface ExportLanguages {
  translation?: string;
  pronunciation?: string;
  extraTranslations?: readonly ExtraLayer[];
  extraPronunciations?: readonly ExtraLayer[];
}

const extraText = (line: LyricLayerLine | undefined): string =>
  !line ? "" : typeof line === "string" ? line : line.text;

// Adds the extra translations and pronunciations to TTML lines (and their
// background vocals). `ttmlLines[i]` is paragraph i of groupTtmlParagraphs.
function addExtraLayers(
  lyrics: SyncedLyricsPayload,
  amllLines: LyricLine[],
  ttmlLines: Array<{
    translations?: Array<{ language?: string; text: string }>;
    romanizations?: Array<{ language?: string; text: string }>;
    backgroundVocal?: {
      translations?: Array<{ language?: string; text: string }>;
      romanizations?: Array<{ language?: string; text: string }>;
    };
  }>,
  languages: ExportLanguages,
): void {
  const translations = languages.extraTranslations ?? [];
  const pronunciations = languages.extraPronunciations ?? [];
  if (translations.length === 0 && pronunciations.length === 0) return;
  // convertCompactToAmllLines leaves out lines without words
  const kept = lyrics.flatMap((line, i) =>
    Array.isArray(line) && line.some((item) => Array.isArray(item)) ? [i] : [],
  );
  if (kept.length !== amllLines.length) return;
  const indexOf = new Map(amllLines.map((line, k) => [line, kept[k]!]));

  const add = (
    target: NonNullable<(typeof ttmlLines)[number]["backgroundVocal"]>,
    line: LyricLine,
  ) => {
    const index = indexOf.get(line);
    if (index === undefined) return;
    for (const extra of translations) {
      const text = extraText(extra.lines[index]);
      if (text) (target.translations ??= []).push({ language: extra.lang, text });
    }
    for (const extra of pronunciations) {
      const text = extraText(extra.lines[index]);
      if (text) (target.romanizations ??= []).push({ language: extra.lang, text });
    }
  };
  groupTtmlParagraphs(amllLines).forEach((paragraph, i) => {
    const ttmlLine = ttmlLines[i];
    if (!ttmlLine) return;
    add(ttmlLine, paragraph.line);
    if (paragraph.bg && ttmlLine.backgroundVocal) add(ttmlLine.backgroundVocal, paragraph.bg);
  });
}

// "; Translation: en (the -trans lines)" in [Script Info], where ASS allows comments
function labelAssLanguages(ass: string, languages: ExportLanguages): string {
  const notes = [
    languages.translation && `; Translation: ${languages.translation} (the -trans lines)`,
    languages.pronunciation && `; Pronunciation: ${languages.pronunciation} (the -roman lines)`,
  ].filter(Boolean);
  if (notes.length === 0) return ass;
  return ass.replace("[Script Info]\n", `[Script Info]\n${notes.join("\n")}\n`);
}

export function formatLyricsPayload(
  lyrics:
    | SyncedLyricsPayload
    | string
    | Record<string, unknown>
    | null
    | undefined,
  format: string = "json",
  metadata: { title?: string; artist?: string; album?: string } = {},
  languages: ExportLanguages = {},
): FormattedLyricsResult {
  const normFormat = format
    .toLowerCase()
    .trim()
    .replace(/^\./, "") as SupportedLyricFormat;

  if (!lyrics) {
    return { content: "", contentType: "text/plain" };
  }

  // If plain text string
  if (typeof lyrics === "string") {
    if (normFormat === "json") {
      return { content: { plain: lyrics }, contentType: "application/json" };
    }
    if (normFormat === "ttml" || lyrics.trim().startsWith("<")) {
      return {
        content: formatXml(lyrics),
        contentType: "application/xml; charset=utf-8",
      };
    }
    return { content: lyrics, contentType: "text/plain; charset=utf-8" };
  }

  // If not structured array, fallback
  if (!Array.isArray(lyrics)) {
    if (normFormat === "json") {
      return { content: lyrics, contentType: "application/json" };
    }
    return { content: JSON.stringify(lyrics), contentType: "application/json" };
  }

  if (normFormat === "json") {
    return { content: lyrics, contentType: "application/json" };
  }

  const amllLines = convertCompactToAmllLines(lyrics as SyncedLyricsPayload);

  let formatted = "";
  let contentType = "text/plain; charset=utf-8";

  switch (normFormat) {
    case "ttml": {
      const domImplementation =
        typeof document !== "undefined"
          ? document.implementation
          : new DOMImplementation();
      const xmlSerializer =
        typeof (globalThis as { XMLSerializer?: new () => unknown })
          .XMLSerializer !== "undefined"
          ? new (globalThis as unknown as { XMLSerializer: new () => unknown })
              .XMLSerializer()
          : new XMLSerializer();

      const generator = new TTMLGenerator({
        domImplementation,
        xmlSerializer: xmlSerializer as NonNullable<
          ConstructorParameters<typeof TTMLGenerator>[0]
        >["xmlSerializer"],
      });

      const amllMeta: [string, string[]][] = [];
      if (metadata.title) amllMeta.push(["title", [metadata.title]]);
      if (metadata.artist) amllMeta.push(["artist", [metadata.artist]]);
      if (metadata.album) amllMeta.push(["album", [metadata.album]]);

      const ttmlResult = toTTMLResult(
        amllLines as unknown as Parameters<typeof toTTMLResult>[0],
        amllMeta,
        {
          translationLanguage: languages.translation || "zh-Hans",
          romanizationLanguage: languages.pronunciation || "ja-Latn",
        },
      );

      addExtraLayers(
        lyrics as SyncedLyricsPayload,
        amllLines,
        ttmlResult.lines as Parameters<typeof addExtraLayers>[2],
        languages,
      );

      generator.generate(ttmlResult);
      const doc = (generator as unknown as { doc?: Document }).doc;

      if (doc) {
        const paragraphs = new Map<string, TtmlParagraph>(
          groupTtmlParagraphs(amllLines).map((paragraph, idx) => [
            `L${idx + 1}`,
            paragraph,
          ]),
        );

        for (const p of Array.from(doc.getElementsByTagName("p"))) {
          const paragraph = paragraphs.get(p.getAttribute("itunes:key") || "");
          if (!paragraph) continue;
          const { line, bg } = paragraph;

          // A background line that couldn't nest into a main line is its own <p>
          if (line.isBG) p.setAttributeNS(TTM_NS, "ttm:role", "x-bg");
          if (line.isDuet) p.setAttributeNS(TTM_NS, "ttm:agent", "v2");

          const childSpans = applyWordSpacing(p, line.words);
          const bgSpan = childSpans.find((span) => getTtmRole(span) === "x-bg");
          if (bg && bgSpan) applyWordSpacing(bgSpan, bg.words);
        }
      }

      const serializer = xmlSerializer as {
        serializeToString: (doc: unknown) => string;
      };

      let rawXml = serializer.serializeToString(
        doc ||
          (generator as unknown as { doc: Document }).doc ||
          generator.generate(ttmlResult),
      );

      if (amllLines.some((l) => l.isDuet)) {
        if (!rawXml.includes('xml:id="v2"')) {
          rawXml = rawXml.replace(
            '<ttm:agent type="person" xml:id="v1"/>',
            '<ttm:agent type="person" xml:id="v1"/>\n      <ttm:agent type="person" xml:id="v2"/>',
          );
        }
      }

      formatted = formatXml(rawXml);
      contentType = "application/xml; charset=utf-8";
    }
      break;
    case "lrc":
      formatted = stringifyLrc(amllLines);
      break;
    case "lrca2":
      formatted = stringifyLrcA2(amllLines);
      break;
    case "yrc":
      formatted = stringifyYrc(amllLines);
      break;
    case "qrc":
      formatted = stringifyQrc(amllLines);
      break;
    case "eslrc":
      formatted = stringifyEslrc(amllLines);
      break;
    case "ass":
      formatted = labelAssLanguages(stringifyAss(amllLines), languages);
      break;
    case "lyl":
      formatted = stringifyLyl(amllLines);
      break;
    case "lys":
      formatted = stringifyLys(amllLines);
      break;
    case "lqe":
      formatted = stringifyLqe(amllLines);
      // The pronunciation's language when a request chose one, not "romaji"
      if (languages.pronunciation) {
        formatted = formatted.replace(
          "language@romaji]",
          `language@${languages.pronunciation}]`,
        );
      }
      break;
    default:
      formatted = stringifyLrc(amllLines);
      break;
  }

  return { content: formatted, contentType };
}
