import { createHash } from "node:crypto";
import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import {
  and,
  DatabaseClient,
  eq,
  sql,
  trackLyricLayers,
  type TrackRevisionSnapshot,
} from "@repo/database";
import {
  applyLayersToLyrics,
  bestLayerPerLanguage,
  chooseLayers,
  compareLayers,
  detectLyricsLanguage,
  detectTextLanguage,
  inlineLegacyLayers,
  projectLayer,
  withoutNul,
  type ExportLanguages,
  type LyricLayerCandidate,
  type SelectableLayer,
} from "@repo/lyrics";
import { SINGERS_LAYER_KIND } from "@repo/types";
import type {
  CompactLyricWord,
  LyricLayerChoice,
  LyricLayerKind,
  LyricLayerLine,
  LyricLayerRequest,
  LyricLayerSourceLine,
  SyncedLyricsPayload,
} from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { toTraditional } from "./opencc";

// The source of a person's own translation or pronunciation (an edit)
export const COMMUNITY_SOURCE = "community";
export const OPENCC_SOURCE = "opencc";

// Where a Traditional Chinese layer converted from Simplified ranks: below
// text a person wrote, above machine-made text. Its authorship is "unknown",
// as "human" or "machine" would rank it elsewhere.
const CONVERTED: SelectableLayer = {
  id: null,
  kind: "translation",
  lang: "zh-Hant",
  source: OPENCC_SOURCE,
  authorship: "unknown",
  coverage: 1,
  lines: [],
};

// One text per line of `lyrics` as a layer's source lines (timed by each
// line's first word) and its lines. Lines without words or text get none.
function layerFromLineTexts(
  lyrics: SyncedLyricsPayload,
  texts: ReadonlyArray<string | null | undefined>,
): { sourceLines: LyricLayerSourceLine[]; lines: LyricLayerLine[] } {
  const sourceLines: LyricLayerSourceLine[] = [];
  const lines: LyricLayerLine[] = lyrics.map((line, i) => {
    const words = Array.isArray(line)
      ? line.filter((item): item is CompactLyricWord => Array.isArray(item))
      : [];
    const text = texts[i]?.trim() || null;
    if (!text || words.length === 0) return null;
    sourceLines.push({
      startMs: words[0]![1],
      text,
      originalText: words.map((w) => w[3]).join("").trim(),
      ...(words[0]![0] === 2 || words[0]![0] === 4 ? { background: true } : {}),
    });
    return text;
  });
  return { sourceLines, lines };
}

const lineText = (line: LyricLayerLine): string | null =>
  line === null ? null : typeof line === "string" ? line : line.text;

type Metadata = { title?: string; artist?: string };

// Hash of the lyrics' words and timing, not their inline translation and romaji:
// a layer's projection stays valid until the lines themselves change
export function lyricsBaseHash(lyrics: SyncedLyricsPayload): string {
  const words = lyrics.map((line) =>
    Array.isArray(line)
      ? line.filter((item): item is CompactLyricWord => Array.isArray(item))
      : [],
  );
  return createHash("sha256").update(JSON.stringify(words)).digest("hex");
}

// The language of stored lyrics of any form, null when unclear or there are none
export function lyricsLanguageOf(lyrics: unknown): string | null {
  if (Array.isArray(lyrics)) return detectLyricsLanguage(lyrics as SyncedLyricsPayload).language;
  if (typeof lyrics === "string") return detectTextLanguage(lyrics).language;
  return null;
}

const isSyncedLyrics = (lyrics: unknown): lyrics is SyncedLyricsPayload =>
  Array.isArray(lyrics) && lyrics.length > 0;

// A stored layer, projected onto the lyrics being served
export type TrackLayer = SelectableLayer & { id: string | null };

type LayerTrack = {
  id: string;
  title?: string | null;
  artists?: string[] | null;
  lyricsLanguage?: string | null;
};

const LAYER_KINDS: LyricLayerKind[] = ["translation", "pronunciation"];

// Whether a request asks for any layer at all; one that doesn't is answered
// with the stored lyrics, untouched
export function wantsLayers(request: LyricLayerRequest | undefined): request is LyricLayerRequest {
  return Boolean(
    request &&
      (request.translation?.length ||
        request.pronunciation?.length ||
        request.layerIds?.length),
  );
}

