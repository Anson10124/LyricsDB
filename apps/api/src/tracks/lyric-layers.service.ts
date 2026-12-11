import { createHash } from "node:crypto";
import { BadRequestException, Inject, Injectable, Logger } from "@nestjs/common";
import {
  and,
  DatabaseClient,
  eq,
  sql,
  trackLyricLayers,
} from "@repo/database";
import {
  applyLayersToLyrics,
  chooseLayers,
  detectLyricsLanguage,
  detectTextLanguage,
  inlineLegacyLayers,
  projectLayer,
  type ExportLanguages,
  type LyricLayerCandidate,
  type SelectableLayer,
} from "@repo/lyrics";
import type {
  CompactLyricWord,
  LyricLayerChoice,
  LyricLayerKind,
  LyricLayerRequest,
  LyricLayerSourceLine,
  SyncedLyricsPayload,
} from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";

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
          sourceLines: candidate.sourceLines,
          lines,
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
      })
      .from(trackLyricLayers)
      .where(eq(trackLyricLayers.trackId, track.id));

    const baseHash = lyricsBaseHash(lyrics);
    const metadata = metadataOf(track);
    let stale = false;
    const layers: TrackLayer[] = [];
    for (const row of rows) {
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

    // "absent" rows only record that a source has none: they don't replace
    // the inline text
    const storedKinds = new Set(
      rows.filter((row) => row.status === "ok").map((row) => row.kind),
    );
    for (const legacy of inlineLegacyLayers(lyrics, track.lyricsLanguage)) {
      if (!storedKinds.has(legacy.kind)) layers.push(legacy);
    }
    return layers;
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
}
