import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { YouTubeAdapter } from "../src/adapters/youtube.js";
import { YouTubeParser } from "../src/parsers/youtube.js";
import { MusicResolver } from "../src/resolver.js";
import type { TrackMetadata } from "../src/types.js";
import { runWithAbortSignal } from "../src/utils/abort-context.js";
import {
  buildPlatformUrl,
  derivePlatformAndIdFromUrl,
  extractYouTubeId,
  isYouTubeUrl,
  normalizePlatform,
} from "../src/utils/platforms.js";
import { globalProviderLimiter } from "../src/utils/provider-limiter.js";
import { isSameRecording, isSameVersion } from "../src/utils/query.js";
import {
  getYouTubeVideo,
  searchYouTubeSongs,
} from "../src/utils/youtube-client.js";
import {
  type FakeVideo,
  json,
  mockYouTube,
  nextResponse,
  searchResponse,
} from "./helpers/youtube.js";

const realFetch = globalThis.fetch;
const limiter = globalProviderLimiter.getLimiter("youtube");

const psy = [{ name: "Psy" }];
const video: FakeVideo = {
  id: "9bZkp7q19f0",
  title: "Gangnam Style",
  artists: psy,
  length: "4:13",
  type: "OMV",
};
const song: FakeVideo = {
  id: "4AgDYTuZWOw",
  title: "Gangnam Style",
  artists: psy,
  album: "Six Rules",
  length: "3:40",
};

const target = (extra: Partial<TrackMetadata> = {}): TrackMetadata => ({
  id: "t",
  type: "song",
  title: "Gangnam Style",
  artist: "Psy",
  artists: ["Psy"],
  durationMs: 219_000,
  ...extra,
});

beforeEach(() => {
  // The session is shared; create it against a fake YouTube
  mockYouTube({});
});

afterEach(() => {
  globalThis.fetch = realFetch;
  globalProviderLimiter.resetAll();
});

describe("YouTube links", () => {
  it("reads the video ID from every kind of video link", () => {
    for (const url of [
      "https://www.youtube.com/watch?v=9bZkp7q19f0",
      "https://youtube.com/watch?list=PL1&v=9bZkp7q19f0&t=30s",
      "http://m.youtube.com/watch?v=9bZkp7q19f0",
      "https://music.youtube.com/watch?v=9bZkp7q19f0&si=abc",
      "https://youtu.be/9bZkp7q19f0?si=abc",
      "https://www.youtube.com/shorts/9bZkp7q19f0",
      "https://www.youtube.com/embed/9bZkp7q19f0?autoplay=1",
      "https://www.youtube.com/live/9bZkp7q19f0",
      "www.youtube.com/watch?v=9bZkp7q19f0",
    ]) {
      assert.equal(extractYouTubeId(url), "9bZkp7q19f0", url);
      assert.deepEqual(
        derivePlatformAndIdFromUrl(url),
        { platform: "youtube", id: "9bZkp7q19f0" },
        url,
      );
    }
  });

  it("finds no ID in other links", () => {
    for (const url of [
      "https://www.youtube.com/playlist?list=PL1",
      "https://www.youtube.com/@psy",
      "https://www.youtube.com/watch?v=tooshort",
      "https://notyoutube.com/watch?v=9bZkp7q19f0",
      "https://youtube.com.evil.test/watch?v=9bZkp7q19f0",
      "9bZkp7q19f0",
    ]) {
      assert.equal(extractYouTubeId(url), null, url);
    }
    assert.equal(isYouTubeUrl("https://notyoutube.com/watch"), false);
    assert.equal(isYouTubeUrl("https://www.youtube.com/playlist?list=PL1"), true);
  });

  it("does not take over other platforms' links", () => {
    assert.deepEqual(
      derivePlatformAndIdFromUrl("https://www.deezer.com/track/3135556"),
      { platform: "deezer", id: "3135556" },
    );
  });

  it("names the platform and builds its links", () => {
    for (const name of ["youtube", "YouTube-Music", "ytmusic", "yt"]) {
      assert.equal(normalizePlatform(name), "youtube");
    }
    assert.equal(
      buildPlatformUrl("yt", "9bZkp7q19f0"),
      "https://music.youtube.com/watch?v=9bZkp7q19f0",
    );
  });
});

