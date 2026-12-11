import { TTMLParser } from "@applemusic-like-lyrics/ttml";
import { DOMParser, XMLSerializer, type Element as XmlElement } from "@xmldom/xmldom";

// Every translation and transliteration in a TTML file, one layer each, with
// the original line each text belongs to. parseTtml keeps only the first of
// each; this keeps all of them, for storing as separate layers.
//
// Apple puts them in <head> (<translations> / <transliterations>, one <text
// for="L12"> per line, keyed by the <p>'s itunes:key, in no particular order).
// AMLL-style files put them inline as x-translation / x-roman spans. Both come
// through AMLL's parser. A pass over <head> first reads what AMLL drops (the
// translation type, Apple's automaticallyCreated flag) and repairs two things
// seen in Apple's answers:
// - Keys numbered differently from the body (every key shifted, as if written
//   for another version of the lyrics). When the counts match, the texts are
//   matched to lines in order instead (keyMapping "order").
// - An x-bg part on a line whose original has no background vocals. AMLL would
//   drop it; it is kept in the line's own text instead.

export type TtmlLayerKind = "translation" | "pronunciation";

export interface TtmlLayerWord {
  startMs: number;
  endMs: number;
  // With a trailing space when a space follows it, as in compact word tokens
  text: string;
}

export interface TtmlLayerLine {
  // itunes:key of the original <p>, e.g. "L12"
  key: string;
  // The text belongs to the line's background vocals (ttm:role="x-bg")
  background: boolean;
  // Timing and text of the original line, or of its background part
  startMs: number;
  endMs: number;
  originalText: string;
  text: string;
  // Syllable timing, for word-timed transliterations
  words?: TtmlLayerWord[];
}

export interface TtmlLayer {
  kind: TtmlLayerKind;
  // The language tag as the file wrote it ("zh-Hans", "es-MX", "ja-Latn");
  // null when it had none
  lang: string | null;
  // <translation type>: "subtitle" for a translation, "replacement" for the
  // same lyrics in another script (Apple's zh-Hant of a zh-Hans song)
  type: string | null;
  // Apple marked it automaticallyCreated="true" (machine-made)
  automatic: boolean;
  // How texts were matched to lines: by their key, or in order because the
  // keys were numbered differently from the lyrics
  keyMapping: "key" | "order";
  // Texts whose key matched no line, so they were left out
  unmatchedKeys: number;
  lines: TtmlLayerLine[];
}

export interface TtmlLayers {
  // <tt xml:lang>, which Apple sometimes gets wrong
  language: string | null;
  layers: TtmlLayer[];
}

type ParsedLine = ReturnType<typeof TTMLParser.parse>["lines"][number];
type SubContent = NonNullable<ParsedLine["translations"]>[number];

type HeadInfo = Pick<TtmlLayer, "type" | "automatic" | "keyMapping" | "unmatchedKeys">;

interface BodyLine {
  el: XmlElement;
  hasBackground: boolean;
}

const HEAD_ELEMENTS: ReadonlyArray<[string, TtmlLayerKind]> = [
  ["translation", "translation"],
  ["transliteration", "pronunciation"],
];

const layerId = (kind: TtmlLayerKind, lang: string | null) => `${kind}|${lang ?? ""}`;

const isBackground = (el: XmlElement) => el.getAttribute("ttm:role") === "x-bg";

const keyNumber = (key: string) => {
  const match = /^L(\d+)$/.exec(key);
  return match ? Number(match[1]) : null;
};

// "27.395", "3:21.570" or "1:02:03.4" in milliseconds
function parseClock(value: string | null): number | null {
  if (!value) return null;
  const parts = value.trim().replace(/s$/, "").split(":").map(Number);
  if (parts.length === 0 || parts.length > 3 || parts.some((n) => Number.isNaN(n))) return null;
  return Math.round(parts.reduce((total, n) => total * 60 + n, 0) * 1000);
}

const timedSpans = (el: XmlElement) =>
  Array.from(el.getElementsByTagName("span")).filter((s) => s.getAttribute("begin"));

type Pair = [text: XmlElement, line: XmlElement];

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

