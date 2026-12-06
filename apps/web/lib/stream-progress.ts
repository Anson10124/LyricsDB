// State of a live (uncached) resolve, built from the /api/lyrics/stream events.
// Times are the server's clock (each event's `timestamp`), so the gaps between
// events are what the server saw, even if a proxy delivers them in bursts.

export type StepStatus = "pending" | "running" | "done" | "failed";
export type StepKey = "meta" | "platforms" | "lyrics" | "save";
export const STEP_ORDER: StepKey[] = ["meta", "platforms", "lyrics", "save"];

const STATUS_FIELD = {
  meta: "metaStatus",
  platforms: "platformsStatus",
  lyrics: "lyricsStatus",
  save: "saveStatus",
} as const satisfies Record<StepKey, keyof TaskProgressState>;

export type UpstreamOutcome =
  | "running"
  // answered with what was asked for
  | "hit"
  // lyrics: the source that was picked
  | "selected"
  // platforms: a result, but not a confident match
  | "weak"
  | "miss"
  | "error"
  | "rate_limited";

export interface UpstreamSegment {
  // Lyrics: the timing type asked for (word, line, plain)
  label?: string;
  start: number;
  end?: number;
  outcome: UpstreamOutcome;
}

// One outside service a step called, with each call it made
export interface Upstream {
  key: string;
  step: StepKey;
  // Platform or provider id, e.g. "deezer", "qqmusic", "Lyricify"
  name: string;
  // What it was asked, when that isn't the step's usual question
  role?: string;
  // The platform's track ID, once matched
  id?: string;
  segments: UpstreamSegment[];
}

export interface StepSpan {
  start?: number;
  end?: number;
}

export interface TaskProgressState {
  metaStatus: StepStatus;
  metaData?: {
    title?: string;
    artist?: string;
    artists?: string[];
    durationMs?: number;
    artworkUrl?: string;
    platform?: string;
    id?: string;
  };
  platformsStatus: StepStatus;
  matchedPlatforms: Array<{ platform: string; id: string; score?: number }>;
  searchingPlatforms: string[];
  lyricsStatus: StepStatus;
  lyricsSearchingProviders: Array<{
    provider: string;
    status: "searching" | "found" | "not_found";
  }>;
  lyricsResult?: {
    provider?: string;
    lyricsType?: string;
    hasLyrics?: boolean;
  };
  saveStatus: StepStatus;
  // When the server started on the request, and when it sent done or error
  startedAt?: number;
  finishedAt?: number;
  spans: Record<StepKey, StepSpan>;
  upstreams: Upstream[];
}

export const initialProgress: TaskProgressState = {
  metaStatus: "pending",
  platformsStatus: "pending",
  matchedPlatforms: [],
  searchingPlatforms: [],
  lyricsStatus: "pending",
  lyricsSearchingProviders: [],
  saveStatus: "pending",
  spans: { meta: {}, platforms: {}, lyrics: {}, save: {} },
  upstreams: [],
};

/**
 * Applies one SSE progress event from /api/lyrics/stream to the progress state.
 * `at` is the event's server timestamp.
 */
export function applyStreamEvent(
  prev: TaskProgressState,
  stage: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  at: number = Date.now(),
): TaskProgressState {
  let next = applyStepEvent(prev, stage, data);
  next = { ...next, upstreams: applyUpstreamEvent(next.upstreams, stage, data, at) };
  if (next.startedAt == null) {
    next = {
      ...next,
      startedAt: at,
      spans: { ...next.spans, meta: { ...next.spans.meta, start: at } },
    };
  }
  if (stage === "error") {
    next = {
      ...next,
      finishedAt: at,
      upstreams: closeRunning(next.upstreams, at, "error"),
    };
  }
  return stampSpans(prev, next, at);
}

/** Marks every step finished once the stream reports `done`. */
export function completeProgress(
  prev: TaskProgressState,
  hasLyrics: boolean,
  at: number = Date.now(),
): TaskProgressState {
  const next: TaskProgressState = {
    ...prev,
    metaStatus: "done",
    platformsStatus: "done",
    lyricsStatus: hasLyrics
      ? "done"
      : prev.lyricsStatus === "done"
        ? "done"
        : "failed",
    saveStatus: "done",
    finishedAt: at,
    upstreams: closeRunning(prev.upstreams, at, "miss"),
  };
  return stampSpans(prev, next, at);
}

/** Marks whichever steps were still running as failed. */
export function failProgress(prev: TaskProgressState): TaskProgressState {
  return {
    ...prev,
    metaStatus: prev.metaStatus === "running" ? "failed" : prev.metaStatus,
    platformsStatus:
      prev.platformsStatus === "running" ? "failed" : prev.platformsStatus,
    lyricsStatus:
      prev.lyricsStatus === "running" ? "failed" : prev.lyricsStatus,
    saveStatus: prev.saveStatus === "running" ? "failed" : prev.saveStatus,
  };
}

