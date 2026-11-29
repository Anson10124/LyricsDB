// Every row in every column has this height, so a translation dragged one slot
// lines up with the next lyric line
const ROW_HEIGHT = 52;
export const rowHeight = { height: ROW_HEIGHT };
// Alternating row shading behind all columns, so rows read across
export const rowStripes = {
  backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${ROW_HEIGHT}px, rgb(255 255 255 / 0.03) ${ROW_HEIGHT}px ${ROW_HEIGHT * 2}px)`,
};
