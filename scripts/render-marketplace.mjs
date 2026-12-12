// Renders the Marketplace listing's pictures to artifacts/marketplace/: a thumbnail and three gallery images, each
// 1920 × 960 PNG as Elgato asks, from the same decks as the README previews. The app icon comes from scripts/icons.sh.
// Elgato's branding rules spell the device "Stream Deck +", with a space, in anything on the Marketplace.
// Needs rsvg-convert. Run with `npm run marketplace`, which builds .preview/ first.
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

import { pixelText } from "../.preview/pixel.js";
import { device, views } from "./preview-views.mjs";

const BACKGROUND = "#11111b";
const TEXT = "#cdd6f4";
const SUBTEXT = "#a6adc8";
const SANS = 'font-family="Helvetica Neue, Arial, sans-serif"';
// The plugin icon's pixel nozzle over a first layer, from scripts/icons.sh.
const NOZZLE = '<path d="M4 2h12v4h-12zM6 6h8v3h-8zM8 9h4v3h-4zM9 12h2v2h-2zM1 17h18v2h-18z"/>';

const pictures = {
  thumbnail: frame(`
    <svg x="170" y="230" width="260" height="260" viewBox="0 0 20 20" fill="#89b4fa">${NOZZLE}</svg>
    ${pixelText("PRINT DECK", 300, 560, 8, TEXT)}
    <text x="300" y="690" ${SANS} font-size="38" fill="${SUBTEXT}" text-anchor="middle">for Bambu Lab printers</text>
    <text x="300" y="740" ${SANS} font-size="38" fill="${SUBTEXT}" text-anchor="middle">and Stream Deck +</text>
    ${place(views.home, 680, 130, 1140)}`),
  "gallery-1-printers": gallery("Both printers, the plate, the AMS spools and the temperatures", views.home),
  "gallery-2-both": gallery("Both printers side by side on the touch strip", views.both),
  "gallery-3-controls": gallery("Hold a printer for pause, stop, light, speed and preheat", views.controls)
};

const out = "artifacts/marketplace";
mkdirSync(out, { recursive: true });
for (const [name, svg] of Object.entries(pictures)) {
  execFileSync("rsvg-convert", ["-w", "1920", "-h", "960", "-o", `${out}/${name}.png`], { input: svg });
}
console.log(`Wrote ${Object.keys(pictures).map((name) => `${out}/${name}.png`).join(", ")}`);

function frame(content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="960" viewBox="0 0 1920 960">
    <rect width="1920" height="960" fill="${BACKGROUND}"/>
    ${content}
  </svg>`;
}

function gallery(caption, view) {
  return frame(`
    <text x="960" y="112" ${SANS} font-size="48" font-weight="700" fill="${TEXT}" text-anchor="middle">${caption}</text>
    ${place(view, 335, 170, 1250)}`);
}

// The deck as the README previews draw it, 800 × 466, scaled to `width`.
function place(view, x, y, width) {
  const svg = device(view.keys, view.strip);
  return `<image x="${x}" y="${y}" width="${width}" height="${Math.round((width * 466) / 800)}" href="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"/>`;
}
