import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { AppleMusicParser } from "../src/parsers/apple-music.js";
import { SpotifyParser } from "../src/parsers/spotify.js";
import { HttpClient } from "../src/utils/http.js";

// An ID request is always built as a song URL; these IDs belong to albums
describe("album IDs given as song IDs", () => {
  afterEach(() => mock.restoreAll());

  it("reports an Apple album ID as an album", async () => {
    mock.method(HttpClient, "get", async () => ({
      resultCount: 1,
      results: [
        {
          wrapperType: "collection",
          collectionType: "Album",
          collectionName: "rosie",
          artistName: "ROSÉ",
          collectionId: 1771105914,
        },
      ],
    }));
    const meta = await new AppleMusicParser().fetchMetadata(
      "1771105914",
      "https://music.apple.com/song/1771105914",
    );
    assert.equal(meta.type, "album");
    assert.equal(meta.title, "rosie");
  });

  it("still reports an Apple song ID as a song", async () => {
    mock.method(HttpClient, "get", async () => ({
      resultCount: 1,
      results: [
        {
          wrapperType: "track",
          kind: "song",
          trackName: "APT.",
          collectionName: "rosie",
          artistName: "ROSÉ",
          trackId: 1771105916,
          trackTimeMillis: 169917,
        },
      ],
    }));
    const meta = await new AppleMusicParser().fetchMetadata(
      "1771105916",
      "https://music.apple.com/song/1771105916",
    );
    assert.equal(meta.type, "song");
    assert.equal(meta.album, "rosie");
  });

  it("rejects a Spotify track page with no title", async () => {
    // Embed and oEmbed find nothing; the track page is an empty shell
    mock.method(HttpClient, "get", async (url: string) => {
      if (url.includes("/oembed")) return {};
      return "<html><head></head><body></body></html>";
    });
    await assert.rejects(
      new SpotifyParser().fetchMetadata(
        "7kFyd5oyJdVX2pIi6P4iHE",
        "https://open.spotify.com/track/7kFyd5oyJdVX2pIi6P4iHE",
      ),
      /no song with ID 7kFyd5oyJdVX2pIi6P4iHE/,
    );
  });
});
