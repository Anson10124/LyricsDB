import { artistNameKey, type PlatformArtist } from "@repo/music-resolver";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { DatabaseClient } from "./client.js";
import {
  ARTIST_PLATFORMS,
  artistPlatformIds,
  artists,
  trackArtists,
  type ArtistIds,
  type ArtistPlatform,
  type ArtistRole,
} from "./schema/artists.js";

// Links tracks to artists by the artist IDs platforms credit on each song.
//
// Two platforms' artists are only ever compared within one song, by name: the
// "Lisa" that Deezer and Apple both credit on the same recording is one person,
// while two songs by a "Lisa" say nothing about each other. Deezer is the
// reference: a song's Deezer artist ID decides which artist it is, and the
// other platforms' IDs are attached to that artist.

type Transaction = Parameters<
  Parameters<DatabaseClient["transaction"]>[0]
>[0];

// Matches artist_platform_ids' column lengths
const MAX_ID_LENGTH = 64;
const MAX_NAME_LENGTH = 500;

export type CreditsByPlatform = Partial<
  Record<ArtistPlatform, readonly PlatformArtist[]>
>;

export interface ArtistCredit {
  // artistNameKey() of the name
  key: string;
  name: string;
  position: number;
  role: ArtistRole | null;
  imageUrl: string | null;
  ids: ArtistIds;
  // The name as each platform spells it
  spellings: Partial<Record<ArtistPlatform, string>>;
}

/**
 * Pairs a track's stored artist names with the artists each platform credits on
 * the same song. A name no platform has is left out, and so is a platform's ID
 * when it credits two different artists by that same name.
 */
export function matchArtistCredits(
  names: readonly string[],
  platforms: CreditsByPlatform,
): ArtistCredit[] {
  const credits = new Map<string, ArtistCredit>();
  names.forEach((name, position) => {
    const key = artistNameKey(name);
    if (!key || credits.has(key)) return;
    credits.set(key, {
      key,
      name: name.trim(),
      position,
      role: null,
      imageUrl: null,
      ids: {},
      spellings: {},
    });
  });

  for (const platform of ARTIST_PLATFORMS) {
    const byKey = new Map<string, PlatformArtist[]>();
    for (const artist of platforms[platform] ?? []) {
      if (artist.id.length > MAX_ID_LENGTH) continue;
      const key = artistNameKey(artist.name);
      byKey.set(key, [...(byKey.get(key) ?? []), artist]);
    }
    for (const [key, found] of byKey) {
      const credit = credits.get(key);
      const [artist] = found;
      if (!credit || !artist || found.length > 1) continue;
      credit.ids[platform] = artist.id;
      credit.spellings[platform] = artist.name;
      credit.role ??= artist.role ?? null;
      credit.imageUrl ??= artist.imageUrl ?? null;
    }
  }
  return [...credits.values()].filter(
    (credit) => Object.keys(credit.ids).length > 0,
  );
}

/**
 * Whether two stored artists of the same name are one person.
 * `agree`: platforms other than Deezer where songs of both have the same ID.
 * `disagree`: platforms where both have IDs, none of them shared.
 * Two Deezer pages are normally two people, so joining those takes two other
 * platforms saying otherwise. Any platform that tells them apart is a no: a
 * wrong join mixes up two people's songs, while a missed one only leaves an
 * artist with two entries.
 */
export function isSameArtist(evidence: {
  agree: number;
  disagree: number;
  bothOnDeezer: boolean;
}): boolean {
  if (evidence.disagree > 0) return false;
  return evidence.agree >= (evidence.bothOnDeezer ? 2 : 1);
}

const idKey = (platform: string, id: string) => `${platform}:${id}`;

const idEntries = (ids: ArtistIds) =>
  ARTIST_PLATFORMS.flatMap((platform) => {
    const id = ids[platform];
    return id ? [{ platform, id }] : [];
  });

// Who holds which IDs, for the artists a credit might be
export class ArtistIdOwners {
  private readonly owners = new Map<string, string>();
  private readonly platformsHeld = new Map<string, Set<ArtistPlatform>>();

  add(platform: ArtistPlatform, id: string, artistId: string): void {
    this.owners.set(idKey(platform, id), artistId);
    const held = this.platformsHeld.get(artistId) ?? new Set();
    this.platformsHeld.set(artistId, held.add(platform));
  }

