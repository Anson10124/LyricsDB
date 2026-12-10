import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SyncedLyricsPayload } from "@repo/types";
import { parseQrc } from "../src/parsers/qrc.js";
import { stripInfoLines } from "../src/utils/info-lines.js";
import { ARTIST, QQ_QRC, SUNG, TITLE } from "./fixtures/header-and-adlibs.js";

// One single-word line per text, a second apart
function lines(...texts: string[]): SyncedLyricsPayload {
  return texts.map((text, i) => [[1, i * 1000, 900, `${text} `]]);
}

function texts(payload: SyncedLyricsPayload): string[] {
  return payload.map((line) =>
    line
      .filter((w) => Array.isArray(w))
      .map((w) => (w as [number, number, number, string])[3])
      .join("")
      .trim(),
  );
}

const metadata = { title: TITLE, artist: ARTIST };

describe("QQ Music header lines", () => {
  it("drops a 'Title (Explicit) - Artist' header without leaving 'Explicit' behind", () => {
    const parsed = texts(parseQrc(QQ_QRC, metadata));
    assert.equal(parsed[0], SUNG[0]![1]);
    assert.ok(!parsed.some((t) => /explicit|written|rapper/i.test(t)), parsed.join(" | "));
    assert.equal(parsed.length, SUNG.length);
  });

  it("matches the title without its version tags and any one of the listed artists", () => {
    const out = stripInfoLines(
      lines(
        "Paper Chase (Deluxe Version) - Lead Rapper/Guest Singer (领唱)",
        "Counting paper every day",
      ),
      { title: "Paper Chase (feat. Guest Singer)", artist: ARTIST },
    );
    assert.deepEqual(texts(out), ["Counting paper every day"]);
  });

  it("uses the QRC's own [ti:] and [ar:] tags when the track's title is spelled differently", () => {
    const qrc = [
      "[ti:紙の追跡]",
      "[ar:Lead Rapper]",
      "[0,2000]紙の追跡(0,1000) (1000,100)-(1100,100) (1200,100)Lead Rapper(1300,700)",
      "[3000,1500]Counting (3000,500)paper (3500,500)every (4000,250)day(4250,250)",
      "[5000,1500]Moving (5000,500)forward (5500,500)on (6000,250)my (6250,125)way(6375,125)",
    ].join("\n");
    const parsed = texts(parseQrc(qrc, { title: "Kami no Tsuiseki", artist: ARTIST }));
    assert.deepEqual(parsed, ["Counting paper every day", "Moving forward on my way"]);
  });

  it("drops a leftover 'Explicit' or 'Explicit Version' line at the start", () => {
    for (const tag of [
      "Explicit",
      "Explicit Version",
      "(Clean Version)",
      // What an earlier cleanup left of "Paper Chase (Explicit) - Lead Rapper/Guest Singer"
      "Explicit - Lead Rapper/Guest Singer",
    ]) {
      const out = stripInfoLines(lines(tag, "Counting paper every day"), metadata);
      assert.deepEqual(texts(out), ["Counting paper every day"], tag);
    }
  });

  it("drops background lines an older engine split off the header's brackets", () => {
    // What older engines stored for "Paper Chase (feat. Guest Singer) - Lead Rapper (领唱)"
    const stored = lines(
      "Paper Chase - Lead Rapper",
      "feat. Guest Singer",
      "领唱",
      "Explicit",
      "Counting paper every day",
    );
    stored[1]![0]![0] = 2;
    stored[2]![0]![0] = 2;
    const out = stripInfoLines(stored, {
      title: "Paper Chase (feat. Guest Singer)",
      artist: ARTIST,
      fileArtist: "Lead Rapper (领唱)",
    });
    assert.deepEqual(texts(out), ["Counting paper every day"]);
  });

  it("drops credit lines with a space before the colon", () => {
    const out = stripInfoLines(
      lines("Written by ：Some Writer /Other Writer", "Counting paper every day", "Lyrics by : Someone"),
      metadata,
    );
    assert.deepEqual(texts(out), ["Counting paper every day"]);
  });
});

describe("real lyrics that look like metadata", () => {
  // Each one as the first and as the last line, where headers and credits are looked for
  it("keeps lines that only resemble credits, tags or headers", () => {
    const kept = [
      "Written by your mind",
      "With you",
      "Clean",
      "Paper chase is all I know",
      "Paper Chase - that's the game",
      "Lead Rapper on the mic",
      "Lead Rapper - Paper Chase forever",
    ];
    for (const text of kept) {
      const first = lines(text, "Counting paper every day");
      assert.deepEqual(texts(stripInfoLines(first, metadata)), texts(first), text);
      const last = lines("Counting paper every day", text);
      assert.deepEqual(texts(stripInfoLines(last, metadata)), texts(last), text);
    }
  });

  it("keeps a sung line that repeats a bracketed part of the title", () => {
    const md = { title: "Paper Chase (Never Looking Back)", artist: ARTIST };
    // As a lead line, and as a background line that isn't part of the title
    const lead = lines("Never looking back", "Counting paper every day");
    assert.deepEqual(texts(stripInfoLines(lead, md)), texts(lead));
    const background = lines("Yeah", "Counting paper every day");
    background[0]![0]![0] = 2;
    assert.deepEqual(texts(stripInfoLines(background, md)), texts(background));
  });

  it("keeps the title sung as the last line, but drops it as an opening header", () => {
    const last = lines("Counting paper every day", "Paper Chase");
    assert.deepEqual(texts(stripInfoLines(last, metadata)), texts(last));
    const first = lines("Paper Chase", "Counting paper every day");
    assert.deepEqual(texts(stripInfoLines(first, metadata)), ["Counting paper every day"]);
  });

  it("keeps the title sung in the middle of the song", () => {
    const out = stripInfoLines(
      lines("Counting paper every day", "Paper Chase", "Never looking back again"),
      metadata,
    );
    assert.equal(out.length, 3);
  });
});
