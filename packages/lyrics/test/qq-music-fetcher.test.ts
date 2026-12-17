import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  fetchQQMusicLyrics,
  fetchQQMusicLyricsBatch,
} from "../src/fetchers/qq-music.js";

// Encrypted QRC whose lyrics are "[0,1000]Hello(0,500) world(500,500)"
const QRC_HEX =
  "0C8D67DD3E549974B64ED2680459F13881AA15D10DB4CC8324B86311D0D741BD6AF5D8724F2B7571B2B2BF976BE395E454A23CCB367E464B21D3E3D96109C4A83E6466F98A1F73E1B6B981815534BDDCD59C6B2CD859EEC127F074C32D72EF1C626F338E0FC30D4EA468488C09C1A3BCC93C88BA3AE9C6605C2CFBD614F0EF10F006068D34E7D489DB4FA3BC59B0A87D";
const b64 = (text: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(text)));

type Entry = { code: number; data?: Record<string, unknown> };

// Answers each POST from `answer` per song ID and records the IDs per call
function mockQQ(
  t: TestContext,
  answer: (id: string) => Entry,
  top: (call: number) => number | Error = () => 0,
) {
  const calls: string[][] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<
        string,
        { param?: { songMID?: string; songID?: number } }
      >;
      const ids = Object.keys(body)
        .filter((key) => key.startsWith("req_"))
        .map((key) =>
          String(body[key]!.param!.songMID ?? body[key]!.param!.songID),
        );
      calls.push(ids);
      const code = top(calls.length - 1);
      if (code instanceof Error) throw code;
      const json: Record<string, unknown> = { code };
      ids.forEach((id, index) => (json[`req_${index}`] = answer(id)));
      return new Response(JSON.stringify(json));
    },
  );
  return calls;
}

test("reads word-synced lyrics, translation and romanization", async (t) => {
  mockQQ(t, () => ({
    code: 0,
    data: {
      lyric: QRC_HEX,
      trans: b64("[00:00.00]Hola"),
      roma: QRC_HEX,
      qrc_t: 1,
    },
  }));
  assert.deepEqual(await fetchQQMusicLyrics("001abc"), {
    qrc: "[ti:Test]\n[0,1000]Hello(0,500) world(500,500)\n",
    romaQrc: "[ti:Test]\n[0,1000]Hello(0,500) world(500,500)\n",
    tlyric: "[00:00.00]Hola",
  });
});

test("asks 30 songs per call and sends numeric IDs as songID", async (t) => {
  const calls = mockQQ(t, () => ({ code: 24001 }));
  const ids = [...Array.from({ length: 64 }, (_, i) => `mid${i}`), "12345"];
  const results = await fetchQQMusicLyricsBatch(ids);
  assert.deepEqual(
    calls.map((c) => c.length),
    [30, 30, 5],
  );
  assert.equal(calls[2]!.at(-1), "12345");
  assert.equal(results.size, 65);
});

test("QQ having no lyrics is null; a failed call is left out", async (t) => {
  mockQQ(
    t,
    (id) =>
      id === "none"
        ? { code: 24001 }
        : id === "odd"
          ? { code: 2000 }
          : { code: 0, data: { lyric: QRC_HEX, qrc_t: 1 } },
    (call) => (call === 1 ? new Error("network down") : 0),
  );
  const ids = [
    "none",
    "odd",
    ...Array.from({ length: 28 }, (_, i) => `ok${i}`),
    "lost",
  ];
  const results = await fetchQQMusicLyricsBatch(ids);
  assert.equal(results.get("none"), null);
  assert.equal(
    results.has("odd"),
    false,
    "an unknown per-song code may be QQ refusing",
  );
  assert.ok(results.get("ok0")?.qrc);
  assert.equal(results.has("lost"), false, "its call failed");
});

test("QQ saying it has lyrics but sending none counts as a failed call", async (t) => {
  mockQQ(t, () => ({
    code: 0,
    data: { lyric: "", qrc_t: 1700000000, lrc_t: 0 },
  }));
  assert.equal(
    (await fetchQQMusicLyricsBatch(["hollow"])).has("hollow"),
    false,
  );
});

test("untimed text isn't taken for synced lyrics, even with brackets", async (t) => {
  mockQQ(t, (id) => ({
    code: 0,
    data: {
      lyric: b64(
        id === "lrc" ? "[00:01.00]Baby (oh-oh)" : "Baby (oh-oh)\nNo te vayas",
      ),
      lrc_t: 1,
    },
  }));
  const results = await fetchQQMusicLyricsBatch(["lrc", "plain"]);
  assert.deepEqual(results.get("lrc"), { lrc: "[00:01.00]Baby (oh-oh)" });
  assert.equal(results.get("plain"), null);
});