  ownerOf(platform: ArtistPlatform, id: string): string | undefined {
    return this.owners.get(idKey(platform, id));
  }

  holds(artistId: string, platform: ArtistPlatform): boolean {
    return this.platformsHeld.get(artistId)?.has(platform) ?? false;
  }
}

/** The stored artist a credit's IDs point to, or null when it's a new one. */
export function chooseArtist(
  ids: ArtistIds,
  owners: ArtistIdOwners,
): string | null {
  const deezerOwner = ids.deezer && owners.ownerOf("deezer", ids.deezer);
  if (deezerOwner) return deezerOwner;

  const others = idEntries(ids).filter(({ platform }) => platform !== "deezer");
  const votes = new Map<string, number>();
  for (const { platform, id } of others) {
    const owner = owners.ownerOf(platform, id);
    if (owner) votes.set(owner, (votes.get(owner) ?? 0) + 1);
  }
  // Equal votes keep the order of ARTIST_PLATFORMS
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  if (!ids.deezer) return ranked[0]?.[0] ?? null;

  // A Deezer page not seen before: a second page of an artist already stored,
  // or someone new who shares the name
  for (const [artistId, agree] of ranked) {
    const disagree = others.filter(
      ({ platform, id }) =>
        owners.ownerOf(platform, id) !== artistId &&
        owners.holds(artistId, platform),
    ).length;
    const bothOnDeezer = owners.holds(artistId, "deezer");
    if (isSameArtist({ agree, disagree, bothOnDeezer })) return artistId;
  }
  return null;
}

