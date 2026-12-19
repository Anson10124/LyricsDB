import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import { TTMLParser, toAmllLyrics } from "@applemusic-like-lyrics/ttml";
import { DOMParser } from "@xmldom/xmldom";
import type { CompactLyricWord, SyncedLyricsPayload } from "@repo/types";
import {
  type MusixmatchPerformerTagging,
  parseMusixmatchPerformerTagging,
} from "../src/fetchers/musixmatch.js";
import { projectLayer } from "../src/utils/layers.js";
import {
  appleDuetSides,
  applyMusixmatchSingers,
  matchLinesToSingerLines,
  musixmatchSingerLines,
  singerAgents,
  type SingerAgent,
} from "../src/utils/singers.js";
import { runEngine } from "./helpers/engine.js";

// ---------- helpers ----------

const A = "mxm:artist:1";
const B = "mxm:artist:2";
const C = "mxm:artist:3";

function tagging(
  pieces: Array<[text: string, ...ids: string[]]>,
  extra: Partial<MusixmatchPerformerTagging> = {},
): MusixmatchPerformerTagging {
  return {
    completed: true,
    hasUnknown: false,
    pieces: pieces.map(([text, ...ids]) => ({
      text,
      performers: ids.map((id) => (id.startsWith("mxm:") ? { type: "artist", id } : { type: id })),
    })),
    artists: { [A]: "Ana", [B]: "Ben", [C]: "Cleo" },
    performerLabels: { backing_vocalist: "Backing vocalist" },
    ...extra,
  };
}

// One line per text, two words each, 5 s apart; `bg` marks background lines
function lyrics(lines: Array<string | { bg: string }>): SyncedLyricsPayload {
  return lines.map((line, i) => {
    const text = typeof line === "string" ? line : line.bg;
    const type = typeof line === "string" ? 1 : 2;
    const start = 1000 + i * 5000;
    const words = text.split(" ");
    return words.map(
      (word, k) =>
        [type, start + k * 500, 500, k < words.length - 1 ? `${word} ` : word] as CompactLyricWord,
    );
  });
}

const typesOf = (payload: SyncedLyricsPayload) =>
  payload.map((line) => (line.find(Array.isArray) as CompactLyricWord)[0]);

// ---------- parsing ----------

describe("parseMusixmatchPerformerTagging", () => {
  it("reads matcher.track.get's performer_tagging", () => {
    const parsed = parseMusixmatchPerformerTagging(
      {
        completed: true,
        has_unknown: false,
        content: [
          {
            snippet: "First line\n",
            position: 0,
            performers: [{ fqid: A, type: "artist", credit_role_id: 405, category_id: 9 }],
          },
          { snippet: "Second line\n", position: 0, performers: [{ type: "fan_chant" }] },
        ],
        resources: { artists: [{ artist_fq_id: A, artist_name: "Ana", artist_rating: 1 }] },
      },
      { fan_chant: "Fanchant", unknown: "Unknown" },
    );
    assert.deepEqual(parsed, {
      completed: true,
      hasUnknown: false,
      pieces: [
        { text: "First line\n", performers: [{ type: "artist", id: A }] },
        { text: "Second line\n", performers: [{ type: "fan_chant" }] },
      ],
      artists: { [A]: "Ana" },
      performerLabels: { fan_chant: "Fanchant", unknown: "Unknown" },
    });
  });

  it("is undefined without content", () => {
    assert.equal(parseMusixmatchPerformerTagging(undefined), undefined);
    assert.equal(parseMusixmatchPerformerTagging({ content: [] }), undefined);
    assert.equal(parseMusixmatchPerformerTagging(""), undefined);
  });
});

describe("musixmatchSingerLines", () => {
  it("splits pieces into lines; a line belongs to the piece covering most of it", () => {
    const lines = musixmatchSingerLines(
      tagging([
        ["One two three\nFour five ", A],
        ["six seven eight\n\nNine ten\n", A, B],
      ]),
    );
    assert.deepEqual(lines, [
      { text: "One two three", performers: [A] },
      { text: "Four five six seven eight", performers: [A, B] },
      { text: "Nine ten", performers: [A, B] },
    ]);
  });

  it("refuses unfinished tagging or tagging with unknown pieces", () => {
    assert.equal(musixmatchSingerLines(tagging([["Line\n", A]], { completed: false })), null);
    assert.equal(musixmatchSingerLines(tagging([["Line\n", A]], { hasUnknown: true })), null);
  });
});