// Lyrics with the layers a request chose in their inline slots, and what each
// kind got. `languages` labels the slots in formats that name them (TTML, LQE,
// ASS) and carries the further languages the request asked for that the
// track has, which TTML writes beside the first.
export interface AppliedLayers {
  lyrics: SyncedLyricsPayload;
  choices: LyricLayerChoice[];
  languages: ExportLanguages;
}

// Chooses each kind the request asks for among `layers` and writes it into the
// lyrics. A kind not asked for keeps its stored text; a kind asked for that has
// no match is emptied, never filled with another language.
export function applyLayerRequest(
  lyrics: SyncedLyricsPayload,
  layers: readonly TrackLayer[],
  request: LyricLayerRequest,
): AppliedLayers {
  const byId = new Map(layers.filter((l) => l.id).map((l) => [l.id!, l]));
  const pinned = new Map<LyricLayerKind, TrackLayer>();
  for (const id of request.layerIds ?? []) {
    const layer = byId.get(id.toLowerCase());
    if (!layer) throw new BadRequestException(`This track has no layer ${id}.`);
    if (pinned.has(layer.kind)) {
      throw new BadRequestException(`Ask for at most one ${layer.kind} layer.`);
    }
    pinned.set(layer.kind, layer);
  }

  const slots: Parameters<typeof applyLayersToLyrics>[1] = {};
  const choices: LyricLayerChoice[] = [];
  const languages: AppliedLayers["languages"] = {};
  for (const kind of LAYER_KINDS) {
    const preferences = request[kind];
    if (!pinned.has(kind) && !preferences?.length) continue;
    const off = !pinned.has(kind) && preferences![0]!.toLowerCase() === "none";
    const ranked = pinned.has(kind)
      ? [pinned.get(kind)!]
      : off
        ? []
        : chooseLayers(layers, kind, preferences!);
    const layer = ranked[0];
    if (!layer || !layer.lines.some(Boolean)) {
      slots[kind] = null;
      choices.push({ kind, status: off ? "off" : "unavailable" });
      continue;
    }
    slots[kind] = layer.lines;
    languages[kind] = layer.lang;
    const extras = ranked
      .slice(1)
      .filter((extra) => extra.lines.some(Boolean))
      .map((extra) => ({ lang: extra.lang, lines: extra.lines }));
    if (extras.length > 0) {
      languages[kind === "translation" ? "extraTranslations" : "extraPronunciations"] = extras;
    }
    choices.push({
      kind,
      status: "ok",
      lang: layer.lang,
      source: layer.source,
      authorship: layer.authorship,
      layerId: layer.id,
    });
  }
  return { lyrics: applyLayersToLyrics(lyrics, slots), choices, languages };
}

// The X-Lyrics-Translation / X-Lyrics-Pronunciation value for a choice:
// "en; source=apple-music; authorship=human; layer=<id>", "unavailable" or "none"
export function layerChoiceHeader(choice: LyricLayerChoice): string {
  if (choice.status === "off") return "none";
  if (choice.status !== "ok" || !choice.lang) return "unavailable";
  const parts = [choice.lang, `source=${choice.source}`, `authorship=${choice.authorship}`];
  if (choice.layerId) parts.push(`layer=${choice.layerId}`);
  return parts.join("; ");
}

const metadataOf = (track: LayerTrack): Metadata => ({
  title: track.title ?? undefined,
  artist: track.artists?.[0],
});