// Makes saves that touch the same artists take turns, on any machine, so two
// songs saved at once can't both create the same new artist. Always taken in
// one order (the track, then its IDs sorted), so they can't deadlock.
async function lock(tx: Transaction, names: string[]): Promise<void> {
  // unnest keeps the array's order, and the locks are taken row by row
  const ordered = sql.join(
    [...new Set(names)].sort().map((name) => sql`${name}`),
    sql`, `,
  );
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(name, 0)) from unnest(array[${ordered}]::text[]) as name`,
  );
}

// Postgres foreign_key_violation, through drizzle's wrapper
function isMissingReference(err: unknown): boolean {
  for (let e = err; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "23503") return true;
  }
  return false;
}

async function loadOwners(
  tx: Transaction,
  ids: Array<{ platform: ArtistPlatform; id: string }>,
): Promise<ArtistIdOwners> {
  const owners = new ArtistIdOwners();
  if (ids.length === 0) return owners;
  const holders = tx
    .select({ artistId: artistPlatformIds.artistId })
    .from(artistPlatformIds)
    .where(
      or(
        ...ids.map(({ platform, id }) =>
          and(
            eq(artistPlatformIds.platform, platform),
            eq(artistPlatformIds.platformId, id),
          ),
        ),
      ),
    );
  const rows = await tx
    .select({
      platform: artistPlatformIds.platform,
      platformId: artistPlatformIds.platformId,
      artistId: artistPlatformIds.artistId,
    })
    .from(artistPlatformIds)
    .where(inArray(artistPlatformIds.artistId, holders));
  for (const row of rows) owners.add(row.platform, row.platformId, row.artistId);
  return owners;
}

/**
 * Links a track to its artists from what platforms credit on it, creating the
 * artists that aren't stored yet. `platforms` can be any subset: what an earlier
 * call learned about this track is kept and added to. Returns how many of the
 * track's artists it linked.
 */
export async function linkTrackArtists(
  db: DatabaseClient,
  track: { id: string; artists: readonly string[] },
  platforms: CreditsByPlatform,
): Promise<number> {
  const credits = matchArtistCredits(track.artists, platforms);
  if (credits.length === 0) return 0;
  try {
    await saveCredits(db, track, credits);
  } catch (err) {
    // The artist was joined into another entry (joinArtists) in the meantime
    if (!isMissingReference(err)) throw err;
    await saveCredits(db, track, matchArtistCredits(track.artists, platforms));
  }
  return credits.length;
}

async function saveCredits(
  db: DatabaseClient,
  track: { id: string; artists: readonly string[] },
  credits: ArtistCredit[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await lock(tx, [`artist-track:${track.id}`]);
    const linked = await tx
      .select({
        artistId: trackArtists.artistId,
        platformIds: trackArtists.platformIds,
        name: artists.name,
      })
      .from(trackArtists)
      .innerJoin(artists, eq(artists.id, trackArtists.artistId))
      .where(eq(trackArtists.trackId, track.id));
    // Every ID of an artist was attached under one name, so its name's key says
    // which credit of this track the row is for
    const linkedByKey = new Map(
      linked.map((row) => [artistNameKey(row.name), row]),
    );
    for (const credit of credits) {
      credit.ids = {
        ...linkedByKey.get(credit.key)?.platformIds,
        ...credit.ids,
      };
    }

    const allIds = credits.flatMap((credit) => idEntries(credit.ids));
    await lock(
      tx,
      allIds.map(({ platform, id }) => `artist:${idKey(platform, id)}`),
    );
    const owners = await loadOwners(tx, allIds);

    const stale = new Set<string>();
    const names = new Set(track.artists.map(artistNameKey));
    for (const [key, row] of linkedByKey) {
      if (!names.has(key)) stale.add(row.artistId);
    }

    for (const credit of credits) {
      let artistId = chooseArtist(credit.ids, owners);
      if (!artistId) {
        const [created] = await tx
          .insert(artists)
          .values({
            name: credit.name.slice(0, MAX_NAME_LENGTH),
            imageUrl: credit.imageUrl,
          })
          .returning({ id: artists.id });
        artistId = created!.id;
      } else if (credit.imageUrl) {
        await tx
          .update(artists)
          .set({ imageUrl: credit.imageUrl, updatedAt: new Date() })
          .where(and(eq(artists.id, artistId), isNull(artists.imageUrl)));
      }

      const unowned = idEntries(credit.ids).filter(
        ({ platform, id }) => !owners.ownerOf(platform, id),
      );
      if (unowned.length > 0) {
        await tx
          .insert(artistPlatformIds)
          .values(
            unowned.map(({ platform, id }) => ({
              platform,
              platformId: id,
              artistId,
              name: (credit.spellings[platform] ?? credit.name).slice(
                0,
                MAX_NAME_LENGTH,
              ),
            })),
          )
          .onConflictDoNothing();
        for (const { platform, id } of unowned) owners.add(platform, id, artistId);
      }

      // The track was linked to another entry for this artist before
      const before = linkedByKey.get(credit.key)?.artistId;
      if (before && before !== artistId) stale.add(before);
      stale.delete(artistId);

      await tx
        .insert(trackArtists)
        .values({
          trackId: track.id,
          artistId,
          position: credit.position,
          role: credit.role,
          platformIds: credit.ids,
        })
        .onConflictDoUpdate({
          target: [trackArtists.trackId, trackArtists.artistId],
          set: {
            position: sql`excluded.position`,
            role: sql`coalesce(excluded.role, ${trackArtists.role})`,
            platformIds: sql`${trackArtists.platformIds} || excluded.platform_ids`,
          },
        });
    }

    if (stale.size > 0) {
      await tx
        .delete(trackArtists)
        .where(
          and(
            eq(trackArtists.trackId, track.id),
            inArray(trackArtists.artistId, [...stale]),
          ),
        );
    }
  });
}

export interface ArtistPair {
  // The entry with more songs comes first and is the one kept
  keep: { id: string; name: string; songs: number };
  drop: { id: string; name: string; songs: number };
  agree: ArtistPlatform[];
  disagree: ArtistPlatform[];
}

/**
 * Pairs of stored artists that share a platform ID on some song: a song of one
 * credits an ID the other holds. `same` are one person with two entries (Deezer
 * gave them a second page); `unsure` need a person to look.
 */
export async function findDuplicateArtists(
  db: DatabaseClient | Transaction,
): Promise<{ same: ArtistPair[]; unsure: ArtistPair[] }> {
  const rows = await db.execute<{
    a: string;
    b: string;
    a_name: string;
    b_name: string;
    a_songs: number;
    b_songs: number;
    a_older: boolean;
    a_platforms: ArtistPlatform[];
    b_platforms: ArtistPlatform[];
    agree: ArtistPlatform[];
  }>(sql`
    with shared as (
      select least(ta.artist_id, o.artist_id) as a,
             greatest(ta.artist_id, o.artist_id) as b,
             array_agg(distinct o.platform::text) as agree
      from track_artists ta
      cross join lateral jsonb_each_text(ta.platform_ids) as seen(platform, id)
      join artist_platform_ids o
        on o.platform = seen.platform and o.platform_id = seen.id
      where o.artist_id <> ta.artist_id and o.platform <> 'deezer'
      group by 1, 2
    )
    select s.a, s.b, s.agree, x.name as a_name, y.name as b_name,
           x.created_at <= y.created_at as a_older,
           (select count(*)::int from track_artists where artist_id = s.a) as a_songs,
           (select count(*)::int from track_artists where artist_id = s.b) as b_songs,
           array(select distinct platform::text from artist_platform_ids where artist_id = s.a) as a_platforms,
           array(select distinct platform::text from artist_platform_ids where artist_id = s.b) as b_platforms
    from shared s
    join artists x on x.id = s.a
    join artists y on y.id = s.b
    order by s.a, s.b`);

  const same: ArtistPair[] = [];
  const unsure: ArtistPair[] = [];
  for (const row of rows) {
    const a = { id: row.a, name: row.a_name, songs: row.a_songs };
    const b = { id: row.b, name: row.b_name, songs: row.b_songs };
    const aFirst =
      a.songs === b.songs ? row.a_older : a.songs > b.songs;
    const bothHold = row.a_platforms.filter((p) => row.b_platforms.includes(p));
    const pair: ArtistPair = {
      keep: aFirst ? a : b,
      drop: aFirst ? b : a,
      agree: row.agree,
      disagree: bothHold.filter(
        (p) => p !== "deezer" && !row.agree.includes(p),
      ),
    };
    const joins =
      artistNameKey(a.name) === artistNameKey(b.name) &&
      isSameArtist({
        agree: pair.agree.length,
        disagree: pair.disagree.length,
        bothOnDeezer: bothHold.includes("deezer"),
      });
    (joins ? same : unsure).push(pair);
  }
  return { same, unsure };
}

// What a join moved, so a wrong one can be taken apart again
export interface JoinedArtist {
  dropped: { id: string; name: string; imageUrl: string | null };
  platformIds: Array<{ platform: ArtistPlatform; platformId: string }>;
  trackIds: string[];
}

/**
 * Moves everything of one artist entry to another and deletes it. Returns what
 * it moved: keep that, as nothing in the database remembers it.
 */
export async function joinArtists(
  db: DatabaseClient,
  keepId: string,
  dropId: string,
): Promise<JoinedArtist> {
  if (keepId === dropId) throw new Error("Can't join an artist to itself");
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(artists)
      .where(inArray(artists.id, [keepId, dropId]))
      .orderBy(artists.id)
      .for("update");
    const drop = rows.find((row) => row.id === dropId);
    if (rows.length !== 2 || !drop) {
      throw new Error(`Artist ${keepId} or ${dropId} no longer exists`);
    }
    const platformIds = await tx
      .update(artistPlatformIds)
      .set({ artistId: keepId })
      .where(eq(artistPlatformIds.artistId, dropId))
      .returning({
        platform: artistPlatformIds.platform,
        platformId: artistPlatformIds.platformId,
      });
    const moved = await tx
      .select({ trackId: trackArtists.trackId })
      .from(trackArtists)
      .where(eq(trackArtists.artistId, dropId));
    await tx.execute(sql`
      insert into track_artists (track_id, artist_id, position, role, platform_ids)
      select track_id, ${keepId}::uuid, position, role, platform_ids
      from track_artists where artist_id = ${dropId}::uuid
      on conflict (track_id, artist_id) do update
      set platform_ids = excluded.platform_ids || track_artists.platform_ids`);
    await tx
      .update(artists)
      .set({
        imageUrl: sql`coalesce(${artists.imageUrl}, ${drop.imageUrl}::text)`,
        updatedAt: new Date(),
      })
      .where(eq(artists.id, keepId));
    // Takes its remaining track_artists rows with it
    await tx.delete(artists).where(eq(artists.id, dropId));
    return {
      dropped: { id: drop.id, name: drop.name, imageUrl: drop.imageUrl },
      platformIds,
      trackIds: moved.map((row) => row.trackId),
    };
  });
}
