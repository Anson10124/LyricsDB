import assert from "node:assert/strict";
import { test } from "node:test";
import {
  embedMsg,
  hostMsg,
  isDrift,
  parseEmbedMessage,
  parseHostMessage,
  positionAt,
} from "../src/index.js";

test("host messages built with hostMsg parse back", () => {
  const messages = [
    hostMsg({ type: "track", platform: "apple", id: "1440818839" }),
    hostMsg({ type: "time", positionMs: 12_345, playing: true }),
    hostMsg({ type: "clear" }),
    hostMsg({
      type: "config",
      offsetMs: -300,
      background: "cover",
      translation: true,
      romanization: false,
    }),
    hostMsg({ type: "config", translationLang: "zh-Hant,zh-Hans", pronunciationLang: "Latn" }),
  ];
  for (const message of messages) {
    assert.deepEqual(parseHostMessage(message), message);
  }
});

test("embed messages built with embedMsg parse back", () => {
  const messages = [
    embedMsg({ type: "ready" }),
    embedMsg({
      type: "status",
      state: "rate-limited",
      platform: "spotify",
      id: "4cOdK2wGLETKBW3PvgPWqT",
      retryAfterSec: 30,
    }),
    embedMsg({ type: "seek", positionMs: 61_000 }),
  ];
  for (const message of messages) {
    assert.deepEqual(parseEmbedMessage(message), message);
  }
});

test("untagged, foreign and malformed messages are refused", () => {
  assert.equal(parseHostMessage({ type: "time", positionMs: 1, playing: true }), null);
  assert.equal(parseHostMessage("hello"), null);
  assert.equal(parseHostMessage(null), null);
  assert.equal(
    parseHostMessage({ source: "lyricsdb", v: 2, type: "clear" }),
    null,
    "a future protocol version is not guessed at",
  );
  assert.equal(
    parseHostMessage({ source: "lyricsdb", v: 1, type: "time", positionMs: -5, playing: true }),
    null,
  );
  assert.equal(
    parseHostMessage({ source: "lyricsdb", v: 1, type: "track", platform: "tidal", id: "1" }),
    null,
  );
  assert.equal(
    parseHostMessage({ source: "lyricsdb", v: 1, type: "track", platform: "apple", id: "" }),
    null,
  );
  // An embed message is not a host message
  assert.equal(parseHostMessage(embedMsg({ type: "ready" })), null);
});

test("positionAt runs on only while playing", () => {
  assert.equal(positionAt({ positionMs: 1000, atMs: 500, playing: true }, 800), 1300);
  assert.equal(positionAt({ positionMs: 1000, atMs: 500, playing: false }, 800), 1000);
  // A sample stamped in the future never moves backwards
  assert.equal(positionAt({ positionMs: 1000, atMs: 900, playing: true }, 800), 1000);
});

test("isDrift: small corrections are drift, seeks and play changes are not", () => {
  assert.equal(isDrift({ positionMs: 10_000, playing: true }, { positionMs: 10_120, playing: true }), true);
  assert.equal(isDrift({ positionMs: 10_000, playing: true }, { positionMs: 9_800, playing: true }), true);
  assert.equal(isDrift({ positionMs: 10_000, playing: true }, { positionMs: 10_400, playing: true }), false);
  assert.equal(isDrift({ positionMs: 10_000, playing: true }, { positionMs: 10_000, playing: false }), false);
  assert.equal(isDrift({ positionMs: 10_000, playing: true }, { positionMs: 10_400, playing: true }, 500), true);
});

test("config language lists longer than 100 characters are refused", () => {
  const message = hostMsg({ type: "config", translationLang: "en,".repeat(40) });
  assert.equal(parseHostMessage(message), null);
});

test("messages with a position or an ID beyond what a song can have are refused", () => {
  // Any page can frame the embed and send it messages
  const day = 24 * 60 * 60 * 1000;
  const time = (positionMs: number) => hostMsg({ type: "time", positionMs, playing: true });
  assert.deepEqual(parseHostMessage(time(day)), time(day));
  for (const positionMs of [day + 1, Infinity, NaN]) {
    assert.equal(parseHostMessage(time(positionMs)), null, String(positionMs));
  }
  assert.equal(parseEmbedMessage(embedMsg({ type: "seek", positionMs: day + 1 })), null);

  const track = (id: string) => hostMsg({ type: "track", platform: "spotify", id });
  assert.deepEqual(parseHostMessage(track("a".repeat(64))), track("a".repeat(64)));
  assert.equal(parseHostMessage(track("a".repeat(65))), null);
});