// Translations and pronunciations stored as layers (track_lyric_layers): saved
// from each resolve, and projected again onto a track's lyrics whenever they
// change. Layers are extra: a failure here is logged, never passed on.
@Injectable()
export class LyricLayersService {
  private readonly logger = new Logger(LyricLayersService.name);

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  // Stores what a resolve found, one row per kind, language and source (a new
  // resolve replaces that source's row), then re-projects the track's other
  // layers onto these lyrics
  async saveResolved(
    trackId: string,
    lyrics: unknown,
    candidates: LyricLayerCandidate[] | undefined,
    metadata: Metadata = {},
  ): Promise<void> {
    if (!isSyncedLyrics(lyrics)) return;
    try {
      const baseHash = lyricsBaseHash(lyrics);
      const now = new Date();
      for (const candidate of candidates ?? []) {
        const { lines, coverage } = projectLayer(lyrics, candidate, metadata);
        const row = {
          authorship: candidate.authorship,
          sourceLang: candidate.sourceLang,
          status: "ok" as const,
          sourceLines: withoutNul(candidate.sourceLines),
          lines: withoutNul(lines),
          baseHash,
          coverage,
          meta: candidate.meta,
          checkedAt: now,
          updatedAt: now,
        };
        await this.db
          .insert(trackLyricLayers)
          .values({
            trackId,
            kind: candidate.kind,
            lang: candidate.lang,
            source: candidate.source,
            ...row,
          })
          .onConflictDoUpdate({
            target: [
              trackLyricLayers.trackId,
              trackLyricLayers.kind,
              trackLyricLayers.lang,
              trackLyricLayers.source,
            ],
            set: row,
          });
      }
      await this.reproject(trackId, lyrics, metadata);
    } catch (err) {
      this.logger.warn(
        `Saving lyric layers for track ${trackId} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // A track's layers for the lyrics being served. Stored layers matched to
  // other lyrics are matched to these in memory (and saved in the background),
  // so their lines never land on the wrong ones. A kind with no stored layers
  // falls back to the lyrics' inline text (tracks saved before layers existed).
  async forLyrics(
    track: LayerTrack,
    lyrics: SyncedLyricsPayload,
    { includeAbsent = false } = {},
  ): Promise<TrackLayer[]> {
    const rows = await this.db
      .select({
        id: trackLyricLayers.id,
        kind: trackLyricLayers.kind,
        lang: trackLyricLayers.lang,
        source: trackLyricLayers.source,
        authorship: trackLyricLayers.authorship,
        status: trackLyricLayers.status,
        coverage: trackLyricLayers.coverage,
        lines: trackLyricLayers.lines,
        baseHash: trackLyricLayers.baseHash,
        sourceLines: trackLyricLayers.sourceLines,
        meta: trackLyricLayers.meta,
      })
      .from(trackLyricLayers)
      .where(eq(trackLyricLayers.trackId, track.id));

    const baseHash = lyricsBaseHash(lyrics);
    const metadata = metadataOf(track);
    let stale = false;
    const layers: TrackLayer[] = [];
    for (const row of rows) {
      // Who sings each line isn't a translation or pronunciation to serve
      if (row.kind === SINGERS_LAYER_KIND) continue;
      if (row.status !== "ok" && !includeAbsent) continue;
      let { lines, coverage } = row;
      if (row.status === "ok" && row.baseHash !== baseHash) {
        stale = true;
        ({ lines, coverage } = projectLayer(lyrics, {
          kind: row.kind,
          sourceLines: row.sourceLines as LyricLayerSourceLine[],
        }, metadata));
      }
      layers.push({
        id: row.id,
        kind: row.kind,
        lang: row.lang,
        source: row.source,
        authorship: row.authorship,
        status: row.status,
        coverage,
        lines,
      });
    }
    if (stale) void this.reproject(track.id, lyrics, metadata);

    // "absent" rows only record that a source has none, and a converted layer
    // is made from the others: neither replaces the inline text
    const storedKinds = new Set(
      rows
        .filter((row) => row.status === "ok" && row.source !== OPENCC_SOURCE)
        .map((row) => row.kind),
    );
    for (const legacy of inlineLegacyLayers(lyrics, track.lyricsLanguage)) {
      if (!storedKinds.has(legacy.kind)) layers.push(legacy);
    }
    const converted = rows.find((row) => row.source === OPENCC_SOURCE && row.kind === "translation");
    return this.withConverted(track.id, lyrics, layers, converted ?? null);
  }

  // Traditional Chinese converted from the track's Simplified, made the first
  // time the layers are read. Only from text a person wrote (a community edit
  // or a human source), and only while no such Traditional Chinese exists. It
  // is converted again when its source changes, keeping its id, and removed
  // when it's no longer wanted.
  private async withConverted(
    trackId: string,
    lyrics: SyncedLyricsPayload,
    layers: TrackLayer[],
    stored: { id: string; meta: unknown } | null,
  ): Promise<TrackLayer[]> {
    const others = layers.filter((layer) => layer.source !== OPENCC_SOURCE);
    const best = bestLayerPerLanguage(others, "translation");
    const source = best.get("zh-Hans");
    const traditional = best.get("zh-Hant");
    const wanted =
      source?.id &&
      compareLayers(source, CONVERTED) < 0 &&
      !(traditional && compareLayers(traditional, CONVERTED) < 0)
        ? source
        : null;
    try {
      if (!wanted) {
        if (stored) {
          await this.db.delete(trackLyricLayers).where(eq(trackLyricLayers.id, stored.id));
        }
        return others;
      }
      const hash = createHash("sha256")
        .update(JSON.stringify([wanted.id, wanted.lines]))
        .digest("hex");
      if (stored && (stored.meta as { convertedFrom?: string } | null)?.convertedFrom === hash) {
        return layers;
      }
      const simplified = wanted.lines.map(lineText);
      const texts = simplified.map((text) => (text ? toTraditional(text) : null));
      // Text that reads the same in both scripts needs no second copy
      if (texts.every((text, i) => text === simplified[i])) {
        if (stored) {
          await this.db.delete(trackLyricLayers).where(eq(trackLyricLayers.id, stored.id));
        }
        return others;
      }
      const { sourceLines, lines } = layerFromLineTexts(lyrics, texts);
      if (sourceLines.length === 0) return others;
      const wordLines = lyrics.filter(
        (line) => Array.isArray(line) && line.some((item) => Array.isArray(item)),
      ).length;
      const now = new Date();
      const row = {
        authorship: "unknown" as const,
        sourceLang: null,
        derivedFrom: wanted.id,
        status: "ok" as const,
        sourceLines: withoutNul(sourceLines),
        lines: withoutNul(lines),
        baseHash: lyricsBaseHash(lyrics),
        coverage: wordLines > 0 ? lines.filter(Boolean).length / wordLines : 0,
        meta: { convertedFrom: hash },
        checkedAt: now,
        updatedAt: now,
      };
      // Two first reads at once both get the row's id
      const [saved] = await this.db
        .insert(trackLyricLayers)
        .values({ trackId, kind: "translation", lang: "zh-Hant", source: OPENCC_SOURCE, ...row })
        .onConflictDoUpdate({
          target: [
            trackLyricLayers.trackId,
            trackLyricLayers.kind,
            trackLyricLayers.lang,
            trackLyricLayers.source,
          ],
          set: row,
        })
        .returning({ id: trackLyricLayers.id });
      return [
        ...others,
        {
          id: saved!.id,
          kind: "translation",
          lang: "zh-Hant",
          source: OPENCC_SOURCE,
          authorship: "unknown",
          status: "ok",
          coverage: row.coverage,
          lines: row.lines,
        },
      ];
    } catch (err) {
      this.logger.warn(
        `Converting Traditional Chinese for track ${trackId} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return others;
    }
  }

  // Applies a request's translation and pronunciation choices to a track's lyrics
  async apply(
    track: LayerTrack,
    lyrics: SyncedLyricsPayload,
    request: LyricLayerRequest,
  ): Promise<AppliedLayers> {
    return applyLayerRequest(lyrics, await this.forLyrics(track, lyrics), request);
  }

  // Projects every stored layer that was matched to other lyrics onto these
  async reproject(
    trackId: string,
    lyrics: unknown,
    metadata: Metadata = {},
  ): Promise<void> {
    if (!isSyncedLyrics(lyrics)) return;
    try {
      const baseHash = lyricsBaseHash(lyrics);
      const stale = await this.db
        .select({
          id: trackLyricLayers.id,
          kind: trackLyricLayers.kind,
          sourceLines: trackLyricLayers.sourceLines,
        })
        .from(trackLyricLayers)
        .where(
          and(
            eq(trackLyricLayers.trackId, trackId),
            eq(trackLyricLayers.status, "ok"),
            sql`${trackLyricLayers.baseHash} is distinct from ${baseHash}`,
          ),
        );
      for (const layer of stale) {
        const { lines, coverage } = projectLayer(lyrics, layer, metadata);
        await this.db
          .update(trackLyricLayers)
          .set({ lines, coverage, baseHash, updatedAt: sql`now()` })
          .where(eq(trackLyricLayers.id, layer.id));
      }
    } catch (err) {
      this.logger.warn(
        `Re-projecting lyric layers for track ${trackId} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------- community layers (people's own edits) ----------

  // The community layers a track has for these kinds and languages, as a
  // revision snapshot keeps them (sourceLines null: there is none)
  async communitySnapshot(
    trackId: string,
    pairs: ReadonlyArray<{ kind: LyricLayerKind; lang: string }>,
  ): Promise<NonNullable<TrackRevisionSnapshot["layers"]>> {
    if (pairs.length === 0) return [];
    const rows = await this.db
      .select({
        kind: trackLyricLayers.kind,
        lang: trackLyricLayers.lang,
        sourceLines: trackLyricLayers.sourceLines,
      })
      .from(trackLyricLayers)
      .where(
        and(
          eq(trackLyricLayers.trackId, trackId),
          eq(trackLyricLayers.source, COMMUNITY_SOURCE),
        ),
      );
    return pairs.map(({ kind, lang }) => ({
      kind,
      lang,
      sourceLines:
        (rows.find((row) => row.kind === kind && row.lang === lang)?.sourceLines as
          | LyricLayerSourceLine[]
          | undefined) ?? null,
    }));
  }

  // Saves a person's translation or pronunciation in one language, one entry
  // per line of `lyrics` (empty: none for that line). All empty removes it.
  async saveCommunity(
    trackId: string,
    lyrics: SyncedLyricsPayload,
    layer: { kind: LyricLayerKind; lang: string; lines: ReadonlyArray<string | null> },
  ): Promise<void> {
    const { sourceLines, lines } = layerFromLineTexts(lyrics, layer.lines);
    await this.writeCommunity(trackId, lyrics, layer.kind, layer.lang, sourceLines, lines);
  }

  // Puts back the community layers a revision snapshot kept, matched to `lyrics`
  async restoreCommunity(
    trackId: string,
    lyrics: unknown,
    layers: TrackRevisionSnapshot["layers"],
    metadata: Metadata = {},
  ): Promise<void> {
    for (const layer of layers ?? []) {
      if (!layer.sourceLines || !isSyncedLyrics(lyrics)) {
        await this.writeCommunity(trackId, null, layer.kind, layer.lang, [], []);
        continue;
      }
      const { lines } = projectLayer(lyrics, { kind: layer.kind, sourceLines: layer.sourceLines }, metadata);
      await this.writeCommunity(trackId, lyrics, layer.kind, layer.lang, layer.sourceLines, lines);
    }
  }

  private async writeCommunity(
    trackId: string,
    lyrics: SyncedLyricsPayload | null,
    kind: LyricLayerKind,
    lang: string,
    sourceLines: LyricLayerSourceLine[],
    lines: LyricLayerLine[],
  ): Promise<void> {
    const key = and(
      eq(trackLyricLayers.trackId, trackId),
      eq(trackLyricLayers.kind, kind),
      eq(trackLyricLayers.lang, lang),
      eq(trackLyricLayers.source, COMMUNITY_SOURCE),
    );
    if (!lyrics || sourceLines.length === 0) {
      await this.db.delete(trackLyricLayers).where(key);
      return;
    }
    const wordLines = lyrics.filter(
      (line) => Array.isArray(line) && line.some((item) => Array.isArray(item)),
    ).length;
    const now = new Date();
    const row = {
      authorship: "human" as const,
      sourceLang: null,
      status: "ok" as const,
      sourceLines: withoutNul(sourceLines),
      lines: withoutNul(lines),
      baseHash: lyricsBaseHash(lyrics),
      coverage: wordLines > 0 ? lines.filter(Boolean).length / wordLines : 0,
      meta: {},
      checkedAt: now,
      updatedAt: now,
    };
    await this.db
      .insert(trackLyricLayers)
      .values({ trackId, kind, lang, source: COMMUNITY_SOURCE, ...row })
      .onConflictDoUpdate({
        target: [
          trackLyricLayers.trackId,
          trackLyricLayers.kind,
          trackLyricLayers.lang,
          trackLyricLayers.source,
        ],
        set: row,
      });
  }
}
