import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NeteaseParser } from "../src/parsers/netease.js";
import { derivePlatformAndIdFromUrl } from "../src/utils/platforms.js";

const ID = "1901371647";
const parser = new NeteaseParser();

describe("NetEase links", () => {
  it("reads the song from every kind of song link", () => {
    for (const url of [
      `https://music.163.com/song?id=${ID}`,
      `https://music.163.com/#/song?id=${ID}`,
      `https://music.163.com/song/${ID}/?userid=99`,
      `https://music.163.com/song?id=${ID}&userid=99`,
      `https://music.163.com/song?userid=99&id=${ID}`,
      // Shared from the phone app
      `https://y.music.163.com/m/song?id=${ID}&uct2=abc&dlt=0846`,
      `https://music.163.com/m/song?id=${ID}`,
      `https://music.163.com/#/m/song?id=${ID}`,
    ]) {
      assert.deepEqual(parser.parse(url), { id: ID, type: "song" }, url);
    }
  });

  it("still tells other pages from songs", () => {
    assert.deepEqual(parser.parse("https://y.music.163.com/m/playlist?id=7&creatorId=1"), {
      id: "7",
      type: "playlist",
    });
    assert.equal(parser.parse("https://music.163.com/#/album?id=7").type, "album");
  });

  it("looks a link's song up by its own ID, not the sharer's", () => {
    assert.deepEqual(
      derivePlatformAndIdFromUrl(`https://music.163.com/song?userid=99&id=${ID}`),
      { platform: "netease", id: ID },
    );
  });
});
