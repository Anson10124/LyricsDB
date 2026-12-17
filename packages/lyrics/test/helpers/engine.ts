import type { TestContext } from "node:test";
import { globalProviderLimiter } from "@repo/music-resolver";
import type { SyncedLyricsPayload } from "@repo/types";
import { LyricsEngine, type ResolveLyricsContext } from "../../src/engine.js";
import type { LyricsProgressEvent } from "../../src/engine/types.js";
import { formatLyricsPayload } from "../../src/utils/converter.js";

export const DURATION_MS = 180_000;
const STARTS = [1_000, 51_000, 101_000, 151_000];
export const LINES = ["Alpha one", "Bravo two", "Charlie three", "Delta four"];

const lrcTime = (ms: number) =>
  `${String(Math.floor(ms / 60_000)).padStart(2, "0")}:${String(
    Math.floor((ms % 60_000) / 1000),
  ).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;

// One line per start time, in each provider's own format. `from` shifts them all.
export function lrc(lines = LINES, from = 0): string {
  return lines
    .map((text, i) => `[${lrcTime(STARTS[i]! + from)}]${text}`)
    .join("\n");
}

export function yrc(lines = LINES): string {
  return lines
    .map((text, i) => {
      const start = STARTS[i]!;
      const [first, second] = text.split(" ");
      return `[${start},10000](${start},5000,0)${first} (${start + 5000},5000,0)${second}`;
    })
    .join("\n");
}

export function qrc(lines = LINES): string {
  return lines
    .map((text, i) => {
      const start = STARTS[i]!;
      const [first, second] = text.split(" ");
      return `[${start},10000]${first} (${start},5000)${second}(${start + 5000},5000)`;
    })
    .join("\n");
}

export function payload(lines = LINES, from = 0): SyncedLyricsPayload {
  return lines.map((text, i) => {
    const start = STARTS[i]! + from;
    const [first, second] = text.split(" ");
    return [
      [1, start, 5000, `${first} `],
      [1, start + 5000, 5000, second!],
    ];
  });
}

export function ttml(lines = LINES, from = 0): string {
  return formatLyricsPayload(payload(lines, from), "ttml").content as string;
}

export function deezerWords(lines = LINES) {
  return lines.map((text, i) => {
    const start = STARTS[i]!;
    const [first, second] = text.split(" ");
    return {
      start,
      end: start + 10_000,
      words: [
        { start, end: start + 5000, word: first! },
        { start: start + 5000, end: start + 10_000, word: second! },
      ],
    };
  });
}

export function deezerLines(lines = LINES) {
  return lines.map((line, i) => ({
    line,
    milliseconds: STARTS[i]!,
    duration: 10_000,
  }));
}

export function richsync(lines = LINES): string {
  return JSON.stringify(
    lines.map((text, i) => {
      const ts = STARTS[i]! / 1000;
      const [first, second] = text.split(" ");
      return {
        ts,
        te: ts + 10,
        l: [
          { c: first, o: 0 },
          { c: " ", o: 4.9 },
          { c: second, o: 5 },
        ],
        x: text,
      };
    }),
  );
}

export const FULL_CONTEXT: ResolveLyricsContext = {
  title: "Song",
  artist: "Artist",
  album: "Album",
  durationMs: DURATION_MS,
  isrc: "USRC17607839",
  deezerId: "1",
  neteaseId: "2",
  qqMusicId: "3",
  appleMusicId: "4",
  spotifyId: "4cOdK2wGLETKBW3PvgPWqT",
};

// What each provider answers, call by call. An Error rejects the call.
export type Answers = Partial<Record<string, unknown[]>>;

export interface EngineRun {
  context?: Partial<ResolveLyricsContext>;
  answers?: Answers;
  // Providers in cooldown; a function is asked on every check
  unavailable?: string[] | ((provider: string) => boolean);
  // Lyricify is off unless its account is configured
  lyricify?: boolean;
  // Apple Music is only asked when a user token is configured
  appleMusic?: boolean;
  // Off: the engine gets no token providers, so Deezer, Musixmatch and Apple
  // Music can't be asked
  tokens?: boolean;
  // Providers whose real fetcher runs, every request answered 404 and listed in
  // `requests`. Not for Apple Music, Deezer or Musixmatch, whose tokens the app supplies
  fetching?: string[];
  // Runs when a provider is called, before it answers
  onCall?: (provider: string) => void;
}

// Never called here (no fetcher runs), but the engine skips providers without one
const TEST_TOKENS = {
  deezer: async () => "deezer-token",
  musixmatch: async () => "musixmatch-token",
  appleMusic: async () => "apple-music-token",
};

const LYRICIFY_ENV = ["LYRICIFY_SPOTIFY_USER_ID", "LYRICIFY_SPOTIFY_EMAIL"];
const APPLE_MUSIC_ENV = ["APPLE_MUSIC_USER_TOKEN"];

// The environment may hold a real account, so it is always set explicitly
function setAccountEnv(keys: string[], enabled: boolean): () => void {
  const previous = keys.map((key) => process.env[key]);
  for (const key of keys) {
    if (enabled) process.env[key] = "probe@example.invalid";
    else delete process.env[key];
  }
  return () => {
    keys.forEach((key, i) => {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    });
  };
}

export function runEngine(t: TestContext, run: EngineRun) {
  return withProviders(t, run, (engine, context) => engine.resolveLyrics(context));
}

// Like runEngine, for the list of every source's lyrics
export function runListing(t: TestContext, run: EngineRun) {
  return withProviders(t, run, (engine, context) => engine.listCandidates(context));
}

// Runs a lookup with every provider answered from `answers`, replacing only the
// provider limiter: no fetcher, token or network code runs. `log` has the
// progress events and provider calls in the order they happened.
async function withProviders<T>(
  t: TestContext,
  {
    context = {},
    answers = {},
    unavailable = [],
    lyricify = false,
    appleMusic = true,
    tokens = true,
    fetching = [],
    onCall,
  }: EngineRun,
  lookUp: (engine: LyricsEngine, context: ResolveLyricsContext) => Promise<T>,
) {
  const log: string[] = [];
  const checks: LyricsProgressEvent[] = [];
  const requests: string[] = [];
  const asked: Record<string, number> = {};
  const isDown = (provider: string) =>
    typeof unavailable === "function"
      ? unavailable(provider)
      : unavailable.includes(provider);

  const restoreLyricifyEnv = setAccountEnv(LYRICIFY_ENV, lyricify);
  const restoreAppleMusicEnv = setAccountEnv(APPLE_MUSIC_ENV, appleMusic);
  const mocks = [
    t.mock.method(
      globalProviderLimiter,
      "isAvailable",
      (provider: string) => !isDown(provider),
    ),
    t.mock.method(
      globalProviderLimiter,
      "schedule",
      async (provider: string, task: () => Promise<unknown>) => {
        log.push(`call ${provider}`);
        onCall?.(provider);
        // Like the real limiter, which refuses work while cooling down
        if (isDown(provider)) throw new Error(`${provider} is cooling down`);
        if (fetching.includes(provider)) return task();
        const index = asked[provider] ?? 0;
        asked[provider] = index + 1;
        const answer = answers[provider]?.[index] ?? null;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    ),
    t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
      if (fetching.length === 0) throw new Error(`Unexpected request to ${url}`);
      // A POST's body is where its IDs are, so it's kept with the URL
      requests.push(typeof init?.body === "string" ? `${url} ${init.body}` : String(url));
      return new Response("missing", { status: 404 });
    }),
  ];

  try {
    const engine = new LyricsEngine(tokens ? { tokens: TEST_TOKENS } : {});
    const result = await lookUp(engine, {
      ...FULL_CONTEXT,
      ...context,
      onProgress: (event) => {
        // Answers are kept apart, so the log shows the order sources start in
        if (event.stage === "lyrics_checked") {
          checks.push(event);
          return;
        }
        log.push(
          [
            event.stage === "lyrics_found" ? "found" : "search",
            event.provider,
            event.lyricsType,
            event.status,
          ].join(" "),
        );
      },
    });
    return {
      result,
      log,
      checks,
      requests,
      calls: log.filter((l) => l.startsWith("call ")),
    };
  } finally {
    for (const mock of mocks) mock.mock.restore();
    restoreLyricifyEnv();
    restoreAppleMusicEnv();
  }
}

// The sung text of a result, one string per line
export function textLines(
  lyrics: SyncedLyricsPayload | string | undefined,
): string[] {
  if (typeof lyrics === "string") return lyrics.split("\n");
  return (lyrics ?? []).map((line) =>
    line
      .map((token) => (Array.isArray(token) ? token[3] : ""))
      .join("")
      .trim(),
  );
}

// The translation/romaji strings of a result, one array per line
export function annotations(
  lyrics: SyncedLyricsPayload | string | undefined,
): string[][] {
  if (!Array.isArray(lyrics)) return [];
  return lyrics.map((line) =>
    line.filter((token): token is string => typeof token === "string"),
  );
}
