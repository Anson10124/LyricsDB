import type {
  CompactLyricWord,
  SyncedLyricsPayload,
} from "@repo/types";

import {
  applyCasing,
  fixExplicitText,
  guessMaskedWordFromContext,
  isMaskedToken,
  isWholeSwearWord,
  matchProfanityByShape,
  PROFANITY_DICTIONARY,
} from "./explicit.js";

export interface NormalizedWord {
  raw: string;
  clean: string;
  lower: string;
  isMasked: boolean;
  startMs?: number;
  lengthMs?: number;
}

export interface NormalizedLine {
  rawText: string;
  cleanText: string;
  lowerText: string;
  startMs?: number;
  endMs?: number;
  words: NormalizedWord[];
}

export interface ReferenceDocument {
  lines: NormalizedLine[];
  allWords: Array<NormalizedWord & { lineIndex: number }>;
}

export function decomposeToken(tokenText: string): {
  leadingPunct: string;
  coreWord: string;
  trailingPunct: string;
  trailingSpace: string;
} {
  if (!tokenText) {
    return {
      leadingPunct: "",
      coreWord: "",
      trailingPunct: "",
      trailingSpace: "",
    };
  }

  let text = tokenText;
  let trailingSpace = "";
  if (text.endsWith(" ")) {
    trailingSpace = " ";
    text = text.slice(0, -1);
  }

  // Extract leading non-alphanumeric / quotes / brackets (excluding * and #)
  const leadingMatch = text.match(/^["'([{<«“‘—-]+/);
  const leadingPunct = leadingMatch ? leadingMatch[0] : "";

  text = text.slice(leadingPunct.length);

  // Extract trailing punctuation / quotes / brackets
  const trailingMatch = text.match(/[!?,.:;)"\]}>»”’—-]+$/);
  const trailingPunct = trailingMatch ? trailingMatch[0] : "";
  const coreWord = text.slice(0, text.length - trailingPunct.length);

  return {
    leadingPunct,
    coreWord: coreWord || text,
    trailingPunct,
    trailingSpace,
  };
}

export function cleanWord(word: string): string {
  if (!word) return "";
  return word
    .toLowerCase()
    .replace(/[^\p{L}\p{N}*]/gu, "")
    .trim();
}

function parseLrcTimestamp(tag: string): number | null {
  const match = tag.match(/\[(\d{1,2}):(\d{2})(?:\.(\d{2,3}))?\]/);
  if (!match) return null;
  const minutes = Number.parseInt(match[1] || "0", 10);
  const seconds = Number.parseInt(match[2] || "0", 10);
  let ms = 0;
  if (match[3]) {
    ms =
      match[3].length === 2
        ? Number.parseInt(match[3], 10) * 10
        : Number.parseInt(match[3], 10);
  }
  return minutes * 60000 + seconds * 1000 + ms;
}

export function extractReferenceDocument(
  reference: SyncedLyricsPayload | string | null | undefined,
): ReferenceDocument | null {
  if (!reference) return null;

  const lines: NormalizedLine[] = [];
  const allWords: Array<NormalizedWord & { lineIndex: number }> = [];

  if (Array.isArray(reference)) {
    // SyncedLyricsPayload
    for (let lIdx = 0; lIdx < reference.length; lIdx++) {
      const compactLine = reference[lIdx];
      if (!Array.isArray(compactLine) || compactLine.length === 0) continue;

      let startMs: number | undefined;
      let endMs: number | undefined;
      const lineWords: NormalizedWord[] = [];
      let fullLineText = "";

      const words = compactLine.filter((item): item is CompactLyricWord =>
        Array.isArray(item),
      );

      for (const wordToken of words) {
        if (!wordToken || typeof wordToken[3] !== "string") continue;
        const [, tokenStartMs, tokenLenMs, rawWordText] = wordToken;

        if (startMs === undefined) startMs = tokenStartMs;
        endMs = Math.max(endMs || 0, tokenStartMs + (tokenLenMs || 0));

        fullLineText += rawWordText;
        const { coreWord } = decomposeToken(rawWordText);
        if (!coreWord) continue;

        const nw: NormalizedWord = {
          raw: coreWord,
          clean: cleanWord(coreWord),
          lower: coreWord.toLowerCase(),
          isMasked: isMaskedToken(coreWord),
          startMs: tokenStartMs,
          lengthMs: tokenLenMs,
        };
        lineWords.push(nw);
        allWords.push({ ...nw, lineIndex: lIdx });
      }

      if (lineWords.length > 0) {
        lines.push({
          rawText: fullLineText.trim(),
          cleanText: cleanWord(fullLineText),
          lowerText: fullLineText.toLowerCase().trim(),
          startMs,
          endMs,
          words: lineWords,
        });
      }
    }
  } else if (typeof reference === "string") {
    const rawLines = reference.split(/\r?\n/);

    for (let lIdx = 0; lIdx < rawLines.length; lIdx++) {
      const rawLine = rawLines[lIdx]?.trim();
      if (!rawLine) continue;

      let lineText = rawLine;
      let startMs: number | undefined;

      // Check for leading LRC timestamp e.g. [00:00.931]
      const lrcMatch = lineText.match(/^\[\d{1,2}:\d{2}(?:\.\d{2,3})?\]/);
      if (lrcMatch && lrcMatch[0]) {
        const parsedMs = parseLrcTimestamp(lrcMatch[0]);
        if (parsedMs !== null) {
          startMs = parsedMs;
        }
        lineText = lineText.replace(/^\[\d{1,2}:\d{2}(?:\.\d{2,3})?\]\s*/, "");
      }

      // Strip any inline word timestamp tags e.g. <00:00.00> or (0,0)
      lineText = lineText
        .replace(/<\d+:\d+(?:\.\d+)?>/g, "")
        .replace(/\(\d+,\s*\d+(?:,\s*\d+)?\)/g, "")
        .trim();

      if (!lineText || lineText.startsWith("[ti:") || lineText.startsWith("[ar:")) {
        continue;
      }

      const rawWords = lineText.split(/\s+/).filter(Boolean);
      const lineWords: NormalizedWord[] = [];

      for (const rw of rawWords) {
        const { coreWord } = decomposeToken(rw);
        if (!coreWord) continue;
        const nw: NormalizedWord = {
          raw: coreWord,
          clean: cleanWord(coreWord),
          lower: coreWord.toLowerCase(),
          isMasked: isMaskedToken(coreWord),
        };
        lineWords.push(nw);
        allWords.push({ ...nw, lineIndex: lines.length });
      }

      if (lineWords.length > 0) {
        lines.push({
          rawText: lineText,
          cleanText: cleanWord(lineText),
          lowerText: lineText.toLowerCase(),
          startMs,
          words: lineWords,
        });
      }
    }
  }

  if (lines.length === 0 && allWords.length === 0) {
    return null;
  }

  return { lines, allWords };
}

// A masked word with every mask symbol turned into "*", e.g. "F#@k" -> "f**k"
function maskShape(word: string): string {
  return word
    .toLowerCase()
    .replace(/[*#@$%!_-]/g, "*")
    .replace(/[^\p{L}\p{N}*]/gu, "");
}

// Stems of swear words, so forms missing from the dictionary still count
const PROFANITY_STEM = /fuck|shit|bitch|nigg|cunt|puss|whore|damn|bastard|dick|cock/;

function isProfanityText(clean: string): boolean {
  return PROFANITY_DICTIONARY.includes(clean) || PROFANITY_STEM.test(clean);
}

// Checks if an unmasked candidate word is compatible with a masked token.
// A pure mask (****) takes only a swear word, unless allowAnyWord: the caller
// has pinned the word down exactly, between two matching words
export function isWordCompatibleWithMask(
  maskedWord: string,
  candidateWord: string,
  allowAnyWord = false,
): boolean {
  if (!maskedWord || !candidateWord || isMaskedToken(candidateWord)) {
    return false;
  }

  const shape = maskShape(maskedWord);
  const cand = cleanWord(candidateWord);
  if (!shape || !cand) return false;

  // Pure mask (*****, ####): the star count is often not the length (Apple
  // gives the n-word four stars), so it says nothing but "a swear word"
  if (/^\*+$/.test(shape)) return allowAnyWord || isProfanityText(cand);

  // The letters shown before and after the stars must be there (sh*t, f***ing)
  const prefix = shape.match(/^[^*]*/)![0];
  const suffix = shape.match(/[^*]*$/)![0];
  if (cand.length <= prefix.length + suffix.length) return false;
  if (!cand.startsWith(prefix) || !cand.endsWith(suffix)) return false;

  // Letters can still fit an ordinary word ("s**t" and "seat"): take it only
  // when it is a known profanity or has exactly the masked length
  return isProfanityText(cand) || cand.length === shape.length;
}

function isProfanity(word: NormalizedWord): boolean {
  return isProfanityText(word.clean);
}

// Word alignment between a target line and a reference line. Unmasked words
// that appear in both, in order, are anchors; masked target words are filled
// only from the reference words between the same two anchors
export function alignWordsInLine(
  targetWords: NormalizedWord[],
  refWords: NormalizedWord[],
): Map<number, NormalizedWord> {
  const alignment = new Map<number, NormalizedWord>();
  if (targetWords.length === 0 || refWords.length === 0) {
    return alignment;
  }

  // 1. Anchors: [target index, reference index]
  const anchors: Array<[number, number]> = [[-1, -1]];
  let refIdx = 0;
  for (let tIdx = 0; tIdx < targetWords.length; tIdx++) {
    const tWord = targetWords[tIdx]!;
    if (tWord.isMasked) continue;
    for (let r = refIdx; r < Math.min(refWords.length, refIdx + 5); r++) {
      const rWord = refWords[r]!;
      if (!rWord.isMasked && tWord.clean === rWord.clean) {
        anchors.push([tIdx, r]);
        alignment.set(tIdx, rWord);
        refIdx = r + 1;
        break;
      }
    }
  }
  anchors.push([targetWords.length, refWords.length]);

  // 2. Fill the masked words in each gap between two anchors
  for (let a = 0; a < anchors.length - 1; a++) {
    const [tPrev, rPrev] = anchors[a]!;
    const [tNext, rNext] = anchors[a + 1]!;
    const tGap: number[] = [];
    for (let t = tPrev + 1; t < tNext; t++) tGap.push(t);
    const rGap = refWords.slice(rPrev + 1, rNext);
    const masked = tGap.filter((t) => targetWords[t]!.isMasked);
    if (masked.length === 0 || rGap.length === 0) continue;

    const fill = (
      tIdx: number,
      rWord: NormalizedWord | undefined,
      allowAnyWord = false,
    ) => {
      const tWord = targetWords[tIdx]!;
      if (
        rWord &&
        !rWord.isMasked &&
        isWordCompatibleWithMask(tWord.raw, rWord.raw, allowAnyWord)
      ) {
        alignment.set(tIdx, rWord);
      }
    };

    // Same number of words on both sides: they line up one to one. Only a gap
    // closed by matching words on both sides pins down a non-swear word
    if (tGap.length === rGap.length) {
      const closed = tPrev >= 0 && tNext < targetWords.length;
      tGap.forEach((tIdx, i) => {
        if (targetWords[tIdx]!.isMasked) fill(tIdx, rGap[i], closed);
      });
      continue;
    }

    // Different counts: if the reference has exactly one swear word per masked
    // word in this gap, those are the ones ("yeah **** you" / "yeah baby, shit you")
    const swears = rGap.filter((w) => !w.isMasked && isProfanity(w));
    if (swears.length === masked.length) {
      masked.forEach((tIdx, i) => fill(tIdx, swears[i]));
      continue;
    }

    // A gap open at one end of the line lines up from its anchored side
    const openAtEnd = tNext === targetWords.length && rPrev >= 0;
    const openAtStart = tPrev === -1 && rNext < refWords.length;
    if (openAtEnd) {
      tGap.forEach((tIdx, i) => {
        if (targetWords[tIdx]!.isMasked) fill(tIdx, rGap[i]);
      });
    } else if (openAtStart) {
      tGap.forEach((tIdx, i) => {
        if (targetWords[tIdx]!.isMasked) {
          fill(tIdx, rGap[rGap.length - tGap.length + i]);
        }
      });
    }
  }

  return alignment;
}

// Strategy 1: Line-level alignment with reference lines
export function findUnmaskedWordFromLine(
  targetLine: NormalizedLine,
  targetWordIdx: number,
  refDoc: ReferenceDocument,
): string | null {
  const targetWord = targetLine.words[targetWordIdx];
  if (!targetWord || !targetWord.isMasked) return null;

  const scored: Array<{ line: NormalizedLine; score: number }> = [];
  const unmaskedTarget = targetLine.words.filter((w) => !w.isMasked);

  for (const refLine of refDoc.lines) {
    let score = 0;

    // Timing bonus if both have timestamps
    if (targetLine.startMs !== undefined && refLine.startMs !== undefined) {
      const deltaMs = Math.abs(targetLine.startMs - refLine.startMs);
      if (deltaMs <= 3000) {
        score += 0.4 * (1 - deltaMs / 3000);
      }
    }

    // Word token overlap of unmasked words
    if (unmaskedTarget.length > 0) {
      let matchedCount = 0;
      for (const ut of unmaskedTarget) {
        if (refLine.words.some((rw) => !rw.isMasked && rw.clean === ut.clean)) {
          matchedCount++;
        }
      }
      score += 0.6 * (matchedCount / unmaskedTarget.length);
    } else if (targetLine.startMs !== undefined && refLine.startMs !== undefined) {
      score += 0.5;
    }

    if (score >= 0.45) scored.push({ line: refLine, score });
  }

  // Try every similar line, best first: the best one may be censored too
  scored.sort((a, b) => b.score - a.score);
  for (const { line } of scored) {
    const alignedWord = alignWordsInLine(targetLine.words, line.words).get(
      targetWordIdx,
    );
    // alignWordsInLine has already checked it against the mask
    if (alignedWord && !alignedWord.isMasked) {
      return alignedWord.raw;
    }
  }

  return null;
}

// Strategy 2: Context-window phrase search in allWords across line breaks.
// Counts how many neighbouring words match on each side, outward from the
// masked word; the best match with at least 2 wins, unless it is a tie
// between different words
export function findUnmaskedWordFromPhrase(
  prevWords: NormalizedWord[],
  nextWords: NormalizedWord[],
  targetMaskedWord: NormalizedWord,
  refDoc: ReferenceDocument,
): string | null {
  if (prevWords.length === 0 && nextWords.length === 0) {
    return null;
  }

  // A masked neighbour matches any word but does not count
  const contextScore = (word: NormalizedWord, refWord: NormalizedWord | undefined) => {
    if (!refWord) return -1;
    if (word.isMasked) return 0;
    return word.clean && word.clean === refWord.clean ? 1 : -1;
  };

  let best: string | null = null;
  let bestScore = 1;
  let tie = false;

  for (let i = 0; i < refDoc.allWords.length; i++) {
    const curRefWord = refDoc.allWords[i]!;
    if (curRefWord.isMasked) continue;
    if (!isWordCompatibleWithMask(targetMaskedWord.raw, curRefWord.raw)) continue;

    let score = 0;
    for (let p = 0; p < prevWords.length; p++) {
      const s = contextScore(
        prevWords[prevWords.length - 1 - p]!,
        refDoc.allWords[i - 1 - p],
      );
      if (s < 0) break;
      score += s;
    }
    for (let n = 0; n < nextWords.length; n++) {
      const s = contextScore(nextWords[n]!, refDoc.allWords[i + 1 + n]);
      if (s < 0) break;
      score += s;
    }

    if (score > bestScore) {
      best = curRefWord.raw;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && best && cleanWord(best) !== curRefWord.clean) {
      tie = true;
    }
  }

  return tie ? null : best;
}

// Unmasks a single token using all reference documents and fallback heuristics
export function resolveUnmaskedWord(
  targetLine: NormalizedLine,
  targetWordIdx: number,
  prevWords: NormalizedWord[],
  nextWords: NormalizedWord[],
  references: ReferenceDocument[],
): string | null {
  const targetWord = targetLine.words[targetWordIdx];
  if (!targetWord || !targetWord.isMasked) return null;

  // 1. Try Line Alignment across references
  for (const refDoc of references) {
    const word = findUnmaskedWordFromLine(targetLine, targetWordIdx, refDoc);
    if (word) return word;
  }

  // 2. Try Context Window Phrase Search across references
  for (const refDoc of references) {
    const word = findUnmaskedWordFromPhrase(
      prevWords,
      nextWords,
      targetWord,
      refDoc,
    );
    if (word) return word;
  }

  // 3. Heuristic / Shape Dictionary Match (only when the letters shown are unambiguous)
  const shapeMatch = matchProfanityByShape(targetWord.raw);
  if (shapeMatch) {
    return shapeMatch;
  }

  // 4. A set phrase around the word ("what the ****", "son of a ****")
  const contextMatch = guessMaskedWordFromContext(
    prevWords.map((w) => w.raw),
    nextWords.map((w) => w.raw),
  );
  if (contextMatch && isWordCompatibleWithMask(targetWord.raw, contextMatch)) {
    return contextMatch;
  }

  // 5. Regex replacement fallback
  const fixed = fixExplicitText(targetWord.raw);
  if (fixed !== targetWord.raw && !isMaskedToken(fixed)) {
    return fixed;
  }

  return null;
}

export function alignAndUnmaskLyrics(
  target: SyncedLyricsPayload | string,
  references: Array<SyncedLyricsPayload | string | null | undefined>,
): { lyrics: SyncedLyricsPayload | string; unmaskedCount: number } {
  if (!target) {
    return { lyrics: target, unmaskedCount: 0 };
  }

  const validReferences: ReferenceDocument[] = [];
  for (const ref of references) {
    const doc = extractReferenceDocument(ref);
    if (doc) validReferences.push(doc);
  }
  // Last, the lyrics themselves: a line censored once is often uncensored
  // where it repeats (a chorus)
  const selfDoc = extractReferenceDocument(target);
  if (selfDoc) validReferences.push(selfDoc);

  let unmaskedCount = 0;

  if (Array.isArray(target)) {
    const targetPayload = target as SyncedLyricsPayload;
    const normalizedTargetLines: NormalizedLine[] = [];

    // Pre-normalize target lines
    for (const line of targetPayload) {
      if (!Array.isArray(line)) continue;
      const words = line.filter((item): item is CompactLyricWord =>
        Array.isArray(item),
      );
      const lineWords: NormalizedWord[] = [];
      let fullText = "";
      let startMs: number | undefined;
      let endMs: number | undefined;

      for (const wToken of words) {
        if (!wToken || typeof wToken[3] !== "string") continue;
        const [, tokenStartMs, tokenLenMs, rawText] = wToken;
        if (startMs === undefined) startMs = tokenStartMs;
        endMs = Math.max(endMs || 0, tokenStartMs + (tokenLenMs || 0));
        fullText += rawText;

        const { coreWord } = decomposeToken(rawText);
        lineWords.push({
          raw: coreWord,
          clean: cleanWord(coreWord),
          lower: coreWord.toLowerCase(),
          isMasked: isMaskedToken(coreWord),
          startMs: tokenStartMs,
          lengthMs: tokenLenMs,
        });
      }

      normalizedTargetLines.push({
        rawText: fullText.trim(),
        cleanText: cleanWord(fullText),
        lowerText: fullLineTextCase(fullText),
        startMs,
        endMs,
        words: lineWords,
      });
    }

    // Build unmasked payload
    const unmaskedPayload: SyncedLyricsPayload = [];

    for (let lIdx = 0; lIdx < targetPayload.length; lIdx++) {
      const line = targetPayload[lIdx];
      const normLine = normalizedTargetLines[lIdx];
      if (!line || !Array.isArray(line) || !normLine) {
        if (line) unmaskedPayload.push(line);
        continue;
      }

      const words = line.filter((item): item is CompactLyricWord => Array.isArray(item));
      const stringTokens = line.filter((item): item is string => typeof item === "string");

      const newLine: CompactLyricWord[] = [];

      for (let wIdx = 0; wIdx < words.length; wIdx++) {
        const token = words[wIdx]!;
        const [vocalType, startMs, lengthMs, text] = token;

        if (!isMaskedToken(text)) {
          newLine.push(token);
          continue;
        }

        const { leadingPunct, coreWord, trailingPunct, trailingSpace } =
          decomposeToken(text);

        // Gather up to 3 preceding and 3 following unmasked words
        const prevWords: NormalizedWord[] = [];
        for (let p = Math.max(0, wIdx - 3); p < wIdx; p++) {
          if (normLine.words[p]) prevWords.push(normLine.words[p]!);
        }

        const nextWords: NormalizedWord[] = [];
        for (let n = wIdx + 1; n < Math.min(normLine.words.length, wIdx + 4); n++) {
          if (normLine.words[n]) nextWords.push(normLine.words[n]!);
        }

        const unmaskedWord = resolveUnmaskedWord(
          normLine,
          wIdx,
          prevWords,
          nextWords,
          validReferences,
        );

        if (unmaskedWord) {
          const casedWord = applyCasing(
            coreWord,
            unmaskedWord,
            normLine.rawText,
          );
          let finalTrailingSpace = trailingSpace;
          if (
            !finalTrailingSpace &&
            isWholeSwearWord(unmaskedWord, words[wIdx + 1]?.[3]) &&
            !coreWord.endsWith("-") &&
            !unmaskedWord.endsWith("-")
          ) {
            finalTrailingSpace = " ";
          }
          const newText =
            leadingPunct + casedWord + trailingPunct + finalTrailingSpace;
          newLine.push([vocalType, startMs, lengthMs, newText]);
          unmaskedCount++;
        } else {
          // Fallback to explicit text fix
          let fallbackText = fixExplicitText(text);
          if (
            isWholeSwearWord(fallbackText, words[wIdx + 1]?.[3]) &&
            !fallbackText.endsWith(" ") &&
            !fallbackText.endsWith("-")
          ) {
            fallbackText = fallbackText + " ";
          }
          if (fallbackText !== text) {
            newLine.push([vocalType, startMs, lengthMs, fallbackText]);
            unmaskedCount++;
          } else {
            newLine.push(token);
          }
        }
      }

      unmaskedPayload.push([...newLine, ...stringTokens]);
    }

    return { lyrics: unmaskedPayload, unmaskedCount };
  }

  if (typeof target === "string") {
    const rawTargetLines = target.split(/\r?\n/);
    const normalizedTargetLines: NormalizedLine[] = [];

    for (const rawLine of rawTargetLines) {
      const lineWords: NormalizedWord[] = [];
      const tokens = rawLine.split(/\s+/).filter(Boolean);

      for (const t of tokens) {
        const { coreWord } = decomposeToken(t);
        lineWords.push({
          raw: coreWord,
          clean: cleanWord(coreWord),
          lower: coreWord.toLowerCase(),
          isMasked: isMaskedToken(coreWord),
        });
      }

      normalizedTargetLines.push({
        rawText: rawLine.trim(),
        cleanText: cleanWord(rawLine),
        lowerText: fullLineTextCase(rawLine),
        words: lineWords,
      });
    }

    const unmaskedLines: string[] = [];

    for (let lIdx = 0; lIdx < rawTargetLines.length; lIdx++) {
      const lineStr = rawTargetLines[lIdx]!;
      const normLine = normalizedTargetLines[lIdx]!;

      if (!isMaskedToken(lineStr)) {
        unmaskedLines.push(lineStr);
        continue;
      }

      const tokens = lineStr.split(/(\s+)/);
      const newTokens: string[] = [];
      let wordIdx = 0;

      for (const t of tokens) {
        if (!t.trim() || !isMaskedToken(t)) {
          newTokens.push(t);
          if (t.trim()) wordIdx++;
          continue;
        }

        const { leadingPunct, coreWord, trailingPunct, trailingSpace } =
          decomposeToken(t);

        // Gather surrounding words
        const prevWords: NormalizedWord[] = [];
        for (let p = Math.max(0, wordIdx - 3); p < wordIdx; p++) {
          if (normLine.words[p]) prevWords.push(normLine.words[p]!);
        }

        const nextWords: NormalizedWord[] = [];
        for (let n = wordIdx + 1; n < Math.min(normLine.words.length, wordIdx + 4); n++) {
          if (normLine.words[n]) nextWords.push(normLine.words[n]!);
        }

        const resolved = resolveUnmaskedWord(
          normLine,
          wordIdx,
          prevWords,
          nextWords,
          validReferences,
        );

        if (resolved) {
          const cased = applyCasing(coreWord, resolved, normLine.rawText);
          newTokens.push(leadingPunct + cased + trailingPunct + trailingSpace);
          unmaskedCount++;
        } else {
          const fallback = fixExplicitText(t);
          newTokens.push(fallback);
          if (fallback !== t) unmaskedCount++;
        }

        wordIdx++;
      }

      unmaskedLines.push(newTokens.join(""));
    }

    return { lyrics: unmaskedLines.join("\n"), unmaskedCount };
  }

  return { lyrics: target, unmaskedCount: 0 };
}

function fullLineTextCase(str: string): string {
  return str.toLowerCase().trim();
}
