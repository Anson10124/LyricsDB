import { createHmac, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  and,
  DatabaseClient,
  desc,
  eq,
  ne,
  PLATFORM_ID_COLUMNS,
  sql,
  type PlatformIdKey,
  type Track,
  trackPlatformIds,
  trackRejectedPlatformIds,
  trackRevisions,
  type TrackRevisionSnapshot,
  tracks,
} from "@repo/database";
import {
  detectLyricsLanguage,
  EDIT_LIMITS,
  editedLyricFlags,
  inlineLayerCandidates,
  editedLyricsType,
  lyricsOverrunToleranceMs,
  payloadEndMs,
  validateEditedLyrics,
} from "@repo/lyrics";
import { YOUTUBE_ID_REGEX, type YouTubeVideo } from "@repo/music-resolver";
import { canonicalLanguageTag } from "@repo/types";
import type {
  LyricLayerKind,
  SyncedLyricsPayload,
  TrackVersion,
  TrackVersionsResponse,
} from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { isUniqueViolation } from "../database/database-errors";
import { IpRateLimiterService } from "../common/rate-limiter/ip-rate-limiter.service";
import { ResolverService } from "../resolver/resolver.service";
import { StorageService } from "../storage/storage.service";
import { PLATFORM_TRACK_FIELDS, type TrackIdField } from "./platform-ids";
import { COMMUNITY_LYRICS_PROVIDER } from "./refresh-lock";
import {
  COMMUNITY_SOURCE,
  LyricLayersService,
  lyricsLanguageOf,
} from "./lyric-layers.service";

export interface TrackEditInput {
  // The track's updatedAt when the editor opened; a newer row means someone else saved first
  baseUpdatedAt?: string;
  lyrics?: unknown;
  ids?: Partial<Record<TrackIdField, string | null>>;
  // People's own translations and pronunciations, one entry per line of the
  // lyrics the edit ends with; all empty removes that language's
  layers?: unknown;
}

// A translation or pronunciation in one language, as an edit saves it
export interface LayerEdit {
  kind: LyricLayerKind;
  lang: string;
  lines: Array<string | null>;
}

// Most languages one edit can change
const MAX_LAYER_EDITS = 10;

// What each platform's IDs look like. Loose enough for every catalog's real IDs,
// strict enough to catch a pasted URL or a typo.
export const ID_FORMATS: Record<PlatformIdKey, RegExp> = {
  spotify: /^[A-Za-z0-9]{22}$/,
  apple: /^\d{1,20}$/,
  deezer: /^\d{1,20}$/,
  netease: /^\d{1,20}$/,
  qq: /^[A-Za-z0-9]{1,32}$/,
  youtube: YOUTUBE_ID_REGEX,
  isrc: /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/,
};

const PLATFORM_LABELS: Record<PlatformIdKey, string> = {
  spotify: "Spotify ID",
  apple: "Apple Music ID",
  deezer: "Deezer ID",
  netease: "NetEase ID",
  qq: "QQ Music ID",
  youtube: "YouTube ID",
  isrc: "ISRC",
};

interface IdChange {
  platform: PlatformIdKey;
  field: TrackIdField;
  from: string | null;
  to: string | null;
}

// HMAC of the editor's IP for track_revisions.editor_hash
export function hashEditorIp(
  ip: string,
  secret = process.env.IP_HASH_SECRET?.trim() ||
    process.env.TURNSTILE_SECRET_KEY?.trim() ||
    "",
): string {
  return createHmac("sha256", secret).update(ip).digest("hex");
}

const EDIT_CONFLICT_MESSAGE =
  "This track was changed after you opened the editor. Reload the page to get the latest version, then make your edit again.";
const REVERT_CONFLICT_MESSAGE =
  "This track changed while it was being reverted. Try again.";
const ID_TAKEN_MESSAGE =
  "One of these IDs was just given to another track. Reload and try again.";

