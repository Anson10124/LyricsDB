import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { MusicResolver } from "../src/resolver.js";
import { DeezerAdapter } from "../src/adapters/deezer.js";
import { NeteaseAdapter } from "../src/adapters/netease.js";
import { SpotifyAdapter } from "../src/adapters/spotify.js";
import { fetchAppleSongsByIsrc } from "../src/utils/apple-catalog.js";
import { HttpClient } from "../src/utils/http.js";
import {
  artistNameKey,
  buildArtistUrl,
  deezerPlatformArtists,
  parseArtistUrl,
  spotifyArtistId,
  toPlatformArtists,
} from "../src/utils/platform-artists.js";
import type { TrackMetadata } from "../src/types.js";

const song: TrackMetadata = {
  id: "t",
  type: "song",
  title: "Not Giving Up On Us",
  artist: "Martin Garrix",
  artists: ["Martin Garrix", "Aitana"],
  durationMs: 180_000,
  isrc: "USA2P2677094",
};

const deezerTrack = {
  id: 4429314011,
  title: "Not Giving Up On Us",
  link: "https://www.deezer.com/track/4429314011",
  duration: 180,
  isrc: "USA2P2677094",
  artist: { id: 3968561, name: "Martin Garrix" },
  contributors: [
    { id: 3968561, name: "Martin Garrix", role: "Main", picture_xl: "https://cdn/images/artist/abc/1000x1000.jpg" },
    { id: 429285281, name: "Aitana", role: "Featured", picture_xl: "https://cdn/images/artist//1000x1000.jpg" },
  ],
  album: { id: 1, title: "Not Giving Up On Us" },
};

describe("artistNameKey", () => {
  it("ignores case, accents, punctuation and how 'and' is written", () => {
    assert.equal(artistNameKey("Beyoncé"), artistNameKey("BEYONCE"));
    assert.equal(artistNameKey("Destiny’s Child"), artistNameKey("Destinys Child"));
    assert.equal(artistNameKey("Earth, Wind & Fire"), artistNameKey("Earth Wind and Fire"));
    assert.equal(artistNameKey("ＡＢＣ"), "abc");
  });

  it("keeps different names apart", () => {
    assert.notEqual(artistNameKey("Merlin"), artistNameKey("Dino Merlin"));
    // A voiced kana is another letter, not an accent
    assert.notEqual(artistNameKey("ガガ"), artistNameKey("カカ"));
    assert.equal(artistNameKey("!!!"), "!!!");
    assert.notEqual(artistNameKey("!!!"), artistNameKey("***"));
  });
});

describe("toPlatformArtists", () => {
  it("drops the IDs platforms use for artists they don't know", () => {
    assert.deepEqual(
      toPlatformArtists([
        { id: 0, name: "718 Crew" },
        { id: "", name: "AK" },
        { id: null, name: "Someone" },
        { id: 5080, name: "Various Artists" },
        { id: "003", name: "群星" },
        { id: 780003, name: "Martin Garrix" },
      ]),
      [{ id: "780003", name: "Martin Garrix" }],
    );
    assert.equal(toPlatformArtists([{ id: 0, name: "718 Crew" }]), undefined);
    assert.equal(toPlatformArtists(undefined), undefined);
  });

  it("reads artist IDs out of Spotify URIs only", () => {
    assert.equal(spotifyArtistId("spotify:artist:7eLcDZDYHXZCebtQmVFL25"), "7eLcDZDYHXZCebtQmVFL25");
    assert.equal(spotifyArtistId("spotify:track:7eLcDZDYHXZCebtQmVFL25"), undefined);
    assert.equal(spotifyArtistId(undefined), undefined);
  });

  it("reads Deezer's roles and real pictures, or the main artist alone", () => {
    assert.deepEqual(deezerPlatformArtists(deezerTrack), [
      { id: "3968561", name: "Martin Garrix", role: "main", imageUrl: "https://cdn/images/artist/abc/1000x1000.jpg" },
      { id: "429285281", name: "Aitana", role: "featured" },
    ]);
    const blank = "https://cdn/images/artist/d41d8cd98f00b204e9800998ecf8427e/1000x1000.jpg";
    assert.deepEqual(deezerPlatformArtists({ artist: { id: 1, name: "A", picture_xl: blank } }), [
      { id: "1", name: "A", role: "main" },
    ]);
  });
});