// Length in units that stay comparable across scripts: one per CJK character,
// one per word otherwise (so a pinyin syllable counts like its Han character)
function units(el: XmlElement): number {
  const text = el.textContent ?? "";
  const cjk = text.match(CJK)?.length ?? 0;
  const words = text
    .replace(CJK, " ")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return cjk + words;
}

// How badly texts fit the lines they're paired with; lower is better.
// Timed texts: the share of syllables that start outside their line.
// Untimed: how much the length ratio between text and line varies.
function misfit(pairs: Pair[], timed: boolean): number {
  if (timed) {
    let outside = 0;
    let total = 0;
    for (const [text, line] of pairs) {
      const begin = parseClock(line.getAttribute("begin"));
      const end = parseClock(line.getAttribute("end"));
      for (const span of timedSpans(text)) {
        const at = parseClock(span.getAttribute("begin"));
        if (at === null || begin === null || end === null) continue;
        total++;
        if (at < begin - 500 || at > end + 500) outside++;
      }
    }
    return total > 0 ? outside / total : 1;
  }
  const logs = pairs
    .filter(([text, line]) => units(text) > 0 && units(line) > 0)
    .map(([text, line]) => Math.log(units(text) / units(line)));
  if (logs.length < 2) return Infinity;
  const median = [...logs].sort((a, b) => a - b)[Math.floor(logs.length / 2)]!;
  return logs.reduce((sum, l) => sum + Math.abs(l - median), 0) / logs.length;
}

// Whether texts whose keys don't match the lyrics fit better in order: only
// when there is one text per line and order clearly fits better than the keys
// that did match. A right layer can also have one text per line while some keys
// miss (one line without text, one key past the end); then the keys win.
function fitsInOrder(
  texts: XmlElement[],
  bodyKeys: string[],
  bodyLines: Map<string, BodyLine>,
): boolean {
  const numbers = texts.map((t) => keyNumber(t.getAttribute("for")!));
  if (
    texts.length !== bodyKeys.length ||
    numbers.some((n) => n === null) ||
    new Set(numbers).size !== numbers.length
  ) {
    return false;
  }
  const inOrder: Pair[] = texts
    .map((text, i) => ({ text, n: numbers[i]! }))
    .sort((a, b) => a.n - b.n)
    .map(({ text }, i) => [text, bodyLines.get(bodyKeys[i]!)!.el]);
  const byKey: Pair[] = texts.flatMap((text) => {
    const line = bodyLines.get(text.getAttribute("for")!);
    return line ? [[text, line.el] as Pair] : [];
  });
  if (byKey.length < 2) return true;
  const timed = texts.some((t) => timedSpans(t).length > 0);
  return misfit(inOrder, timed) < 0.6 * misfit(byKey, timed);
}

