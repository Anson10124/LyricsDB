import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLrc } from "../src/parsers/lrc.js";
import { ttmlToPlainText } from "../src/parsers/ttml.js";
import { isCreditOrInfoLine } from "../src/utils/info-lines.js";
import { cleanUntimedLyrics } from "../src/utils/plain-lyrics.js";

// Made-up lyrics and credits throughout
const META = { title: "Paper Lantern (feat. Mira)", artist: "Juno Vale" };
const VERSE = ["Paper lantern in the rain", "Carry me back home again"];
const CHORUS = ["Hold the light, hold the light", "Burning softly through the night"];
const clean = (text: string) => cleanUntimedLyrics(text, META);

test("NetEase's JSON credit lines and credits are removed", () => {
  const text = [
    '{"t":0,"c":[{"tx":"作词: "},{"tx":"Someone"}]}',
    '{"c":[{"tx":"作曲: "},{"tx":"Someone Else"},{"tx":"/"},{"tx":"Third"}]}',
    "作词 : Someone",
    "编曲 : Another",
    ...VERSE,
    "",
    ...CHORUS,
  ].join("\n");
  assert.equal(clean(text), [...VERSE, "", ...CHORUS].join("\n"));
});

test("QQ Music's tags, header, short labels and notices are removed", () => {
  const text = [
    "[ti:Paper Lantern]",
    "[ar:Juno Vale]",
    "[al:Night Songs]",
    "[by:]",
    "[offset:0]",
    "Paper Lantern (feat. Mira) - Juno Vale",
    "词：Someone",
    "曲：Someone Else",
    "Artist：Juno Vale",
    "Songs Title：Paper Lantern",
    ...VERSE,
    ...CHORUS,
    "OP：Lantern Music",
    "SP：Lantern Music Asia",
    "未经著作权人许可，不得翻唱、翻录或使用",
  ].join("\n");
  assert.equal(clean(text), [...VERSE, ...CHORUS].join("\n"));
});

test("a lone bracketed part of the title opening the text is removed", () => {
  const text = ["(feat. Mira)", "(Verse 1: Juno)", ...VERSE].join("\n");
  // A section label is part of the lyrics and stays
  assert.equal(clean(text), ["(Verse 1: Juno)", ...VERSE].join("\n"));
});

test("credits amid the lyrics go, lines that merely hold a colon stay", () => {
  const text = [VERSE[0], "OP：Lantern Music", "She said: carry me home", VERSE[1]].join("\n");
  assert.equal(
    clean(text),
    [VERSE[0], "She said: carry me home", VERSE[1]].join("\n"),
  );
});

test("HTML entities are decoded", () => {
  const text = ["Don&apos;t let it go", "Rock &amp; roll &#39;til dawn", "&quot;Stay&quot;, &#x4E2D;"].join("\n");
  assert.equal(clean(text), ["Don't let it go", "Rock & roll 'til dawn", '"Stay", 中'].join("\n"));
});

test("stanzas are kept apart by a single blank line, none at the ends", () => {
  const text = ["", "", VERSE[0], VERSE[1], "", "", "", CHORUS[0], CHORUS[1], "", ""].join("\r\n");
  assert.equal(clean(text), [...VERSE, "", ...CHORUS].join("\n"));
});

test("a timestamped credit or two does not make the text timed", () => {
  const text = ["[00:00.00]作词 : Someone", "[00:01.00]作曲 : Someone Else", ...VERSE, ...CHORUS].join("\n");
  assert.equal(clean(text), [...VERSE, ...CHORUS].join("\n"));
});

test("timed lyrics are not plain text", () => {
  const text = [...VERSE, ...CHORUS]
    .map((line, i) => `[00:${String(10 + i * 5).padStart(2, "0")}.00]${line}`)
    .join("\n");
  assert.equal(clean(text), null);
});

test("placeholders, credits alone and scraps are not lyrics", () => {
  assert.equal(clean("纯音乐，请欣赏"), null);
  assert.equal(clean("[00:00.00]此歌曲为没有填词的纯音乐，请您欣赏"), null);
  assert.equal(clean(["作词 : Someone", "作曲 : Someone Else", "OP：Lantern Music"].join("\n")), null);
  assert.equal(clean(["作词 : Someone", ...VERSE].join("\n")), null);
  assert.equal(clean(""), null);
  assert.equal(cleanUntimedLyrics(null), null);
});

test("short Chinese credit labels count as credits, a lyric with a colon does not", () => {
  for (const line of ["词：Someone", "曲: Someone", "词曲：Someone", "OP：Label", "SP:Label", "Lyrics：Someone", "Lyrics by: Someone"]) {
    assert.equal(isCreditOrInfoLine(line, undefined, undefined, true), true, line);
  }
  for (const line of ["曲终人散：留下我", "Music: it plays all night", "OP", "词："]) {
    assert.equal(isCreditOrInfoLine(line, undefined, undefined, true), false, line);
  }
});

test("timed lyrics lose their short credit labels too", () => {
  const lrc = ["[00:00.00]词：Someone", "[00:01.00]曲：Someone Else", "[00:10.00]Alpha one", "[00:20.00]Bravo two"].join("\n");
  const sung = parseLrc(lrc).map((line) =>
    line.map((token) => (Array.isArray(token) ? token[3] : "")).join("").trim(),
  );
  assert.deepEqual(sung, ["Alpha one", "Bravo two"]);
});

test("untimed TTML becomes one line per paragraph, stanzas apart", () => {
  const ttml = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="None" xml:lang="en"><head><metadata/></head><body><div><p>${VERSE[0]}</p><p>${VERSE[1]}</p></div><div><p>Hold the <span>light</span>, hold the light</p><p> </p></div></body></tt>`;
  assert.equal(ttmlToPlainText(ttml), [...VERSE, "", CHORUS[0]].join("\n"));
  assert.equal(ttmlToPlainText("not xml"), "");
  assert.equal(ttmlToPlainText(""), "");
});
