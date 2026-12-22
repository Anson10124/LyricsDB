import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import {
  and,
  backfillTrackPlatformIds,
  DatabaseClient,
  eq,
  inArray,
  isPlatformIdKey,
  or,
  PLATFORM_ID_COLUMNS,
  sql,
  Track,
  trackPlatformIds,
  trackRejectedPlatformIds,
  tracks,
  type NewTrack,
} from "@repo/database";
import {
  derivePlatformAndIdFromUrl,
  normalizePlatform,
  type ResolvedLink,
} from "@repo/music-resolver";
import type {
  GetOrSyncTrackOptions,
  ResolverTrackMetadata,
  TrackSource,
} from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import {
  collectPlatformIds,
  isSameRecording,
  pickTrackMatch,
  PLATFORM_TRACK_FIELDS,
  platformIdKey,
  type PlatformIdRef,
  storedRecordingInfo,
  type VerifiedPlatformIds,
} from "./platform-ids";

// How a source is stored in track_platform_ids
export function toPlatformIdRef(source: TrackSource): PlatformIdRef | null {
  const platform = normalizePlatform(source.platform);
  if (!isPlatformIdKey(platform)) return null;
  return {
    platform,
    platformId: source.id,
    kind: source.kind,
    timingReliable: source.timingReliable,
  };
}

