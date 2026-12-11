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
  editedLyricFlags,
  editedLyricsType,
  lyricsOverrunToleranceMs,
  payloadEndMs,
  validateEditedLyrics,
} from "@repo/lyrics";
import { YOUTUBE_ID_REGEX, type YouTubeVideo } from "@repo/music-resolver";
import type {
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
import { LyricLayersService, lyricsLanguageOf } from "./lyric-layers.service";

export interface TrackEditInput {
  // The track's updatedAt when the editor opened; a newer row means someone else saved first
  baseUpdatedAt?: string;
  lyrics?: unknown;
  ids?: Partial<Record<TrackIdField, string | null>>;
}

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
    if (!newLyrics && idChanges.length === 0) {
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

    const saved = await this.saveWithRevision(
      track,
      {
        id: revisionId,
        trackId: track.id,
        previous: this.snapshot(track, currentLyrics),
        changed: [
          ...(newLyrics ? ["lyrics"] : []),
          ...(idChanges.length > 0 ? ["ids"] : []),
        ],
        editorHash: this.hashIp(clientIp),
      },
      update,
      idChanges,
      uploadedPath,
      EDIT_CONFLICT_MESSAGE,
    );
    if (newLyrics) await this.reprojectLayers(saved, newLyrics);
    return saved;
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
    const previous = revision.previous;

    const currentLyrics = await this.currentLyrics(track);
    if (!currentLyrics && track.lyricsStoragePath) {
      throw new ServiceUnavailableException(
        "Couldn't load this track's current lyrics. Try again shortly.",
      );
    }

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

    const saved = await this.saveWithRevision(
      track,
      {
        id: newRevisionId,
        trackId: track.id,
        previous: this.snapshot(track, currentLyrics),
        changed: ["revert", ...revision.changed.filter((c) => c !== "revert")],
        editorHash: "admin",
      },
      update,
      idChanges,
      uploadedPath,
      REVERT_CONFLICT_MESSAGE,
    );
    await this.reprojectLayers(saved, previous.lyrics);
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
