// Every row in every column has this height, so a translation dragged one slot
// lines up with the next lyric line. It is a CSS variable on the editor
// (`--ed-row-h` in globals.css): taller on phones, which stack the time over the
// lyric.
const ROW_HEIGHT = "var(--ed-row-h)";
export const rowHeight = { height: ROW_HEIGHT };
// Alternating row shading behind all columns, so rows read across
export const rowStripes = {
  backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${ROW_HEIGHT}, rgb(255 255 255 / 0.03) ${ROW_HEIGHT} calc(${ROW_HEIGHT} * 2))`,
};

// Column widths, shared by the rows and the header above them so the labels sit
// over what they name. Phones show the time over the lyric and fold the
// toggles and delete into a menu.
export const columns = {
  // The time box from `sm` (it is above the lyric on phones)
  time: "sm:w-[6.5rem]",
  toggle: "w-9",
  remove: "w-9",
  menu: "w-9",
  // The handle in front of a translation or romaji, so its label lines up with
  // the text rather than the handle
  annotationInset: "pl-8",
} as const;