describe("artist links", () => {
  it("are read on every platform, whatever their form", () => {
    const cases: Array<[string, string, string]> = [
      ["https://www.deezer.com/us/artist/429285281", "deezer", "429285281"],
      ["https://open.spotify.com/intl-es/artist/7eLcDZDYHXZCebtQmVFL25?si=x", "spotify", "7eLcDZDYHXZCebtQmVFL25"],
      ["spotify:artist:7eLcDZDYHXZCebtQmVFL25", "spotify", "7eLcDZDYHXZCebtQmVFL25"],
      ["https://music.apple.com/es/artist/aitana/1302824608", "apple", "1302824608"],
      ["https://itunes.apple.com/us/artist/id1302824608", "apple", "1302824608"],
      ["https://music.163.com/#/artist?id=12335198", "netease", "12335198"],
      ["https://y.qq.com/n/ryqq/singer/003xagzL2ss3fL", "qq", "003xagzL2ss3fL"],
    ];
    for (const [url, platform, id] of cases) {
      assert.deepEqual(parseArtistUrl(url), { platform, id }, url);
    }
  });

  it("round-trip through buildArtistUrl", () => {
    for (const [platform, id] of [
      ["deezer", "11928391"],
      ["spotify", "7eLcDZDYHXZCebtQmVFL25"],
      ["apple", "1302824608"],
      ["netease", "12335198"],
      ["qq", "003xagzL2ss3fL"],
    ] as const) {
      assert.deepEqual(parseArtistUrl(buildArtistUrl(platform, id)), { platform, id });
    }
  });

  it("to anything else are refused", () => {
    for (const url of [
      "https://www.deezer.com/track/4429314011",
      "https://open.spotify.com/album/7eLcDZDYHXZCebtQmVFL25",
      "https://music.163.com/#/song?id=12335198",
      "https://example.com/artist/123",
      "https://notdeezer.com/artist/123",
      "not a link",
    ]) {
      assert.equal(parseArtistUrl(url), null, url);
    }
  });
});

describe("artist IDs on a match", () => {
  afterEach(() => mock.restoreAll());

  it("come with a Deezer ISRC match", async () => {
    mock.method(HttpClient, "get", async () => deezerTrack);
    const link = await new DeezerAdapter().search("q", song);
    assert.deepEqual(link?.platformArtists?.map((a) => a.id), ["3968561", "429285281"]);
  });

  it("come with a Spotify match", async () => {
    mock.method(HttpClient, "get", async () => ({
      data: {
        search: {
          tracks: {
            items: [
              {
                track: {
                  uri: "spotify:track:0qGaIVgJ1dzxyu03EEHv2a",
                  name: song.title,
                  duration: { totalMilliseconds: 180_000 },
                  artists: {
                    items: [
                      { uri: "spotify:artist:60d24wfXkVzDSfLS6hyCjZ", profile: { name: "Martin Garrix" } },
                      { uri: "spotify:artist:7eLcDZDYHXZCebtQmVFL25", profile: { name: "Aitana" } },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    }));
    const link = await new SpotifyAdapter({ getToken: async () => "t" }).search("q", song);
    assert.deepEqual(link?.platformArtists, [
      { id: "60d24wfXkVzDSfLS6hyCjZ", name: "Martin Garrix" },
      { id: "7eLcDZDYHXZCebtQmVFL25", name: "Aitana" },
    ]);
  });

  it("come with a NetEase match, without its placeholder ID", async () => {
    mock.method(HttpClient, "post", async () => ({
      code: 200,
      result: {
        songs: [
          {
            id: 3463933416,
            name: song.title,
            ar: [{ id: 780003, name: "Martin Garrix" }, { id: 0, name: "Aitana" }],
            dt: 180_000,
          },
        ],
      },
    }));
    const link = await new NeteaseAdapter().search("q", song);
    assert.deepEqual(link?.platformArtists, [{ id: "780003", name: "Martin Garrix" }]);
  });

  it("come with an Apple catalog song, whose names have to be asked for", async () => {
    let asked = "";
    mock.method(HttpClient, "get", async (url: string) => {
      asked = url;
      return {
        data: [
          {
            id: "6841695964",
            attributes: { name: song.title, artistName: "Martin Garrix & Aitana", isrc: song.isrc },
            relationships: {
              artists: {
                data: [
                  { id: "430932944", attributes: { name: "Martin Garrix" } },
                  { id: "1302824608", attributes: { name: "Aitana" } },
                ],
              },
            },
          },
        ],
      };
    });
    const found = await fetchAppleSongsByIsrc([song.isrc!], { getToken: async () => "t" });
    assert.match(asked, /&include=artists$/);
    assert.deepEqual(found.get(song.isrc!)?.[0]?.artists, [
      { id: "430932944", name: "Martin Garrix" },
      { id: "1302824608", name: "Aitana" },
    ]);
  });

  it("of the source move from its details to its link", async () => {
    mock.method(HttpClient, "get", async () => deezerTrack);
    const resolved = await new MusicResolver().resolve(
      "https://www.deezer.com/track/4429314011",
      ["deezer"],
    );
    assert.deepEqual(resolved.links.deezer?.platformArtists?.map((a) => a.id), ["3968561", "429285281"]);
    assert.equal("platformArtists" in resolved.metadata, false);
  });
});
