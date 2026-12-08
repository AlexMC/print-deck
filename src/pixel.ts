// 8-bit drawing for the Arcade look: a 5×7 pixel font, state glyphs, and the stepped key frame. Shared with Rex Deck.
// Everything is whole-cell rectangles merged into one path, so it stays sharp on the deck's small keys.

const FONT: Record<string, readonly string[]> = {
  A: [" ### ", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"], B: ["#### ", "#   #", "#   #", "#### ", "#   #", "#   #", "#### "],
  C: [" ### ", "#   #", "#    ", "#    ", "#    ", "#   #", " ### "], D: ["#### ", "#   #", "#   #", "#   #", "#   #", "#   #", "#### "],
  E: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#####"], F: ["#####", "#    ", "#    ", "#### ", "#    ", "#    ", "#    "],
  G: [" ### ", "#   #", "#    ", "# ###", "#   #", "#   #", " ####"], H: ["#   #", "#   #", "#   #", "#####", "#   #", "#   #", "#   #"],
  I: [" ### ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "], J: ["  ###", "   # ", "   # ", "   # ", "   # ", "#  # ", " ##  "],
  K: ["#   #", "#  # ", "# #  ", "##   ", "# #  ", "#  # ", "#   #"], L: ["#    ", "#    ", "#    ", "#    ", "#    ", "#    ", "#####"],
  M: ["#   #", "## ##", "# # #", "# # #", "#   #", "#   #", "#   #"], N: ["#   #", "##  #", "# # #", "#  ##", "#   #", "#   #", "#   #"],
  O: [" ### ", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "], P: ["#### ", "#   #", "#   #", "#### ", "#    ", "#    ", "#    "],
  Q: [" ### ", "#   #", "#   #", "#   #", "# # #", "#  # ", " ## #"], R: ["#### ", "#   #", "#   #", "#### ", "# #  ", "#  # ", "#   #"],
  S: [" ####", "#    ", "#    ", " ### ", "    #", "    #", "#### "], T: ["#####", "  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "  #  "],
  U: ["#   #", "#   #", "#   #", "#   #", "#   #", "#   #", " ### "], V: ["#   #", "#   #", "#   #", "#   #", "#   #", " # # ", "  #  "],
  W: ["#   #", "#   #", "#   #", "# # #", "# # #", "# # #", " # # "], X: ["#   #", "#   #", " # # ", "  #  ", " # # ", "#   #", "#   #"],
  Y: ["#   #", "#   #", " # # ", "  #  ", "  #  ", "  #  ", "  #  "], Z: ["#####", "    #", "   # ", "  #  ", " #   ", "#    ", "#####"],
  0: [" ### ", "#   #", "#  ##", "# # #", "##  #", "#   #", " ### "], 1: ["  #  ", " ##  ", "  #  ", "  #  ", "  #  ", "  #  ", " ### "],
  2: [" ### ", "#   #", "    #", "   # ", "  #  ", " #   ", "#####"], 3: ["#####", "   # ", "  #  ", "   # ", "    #", "#   #", " ### "],
  4: ["   # ", "  ## ", " # # ", "#  # ", "#####", "   # ", "   # "], 5: ["#####", "#    ", "#### ", "    #", "    #", "#   #", " ### "],
  6: ["  ## ", " #   ", "#    ", "#### ", "#   #", "#   #", " ### "], 7: ["#####", "    #", "   # ", "  #  ", " #   ", " #   ", " #   "],
  8: [" ### ", "#   #", "#   #", " ### ", "#   #", "#   #", " ### "], 9: [" ### ", "#   #", "#   #", " ####", "    #", "   # ", " ##  "],
  "-": ["     ", "     ", "     ", " ### ", "     ", "     ", "     "], ".": ["     ", "     ", "     ", "     ", "     ", "     ", "  #  "],
  "!": ["  #  ", "  #  ", "  #  ", "  #  ", "  #  ", "     ", "  #  "], "?": [" ### ", "#   #", "    #", "   # ", "  #  ", "     ", "  #  "],
  ">": [" #   ", "  #  ", "   # ", "    #", "   # ", "  #  ", " #   "], "<": ["   # ", "  #  ", " #   ", "#    ", " #   ", "  #  ", "   # "],
  "/": ["    #", "    #", "   # ", "  #  ", " #   ", "#    ", "#    "], ":": ["     ", "  #  ", "     ", "     ", "     ", "  #  ", "     "],
  "+": ["     ", "  #  ", "  #  ", "#####", "  #  ", "  #  ", "     "], "·": ["     ", "     ", "     ", "  #  ", "     ", "     ", "     "],
  "%": ["##  #", "##  #", "   # ", "  #  ", " #   ", "#  ##", "#  ##"], "_": ["     ", "     ", "     ", "     ", "     ", "     ", "#####"],
  "°": [" ##  ", "#  # ", "#  # ", " ##  ", "     ", "     ", "     "],
  " ": ["     ", "     ", "     ", "     ", "     ", "     ", "     "]
};
const UNKNOWN_GLYPH = FONT["?"];

export const PIXEL_FONT_HEIGHT = 7;

/** Width in cells of `text` set in the pixel font: 5 per character plus 1 between. */
export function pixelTextCells(text: string): number {
  return Math.max(0, [...text].length * 6 - 1);
}

/** Text in the 5×7 pixel font; `y` is the top of the letters. Letters the font lacks print as "?". */
export function pixelText(text: string, x: number, y: number, scale: number, fill: string, anchor: "start" | "middle" | "end" = "middle"): string {
  const glyphs = [...text.toUpperCase()].map((character) => FONT[character] ?? UNKNOWN_GLYPH);
  const width = pixelTextCells(text) * scale;
  const left = Math.round(anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x);
  let d = "";
  glyphs.forEach((glyph, index) => (d += cellPath(glyph, left + index * 6 * scale, y, scale)));
  return d ? `<path fill="${fill}" d="${d}"/>` : "";
}

/** A pixel sprite: rows of "#" (filled) and anything else (empty), `cell` units per pixel. */
export function sprite(rows: readonly string[], x: number, y: number, cell: number, fill: string): string {
  const d = cellPath(rows, x, y, cell);
  return d ? `<path fill="${fill}" d="${d}"/>` : "";
}

function cellPath(rows: readonly string[], x: number, y: number, cell: number): string {
  let d = "";
  rows.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (row[c] !== "#") {
        c++;
        continue;
      }
      const start = c;
      while (row[c] === "#") c++;
      d += `M${round(x + start * cell)} ${round(y + r * cell)}h${round((c - start) * cell)}v${round(cell)}h${round(-(c - start) * cell)}z`;
    }
  });
  return d;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 11×11 glyphs for each printer state. */
export const STATE_GLYPHS: Record<string, readonly string[]> = {
  paused: ["           ", "  ##   ##  ", "  ##   ##  ", "  ##   ##  ", "  ##   ##  ", "  ##   ##  ", "  ##   ##  ", "  ##   ##  ", "  ##   ##  ", "  ##   ##  ", "           "],
  finished: ["           ", "          #", "         ##", "        ## ", "#      ##  ", "##    ##   ", " ##  ##    ", "  ####     ", "   ##      ", "           ", "           "],
  failed: ["##       ##", " ##     ## ", "  ##   ##  ", "   ## ##   ", "    ###    ", "    ###    ", "   ## ##   ", "  ##   ##  ", " ##     ## ", "##       ##", "           "],
  idle: ["           ", "           ", "           ", "           ", "           ", " ######### ", "           ", "           ", "           ", "           ", "           "],
  // A power symbol: the printer is switched off or off the network, not broken.
  offline: ["     #     ", "  #  #  #  ", " #   #   # ", "#    #    #", "#    #    #", "#         #", "#         #", " #       # ", "  #     #  ", "   #####   ", "           "],
  // A nozzle over a first layer, for a printer warming up.
  preparing: ["  #######  ", "  #######  ", "   #####   ", "    ###    ", "     #     ", "           ", "           ", "           ", "###########", "###########", "           "]
};
export const STATE_GLYPH_SIZE = 11;

export type SteppedFrame = { path: string; length: number };

/**
 * A square outline with 8-bit stepped corners, from `inset` to `size - inset`.
 * `length` is the path's perimeter, for dash animations that travel around it.
 */
export function steppedFrame(size: number, inset: number, step: number): SteppedFrame {
  const a = inset;
  const b = size - inset;
  const h = step / 2;
  const points: Array<[number, number]> = [
    [a + step, a], [b - step, a], [b - step, a + h], [b - h, a + h], [b - h, a + step], [b, a + step],
    [b, b - step], [b - h, b - step], [b - h, b - h], [b - step, b - h], [b - step, b],
    [a + step, b], [a + step, b - h], [a + h, b - h], [a + h, b - step], [a, b - step],
    [a, a + step], [a + h, a + step], [a + h, a + h], [a + step, a + h], [a + step, a]
  ];
  let length = 0;
  for (let index = 1; index < points.length; index++) {
    length += Math.abs(points[index][0] - points[index - 1][0]) + Math.abs(points[index][1] - points[index - 1][1]);
  }
  const path = `M${points.map(([x, y]) => `${x} ${y}`).join("L")}Z`;
  return { path, length };
}
