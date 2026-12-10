// A made-up song shaped like real QQ Music and NetEase answers that broke the
// engine: QQ's QRC opens with a "Title (Explicit) - Artist" header and a credit
// line, then repetitive ad-lib lines; NetEase's translation is timed a little
// earlier than QQ's lines and comes with NetEase's own original-language lines.
// The words are invented; the shapes and timings follow the real files.

export const TITLE = "Paper Chase";
export const ARTIST = "Lead Rapper";

// [start ms, text] of every sung line, as QQ times them
export const SUNG: Array<[number, string]> = [
  [13923, "Yah yah yah yah yah yah"],
  [16713, "Yah yah yah yah yah yah"],
  [19599, "Woah hey"],
  [22526, "Counting paper every day"],
  [24760, "Moving forward on my way"],
  [27000, "Stacking up the sh*t I made"],
  [29500, "Never looking back again"],
  [32000, "Counting paper every day"],
  [34500, "Moving forward on my way"],
  [37000, "Stacking up the sh*t I made"],
  [39500, "Never looking back again"],
];

// The translation each sung line should end up with, by index into SUNG
export const EXPECTED_TRANSLATIONS = [
  "耶 耶 耶 耶 耶 耶",
  "耶耶 耶耶 耶 耶",
  "喔 嘿",
  "每天数着钞票",
  "继续走我的路",
  "堆起我赚的一切",
  "再也不回头",
  "每天数着钞票",
  "继续走我的路",
  "堆起我赚的一切",
  "再也不回头",
];

// A QRC line: each word gets an equal share of 1.8 s, with its trailing space
function qrcLine(start: number, text: string): string {
  const words = text.split(" ");
  const each = Math.round(1800 / words.length);
  const timed = words
    .map((word, i) => {
      const spaced = i < words.length - 1 ? `${word} ` : word;
      return `${spaced}(${start + i * each},${each})`;
    })
    .join("");
  return `[${start},${each * words.length}]${timed}`;
}

export const QQ_QRC = [
  `[ti:${TITLE} (Explicit)]`,
  `[ar:${ARTIST}]`,
  "[al:Some Album]",
  "[by:]",
  "[offset:0]",
  // Tokenized the way QQ does it: brackets, dash and spaces are words of their own
  "[0,6960]Paper(0,580) (580,580)Chase(1160,580) (1740,580)((2320,580)Explicit(2900,580))(3480,580) (4060,580)-(4640,580) (5220,580)Lead(5800,300) (6100,100)Rapper(6200,700)",
  "[6960,6960]Written(6960,632) (7592,632)by(8224,632)：(8856,632)Some(9488,632) (10120,632)Writer(10752,632)",
  ...SUNG.map(([start, text]) => qrcLine(start, text)),
].join("\n");

const lrcTime = (ms: number) =>
  `${String(Math.floor(ms / 60_000)).padStart(2, "0")}:${String(
    Math.floor((ms % 60_000) / 1000),
  ).padStart(2, "0")}.${String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}`;

// NetEase splits and spells the ad-libs its own way and times every line earlier
const NETEASE_LINES: Array<[number, string]> = [
  [12280, "Yeah, yah-yah, yah-yah, yah, yah"],
  [16160, "Yah-yah, yah-yah, yah, yah"],
  [19080, "Woah, hey"],
  [22290, "Counting paper every day"],
  [24500, "Moving forward on my way"],
  [26800, "Stacking up the shit I made"],
  [29300, "Never looking back again"],
  [31800, "Counting paper every day"],
  [34300, "Moving forward on my way"],
  [36800, "Stacking up the shit I made"],
  [39300, "Never looking back again"],
];

export const NETEASE_LRC = NETEASE_LINES.map(
  ([ms, text]) => `[${lrcTime(ms)}]${text}`,
).join("\n");

export const NETEASE_TLYRIC = [
  "[by:someone]",
  ...NETEASE_LINES.map(
    ([ms], i) => `[${lrcTime(ms)}]${EXPECTED_TRANSLATIONS[i]}`,
  ),
].join("\n");

// QQ's own translation: timed exactly like its QRC, opening with an AI notice and
// "//" placeholders for the header and credit lines
export const QQ_TLYRIC = [
  `[ti:${TITLE}(Clean)]`,
  `[ar:${ARTIST}]`,
  "[offset:0]",
  "[00:00.00]以下歌词翻译由文曲大模型提供",
  "[00:06.96]//",
  ...SUNG.map(([ms], i) => `[${lrcTime(ms)}]${EXPECTED_TRANSLATIONS[i]}`),
].join("\n");
