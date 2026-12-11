import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  and,
  DatabaseClient,
  eq,
  sql,
  trackLyricLayers,
} from "@repo/database";
import {
  detectLyricsLanguage,
  detectTextLanguage,
  projectLayer,
  type LyricLayerCandidate,
} from "@repo/lyrics";
import type { CompactLyricWord, SyncedLyricsPayload } from "@repo/types";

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