// Which stored track each platform ID or ISRC belongs to
@Injectable()
export class PlatformIdService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PlatformIdService.name);

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  // Copies primary IDs into track_platform_ids for rows saved before the table existed.
  // Runs in the background: lookups also check the columns, so nothing waits on it.
  onApplicationBootstrap(): void {
    backfillTrackPlatformIds(this.db)
      .then((inserted) => {
        if (inserted > 0) {
          this.logger.log(`Backfilled ${inserted} track platform IDs`);
        }
      })
      .catch((err: unknown) => {
        this.logger.warn(`Track platform ID backfill failed: ${err}`);
      });
  }

  // Fast indexed lookup by streaming platform ID (Spotify, Apple, Deezer, NetEase, QQ, YouTube, ISRC).
  // Matches the track's primary column or any other ID recorded for it.
  async findByPlatformId(platform: string, id: string): Promise<Track | null> {
    const norm = normalizePlatform(platform);
    if (!isPlatformIdKey(norm)) return null;
    // ISRCs are stored in capitals, but are also written "gbarl0600786"
    if (norm === "isrc") id = id.toUpperCase();

    const aliasOwner = this.db
      .select({ trackId: trackPlatformIds.trackId })
      .from(trackPlatformIds)
      .where(
        and(
          eq(trackPlatformIds.platform, norm),
          eq(trackPlatformIds.platformId, id),
        ),
      );

    // `id = ANY(ARRAY(subquery))` rather than `id IN (subquery)`: Postgres can't
    // use an index for an IN subquery inside an OR, so that form scanned the
    // whole table. ARRAY() runs the subquery once up front, which lets both
    // sides of the OR use their indexes.
    const result = await this.db
      .select()
      .from(tracks)
      .where(
        or(
          eq(PLATFORM_ID_COLUMNS[norm], id),
          sql`${tracks.id} = any(array(${aliasOwner}))`,
        ),
      )
      .limit(1);
    return result[0] ?? null;
  }

  // The ID a request named and how it relates to the track it led to, or null when
  // the request doesn't name one (a short link). Only YouTube has IDs that are not
  // the recording itself.
  async describeSource(
    options: GetOrSyncTrackOptions,
    track: Track,
  ): Promise<TrackSource | null> {
    let platform = options.platform
      ? normalizePlatform(options.platform)
      : undefined;
    let id = options.id?.trim();
    if (options.url && (!platform || !id)) {
      const derived = derivePlatformAndIdFromUrl(options.url);
      platform = derived?.platform;
      id = derived?.id;
    }
    if (!platform || !id) return null;

    if (platform !== "youtube" || track.youtubeId === id) {
      return { platform, id, kind: "song", timingReliable: true };
    }
    const [row] = await this.db
      .select()
      .from(trackPlatformIds)
      .where(
        and(
          eq(trackPlatformIds.platform, platform),
          eq(trackPlatformIds.platformId, id),
        ),
      )
      .limit(1);
    // Not recorded and not the track's song: don't vouch for its timing
    return {
      platform,
      id,
      kind: row?.kind ?? "omv",
      timingReliable: row?.timingReliable ?? false,
    };
  }

  // Which stored tracks each ID belongs to, via the alias table or a primary column
  async findPlatformIdOwners(
    ids: PlatformIdRef[],
  ): Promise<Map<string, Set<string>>> {
    const owners = new Map<string, Set<string>>();
    if (ids.length === 0) return owners;

    const addOwner = (ref: PlatformIdRef, trackId: string) => {
      const key = platformIdKey(ref);
      const set = owners.get(key) ?? new Set<string>();
      set.add(trackId);
      owners.set(key, set);
    };

    const [aliasRows, columnRows] = await Promise.all([
      this.db
        .select()
        .from(trackPlatformIds)
        .where(
          or(
            ...ids.map((ref) =>
              and(
                eq(trackPlatformIds.platform, ref.platform),
                eq(trackPlatformIds.platformId, ref.platformId),
              ),
            ),
          ),
        ),
      // Only the ID columns: the rest of the row (lyrics above all) isn't needed
      this.db
        .select({
          id: tracks.id,
          isrc: tracks.isrc,
          spotifyId: tracks.spotifyId,
          appleMusicId: tracks.appleMusicId,
          deezerId: tracks.deezerId,
          neteaseId: tracks.neteaseId,
          qqMusicId: tracks.qqMusicId,
          youtubeId: tracks.youtubeId,
        })
        .from(tracks)
        .where(
          or(
            ...ids.map((ref) =>
              eq(PLATFORM_ID_COLUMNS[ref.platform], ref.platformId),
            ),
          ),
        ),
    ]);

    for (const row of aliasRows) {
      if (isPlatformIdKey(row.platform)) {
        addOwner({ platform: row.platform, platformId: row.platformId }, row.trackId);
      }
    }
    for (const track of columnRows) {
      for (const ref of ids) {
        if (track[PLATFORM_TRACK_FIELDS[ref.platform]] === ref.platformId) {
          addOwner(ref, track.id);
        }
      }
    }
    return owners;
  }

  // Drops primary IDs that already belong to a different track, so saving never
  // steals another row's ID (or trips its unique index).
  async dropIdsOwnedElsewhere(data: NewTrack): Promise<NewTrack> {
    const ids = collectPlatformIds({}, null, data);
    const owners = await this.findPlatformIdOwners(ids);
    const cleaned: NewTrack = { ...data };

    for (const ref of ids) {
      const ownerIds = owners.get(platformIdKey(ref));
      if (ownerIds && [...ownerIds].some((ownerId) => ownerId !== data.id)) {
        cleaned[PLATFORM_TRACK_FIELDS[ref.platform]] = null;
      }
    }
    return cleaned;
  }

  // Records every ID for a track. IDs already owned by another track are left alone.
  // Best-effort: lookups still have the primary columns if this fails.
  async recordPlatformIds(
    trackId: string,
    ids: PlatformIdRef[],
  ): Promise<void> {
    if (ids.length === 0) return;
    try {
      await this.db
        .insert(trackPlatformIds)
        .values(ids.map((ref) => ({ ...ref, trackId })))
        .onConflictDoNothing();
    } catch (err) {
      this.logger.warn(`Failed to record platform IDs for track ${trackId}: ${err}`);
    }
  }

  // IDs a person removed from each track because the match was wrong
  private async loadRejectedIds(
    trackIds: string[],
  ): Promise<Map<string, Set<string>>> {
    const rejected = new Map<string, Set<string>>();
    if (trackIds.length === 0) return rejected;
    const rows = await this.db
      .select()
      .from(trackRejectedPlatformIds)
      .where(inArray(trackRejectedPlatformIds.trackId, trackIds));
    for (const row of rows) {
      const set = rejected.get(row.trackId) ?? new Set<string>();
      set.add(`${row.platform}:${row.platformId}`);
      rejected.set(row.trackId, set);
    }
    return rejected;
  }

  // Drops resolved IDs a person rejected for this track, so a refresh can't bring
  // back a wrong match. On a platform someone corrected, the stored ID also wins
  // over the resolver's pick when looking up lyrics.
  async withoutRejectedIds(
    meta: ResolverTrackMetadata,
    validIds: VerifiedPlatformIds,
    existingTrack: Track | null | undefined,
  ): Promise<{ meta: ResolverTrackMetadata; validIds: VerifiedPlatformIds }> {
    if (!existingTrack) return { meta, validIds };
    const rejected = (await this.loadRejectedIds([existingTrack.id])).get(
      existingTrack.id,
    );
    if (!rejected || rejected.size === 0) return { meta, validIds };

    const corrected = new Set(
      [...rejected].map((key) => key.slice(0, key.indexOf(":"))),
    );
    const cleanIds: VerifiedPlatformIds = { ...validIds };
    for (const [platform, field] of Object.entries(PLATFORM_TRACK_FIELDS)) {
      if (field === "isrc") continue;
      const id = cleanIds[field];
      if (id && rejected.has(`${platform}:${id}`)) cleanIds[field] = undefined;
      if (corrected.has(platform) && existingTrack[field]) {
        cleanIds[field] = existingTrack[field] ?? undefined;
      }
    }

    const isrcRejected = meta.isrc && rejected.has(`isrc:${meta.isrc}`);
    return {
      meta: isrcRejected ? { ...meta, isrc: undefined } : meta,
      validIds: cleanIds,
    };
  }

  // A link's ID, if it is trusted to be this exact recording. Search matches must
  // also agree on duration and version tags: a high title score alone is what
  // let a song's remix, live or acoustic take be stored as the song itself.
  private getHighConfidencePlatformId(
    link: ResolvedLink | null | undefined,
    meta: ResolverTrackMetadata,
  ): string | undefined {
    if (!link?.id) return undefined;
    if (!link.isVerified && (link.score ?? 0) < 0.8) return undefined;
    if (
      link.matchReason === "fuzzy" &&
      link.matched &&
      !isSameRecording(link.matched, meta)
    ) {
      return undefined;
    }
    return link.id;
  }

  extractHighConfidencePlatformIds(
    links: Record<string, ResolvedLink | null | undefined>,
    meta: ResolverTrackMetadata,
  ): VerifiedPlatformIds {
    const spotifyLink = links["spotify"];
    const deezerLink = links["deezer"];
    const neteaseLink = links["netease"];
    const appleLink =
      links["appleMusic"] || links["applemusic"] || links["apple"];
    const qqLink = links["qqMusic"] || links["qqmusic"] || links["qq"];
    const youtubeLink = links["youtube"];

    return {
      spotifyId: this.getHighConfidencePlatformId(spotifyLink, meta),
      deezerId: this.getHighConfidencePlatformId(deezerLink, meta),
      neteaseId: this.getHighConfidencePlatformId(neteaseLink, meta),
      appleMusicId: this.getHighConfidencePlatformId(appleLink, meta),
      qqMusicId: this.getHighConfidencePlatformId(qqLink, meta),
      youtubeId: this.getHighConfidencePlatformId(youtubeLink, meta),
    };
  }

  // Finds the stored track a resolve belongs to, through any of its high-confidence
  // IDs or its ISRC. A track that does not own the requested ID must also be the
  // same recording (duration and version tags), so one wrong link never merges a
  // remix, live or acoustic take into the original. pickTrackMatch breaks ties.
  // `source` is set when the requested ID is not among the links (a music video).
  async findExistingTrackByPlatformLinks(
    links: Record<string, ResolvedLink | null | undefined>,
    meta: ResolverTrackMetadata,
    source?: TrackSource,
  ): Promise<Track | null> {
    const isrc = meta.isrc;
    const sourceLink = Object.values(links).find(
      (link) => link?.matchReason === "direct" && link.id,
    );
    const sourceRef = source ? toPlatformIdRef(source) : null;
    const sourceKey = sourceRef
      ? platformIdKey(sourceRef)
      : sourceLink?.id
        ? `${normalizePlatform(sourceLink.platform)}:${sourceLink.id.trim()}`
        : null;

    const ids = collectPlatformIds(
      this.extractHighConfidencePlatformIds(links, meta),
      isrc,
    );
    if (sourceRef) ids.push(sourceRef);
    const owners = await this.findPlatformIdOwners(ids);
    const candidateIds = new Set(
      [...owners.values()].flatMap((set) => [...set]),
    );
    if (candidateIds.size === 0) return null;

    const candidates = await this.db
      .select()
      .from(tracks)
      .where(inArray(tracks.id, [...candidateIds]));
    const rejected = await this.loadRejectedIds([...candidateIds]);

    const matches = candidates
      .map((track) => {
        const rejectedHere = rejected.get(track.id);
        return {
          track,
          matchedIds: ids.filter(
            (ref) =>
              owners.get(platformIdKey(ref))?.has(track.id) &&
              !rejectedHere?.has(platformIdKey(ref)),
          ).length,
          ownsSource: Boolean(
            sourceKey && owners.get(sourceKey)?.has(track.id),
          ),
          // A person said this link is not this track
          rejectsSource: Boolean(sourceKey && rejectedHere?.has(sourceKey)),
        };
      })
      .filter(
        (match) =>
          !match.rejectsSource &&
          (match.ownsSource ||
            (match.matchedIds > 0 &&
              isSameRecording(storedRecordingInfo(match.track), meta))),
      );

    return pickTrackMatch(matches);
  }

  // The stored track that holds some of these IDs and is the same recording, unless
  // a person said that one of them, or the requested music video, is not that track
  async findSameRecordingOwner(
    data: NewTrack,
    source?: TrackSource,
  ): Promise<Track | null> {
    const ids = collectPlatformIds({}, null, data);
    const owners = await this.findPlatformIdOwners(ids);
    const ownerIds = new Set([...owners.values()].flatMap((set) => [...set]));
    if (ownerIds.size === 0) return null;

    const rows: Track[] = await this.db
      .select()
      .from(tracks)
      .where(inArray(tracks.id, [...ownerIds]));
    const rejected = await this.loadRejectedIds([...ownerIds]);
    const sourceRef = source ? toPlatformIdRef(source) : null;
    const asked = sourceRef ? [...ids, sourceRef] : ids;

    return pickTrackMatch(
      rows
        .filter(
          (row) =>
            isSameRecording(storedRecordingInfo(row), data) &&
            !asked.some((ref) => rejected.get(row.id)?.has(platformIdKey(ref))),
        )
        .map((row) => ({
          track: row,
          matchedIds: ids.filter((ref) =>
            owners.get(platformIdKey(ref))?.has(row.id),
          ).length,
          ownsSource: false,
        })),
    );
  }
}