// Matches the track row only while its updatedAt is still `readAt`. Postgres
// keeps microseconds but a JS Date only milliseconds (read values are
// truncated), so the stored value is truncated the same way before comparing.
function unchangedSince(readAt: Date) {
  return sql`date_trunc('milliseconds', ${tracks.updatedAt}) = ${readAt.toISOString()}::timestamptz`;
}

// The public version history lists at most this many, newest first
const MAX_VERSIONS = 100;
// ...and sends the lyrics of this many, the newest that changed them
const LYRICS_IN_VERSION_LIST = 20;

// A snapshot's lyrics in the compact JSON format. Plain-text or other stored
// shapes can't be shown or edited as synced lyrics.
function syncedLyrics(
  lyrics: TrackRevisionSnapshot["lyrics"] | undefined,
): SyncedLyricsPayload | null {
  return Array.isArray(lyrics) && lyrics.length > 0
    ? (lyrics as SyncedLyricsPayload)
    : null;
}

export interface TrackRevisionSummary {
  id: string;
  changed: string[];
  editorHash: string | null;
  createdAt: Date;
}

@Injectable()
export class TrackEditService {
  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
    private readonly storageService: StorageService,
    private readonly ipRateLimiter: IpRateLimiterService,
    private readonly resolverService: ResolverService,
    @Optional() private readonly lyricLayers?: LyricLayersService,
  ) {}

  /**
   * Saves a community edit of a track's lyrics and/or platform IDs. Verified
   * tracks can't be edited. The previous state is stored in track_revisions first,
   * and edited lyrics are marked as community lyrics so a refresh can't replace them.
   */
  async editTrack(
    id: string,
    input: TrackEditInput,
    clientIp = "127.0.0.1",
  ): Promise<Track> {
    this.ipRateLimiter.consume(clientIp, "cached");

    const [track] = await this.db
      .select()
      .from(tracks)
      .where(eq(tracks.id, id))
      .limit(1);
    if (!track) throw new NotFoundException(`Track with id ${id} not found.`);
    // Verified tracks are locked against every change, like refreshes
    if (track.isVerified) {
      throw new ConflictException(
        "This track has been verified as correct and can't be edited.",
      );
    }

    if (
      input.baseUpdatedAt &&
      new Date(input.baseUpdatedAt).getTime() !==
        new Date(track.updatedAt).getTime()
    ) {
      throw new ConflictException(EDIT_CONFLICT_MESSAGE);
    }

    const currentLyrics = await this.currentLyrics(track);
    // Without them the revision would lose the version being replaced
    if (input.lyrics && !currentLyrics && track.lyricsStoragePath) {
      throw new ServiceUnavailableException(
        "Couldn't load this track's current lyrics. Try again shortly.",
      );
    }
    const newLyrics = this.checkLyrics(track, currentLyrics, input.lyrics);
    const idChanges = this.checkIds(track, input.ids);
    // The lyrics the track ends with, which the layers' lines follow
    const finalLyrics =
      newLyrics ?? (Array.isArray(currentLyrics) ? (currentLyrics as SyncedLyricsPayload) : null);
    const layerEdits = this.lyricLayers
      ? this.mergeLayerEdits(
          newLyrics ? this.inlineLayerEdits(currentLyrics, newLyrics, track) : [],
          this.checkLayers(input.layers, finalLyrics),
        )
      : [];
    if (!newLyrics && idChanges.length === 0 && layerEdits.length === 0) {
      throw new BadRequestException("Nothing was changed.");
    }
    await this.assertIdsAreFree(track.id, idChanges);
    await this.assertYouTubeSong(idChanges);

    const revisionId = randomUUID();
    const update: Partial<Track> = { updatedAt: new Date() };
    let uploadedPath: string | null = null;
    if (newLyrics) {
      const stored = await this.storeLyrics(track, newLyrics, revisionId);
      uploadedPath = stored.lyricsStoragePath ?? null;
      Object.assign(update, stored, {
        lyricsType: editedLyricsType(
          newLyrics,
          Array.isArray(currentLyrics) ? currentLyrics : null,
          track.lyricsType,
        ),
      });
    }
    for (const change of idChanges) {
      (update as Record<string, string | null>)[change.field] = change.to;
    }
    // A stored Canvas belongs to the old Spotify ID: drop just that key. The new
    // ID isn't looked up here; the backfill script picks the track up.
    if (idChanges.some((c) => c.platform === "spotify")) {
      (update as Record<string, unknown>).artwork =
        sql`nullif(coalesce(${tracks.artwork}, '{}'::jsonb) - 'canvas', '{}'::jsonb)`;
    }

    // The community layers this edit replaces, for a revert
    const replacedLayers =
      layerEdits.length > 0 ? await this.lyricLayers!.communitySnapshot(track.id, layerEdits) : [];

    const saved = await this.saveWithRevision(
      track,
      {
        id: revisionId,
        trackId: track.id,
        previous: {
          ...this.snapshot(track, currentLyrics),
          ...(replacedLayers.length > 0 ? { layers: replacedLayers } : {}),
        },
        changed: [
          ...(newLyrics ? ["lyrics"] : []),
          ...(idChanges.length > 0 ? ["ids"] : []),
          ...(layerEdits.length > 0 ? ["layers"] : []),
        ],
        editorHash: this.hashIp(clientIp),
      },
      update,
      idChanges,
      uploadedPath,
      EDIT_CONFLICT_MESSAGE,
    );
    if (newLyrics) await this.reprojectLayers(saved, newLyrics);
    for (const edit of layerEdits) {
      await this.lyricLayers!.saveCommunity(saved.id, finalLyrics!, edit);
    }
    return saved;
  }

  // Checks the translations and pronunciations an edit sends: each a kind, a
  // language tag and one string (or null) per line of the lyrics it ends with
  private checkLayers(raw: unknown, lyrics: SyncedLyricsPayload | null): LayerEdit[] {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw new BadRequestException("`layers` must be a list.");
    if (raw.length > MAX_LAYER_EDITS) {
      throw new BadRequestException(`Change at most ${MAX_LAYER_EDITS} languages at a time.`);
    }
    if (raw.length > 0 && !lyrics) {
      throw new BadRequestException("This track has no synced lyrics to add a translation to.");
    }
    const edits: LayerEdit[] = [];
    for (const item of raw as Array<Record<string, unknown>>) {
      const kind = item?.kind;
      if (kind !== "translation" && kind !== "pronunciation") {
        throw new BadRequestException("A layer's kind must be translation or pronunciation.");
      }
      const lang = typeof item.lang === "string" ? canonicalLanguageTag(item.lang) : null;
      if (!lang || lang.length > 35) {
        throw new BadRequestException(`"${String(item.lang)}" isn't a language tag such as en or zh-Hans.`);
      }
      const lines = item.lines;
      if (!Array.isArray(lines) || lines.length !== lyrics!.length) {
        throw new BadRequestException(
          `A ${kind} needs one entry per line of the lyrics (${lyrics!.length}).`,
        );
      }
      for (const line of lines) {
        if (line !== null && typeof line !== "string") {
          throw new BadRequestException(`Each line of a ${kind} must be text or null.`);
        }
        if (typeof line === "string" && line.length > EDIT_LIMITS.maxAnnotationLength) {
          throw new BadRequestException(
            `A ${kind} line can be at most ${EDIT_LIMITS.maxAnnotationLength} characters.`,
          );
        }
      }
      const textLength = lines.reduce((sum: number, line: string | null) => sum + (line?.length ?? 0), 0);
      if (textLength > EDIT_LIMITS.maxTextLength) {
        throw new BadRequestException(
          `A ${kind} can have at most ${EDIT_LIMITS.maxTextLength} characters.`,
        );
      }
      if (edits.some((e) => e.kind === kind && e.lang === lang)) {
        throw new BadRequestException(`${lang} ${kind} is sent twice.`);
      }
      edits.push({ kind, lang, lines: lines as Array<string | null> });
    }
    return edits;
  }

  // An edit that writes new inline translation or romaji (the text stored with
  // the lyrics) makes it a person's text in that language too: it's saved as
  // its community layer, so choosing the language shows the edit
  private inlineLayerEdits(
    current: TrackRevisionSnapshot["lyrics"],
    edited: SyncedLyricsPayload,
    track: Track,
  ): LayerEdit[] {
    const slotTexts = (lyrics: unknown, slot: number): string[] =>
      Array.isArray(lyrics)
        ? lyrics.flatMap((line) => {
            if (!Array.isArray(line)) return [];
            const text = line.filter((item): item is string => typeof item === "string")[slot]?.trim();
            return text ? [text] : [];
          })
        : [];
    const language = detectLyricsLanguage(edited).language ?? track.lyricsLanguage;
    const edits: LayerEdit[] = [];
    for (const candidate of inlineLayerCandidates(edited, COMMUNITY_SOURCE, language)) {
      const slot = candidate.kind === "translation" ? 0 : 1;
      // Only text someone wrote: moving lines, removing some or changing the
      // words alone doesn't make the stored text theirs
      const before = new Set(slotTexts(current, slot));
      if (!slotTexts(edited, slot).some((text) => !before.has(text))) continue;
      edits.push({
        kind: candidate.kind,
        lang: candidate.lang,
        lines: edited.map((line) =>
          Array.isArray(line)
            ? line.filter((item): item is string => typeof item === "string")[slot]?.trim() || null
            : null,
        ),
      });
    }
    return edits;
  }

  // Languages sent explicitly win over the same language read from the inline text
  private mergeLayerEdits(inline: LayerEdit[], explicit: LayerEdit[]): LayerEdit[] {
    return [
      ...inline.filter((a) => !explicit.some((b) => b.kind === a.kind && b.lang === a.lang)),
      ...explicit,
    ];
  }

  // Matches the track's translation and pronunciation layers to its new lyrics
  private async reprojectLayers(track: Track, lyrics: unknown): Promise<void> {
    await this.lyricLayers?.reproject(track.id, lyrics, {
      title: track.title,
      artist: track.artists?.[0],
    });
  }

  // A track's saved revisions, newest first (admin only)
  async listRevisions(trackId: string): Promise<TrackRevisionSummary[]> {
    const [track] = await this.db
      .select({ id: tracks.id })
      .from(tracks)
      .where(eq(tracks.id, trackId))
      .limit(1);
    if (!track) throw new NotFoundException(`Track with id ${trackId} not found.`);

    return this.db
      .select({
        id: trackRevisions.id,
        changed: trackRevisions.changed,
        editorHash: trackRevisions.editorHash,
        createdAt: trackRevisions.createdAt,
      })
      .from(trackRevisions)
      .where(eq(trackRevisions.trackId, trackId))
      .orderBy(desc(trackRevisions.createdAt))
      .limit(100);
  }

  /**
   * The earlier versions of a track's lyrics, newest first, for anyone to look
   * back through. Each revision holds the state from before its edit, so each
   * entry is a version that edit replaced. Who made an edit is never included.
   */
  async listVersions(trackId: string): Promise<TrackVersionsResponse> {
    const [track] = await this.db
      .select()
      .from(tracks)
      .where(eq(tracks.id, trackId))
      .limit(1);
    if (!track) throw new NotFoundException(`Track with id ${trackId} not found.`);

    const rows = await this.db
      .select({
        id: trackRevisions.id,
        previous: trackRevisions.previous,
        changed: trackRevisions.changed,
        createdAt: trackRevisions.createdAt,
      })
      .from(trackRevisions)
      .where(eq(trackRevisions.trackId, trackId))
      .orderBy(desc(trackRevisions.createdAt), desc(trackRevisions.id))
      .limit(MAX_VERSIONS);
    if (rows.length === 0) return { versions: [] };

    // Each version is compared with the one that replaced it: the next newer
    // snapshot, or the live lyrics for the newest. Unknown when the live
    // lyrics can't be loaded.
    let newer: string | null = null;
    try {
      const current = await this.currentLyrics(track);
      if (current || !track.lyricsStoragePath) newer = JSON.stringify(current ?? null);
    } catch {
      newer = null;
    }
    // The lyrics come along for the newest versions that changed them, so the
    // editor can show them in one request
    let withLyrics = 0;
    const versions = rows.map((row) => {
      const { lyrics } = row.previous;
      const key = JSON.stringify(lyrics ?? null);
      const sameLyricsAsNewer = newer !== null && key === newer;
      newer = key;
      const synced = syncedLyrics(lyrics);
      const sendLyrics =
        synced !== null && !sameLyricsAsNewer && withLyrics < LYRICS_IN_VERSION_LIST;
      if (sendLyrics) withLyrics++;
      return {
        id: row.id,
        replacedAt: new Date(row.createdAt).toISOString(),
        changed: row.changed,
        lyricsProvider: row.previous.lyricsProvider ?? null,
        lyricsType: row.previous.lyricsType ?? null,
        lineCount: Array.isArray(lyrics) ? lyrics.length : 0,
        hasTranslation: Boolean(row.previous.hasTranslation),
        hasRomaji: Boolean(row.previous.hasRomaji),
        sameLyricsAsNewer,
        lyrics: sendLyrics ? synced : null,
      };
    });
    return { versions };
  }

  // One earlier version of a track's lyrics, in the compact JSON format
  async getVersion(trackId: string, revisionId: string): Promise<TrackVersion> {
    const [row] = await this.db
      .select({
        id: trackRevisions.id,
        previous: trackRevisions.previous,
        createdAt: trackRevisions.createdAt,
      })
      .from(trackRevisions)
      .where(
        and(eq(trackRevisions.id, revisionId), eq(trackRevisions.trackId, trackId)),
      )
      .limit(1);
    if (!row) {
      throw new NotFoundException(
        `Version ${revisionId} not found for track ${trackId}.`,
      );
    }
    const { lyrics } = row.previous;
    return {
      id: row.id,
      replacedAt: new Date(row.createdAt).toISOString(),
      lyricsProvider: row.previous.lyricsProvider ?? null,
      lyricsType: row.previous.lyricsType ?? null,
      hasTranslation: Boolean(row.previous.hasTranslation),
      hasRomaji: Boolean(row.previous.hasRomaji),
      lyrics: syncedLyrics(lyrics),
    };
  }

  /**
   * Puts a track back the way it was before a revision's edit (admin only):
   * its lyrics, their flags, its platform IDs and its verified flag. Works on
   * verified tracks too. The state being replaced is saved as a new revision,
   * so a revert can itself be reverted.
   */
  async revertToRevision(trackId: string, revisionId: string): Promise<Track> {
    const [track] = await this.db
      .select()
      .from(tracks)
      .where(eq(tracks.id, trackId))
      .limit(1);
    if (!track) throw new NotFoundException(`Track with id ${trackId} not found.`);

    const [revision] = await this.db
      .select()
      .from(trackRevisions)
      .where(
        and(eq(trackRevisions.id, revisionId), eq(trackRevisions.trackId, trackId)),
      )
      .limit(1);
    if (!revision) {
      throw new NotFoundException(
        `Revision ${revisionId} not found for track ${trackId}.`,
      );
    }
    const currentLyrics = await this.currentLyrics(track);
    if (!currentLyrics && track.lyricsStoragePath) {
      throw new ServiceUnavailableException(
        "Couldn't load this track's current lyrics. Try again shortly.",
      );
    }
    // An ID edit is saved even when the lyrics can't be read just then. Its
    // snapshot has their type but not the lyrics: the track keeps the ones it has.
    const lyricsUnread = !revision.previous.lyrics && Boolean(revision.previous.lyricsType);
    const previous: TrackRevisionSnapshot = lyricsUnread
      ? { ...this.snapshot(track, currentLyrics), ids: revision.previous.ids, isVerified: revision.previous.isVerified, layers: revision.previous.layers }
      : revision.previous;

    // Snapshots from before YouTube was supported have no youtubeId: leave it
    const idChanges: IdChange[] = [];
    for (const [platform, field] of Object.entries(PLATFORM_TRACK_FIELDS) as Array<
      [PlatformIdKey, TrackIdField]
    >) {
      if (!(field in previous.ids)) continue;
      const to = previous.ids[field as keyof TrackRevisionSnapshot["ids"]] ?? null;
      const from = track[field] ?? null;
      if (to !== from) idChanges.push({ platform, field, from, to });
    }
    await this.assertIdsAreFree(track.id, idChanges);

    const newRevisionId = randomUUID();
    const update: Partial<Track> = {
      updatedAt: new Date(),
      lyricsType: previous.lyricsType,
      lyricsProvider: previous.lyricsProvider,
      hasTranslation: previous.hasTranslation,
      hasRomaji: previous.hasRomaji,
      isVerified: previous.isVerified,
      lyricsLanguage: lyricsLanguageOf(previous.lyrics),
    };
    let uploadedPath: string | null = null;
    if (previous.lyrics === null || previous.lyrics === undefined) {
      Object.assign(update, { lyrics: null, lyricsStoragePath: null });
    } else if (this.storageService.isConfigured()) {
      uploadedPath = await this.storageService.saveLyrics(
        `${track.id}_revert_${newRevisionId}`,
        previous.lyrics,
      );
      Object.assign(update, { lyrics: null, lyricsStoragePath: uploadedPath });
    } else {
      Object.assign(update, { lyrics: previous.lyrics, lyricsStoragePath: null });
    }
    for (const change of idChanges) {
      (update as Record<string, string | null>)[change.field] = change.to;
    }
    if (idChanges.some((c) => c.platform === "spotify")) {
      (update as Record<string, unknown>).artwork =
        sql`nullif(coalesce(${tracks.artwork}, '{}'::jsonb) - 'canvas', '{}'::jsonb)`;
    }

    // The community layers the reverted edit replaced go back; the ones they
    // replace now are kept in this revision, so the revert can be undone too
    const replacedLayers = previous.layers?.length
      ? ((await this.lyricLayers?.communitySnapshot(track.id, previous.layers)) ?? [])
      : [];

    const saved = await this.saveWithRevision(
      track,
      {
        id: newRevisionId,
        trackId: track.id,
        previous: {
          ...this.snapshot(track, currentLyrics),
          ...(replacedLayers.length > 0 ? { layers: replacedLayers } : {}),
        },
        changed: ["revert", ...revision.changed.filter((c) => c !== "revert")],
        editorHash: "admin",
      },
      update,
      idChanges,
      uploadedPath,
      REVERT_CONFLICT_MESSAGE,
    );
    await this.reprojectLayers(saved, previous.lyrics);
    await this.lyricLayers?.restoreCommunity(saved.id, previous.lyrics, previous.layers, {
      title: saved.title,
      artist: saved.artists?.[0],
    });
    return saved;
  }

  /**
   * Saves a revision and the change it records in one transaction, so neither is
   * kept without the other. The track is only updated while it is still the
   * version that was read (same updatedAt): a save that landed in between makes
   * this one fail with `conflictMessage` instead of being overwritten unrecorded.
   * A lyrics file uploaded for the change is deleted again when nothing is saved.
   */
  private async saveWithRevision(
    track: Track,
    revision: typeof trackRevisions.$inferInsert & { id: string },
    update: Partial<Track>,
    idChanges: IdChange[],
    uploadedPath: string | null,
    conflictMessage: string,
  ): Promise<Track> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.insert(trackRevisions).values(revision);
        const [saved] = await tx
          .update(tracks)
          .set(update)
          .where(and(eq(tracks.id, track.id), unchangedSince(track.updatedAt)))
          .returning();
        if (!saved) throw new ConflictException(conflictMessage);
        await this.applyIdChanges(tx, track.id, idChanges);
        return saved;
      });
    } catch (err) {
      if (uploadedPath) await this.storageService.deleteLyrics(uploadedPath);
      // Another save took one of the new IDs after the check before the upload
      if (isUniqueViolation(err)) throw new ConflictException(ID_TAKEN_MESSAGE);
      throw err;
    }
  }

  // Keeps track_platform_ids in step with changed primary IDs: an old ID was a
  // wrong match (stop it resolving here and keep it out), a new one resolves here
  private async applyIdChanges(
    tx: Pick<DatabaseClient, "insert" | "delete">,
    trackId: string,
    changes: IdChange[],
  ): Promise<void> {
    for (const change of changes) {
      if (change.from) {
        // The old ID was a wrong match: stop it resolving here, and keep it out
        await tx
          .delete(trackPlatformIds)
          .where(
            and(
              eq(trackPlatformIds.platform, change.platform),
              eq(trackPlatformIds.platformId, change.from),
              eq(trackPlatformIds.trackId, trackId),
            ),
          );
        await tx
          .insert(trackRejectedPlatformIds)
          .values({
            trackId,
            platform: change.platform,
            platformId: change.from,
          })
          .onConflictDoNothing();
      }
      if (change.to) {
        await tx
          .delete(trackRejectedPlatformIds)
          .where(
            and(
              eq(trackRejectedPlatformIds.trackId, trackId),
              eq(trackRejectedPlatformIds.platform, change.platform),
              eq(trackRejectedPlatformIds.platformId, change.to),
            ),
          );
        await tx
          .insert(trackPlatformIds)
          .values({
            trackId,
            platform: change.platform,
            platformId: change.to,
          })
          .onConflictDoNothing();
      }
    }
  }

  private async currentLyrics(
    track: Track,
  ): Promise<TrackRevisionSnapshot["lyrics"]> {
    if (track.lyrics) return track.lyrics;
    if (track.lyricsStoragePath) {
      return this.storageService.getLyrics(track.lyricsStoragePath);
    }
    return null;
  }

  // The edited payload, or null when the lyrics were not changed. Tracks without
  // synced lyrics can be given some.
  private checkLyrics(
    track: Track,
    current: TrackRevisionSnapshot["lyrics"],
    edited: unknown,
  ): SyncedLyricsPayload | null {
    if (edited === undefined || edited === null) return null;
    const problem = validateEditedLyrics(edited);
    if (problem) throw new BadRequestException(problem);
    const payload = edited as SyncedLyricsPayload;

    if (track.durationMs > 0 && !track.needsEnrichment) {
      const limit =
        track.durationMs + lyricsOverrunToleranceMs(track.durationMs);
      if (payloadEndMs(payload) > limit) {
        throw new BadRequestException(
          "The lyrics run past the end of the song. Check the offset and line times.",
        );
      }
    }

    return JSON.stringify(payload) === JSON.stringify(current) ? null : payload;
  }

  private checkIds(
    track: Track,
    ids: TrackEditInput["ids"],
  ): IdChange[] {
    if (!ids) return [];
    const changes: IdChange[] = [];

    for (const [platform, field] of Object.entries(PLATFORM_TRACK_FIELDS) as Array<
      [PlatformIdKey, TrackIdField]
    >) {
      if (!(field in ids)) continue;
      const raw = ids[field];
      if (raw !== null && typeof raw !== "string") {
        throw new BadRequestException(`${PLATFORM_LABELS[platform]} must be text.`);
      }
      let value = raw?.trim() || null;
      if (value && platform === "isrc") value = value.toUpperCase();
      if (value && !ID_FORMATS[platform].test(value)) {
        throw new BadRequestException(
          `${PLATFORM_LABELS[platform]} "${value.slice(0, 64)}" doesn't look right.`,
        );
      }
      const from = track[field] ?? null;
      if (value !== from) changes.push({ platform, field, from, to: value });
    }
    return changes;
  }

  // An ID can belong to only one track
  private async assertIdsAreFree(
    trackId: string,
    changes: IdChange[],
  ): Promise<void> {
    for (const change of changes) {
      if (!change.to) continue;
      const [column] = await this.db
        .select({ id: tracks.id })
        .from(tracks)
        .where(
          and(eq(PLATFORM_ID_COLUMNS[change.platform], change.to), ne(tracks.id, trackId)),
        )
        .limit(1);
      const [alias] = column
        ? [column]
        : await this.db
            .select({ id: trackPlatformIds.trackId })
            .from(trackPlatformIds)
            .where(
              and(
                eq(trackPlatformIds.platform, change.platform),
                eq(trackPlatformIds.platformId, change.to),
                ne(trackPlatformIds.trackId, trackId),
              ),
            )
            .limit(1);
      if (alias) {
        throw new ConflictException({
          message: `That ${PLATFORM_LABELS[change.platform]} already belongs to another track.`,
          error: "Conflict",
          trackId: alias.id,
        });
      }
    }
  }

  // A YouTube ID looks the same whether it is a song, its music video or anything
  // else, and only songs belong on the track
  private async assertYouTubeSong(changes: IdChange[]): Promise<void> {
    const id = changes.find((change) => change.platform === "youtube")?.to;
    if (!id) return;

    let video: YouTubeVideo | null;
    try {
      video = await this.resolverService.getYouTubeVideo(id);
    } catch {
      throw new ServiceUnavailableException(
        "Couldn't check that YouTube ID right now. Try again shortly.",
      );
    }
    if (!video) {
      throw new BadRequestException("That YouTube video doesn't exist.");
    }
    if (video.kind === "omv") {
      throw new BadRequestException(
        "That YouTube ID is a music video. Use the song on YouTube Music instead.",
      );
    }
    if (video.kind !== "song") {
      throw new BadRequestException(
        "That YouTube ID isn't an official song on YouTube Music.",
      );
    }
  }

  private snapshot(
    track: Track,
    lyrics: TrackRevisionSnapshot["lyrics"],
  ): TrackRevisionSnapshot {
    return {
      lyrics,
      lyricsType: track.lyricsType ?? null,
      lyricsProvider: track.lyricsProvider ?? null,
      hasTranslation: track.hasTranslation,
      hasRomaji: track.hasRomaji,
      isVerified: track.isVerified,
      ids: {
        isrc: track.isrc,
        spotifyId: track.spotifyId,
        appleMusicId: track.appleMusicId,
        deezerId: track.deezerId,
        neteaseId: track.neteaseId,
        qqMusicId: track.qqMusicId,
        youtubeId: track.youtubeId,
      },
    };
  }

  // Each edit gets its own storage object, so the row keeps pointing at the old
  // lyrics until the database update below succeeds
  private async storeLyrics(
    track: Track,
    payload: SyncedLyricsPayload,
    revisionId: string,
  ): Promise<Partial<Track>> {
    const flags = editedLyricFlags(payload);
    const fields = {
      ...flags,
      lyricsProvider: COMMUNITY_LYRICS_PROVIDER,
      lyricsLanguage: detectLyricsLanguage(payload).language,
    };
    if (!this.storageService.isConfigured()) {
      return { ...fields, lyrics: payload, lyricsStoragePath: null };
    }
    const path = await this.storageService.saveLyrics(
      `${track.id}_edit_${revisionId}`,
      payload,
    );
    return { ...fields, lyrics: null, lyricsStoragePath: path };
  }

  // Keyed so the stored value can't be reversed into an IP by trying every
  // address. IP_HASH_SECRET is its own secret; the Turnstile secret is only a
  // fallback for servers set up before it existed.
  private hashIp(ip: string): string {
    return hashEditorIp(ip);
  }
}
