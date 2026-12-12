import {
  Inject,
  Injectable,
  Logger,
  MessageEvent,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from "@nestjs/common";
import {
  from,
  interval,
  map,
  merge,
  Observable,
  Subject,
  type Subscription,
} from "rxjs";
import { artworkWithoutCanvas } from "../tracks/canvas.service";
import {
  count,
  DatabaseClient,
  desc,
  eq,
  gte,
  isNotNull,
  requestStats,
  sql,
  trackLyricLayers,
  tracks,
} from "@repo/database";
import type {
  ActivityEvent,
  LibraryDailyStats,
  LibraryLanguageCount,
  LibraryLanguageStats,
  LibraryPlatform,
  LibraryProviderStats,
  LibraryRecentTrack,
  LibraryRequestStats,
  LibraryStats,
  LibraryStatsTotals,
  RequestClient,
  StatsStreamEvent,
} from "@repo/types";

import { DATABASE_CONNECTION } from "../database/database.constants";
import { ActivityService } from "../activity/activity.service";
import { RequestStatsService } from "./request-stats.service";

// Aggregates scan the whole table, so a busy stats page shares one result per window
const STATS_CACHE_TTL_MS = 60_000;
const DAILY_WINDOW_DAYS = 30;
const RECENT_TRACKS_LIMIT = 12;
const DAY_MS = 24 * 60 * 60 * 1000;
// The language counts read the whole layers table, and change slowly, so they
// are kept longer than the rest and not recomputed on every live refresh
const LANGUAGE_STATS_TTL_MS = 10 * 60_000;
// While someone watches the live stats, added tracks trigger a fresh snapshot.
// The first one after a quiet spell is sent straight away; a burst of
// additions then shares one recompute per this window.
export const STATS_REFRESH_INTERVAL_MS = 5_000;
// Keeps proxies from closing an idle stream
const HEARTBEAT_INTERVAL_MS = 25_000;

type TotalsRow = Omit<LibraryStatsTotals, "none"> &
  Record<LibraryPlatform, number>;

interface ProviderRow {
  provider: string | null;
  lyricsType: string | null;
  value: number;
}

interface DailyRow {
  date: string;
  value: number;
}

type RecentRow = Omit<LibraryRecentTrack, "createdAt"> & { createdAt: Date };

interface RequestRow {
  client: string;
  value: number;
}

interface LanguageRow {
  code: string;
  value: number;
}

// code is null on the per-kind total row of the grouping sets
interface LayerLanguageRow {
  kind: string;
  code: string | null;
  value: number;
}

const REQUEST_CLIENTS: RequestClient[] = ["web", "api", "extension"];

const countWhere = (condition: ReturnType<typeof sql>) =>
  sql<number>`count(*) filter (where ${condition})`.mapWith(Number);

@Injectable()
export class StatsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(StatsService.name);
  private cached: { value: LibraryStats; expiresAt: number } | null = null;
  private inFlight: Promise<LibraryStats> | null = null;
  private readonly ttlMs = STATS_CACHE_TTL_MS;
  private languages: { value: LibraryLanguageStats; expiresAt: number } | null =
    null;
  private languagesInFlight: Promise<LibraryLanguageStats> | null = null;

  // Live stats stream: what is sent to every open stream, how many are open,
  // and the refresh waiting to run after tracks were added
  private readonly updates = new Subject<StatsStreamEvent>();
  private watchers = 0;
  private lastRefreshAt = 0;
  private refreshTimer: NodeJS.Timeout | null = null;
  private trackAddedSub: Subscription | null = null;

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
    @Optional() private readonly requestStatsService?: RequestStatsService,
    @Optional() private readonly activityService?: ActivityService,
  ) {}

  onModuleInit() {
    this.trackAddedSub =
      this.activityService?.trackAdded$.subscribe((event) =>
        this.onTrackAdded(event),
      ) ?? null;
  }

  onModuleDestroy() {
    this.trackAddedSub?.unsubscribe();
    this.trackAddedSub = null;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }

  public async getStats(): Promise<LibraryStats> {
    if (this.cached && this.cached.expiresAt > Date.now()) {
      return this.cached.value;
    }
    return this.inFlight ?? this.recompute();
  }

  // Computes fresh stats even when a cached copy is still valid, and shares
  // them with getStats() callers while it runs. A slower, older computation
  // that finishes later never replaces a newer one in the cache.
  private recompute(): Promise<LibraryStats> {
    const run: Promise<LibraryStats> = this.computeStats()
      .then((value) => {
        if (!this.cached || value.generatedAt >= this.cached.value.generatedAt) {
          this.cached = { value, expiresAt: Date.now() + this.ttlMs };
        }
        return this.cached.value;
      })
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
    return run;
  }

  /**
   * The live stats stream: a snapshot straight away, then "added" as soon as a
   * track is saved and a fresh snapshot shortly after. Callers should count it
   * against the live stream limits (see openStatsStream).
   */
  public getStatsStream(): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      this.watchers++;
      const snapshot$ = from(this.getStats()).pipe(
        map((stats): StatsStreamEvent => ({ type: "stats", stats })),
      );
      const heartbeat$ = interval(HEARTBEAT_INTERVAL_MS).pipe(
        map((): StatsStreamEvent => ({ type: "heartbeat", timestamp: Date.now() })),
      );
      // Merged rather than in sequence, so nothing added while the first
      // snapshot loads is missed (clients keep the newest by generatedAt)
      const subscription = merge(snapshot$, this.updates, heartbeat$)
        .pipe(map((data): MessageEvent => ({ data })))
        .subscribe(subscriber);
      return () => {
        this.watchers--;
        subscription.unsubscribe();
      };
    });
  }

  /**
   * The live stats stream for one client, counted against the same limits as
   * the activity stream. Throws HTTP 429 when they are reached.
   */
  public openStatsStream(clientKey: string): Observable<MessageEvent> {
    const stream = this.getStatsStream();
    return this.activityService
      ? this.activityService.openLiveStream(clientKey, stream)
      : stream;
  }

  private onTrackAdded(event: ActivityEvent): void {
    // Nobody is watching: the next request computes fresh stats when the
    // cached ones expire, as before
    if (this.watchers === 0) return;
    this.updates.next({
      type: "added",
      id: event.id,
      track: event.track,
      timestamp: event.timestamp,
    });
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    // A refresh is already waiting, and will include this track
    if (this.refreshTimer) return;
    const wait = Math.max(
      0,
      this.lastRefreshAt + STATS_REFRESH_INTERVAL_MS - Date.now(),
    );
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      void this.refresh();
    }, wait);
  }

  private async refresh(): Promise<void> {
    if (this.watchers === 0) return;
    this.lastRefreshAt = Date.now();
    try {
      const stats = await this.recompute();
      this.updates.next({ type: "stats", stats });
    } catch (err) {
      this.logger.warn(
        `Failed to refresh live stats: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async computeStats(): Promise<LibraryStats> {
    const now = Date.now();
    const [totals, providerRows, dailyRows, recentRows, requestRows, languages] =
      await Promise.all([
        this.queryTotals(),
        this.queryProviderRows(),
        this.queryDailyRows(now),
        this.queryRecentRows(),
        this.queryRequestRows(),
        this.getLanguageStats(),
      ]);

    const platforms: LibraryPlatform[] = [
      "spotify",
      "appleMusic",
      "deezer",
      "netease",
      "qqMusic",
      "youtube",
    ];

    return {
      generatedAt: now,
      totals: {
        tracks: totals.tracks,
        withLyrics: totals.withLyrics,
        word: totals.word,
        line: totals.line,
        plain: totals.plain,
        none: Math.max(totals.tracks - totals.withLyrics, 0),
        translation: totals.translation,
        romaji: totals.romaji,
        verified: totals.verified,
      },
      providers: foldProviderRows(providerRows),
      platforms: platforms.map((platform) => ({
        platform,
        count: totals[platform],
      })),
      dailyAdded: fillDailyRows(dailyRows, now),
      recentlyAdded: recentRows.map((row) => ({
        ...row,
        // The Spotify Canvas is only sent by the track API
        artwork: artworkWithoutCanvas(row.artwork),
        createdAt: new Date(row.createdAt).getTime(),
      })),
      requests: foldRequestRows(
        requestRows,
        this.requestStatsService?.pendingByClient(),
      ),
      languages,
    };
  }

  // Shared for LANGUAGE_STATS_TTL_MS. If they can't be read, the rest of the
  // stats still go out, with the last language counts (or none).
  private getLanguageStats(): Promise<LibraryLanguageStats> {
    if (this.languages && this.languages.expiresAt > Date.now()) {
      return Promise.resolve(this.languages.value);
    }
    if (this.languagesInFlight) return this.languagesInFlight;
    const run: Promise<LibraryLanguageStats> = Promise.all([
      this.queryLyricsLanguageRows(),
      this.queryLayerLanguageRows(),
    ])
      .then(([lyricsRows, layerRows]) => {
        const value = foldLanguageRows(lyricsRows, layerRows);
        this.languages = { value, expiresAt: Date.now() + LANGUAGE_STATS_TTL_MS };
        return value;
      })
      .catch((err: unknown) => {
        this.logger.warn(
          `Failed to count languages: ${err instanceof Error ? err.message : String(err)}`,
        );
        return this.languages?.value ?? foldLanguageRows([], []);
      })
      .finally(() => {
        if (this.languagesInFlight === run) this.languagesInFlight = null;
      });
    this.languagesInFlight = run;
    return run;
  }

  private async queryTotals(): Promise<TotalsRow> {
    const [row] = await this.db
      .select({
        tracks: count(),
        withLyrics: count(tracks.lyricsType),
        word: countWhere(sql`${tracks.lyricsType} = 'word'`),
        line: countWhere(sql`${tracks.lyricsType} = 'line'`),
        plain: countWhere(sql`${tracks.lyricsType} = 'plain'`),
        translation: countWhere(sql`${tracks.hasTranslation}`),
        romaji: countWhere(sql`${tracks.hasRomaji}`),
        verified: countWhere(sql`${tracks.isVerified}`),
        spotify: count(tracks.spotifyId),
        appleMusic: count(tracks.appleMusicId),
        deezer: count(tracks.deezerId),
        netease: count(tracks.neteaseId),
        qqMusic: count(tracks.qqMusicId),
        youtube: count(tracks.youtubeId),
      })
      .from(tracks);
    return row as TotalsRow;
  }

  private async queryProviderRows(): Promise<ProviderRow[]> {
    return this.db
      .select({
        provider: tracks.lyricsProvider,
        lyricsType: tracks.lyricsType,
        value: count(),
      })
      .from(tracks)
      .where(isNotNull(tracks.lyricsType))
      .groupBy(tracks.lyricsProvider, tracks.lyricsType);
  }

  private async queryDailyRows(now: number): Promise<DailyRow[]> {
    const day = sql<string>`to_char(${tracks.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;
    return this.db
      .select({ date: day, value: count() })
      .from(tracks)
      .where(gte(tracks.createdAt, new Date(startOfWindow(now))))
      .groupBy(day);
  }

  private async queryRecentRows(): Promise<RecentRow[]> {
    return this.db
      .select({
        id: tracks.id,
        title: tracks.title,
        artists: tracks.artists,
        album: tracks.album,
        lyricsType: tracks.lyricsType,
        artwork: tracks.artwork,
        createdAt: tracks.createdAt,
      })
      .from(tracks)
      .orderBy(desc(tracks.createdAt))
      .limit(RECENT_TRACKS_LIMIT);
  }

  // Totals per client only: the user agents behind them stay private
  private async queryRequestRows(): Promise<RequestRow[]> {
    return this.db
      .select({
        client: requestStats.client,
        value: sql<number>`coalesce(sum(${requestStats.count}), 0)`.mapWith(Number),
      })
      .from(requestStats)
      .groupBy(requestStats.client);
  }

  // Tracks with lyrics by their language; empty or missing counts as "und"
  private async queryLyricsLanguageRows(): Promise<LanguageRow[]> {
    const code = sql<string>`coalesce(nullif(${tracks.lyricsLanguage}, ''), 'und')`;
    return this.db
      .select({ code, value: count() })
      .from(tracks)
      .where(isNotNull(tracks.lyricsType))
      .groupBy(code);
  }

  // Distinct tracks per kind and language from layers that have text, plus
  // one total per kind (code null). Pronunciations are counted by writing
  // system: "en-Hang" and "ko-Hang" are both Hangul.
  private async queryLayerLanguageRows(): Promise<LayerLanguageRow[]> {
    const code = sql<string | null>`case when ${trackLyricLayers.kind} = 'pronunciation' then regexp_replace(${trackLyricLayers.lang}, '^[A-Za-z]{2,3}-', '') else ${trackLyricLayers.lang} end`;
    return this.db
      .select({
        kind: trackLyricLayers.kind,
        code,
        value: sql<number>`count(distinct ${trackLyricLayers.trackId})`.mapWith(Number),
      })
      .from(trackLyricLayers)
      .where(eq(trackLyricLayers.status, "ok"))
      .groupBy(sql`grouping sets ((${trackLyricLayers.kind}, ${code}), (${trackLyricLayers.kind}))`);
  }
}

function startOfWindow(now: number): number {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return today - (DAILY_WINDOW_DAYS - 1) * DAY_MS;
}

export function foldProviderRows(rows: ProviderRow[]): LibraryProviderStats[] {
  const byProvider = new Map<string, LibraryProviderStats>();
  for (const row of rows) {
    const provider = row.provider || "unknown";
    const entry = byProvider.get(provider) ?? {
      provider,
      total: 0,
      word: 0,
      line: 0,
      plain: 0,
    };
    const value = Number(row.value) || 0;
    entry.total += value;
    if (
      row.lyricsType === "word" ||
      row.lyricsType === "line" ||
      row.lyricsType === "plain"
    ) {
      entry[row.lyricsType] += value;
    }
    byProvider.set(provider, entry);
  }
  return [...byProvider.values()].sort(
    (a, b) => b.total - a.total || a.provider.localeCompare(b.provider),
  );
}

export function fillDailyRows(
  rows: DailyRow[],
  now: number,
): LibraryDailyStats[] {
  const counts = new Map(rows.map((row) => [row.date, Number(row.value) || 0]));
  const start = startOfWindow(now);
  return Array.from({ length: DAILY_WINDOW_DAYS }, (_, i) => {
    const date = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
    return { date, count: counts.get(date) ?? 0 };
  });
}

// Saved counts plus the ones not written yet, always listing every client
export function foldRequestRows(
  rows: RequestRow[],
  pending?: Partial<Record<RequestClient, number>>,
): LibraryRequestStats {
  const saved = new Map(rows.map((row) => [row.client, Number(row.value) || 0]));
  const clients = REQUEST_CLIENTS.map((client) => ({
    client,
    count: (saved.get(client) ?? 0) + (pending?.[client] ?? 0),
  }));
  return {
    total: clients.reduce((sum, c) => sum + c.count, 0),
    clients,
  };
}

function sortedCounts(rows: LanguageRow[]): LibraryLanguageCount[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = Number(row.value) || 0;
    if (value > 0) counts.set(row.code, (counts.get(row.code) ?? 0) + value);
  }
  return [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

export function foldLanguageRows(
  lyricsRows: LanguageRow[],
  layerRows: LayerLanguageRow[],
): LibraryLanguageStats {
  const byKind = (kind: string) =>
    layerRows.filter((row) => row.kind === kind && row.code !== null) as LanguageRow[];
  const totalOf = (kind: string) =>
    Number(
      layerRows.find((row) => row.kind === kind && row.code === null)?.value,
    ) || 0;
  return {
    lyrics: sortedCounts(lyricsRows),
    translated: totalOf("translation"),
    translations: sortedCounts(byKind("translation")),
    pronounced: totalOf("pronunciation"),
    pronunciations: sortedCounts(byKind("pronunciation")),
  };
}
