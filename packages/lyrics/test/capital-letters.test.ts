import assert from "node:assert/strict";
import { it } from "node:test";
import { parseLrc } from "../src/parsers/lrc.js";

// The lines as they are stored after parsing a source's LRC
function stored(...lines: string[]): string[] {
  const lrc = lines.map((line, i) => `[00:${10 + i * 4}.00]${line}`).join("\n");
  return parseLrc(lrc).map((line) =>
    line.map((w) => (Array.isArray(w) ? w[3] : "")).join("").trim(),
  );
}

it("turns lyrics in capitals into sentences in any language", () => {
  assert.deepEqual(stored("CANCIÓN DE AMOR", "NIÑA MÍA", "ÉL ESTÁ AQUÍ"), [
    "Canción de amor",
    "Niña mía",
    "Él está aquí",
  ]);
  assert.deepEqual(stored("SCHÖNE GRÜSSE", "ÜBER ALLES", "FÜR DICH"), [
    "Schöne grüsse",
    "Über alles",
    "Für dich",
  ]);
  assert.deepEqual(stored("ПРИВЕТ МИР", "Я ТЕБЯ ЛЮБЛЮ", "ДАВАЙ"), [
    "Привет мир",
    "Я тебя люблю",
    "Давай",
  ]);
});

it("leaves an i that isn't the English I small", () => {
  assert.deepEqual(stored("người ơi người ở đừng về", "em ơi anh nhớ", "một mình tôi thôi"), [
    "Người ơi người ở đừng về",
    "Em ơi anh nhớ",
    "Một mình tôi thôi",
  ]);
  assert.deepEqual(stored("ty i ja", "noc i dzień", "śpiewam i tańczę"), [
    "Ty i ja",
    "Noc i dzień",
    "Śpiewam i tańczę",
  ]);
  assert.deepEqual(stored("i ragazzi", "sotto i portici", "tutti i giorni"), [
    "I ragazzi",
    "Sotto i portici",
    "Tutti i giorni",
  ]);
});

it("keeps the English I in songs with English lines in another script", () => {
  assert.deepEqual(stored("너를 사랑해 BABY", "보고 싶어 정말로", "AND I KNOW", "I'M HERE"), [
    "너를 사랑해 Baby",
    "보고 싶어 정말로",
    "And I know",
    "I'm here",
  ]);
  assert.deepEqual(stored("너를 사랑해 정말로", "보고 싶어 너를", "i'm here, i know"), [
    "너를 사랑해 정말로",
    "보고 싶어 너를",
    "I'm here, I know",
  ]);
});

it("leaves scripts that don't start sentences with a capital alone", () => {
  assert.deepEqual(stored("მე შენ მიყვარხარ", "ჩემო ლამაზო"), ["მე შენ მიყვარხარ", "ჩემო ლამაზო"]);
});

it("still writes the English I with a capital", () => {
  assert.deepEqual(stored("you and i", "when i'm here, i know", "the night i’ll go"), [
    "You and I",
    "When I'm here, I know",
    "The night I’ll go",
  ]);
});