// The four steps' statuses, as the events move them along
function applyStepEvent(
  prev: TaskProgressState,
  stage: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
): TaskProgressState {
  switch (stage) {
    case "resolving": {
      if (data?.step === "extracting_metadata") {
        return {
          ...prev,
          metaStatus: "running",
          metaData: {
            ...prev.metaData,
            platform: data.platform,
            id: data.id,
          },
        };
      }
      if (data?.step === "parsed_metadata") {
        return {
          ...prev,
          metaStatus: "done",
          platformsStatus: "running",
          metaData: {
            ...prev.metaData,
            title: data.title,
            artist: data.artist,
            artists: data.artists,
            durationMs: data.durationMs,
            artworkUrl: data.artworkUrl,
          },
        };
      }
      if (data?.step === "searching_adapter") {
        return {
          ...prev,
          platformsStatus: "running",
          searchingPlatforms: Array.from(
            new Set([...prev.searchingPlatforms, data.platform]),
          ),
        };
      }
      return prev;
    }

    case "platform_matched":
      return {
        ...prev,
        matchedPlatforms: [
          ...prev.matchedPlatforms.filter((p) => p.platform !== data.platform),
          { platform: data.platform, id: data.id, score: data.score },
        ],
      };

    case "lyrics_searching": {
      const updatedProviders = [...prev.lyricsSearchingProviders];
      if (data?.provider) {
        const existingIdx = updatedProviders.findIndex(
          (p) => p.provider.toLowerCase() === data.provider.toLowerCase(),
        );
        if (existingIdx >= 0) {
          updatedProviders[existingIdx] = {
            provider: data.provider,
            status: data.status,
          };
        } else {
          updatedProviders.push({
            provider: data.provider,
            status: data.status,
          });
        }
      }

      return {
        ...prev,
        platformsStatus: "done",
        lyricsStatus:
          data?.status === "not_found" && prev.lyricsStatus !== "done"
            ? "failed"
            : "running",
        lyricsSearchingProviders: updatedProviders,
      };
    }

    case "lyrics_found": {
      // Live finds carry `provider`; the "kept existing lyrics" event carries `lyricsProvider`
      const provider: string | undefined =
        data?.provider ?? data?.lyricsProvider ?? undefined;
      const winningProvider = provider?.toLowerCase();
      const updatedProviders = prev.lyricsSearchingProviders.map((p) => {
        if (p.provider.toLowerCase() === winningProvider) {
          return { ...p, status: "found" as const };
        }
        return {
          ...p,
          status:
            p.status === "searching" ? ("not_found" as const) : p.status,
        };
      });

      if (
        provider &&
        winningProvider &&
        !updatedProviders.some(
          (p) => p.provider.toLowerCase() === winningProvider,
        )
      ) {
        updatedProviders.push({ provider, status: "found" });
      }

      return {
        ...prev,
        platformsStatus: "done",
        lyricsStatus: "done",
        lyricsSearchingProviders: updatedProviders,
        lyricsResult: {
          provider,
          lyricsType: data?.lyricsType,
          hasLyrics: true,
        },
      };
    }

    case "saving":
      return {
        ...prev,
        platformsStatus: "done",
        lyricsStatus:
          prev.lyricsStatus === "running" ? "done" : prev.lyricsStatus,
        saveStatus: "running",
      };

    case "error":
      return failProgress(prev);

    default:
      return prev;
  }
}