// ---------- Apple's side rule ----------

// Real agent sequences from Apple Music TTML (one agent per line, no lyrics):
// a duet with group lines, a girl group with an "other" voice, a nine-member group
const APPLE_SEQUENCES: Array<{
  name: string;
  agents: Record<string, "person" | "group" | "other">;
  lines: string;
}> = [
  {
    name: "duet with group lines",
    agents: { v1: "person", v2: "person", v1000: "group" },
    lines:
      "v1 v1 v1 v1 v2 v2 v2 v1000 v1000 v2 v2 v1 v2 v1 v1 v1000 v1000 v1 v1000 v1000",
  },
  {
    name: "group with other voice",
    agents: { v1: "person", v1000: "group", v2000: "other", v2: "person", v3: "person", v4: "person" },
    lines:
      "v1000 v2000 v1000 v1 v1 v2 v2 v3 v3 v4 v4 v1000 v1 v1 v1000 v1000 v2 v2 v3 v1000 v4 v4 v1000",
  },
  {
    name: "nine singers",
    agents: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`v${i + 1}`, "person" as const])),
    lines:
      "v1 v1 v2 v2 v3 v4 v4 v5 v5 v6 v6 v7 v7 v8 v8 v1 v1 v9 v2 v2 v6 v3 v2 v3 v6 v4 v5 v1 v7 v8 v1 v9 v2 v6",
  },
  {
    name: "starts with an other voice",
    agents: { v1: "person", v2: "person", v2000: "other" },
    lines: "v2000 v1 v1 v2 v2000 v2000 v1",
  },
];

function ttmlFor(agents: Record<string, string>, lines: string[]): string {
  const heads = Object.entries(agents)
    .map(([id, type]) => `<ttm:agent type="${type}" xml:id="${id}"/>`)
    .join("");
  const ps = lines
    .map((agent, i) => {
      const begin = `${i * 2 + 1}.000`;
      const end = `${i * 2 + 2}.000`;
      return `<p begin="${begin}" end="${end}" itunes:key="L${i + 1}" ttm:agent="${agent}"><span begin="${begin}" end="${end}">Line${i}</span></p>`;
    })
    .join("");
  return `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word"><head><metadata>${heads}</metadata></head><body><div>${ps}</div></body></tt>`;
}

describe("appleDuetSides", () => {
  for (const sequence of APPLE_SEQUENCES) {
    it(`gives the sides AMLL gives Apple's TTML: ${sequence.name}`, () => {
      const lines = sequence.lines.split(" ");
      const amll = toAmllLyrics(
        TTMLParser.parse(ttmlFor(sequence.agents, lines), {
          domParser: new DOMParser() as unknown as NonNullable<
            ConstructorParameters<typeof TTMLParser>[0]
          >["domParser"],
        }),
      ).lines.map((line) => line.isDuet);
      const agents: SingerAgent[] = lines.map((key) => ({ key, type: sequence.agents[key]! }));
      assert.deepEqual(appleDuetSides(agents), amll);
    });
  }
});

describe("singerAgents", () => {
  it("makes lines sung by several artists group lines", () => {
    const t = tagging([["Solo\n", A], ["Both\n", A, B], ["None\n"]]);
    assert.deepEqual(singerAgents(musixmatchSingerLines(t)!, t, ["Ana", "Ben"]), [
      { key: A, type: "person" },
      { key: "group", type: "group" },
      { key: "group", type: "group" },
    ]);
  });

  it("treats the main artist as the band when its members are tagged too", () => {
    const t = tagging([["All of us\n", A], ["Member one\n", B], ["Member two\n", C]], {
      artists: { [A]: "The Band", [B]: "Member", [C]: "Guest" },
    });
    const lines = musixmatchSingerLines(t)!;
    // The Band and Guest are credited, Member isn't: The Band is a band
    assert.deepEqual(
      singerAgents(lines, t, ["The Band", "Guest"]).map((a) => a.type),
      ["group", "person", "person"],
    );
    // Everyone tagged is credited: a duet, nobody is a band
    assert.deepEqual(
      singerAgents(lines, t, ["The Band", "Member", "Guest"]).map((a) => a.type),
      ["person", "person", "person"],
    );
  });

  it("makes performers that aren't artists other voices", () => {
    const t = tagging([["Hey\n", "backing_vocalist"]]);
    assert.deepEqual(singerAgents(musixmatchSingerLines(t)!, t, []), [
      { key: "misc:backing_vocalist", type: "other" },
    ]);
  });
});

