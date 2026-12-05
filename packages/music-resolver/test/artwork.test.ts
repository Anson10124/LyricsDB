import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { artworkSizing, formatArtworkUrl } from "../src/utils/artwork.js";

// Link shapes as stored in tracks.artwork.url
const DEEZER =
  "https://cdn-images.dzcdn.net/images/cover/8065feb25b1369d0270655f4a690379e/1000x1000-000000-80-0-0.jpg";
const SPOTIFY =
  "https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e029a62e0d33cc1a6055e4472d7";
const NETEASE =
  "https://p3.music.126.net/78LGbx9BR3dtPZhbI_yoRA==/109951163071745949.jpg";
const QQ_MUSIC = "https://y.gtimg.cn/music/photo_new/T002R300x300M000002YZ5OC3sRYLf.jpg";
const YOUTUBE =
  "https://yt3.googleusercontent.com/CmXdlyI4L396uZKtfO6pPwWHQqvm=w1200-h1200-l90-rj";

describe("artworkSizing", () => {
  it("resizes Deezer covers to any size up to 1000", () => {
    const sizing = artworkSizing(DEEZER)!;
    assert.equal(sizing.source, "Deezer");
    assert.equal(sizing.fixedSizes, null);
    assert.equal(
      sizing.resize(250),
      "https://cdn-images.dzcdn.net/images/cover/8065feb25b1369d0270655f4a690379e/250x250-000000-80-0-0.jpg",
    );
    assert.equal(sizing.resize(3000), DEEZER);
    assert.equal(sizing.largest, DEEZER);
    assert.equal(sizing.largestSize, 1000);
  });

  it("picks Spotify's size codes, never smaller than asked, with the original as the largest", () => {
    const sizing = artworkSizing(SPOTIFY)!;
    const id = "9a62e0d33cc1a6055e4472d7";
    const base = "https://image-cdn-fa.spotifycdn.com/image/";
    assert.deepEqual(sizing.fixedSizes, [64, 300, 640]);
    assert.equal(sizing.resize(40), `${base}ab67616d00004851${id}`);
    assert.equal(sizing.resize(301), `${base}ab67616d0000b273${id}`);
    assert.equal(sizing.resize(5000), `${base}ab67616d0000b273${id}`);
    assert.equal(sizing.largest, `${base}ab67616d000082c1${id}`);
    assert.equal(sizing.largestSize, null);
    assert.ok(artworkSizing(`https://i.scdn.co/image/ab67616d0000b273${id}`));
  });

  it("asks NetEase for squares by ?param and keeps the stored original as the largest", () => {
    const sizing = artworkSizing(`${NETEASE}?param=200y200`)!;
    assert.equal(sizing.resize(500), `${NETEASE}?param=500y500`);
    assert.equal(sizing.largest, NETEASE);
  });

  it("picks QQ Music's fixed sizes", () => {
    const sizing = artworkSizing(QQ_MUSIC)!;
    assert.deepEqual(sizing.fixedSizes, [90, 150, 300, 500, 800]);
    assert.equal(
      sizing.resize(400),
      "https://y.gtimg.cn/music/photo_new/T002R500x500M000002YZ5OC3sRYLf.jpg",
    );
    assert.equal(sizing.largestSize, 800);
  });

  it("rewrites the size options of YouTube Music images", () => {
    const sizing = artworkSizing(YOUTUBE)!;
    assert.equal(
      sizing.resize(544),
      "https://yt3.googleusercontent.com/CmXdlyI4L396uZKtfO6pPwWHQqvm=w544-h544-l90-rj",
    );
    assert.equal(
      artworkSizing("https://lh3.googleusercontent.com/abc=s120")!.resize(300),
      "https://lh3.googleusercontent.com/abc=w300-h300",
    );
  });

  it("leaves links it doesn't recognise alone", () => {
    assert.equal(artworkSizing("https://example.com/cover.jpg"), null);
    assert.equal(artworkSizing("https://cdn-images.dzcdn.net/images/cover/abc.jpg"), null);
    assert.equal(artworkSizing("https://i.scdn.co/image/not-a-cover"), null);
    assert.equal(artworkSizing("not a url"), null);
    assert.equal(artworkSizing(undefined), null);
  });
});

describe("formatArtworkUrl", () => {
  it("fills Apple Music templates", () => {
    assert.equal(
      formatArtworkUrl(
        { url: "https://x", templateUrl: "https://a.mzstatic.com/{w}x{h}{c}.{f}" },
        300,
      ),
      "https://a.mzstatic.com/300x300bb.jpg",
    );
  });

  it("resizes other platforms' stored links", () => {
    assert.equal(
      formatArtworkUrl({ url: DEEZER }, 120),
      "https://cdn-images.dzcdn.net/images/cover/8065feb25b1369d0270655f4a690379e/120x120-000000-80-0-0.jpg",
    );
    assert.equal(
      formatArtworkUrl(SPOTIFY, 600),
      "https://image-cdn-fa.spotifycdn.com/image/ab67616d0000b2739a62e0d33cc1a6055e4472d7",
    );
  });

  it("returns unknown links as they are", () => {
    assert.equal(formatArtworkUrl({ url: " https://example.com/a.jpg " }), "https://example.com/a.jpg");
    assert.equal(formatArtworkUrl({ url: "" }), undefined);
    assert.equal(formatArtworkUrl(null), undefined);
  });
});