describe("getYouTubeVideo", () => {
  it("reads a song", async () => {
    mockYouTube({ next: () => json(nextResponse(song)) });
    assert.deepEqual(await getYouTubeVideo(song.id), {
      id: song.id,
      kind: "song",
      title: "Gangnam Style",
      artists: ["Psy"],
      album: "Six Rules",
      durationMs: 220_000,
      image: "https://yt3.googleusercontent.com/cover=w1200-h1200-l90-rj",
    });
  });

  it("tells music videos and other uploads apart", async () => {
    const kindOf = async (type: FakeVideo["type"]) => {
      mockYouTube({ next: () => json(nextResponse({ ...video, type })) });
      return (await getYouTubeVideo(video.id))?.kind;
    };
    assert.equal(await kindOf("OMV"), "omv");
    assert.equal(await kindOf("UGC"), "ugc");
    assert.equal(await kindOf("OFFICIAL_SOURCE_MUSIC"), "ugc");
  });

  it("names an artist that has no channel", async () => {
    mockYouTube({
      next: () =>
        json(nextResponse({ ...song, artists: [{ name: "何小聪", linked: false }] })),
    });
    assert.deepEqual((await getYouTubeVideo(song.id))?.artists, ["何小聪"]);
  });

  it("unwraps a song that comes with its video", async () => {
    mockYouTube({ next: () => json(nextResponse(song, true)) });
    assert.equal((await getYouTubeVideo(song.id))?.id, song.id);
  });

  it("answers null for another video than the one asked for", async () => {
    mockYouTube({ next: () => json(nextResponse(song)) });
    assert.equal(await getYouTubeVideo("aaaaaaaaaaa"), null);
  });

  it("answers null for a bad ID without holding it against YouTube", async () => {
    const before = limiter.getMetrics();
    for (let i = 0; i < 6; i++) {
      assert.equal(await getYouTubeVideo("aaaaaaaaaaa"), null);
    }
    const after = limiter.getMetrics();
    assert.equal(after.state, "HEALTHY");
    assert.equal(after.totalFailures, before.totalFailures);
  });

  it("cools down after a 429, honouring Retry-After", async () => {
    mockYouTube({
      next: () => json({}, { status: 429, headers: { "retry-after": "120" } }),
    });
    await assert.rejects(getYouTubeVideo(song.id), /429/);
    const metrics = limiter.getMetrics();
    assert.equal(metrics.state, "COOLDOWN");
    assert.ok((metrics.remainingCooldownSeconds ?? 0) > 100);
  });

  it("cools down when YouTube refuses the server", async () => {
    mockYouTube({ next: () => json({}, { status: 403 }) });
    await assert.rejects(getYouTubeVideo(song.id), /bot detected/);
    assert.equal(limiter.getMetrics().state, "COOLDOWN");
  });

  it("retries a server error once", async () => {
    let attempts = 0;
    mockYouTube({
      next: () =>
        ++attempts === 1 ? json({}, { status: 503 }) : json(nextResponse(song)),
    });
    assert.equal((await getYouTubeVideo(song.id))?.id, song.id);
    assert.equal(attempts, 2);
  });

  it("stops when the caller goes away", async () => {
    const before = limiter.getMetrics().totalFailures;
    const controller = new AbortController();
    mockYouTube({
      next: () => {
        controller.abort(new Error("gone"));
        return json({}, { status: 503 });
      },
    });
    await assert.rejects(
      runWithAbortSignal(controller.signal, () => getYouTubeVideo(song.id)),
      /gone/,
    );
    assert.equal(limiter.getMetrics().totalFailures, before);
  });

  it("gives up on a request that takes too long", async () => {
    globalThis.fetch = ((_: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        );
        // Keeps the process alive while waiting
        setTimeout(() => reject(new Error("never aborted")), 2000).unref();
      })) as typeof fetch;
    const keepAlive = setTimeout(() => {}, 3000);
    await assert.rejects(
      getYouTubeVideo(song.id, { timeout: 50, retries: 0 }),
      (err: Error) => err.name === "TimeoutError",
    );
    clearTimeout(keepAlive);
  });
});

describe("searchYouTubeSongs", () => {
  it("returns songs only, with what YouTube knows of them", async () => {
    mockYouTube({
      search: () =>
        json(
          searchResponse([
            song,
            video,
            { ...song, id: "bbbbbbbbbbb", type: "UGC" },
            { ...song, id: "ccccccccccc", artists: [{ name: "何小聪", linked: false }] },
            { ...song, id: "ddddddddddd", artists: [] },
          ]),
        ),
    });
    const results = await searchYouTubeSongs("Gangnam Style Psy");
    assert.deepEqual(
      results.map((r) => [r.id, r.artists]),
      [
        [song.id, ["Psy"]],
        ["ccccccccccc", ["何小聪"]],
        ["ddddddddddd", undefined],
      ],
    );
    assert.deepEqual(results[0], {
      id: song.id,
      url: `https://music.youtube.com/watch?v=${song.id}`,
      title: "Gangnam Style",
      artist: "Psy",
      artists: ["Psy"],
      album: "Six Rules",
      durationMs: 220_000,
      artworkUrl: "https://yt3.googleusercontent.com/cover=w544-h544-l90-rj",
    });
  });
});