// ---------- matching onto lyrics ----------

describe("matchLinesToSingerLines", () => {
  it("lets lines another source wrote as one share it", () => {
    assert.deepEqual(
      matchLinesToSingerLines(
        ["Open the window", "So lock the door", "And throw out the key", "Nothing else to say"],
        ["Open the window", "So, lock the door and throw out the key", "Nothing else to say"],
      ),
      [0, 1, 1, 2],
    );
  });

  it("leaves lines that aren't there unmatched", () => {
    assert.deepEqual(
      matchLinesToSingerLines(["Singer Name：", "Open the window wide"], ["Open the window wide"]),
      [null, 0],
    );
  });
});

const DUET = tagging([
  ["Morning light is here\nCoffee on the table\n", A],
  ["Evening shadows fall\nCandles on the shelf\n", B],
  ["Singing it together now\n", A, B],
]);

describe("applyMusixmatchSingers", () => {
  it("puts each singer on their side, Apple's way, background lines following", () => {
    const result = applyMusixmatchSingers(
      lyrics([
        "Morning light is here",
        "Coffee on the table",
        "Evening shadows fall",
        { bg: "(shadows fall)" },
        "Candles on the shelf",
        "Singing it together now",
      ]),
      DUET,
      ["Ana", "Ben"],
    );
    assert.ok(result?.lyrics);
    assert.deepEqual(typesOf(result.lyrics), [1, 1, 3, 4, 3, 1]);
    assert.equal(result.matchedShare, 1);
    assert.deepEqual(
      result.sourceLines.map((l) => l.text),
      ["Ana", "Ana", "Ben", "Ben", "Ana, Ben"],
    );
    assert.equal(result.sourceLines[2]!.originalText, "Evening shadows fall");
    assert.equal(result.sourceLines[2]!.startMs, 11_000);
  });

  it("keeps lyrics that have duet sides of their own, still naming the singers", () => {
    const own = lyrics(["Morning light is here", "Coffee on the table", "Evening shadows fall", "Candles on the shelf", "Singing it together now"]);
    own[1] = own[1]!.map((w) => (Array.isArray(w) ? ([3, w[1], w[2], w[3]] as CompactLyricWord) : w));
    const result = applyMusixmatchSingers(own, DUET, ["Ana", "Ben"]);
    assert.equal(result?.lyrics, null);
    assert.equal(result?.sourceLines.length, 5);
  });

  it("keeps the sides when asked, and when nobody would go on the second side", () => {
    const source = lyrics(["Morning light is here", "Coffee on the table", "Evening shadows fall", "Candles on the shelf", "Singing it together now"]);
    assert.equal(applyMusixmatchSingers(source, DUET, ["Ana", "Ben"], { keepSides: true })?.lyrics, null);
    const solo = tagging([["Morning light is here\nCoffee on the table\n", A], ["Evening shadows fall\n", A, B]]);
    const soloLyrics = lyrics(["Morning light is here", "Coffee on the table", "Evening shadows fall"]);
    const soloResult = applyMusixmatchSingers(soloLyrics, solo, ["Ana", "Ben"]);
    assert.ok(soloResult);
    assert.equal(soloResult.lyrics, null);
  });

  it("changes nothing when too few lines match", () => {
    const other = lyrics(["Completely different words", "Nothing alike at all", "Another song entirely"]);
    assert.equal(applyMusixmatchSingers(other, DUET, ["Ana", "Ben"]), null);
  });

  it("needs most lines to match on both sides, not only Musixmatch's", () => {
    // Every Musixmatch line is found, but half the lyrics are lines it doesn't have
    const longer = lyrics([
      "Morning light is here",
      "Unrelated verse number one",
      "Coffee on the table",
      "Different words entirely here",
      "Evening shadows fall",
      "Yet another unknown line",
      "Candles on the shelf",
      "Something nobody tagged",
      "Singing it together now",
      "Final mystery line here",
    ]);
    assert.equal(applyMusixmatchSingers(longer, DUET, ["Ana", "Ben"]), null);
  });
});