// Replaces an element by its children
function unwrap(el: XmlElement) {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

// Reads the <head> translations and transliterations, repairs their keys and
// stray x-bg parts (see the top of the file), and returns the TTML to parse:
// the input, or a re-serialized copy when something was repaired.
function prepareHead(ttmlText: string): { ttml: string; info: Map<string, HeadInfo> } {
  const info = new Map<string, HeadInfo>();
  // Broken files fail in AMLL's parse below; no need to log them here too
  const doc = new DOMParser({ onError: () => {} }).parseFromString(ttmlText, "text/xml");
  const head = doc.getElementsByTagName("head")[0];
  const body = doc.getElementsByTagName("body")[0];
  if (!head || !body) return { ttml: ttmlText, info };

  // The body's lines by key, in order, and whether each has background vocals
  const bodyKeys: string[] = [];
  const bodyLines = new Map<string, BodyLine>();
  for (const p of Array.from(body.getElementsByTagName("p"))) {
    const key = p.getAttribute("itunes:key");
    if (!key || bodyLines.has(key)) continue;
    bodyKeys.push(key);
    bodyLines.set(key, {
      el: p,
      hasBackground: Array.from(p.getElementsByTagName("span")).some(isBackground),
    });
  }

  let changed = false;
  for (const [tagName, kind] of HEAD_ELEMENTS) {
    for (const el of Array.from(head.getElementsByTagName(tagName))) {
      const texts = Array.from(el.getElementsByTagName("text")).filter((t) =>
        t.getAttribute("for"),
      );
      let unmatched = texts.filter((t) => !bodyLines.has(t.getAttribute("for")!)).length;
      let keyMapping: TtmlLayer["keyMapping"] = "key";

      // Keys numbered differently from the lyrics: match in order instead
      if (unmatched > 0 && fitsInOrder(texts, bodyKeys, bodyLines)) {
        texts
          .map((text) => ({ text, n: keyNumber(text.getAttribute("for")!)! }))
          .sort((a, b) => a.n - b.n)
          .forEach(({ text }, i) => text.setAttribute("for", bodyKeys[i]!));
        keyMapping = "order";
        unmatched = 0;
        changed = true;
      }

      // An x-bg part where the original line has none stays in the line's text
      for (const text of texts) {
        if (bodyLines.get(text.getAttribute("for")!)?.hasBackground !== false) continue;
        for (const span of Array.from(text.getElementsByTagName("span")).filter(isBackground)) {
          unwrap(span);
          changed = true;
        }
      }

      const id = layerId(kind, el.getAttribute("xml:lang") || null);
      if (info.has(id)) continue;
      info.set(id, {
        type: el.getAttribute("type") || null,
        automatic: el.getAttribute("automaticallyCreated") === "true",
        keyMapping,
        unmatchedKeys: unmatched,
      });
    }
  }

  return { ttml: changed ? new XMLSerializer().serializeToString(doc) : ttmlText, info };
}

function toWords(content: SubContent): TtmlLayerWord[] | undefined {
  const words = (content.words ?? []).filter((w) => w.text);
  if (words.length === 0 || words.every((w) => w.startTime === 0 && w.endTime === 0)) {
    return undefined;
  }
  return words.map((w) => ({
    startMs: w.startTime,
    endMs: w.endTime,
    text: w.endsWithSpace ? `${w.text} ` : w.text,
  }));
}

export function parseTtmlLayers(ttmlText: string): TtmlLayers {
  const empty: TtmlLayers = { language: null, layers: [] };
  if (!ttmlText || typeof ttmlText !== "string") return empty;

  try {
    const { ttml, info: headInfo } = prepareHead(ttmlText);
    const domParser =
      typeof globalThis.DOMParser !== "undefined"
        ? new globalThis.DOMParser()
        : (new DOMParser() as unknown as globalThis.DOMParser);
    const parsed = TTMLParser.parse(ttml, {
      domParser: domParser as NonNullable<
        ConstructorParameters<typeof TTMLParser>[0]
      >["domParser"],
    });
    const layers = new Map<string, TtmlLayer>();

    const add = (
      kind: TtmlLayerKind,
      contents: SubContent[] | undefined,
      base: Omit<TtmlLayerLine, "text" | "words">,
    ) => {
      for (const content of contents ?? []) {
        const text = content.text.replace(/\s+/g, " ").trim();
        if (!text) continue;
        const lang = content.language || null;
        const id = layerId(kind, lang);
        let layer = layers.get(id);
        if (!layer) {
          const head = headInfo.get(id);
          layer = {
            kind,
            lang,
            type: head?.type ?? null,
            automatic: head?.automatic ?? false,
            keyMapping: head?.keyMapping ?? "key",
            unmatchedKeys: head?.unmatchedKeys ?? 0,
            lines: [],
          };
          layers.set(id, layer);
        }
        const words = kind === "pronunciation" ? toWords(content) : undefined;
        layer.lines.push(words ? { ...base, text, words } : { ...base, text });
      }
    };

    for (const line of parsed.lines) {
      if (!line.id) continue;
      const main = {
        key: line.id,
        background: false,
        startMs: line.startTime,
        endMs: line.endTime,
        originalText: line.text,
      };
      add("translation", line.translations, main);
      add("pronunciation", line.romanizations, main);

      const bg = line.backgroundVocal;
      if (bg) {
        const bgBase = {
          key: line.id,
          background: true,
          startMs: bg.startTime,
          endMs: bg.endTime,
          originalText: bg.text,
        };
        add("translation", bg.translations, bgBase);
        add("pronunciation", bg.romanizations, bgBase);
      }
    }

    return {
      language: parsed.metadata?.language || null,
      layers: [...layers.values()],
    };
  } catch {
    return empty;
  }
}