// Each outside call: opened by its start event, closed by its answer
function applyUpstreamEvent(
  upstreams: Upstream[],
  stage: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  at: number,
): Upstream[] {
  const elapsedMs: number | undefined =
    typeof data?.elapsedMs === "number" ? data.elapsedMs : undefined;

  if (stage === "resolving") {
    switch (data?.step) {
      case "extracting_metadata":
        if (!data.platform) return upstreams;
        return update(
          upstreams,
          { key: `meta:${data.platform}`, step: "meta", name: data.platform, role: "metadata" },
          (u) => open(u, at),
        );
      case "parsed_metadata": {
        const source = upstreams.find((u) => u.step === "meta");
        if (!source) return upstreams;
        return update(upstreams, source, (u) => close(u, at, "hit", elapsedMs));
      }
      case "enriching_metadata":
        return update(
          upstreams,
          { key: "platforms:musixmatch-isrc", step: "platforms", name: data.platform ?? "musixmatch", role: "ISRC lookup" },
          (u) => open(u, at),
        );
      case "enriched_metadata":
        return update(
          upstreams,
          { key: "platforms:musixmatch-isrc", step: "platforms", name: data.platform ?? "musixmatch", role: "ISRC lookup" },
          (u) => close(u, at, data.outcome === "matched" ? "hit" : "miss", elapsedMs),
        );
      case "searching_adapter":
        if (!data.platform) return upstreams;
        return update(upstreams, platformUpstream(data.platform), (u) => open(u, at));
      case "adapter_rate_limited":
        if (!data.platform) return upstreams;
        return update(upstreams, platformUpstream(data.platform), (u) => ({
          ...u,
          segments: [...u.segments, { start: at, end: at, outcome: "rate_limited" }],
        }));
      case "adapter_done": {
        if (!data.platform) return upstreams;
        const outcome: UpstreamOutcome =
          data.outcome === "matched"
            ? "hit"
            : data.outcome === "weak"
              ? "weak"
              : data.outcome === "error"
                ? "error"
                : "miss";
        return update(upstreams, platformUpstream(data.platform), (u) => ({
          ...close(u, at, outcome, elapsedMs),
          id: outcome === "hit" ? (data.id ?? u.id) : u.id,
        }));
      }
      default:
        return upstreams;
    }
  }

  if (stage === "platform_matched" && data?.platform) {
    const existing = upstreams.find((u) => u.key === `platforms:${data.platform}`);
    if (!existing) {
      // The platform the link came from: matched without a search
      return update(
        upstreams,
        { ...platformUpstream(data.platform), role: "source link" },
        (u) => ({ ...u, id: data.id, segments: [{ start: at, end: at, outcome: "hit" }] }),
      );
    }
    // A match found another way (Spotify through Musixmatch's mapping)
    return update(upstreams, existing, (u) => ({
      ...u,
      id: data.id ?? u.id,
      role: data.via === "musixmatch" ? "via Musixmatch" : u.role,
      segments: u.segments.map((s, i) =>
        i === u.segments.length - 1 && s.outcome !== "running"
          ? { ...s, outcome: "hit" }
          : s,
      ),
    }));
  }

  if (stage === "lyrics_searching" && data?.provider && data.status === "searching") {
    return update(upstreams, lyricsUpstream(data.provider), (u) =>
      open(u, at, data.lyricsType),
    );
  }

  if (stage === "lyrics_checked" && data?.provider) {
    return update(upstreams, lyricsUpstream(data.provider), (u) =>
      close(u, at, data.status === "hit" ? "hit" : "miss", elapsedMs, data.lyricsType),
    );
  }

  if (stage === "lyrics_found" && data?.provider) {
    const key = lyricsUpstream(data.provider).key;
    return upstreams.map((u) =>
      u.key !== key
        ? u
        : {
            ...u,
            segments: u.segments.map((s) =>
              s.label === data.lyricsType && s.outcome === "hit"
                ? { ...s, outcome: "selected" as const }
                : s,
            ),
          },
    );
  }

  return upstreams;
}

function platformUpstream(platform: string): Omit<Upstream, "segments"> {
  return { key: `platforms:${platform}`, step: "platforms", name: platform };
}

function lyricsUpstream(provider: string): Omit<Upstream, "segments"> {
  return { key: `lyrics:${provider.toLowerCase()}`, step: "lyrics", name: provider };
}

// Changes the upstream with this key, adding it at the end if it is new
function update(
  upstreams: Upstream[],
  base: Omit<Upstream, "segments"> & { segments?: UpstreamSegment[] },
  change: (u: Upstream) => Upstream,
): Upstream[] {
  const index = upstreams.findIndex((u) => u.key === base.key);
  if (index < 0) return [...upstreams, change({ segments: [], ...base })];
  return upstreams.map((u, i) => (i === index ? change(u) : u));
}

function open(u: Upstream, at: number, label?: string): Upstream {
  return { ...u, segments: [...u.segments, { label, start: at, outcome: "running" }] };
}

// Ends the call that is still open (the one for `label`, if given). An answer
// with no start event still gets a bar, placed from how long it says it took.
function close(
  u: Upstream,
  at: number,
  outcome: UpstreamOutcome,
  elapsedMs?: number,
  label?: string,
): Upstream {
  let index = -1;
  u.segments.forEach((s, i) => {
    if (s.outcome === "running" && (label === undefined || s.label === label)) {
      index = i;
    }
  });
  if (index < 0) {
    return {
      ...u,
      segments: [
        ...u.segments,
        { label, start: at - (elapsedMs ?? 0), end: at, outcome },
      ],
    };
  }
  return {
    ...u,
    segments: u.segments.map((s, i) => (i === index ? { ...s, end: at, outcome } : s)),
  };
}

function closeRunning(
  upstreams: Upstream[],
  at: number,
  outcome: UpstreamOutcome,
): Upstream[] {
  if (!upstreams.some((u) => u.segments.some((s) => s.outcome === "running"))) {
    return upstreams;
  }
  return upstreams.map((u) => ({
    ...u,
    segments: u.segments.map((s) =>
      s.outcome === "running" ? { ...s, end: at, outcome } : s,
    ),
  }));
}

// Records when each step started and ended from how its status changed
function stampSpans(
  prev: TaskProgressState,
  next: TaskProgressState,
  at: number,
): TaskProgressState {
  let spans = next.spans;
  STEP_ORDER.forEach((key, i) => {
    const before = prev[STATUS_FIELD[key]];
    const after = next[STATUS_FIELD[key]];
    if (before === after) return;
    const span = { ...spans[key] };
    if (after === "running") span.start ??= at;
    if (after === "done" || after === "failed") {
      const previousEnd = i > 0 ? spans[STEP_ORDER[i - 1]!].end : undefined;
      span.start ??= previousEnd ?? next.startedAt ?? at;
      span.end ??= at;
    }
    spans = { ...spans, [key]: span };
  });
  return spans === next.spans ? next : { ...next, spans };
}