describe("singers layer", () => {
  it("projects names onto lyrics by text, following changed lyrics", () => {
    const original = lyrics(["Morning light is here", "Coffee on the table", "Evening shadows fall", "Candles on the shelf", "Singing it together now"]);
    const { sourceLines } = applyMusixmatchSingers(original, DUET, ["Ana", "Ben"])!;
    const edited = lyrics(["Intro words here", "Morning light is here", "Evening shadows fall"]);
    const projected = projectLayer(edited, { kind: "singers", sourceLines });
    assert.deepEqual(projected.lines, [null, "Ana", "Ben"]);
  });
});

// ---------- fetcher ----------

test("the Musixmatch fetcher asks for the singer tagging and returns it", async (t) => {
  const { fetchMusixmatchLyrics } = await import("../src/fetchers/musixmatch.js");
  const urls: string[] = [];
  const ok = (body: unknown) => ({ message: { header: { status_code: 200 }, body } });
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    urls.push(String(url));
    return Response.json(
      ok({
        macro_calls: {
          "matcher.track.get": ok({
            track: {
              track_id: 5,
              track_name: "Song",
              artist_name: "Ana feat. Ben",
              performer_tagging: {
                completed: true,
                has_unknown: false,
                content: [{ snippet: "Morning light is here\n", position: 0, performers: [{ fqid: A, type: "artist" }] }],
                resources: { artists: [{ artist_fq_id: A, artist_name: "Ana" }] },
              },
              performer_tagging_misc_tags: { fan_chant: "Fanchant" },
            },
          }),
          "track.lyrics.get": ok({ lyrics: { lyrics_body: "Morning light is here\nCoffee on the table\nEvening shadows fall\nCandles on the shelf" } }),
        },
      }),
    );
  });
  const response = await fetchMusixmatchLyrics(
    { spotifyId: "abc" },
    { getToken: async () => "token" },
  );
  assert.equal(new URL(urls[0]!).searchParams.get("part"), "track_performer_tagging");
  assert.deepEqual(response?.performers?.pieces, [
    { text: "Morning light is here\n", performers: [{ type: "artist", id: A }] },
  ]);
  assert.deepEqual(response?.performers?.artists, { [A]: "Ana" });
});

// ---------- engine ----------

const ENGINE_LINES = ["Alpha one", "Bravo two", "Charlie three", "Delta four"];
const ENGINE_TAGGING = tagging([
  ["Alpha one\nBravo two\n", A],
  ["Charlie three\nDelta four\n", B],
]);

test("the engine adds Musixmatch's singers to another provider's lyrics, after the pick", async (t) => {
  const { qrc } = await import("./helpers/engine.js");
  const { result } = await runEngine(t, {
    context: { artist: undefined, artists: ["Ana", "Ben"] },
    answers: {
      qqmusic: [{ qrc: qrc(ENGINE_LINES) }],
      musixmatch: [{ plainLyrics: ENGINE_LINES.join("\n"), performers: ENGINE_TAGGING }],
    },
  });
  assert.equal(result?.provider, "qqmusic");
  assert.deepEqual(typesOf(result!.lyrics as SyncedLyricsPayload), [1, 1, 3, 3]);
  const layer = result!.layers?.find((l) => l.kind === "singers");
  assert.equal(layer?.source, "musixmatch");
  assert.deepEqual(layer?.sourceLines.map((l) => l.text), ["Ana", "Ana", "Ben", "Ben"]);
});

test("the engine leaves Apple Music's sides alone but still names the singers", async (t) => {
  const { ttml } = await import("./helpers/engine.js");
  const { result } = await runEngine(t, {
    context: { artist: undefined, artists: ["Ana", "Ben"] },
    answers: {
      applemusiclyrics: [ttml(ENGINE_LINES)],
      musixmatch: [{ plainLyrics: ENGINE_LINES.join("\n"), performers: ENGINE_TAGGING }],
    },
  });
  assert.equal(result?.provider, "apple-music");
  assert.deepEqual(typesOf(result!.lyrics as SyncedLyricsPayload), [1, 1, 1, 1]);
  assert.ok(result!.layers?.some((l) => l.kind === "singers"));
});