describe("YouTubeParser", () => {
  const parser = new YouTubeParser();
  const fetchMetadata = (id: string) => parser.fetchMetadata(id, "");

  it("refuses uploads, missing videos and links without a video", async () => {
    mockYouTube({
      next: (id) =>
        json(nextResponse(id === "jNQXAC9IVRw" ? { ...video, id, type: "UGC" } : null)),
    });
    await assert.rejects(fetchMetadata("jNQXAC9IVRw"), /isn't an official song/);
    await assert.rejects(fetchMetadata("aaaaaaaaaaa"), /doesn't exist/);
    await assert.rejects(fetchMetadata(""), /doesn't point to a video/);
  });

  it("marks music videos", async () => {
    mockYouTube({
      next: (id) => json(nextResponse(id === song.id ? song : video)),
    });
    assert.equal((await fetchMetadata(video.id)).kind, "omv");
    assert.equal((await fetchMetadata(song.id)).kind, undefined);
  });
});

describe("YouTubeAdapter", () => {
  it("finds the song by title without an ISRC search", async () => {
    const calls = mockYouTube({ search: () => json(searchResponse([song])) });
    const link = await new YouTubeAdapter().search(
      "Gangnam Style Psy",
      target({ isrc: "USUM71210283" }),
    );
    assert.equal(link?.id, song.id);
    assert.equal(link?.isVerified, true);
    assert.equal(link?.matchReason, "fuzzy");
    assert.equal(calls.length, 1);
  });

  it("falls back to the ISRC, once per track", async () => {
    const calls = mockYouTube({
      search: (query) =>
        json(
          searchResponse(
            query === "USUM71210283"
              ? [song]
              : [{ ...song, id: "bbbbbbbbbbb", title: "Gentleman", length: "3:14" }],
          ),
        ),
    });
    const adapter = new YouTubeAdapter();
    const metadata = target({ isrc: "USUM71210283" });
    assert.equal((await adapter.search("first", metadata))?.id, song.id);
    await adapter.search("second", metadata);
    assert.deepEqual(
      calls.map((call) => call.value),
      ["first", "USUM71210283", "second"],
    );
  });

  it("does not take an unrelated song for an ISRC match", async () => {
    mockYouTube({
      search: () =>
        json(searchResponse([{ ...song, title: "Zzz", artists: [{ name: "Nobody" }] }])),
    });
    const link = await new YouTubeAdapter().search(
      "Gangnam Style Psy",
      target({ isrc: "USUM71210283" }),
    );
    assert.equal(link?.isVerified, false);
  });

  it("prefers the same recording over another version", async () => {
    mockYouTube({
      search: () =>
        json(
          searchResponse([
            { ...song, id: "bbbbbbbbbbb", title: "Gangnam Style (Live)" },
            { ...song, id: "ccccccccccc", length: "5:10" },
            song,
          ]),
        ),
    });
    const link = await new YouTubeAdapter().search("q", target());
    assert.equal(link?.id, song.id);
  });

  it("finds a video's song whatever its length", async () => {
    mockYouTube({ search: () => json(searchResponse([song])) });
    const match = await new YouTubeAdapter().findSong(target({ durationMs: 253_000 }));
    assert.equal(match?.candidate.id, song.id);
  });

  it("finds no song of another version, title or artist", async () => {
    const others: FakeVideo[] = [
      { ...song, title: "Gangnam Style (Live)" },
      { ...song, title: "Gangnam Style (Remix)" },
      { ...song, title: "Gangnam Stylish Part Two" },
      { ...song, artists: [{ name: "Somebody Else" }] },
    ];
    for (const other of others) {
      mockYouTube({ search: () => json(searchResponse([other])) });
      assert.equal(
        await new YouTubeAdapter().findSong(target()),
        null,
        other.title,
      );
    }
  });

  it("chooses between equal songs by length", async () => {
    mockYouTube({
      search: () =>
        json(
          searchResponse([
            { ...song, id: "bbbbbbbbbbb", length: "7:00" },
            song,
          ]),
        ),
    });
    const match = await new YouTubeAdapter().findSong(target({ durationMs: 253_000 }));
    assert.equal(match?.candidate.id, song.id);
  });
});

describe("resolving YouTube links", () => {
  // Only YouTube, plus a Deezer that finds what it is given
  function resolver(deezerMatch?: {
    title: string;
    durationMs: number;
    titleScore?: number;
  }) {
    // Without a token Musixmatch is asked for one three times, 0.8 s apart
    const instance = new MusicResolver({
      musixmatch: {
        getToken: async () => {
          throw new Error("No Musixmatch in these tests");
        },
      },
    });
    for (const id of ["spotify", "appleMusic", "netease", "qqMusic"]) {
      instance.unregisterAdapter(id);
    }
    const searched: TrackMetadata[] = [];
    instance.registerAdapter({
      id: "deezer",
      name: "Deezer",
      search: async (_query, metadata) => {
        searched.push({ ...metadata });
        return deezerMatch
          ? {
              platform: "deezer",
              id: "1",
              url: "https://www.deezer.com/track/1",
              isVerified: true,
              score: 1,
              matchReason: "fuzzy",
              breakdown: {
                titleScore: deezerMatch.titleScore ?? 1,
                artistScore: 1,
                durationScore: 1,
                bonusScore: 0,
                penaltyScore: 0,
                finalScore: 1,
              },
              matched: deezerMatch,
            }
          : null;
      },
    });
    return { instance, searched };
  }
  const videoUrl = `https://www.youtube.com/watch?v=${video.id}`;

  it("resolves a song as itself", async () => {
    mockYouTube({ next: () => json(nextResponse(song)) });
    const result = await resolver().instance.resolve(
      `https://youtu.be/${song.id}`,
    );
    assert.equal(result.source, undefined);
    assert.equal(result.links.youtube?.id, song.id);
    assert.equal(result.links.youtube?.matchReason, "direct");
  });

  it("resolves a music video as its song, never linking the video", async () => {
    mockYouTube({
      next: () => json(nextResponse(video)),
      search: () => json(searchResponse([song])),
    });
    const { instance, searched } = resolver();
    const matched: Array<string | undefined> = [];
    const result = await instance.resolve(videoUrl, undefined, {
      onProgress: (event) => {
        if (event.stage === "platform_matched") matched.push(event.id);
      },
    });

    assert.deepEqual(result.source, {
      platform: "youtube",
      id: video.id,
      kind: "omv",
      timingReliable: false,
    });
    assert.equal(result.sourceId, video.id);
    assert.equal(result.metadata.durationMs, 220_000);
    assert.equal(result.metadata.album, "Six Rules");
    assert.equal(result.metadata.kind, undefined);
    assert.equal(result.links.youtube?.id, song.id);
    assert.equal(result.links.youtube?.matchReason, "fuzzy");
    assert.deepEqual(matched, [song.id]);
    assert.equal(searched[0]?.durationMs, 220_000);
  });

  it("takes the length from another platform when YouTube has no such song", async () => {
    mockYouTube({ next: () => json(nextResponse(video)) });
    const { instance, searched } = resolver({
      title: "Gangnam Style",
      durationMs: 219_000,
    });
    const result = await instance.resolve(videoUrl);
    assert.equal(searched[0]?.durationMs, undefined);
    assert.equal(result.metadata.durationMs, 219_000);
    assert.equal(result.links.youtube, null);
    assert.equal(result.source?.kind, "omv");
  });

  it("does not take the length from another version or a vague match", async () => {
    for (const match of [
      { title: "Gangnam Style (Live)", durationMs: 300_000 },
      { title: "Gangnam", durationMs: 100_000, titleScore: 0.7 },
    ]) {
      mockYouTube({ next: () => json(nextResponse(video)) });
      const result = await resolver(match).instance.resolve(videoUrl);
      assert.equal(result.metadata.durationMs, 253_000, match.title);
    }
  });

  it("still resolves a music video when the song search fails", async () => {
    mockYouTube({
      next: () => json(nextResponse(video)),
      search: () => json({}, { status: 400 }),
    });
    const result = await resolver({
      title: "Gangnam Style",
      durationMs: 219_000,
    }).instance.resolve(videoUrl);
    assert.equal(result.metadata.title, "Gangnam Style");
    assert.equal(result.links.youtube, null);
  });
});

describe("isSameVersion", () => {
  it("ignores length, unlike isSameRecording", () => {
    const a = { title: "Song", durationMs: 220_000 };
    const b = { title: "Song", durationMs: 253_000 };
    assert.equal(isSameVersion(a, b), true);
    assert.equal(isSameRecording(a, b), false);
    assert.equal(isSameVersion(a, { title: "Song (Live)" }), false);
  });
});
