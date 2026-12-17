import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeQrcBuffer, decodeQrcHex, extractLyricContent } from "../src/utils/qrc-decoder.js";

// QQ Music style QRC: zlib-compressed XML, then the 3-round DES sequence, as hex.
// Generated from the XML below with the inverse of the decoder's DES rounds.
const ENCRYPTED_HEX =
  "0C8D67DD3E549974B64ED2680459F13881AA15D10DB4CC8324B86311D0D741BD6AF5D8724F2B7571B2B2BF976BE395E454A23CCB367E464B21D3E3D96109C4A83E6466F98A1F73E1B6B981815534BDDCD59C6B2CD859EEC127F074C32D72EF1C626F338E0FC30D4EA468488C09C1A3BCC93C88BA3AE9C6605C2CFBD614F0EF10F006068D34E7D489DB4FA3BC59B0A87D";

const XML =
  '<?xml version="1.0" encoding="utf-8"?><QrcInfos><LyricInfo LyricCount="1"><Lyric_1 LyricType="1" LyricContent="[ti:Test]\n[0,1000]Hello(0,500) world(500,500)\n"/></LyricInfo></QrcInfos>';

test("decodes encrypted QRC hex back to the original XML", () => {
  assert.equal(decodeQrcHex(ENCRYPTED_HEX), XML);
});

test("the decoded XML yields its lyric content", () => {
  assert.equal(
    extractLyricContent(decodeQrcHex(ENCRYPTED_HEX)),
    "[ti:Test]\n[0,1000]Hello(0,500) world(500,500)\n",
  );
});

test("empty or undecodable input gives an empty string", () => {
  assert.equal(decodeQrcBuffer(new Uint8Array()), "");
  assert.equal(decodeQrcBuffer(new Uint8Array(16)), "");
});

test("an unescaped quote mark inside the lyrics doesn't cut them short", () => {
  const xml =
    '<?xml version="1.0" encoding="utf-8"?><QrcInfos><LyricInfo LyricCount="1"><Lyric_1 LyricType="1" LyricContent="[0,1000]Me dices: "(0,500)Gracias(500,500)"\n[1000,1000]Y es que(1000,1000)\n"/></LyricInfo></QrcInfos>';
  assert.equal(
    extractLyricContent(xml),
    '[0,1000]Me dices: "(0,500)Gracias(500,500)"\n[1000,1000]Y es que(1000,1000)\n',
  );
});

test("reads lyrics from a file with no spaces between attributes", () => {
  const xml =
    '<?xml version="1.0" encoding="utf-8"?><QrcInfos><LyricInfo LyricCount="1">\n<Lyric_1LyricType="1"LyricContent="[0,1000]Hi(0,1000)\n"/>\n</LyricInfo></QrcInfos>';
  assert.equal(extractLyricContent(xml), "[0,1000]Hi(0,1000)\n");
});
