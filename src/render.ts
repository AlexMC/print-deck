// Key and touch-strip images in Rex Deck's Arcade look: a glowing stepped frame, a marquee bar, pixel words.
import type { Stage, Tray } from "./bambu/state.js";
import { PIXEL_FONT_HEIGHT, pixelText, sprite, STATE_GLYPH_SIZE, STATE_GLYPHS, steppedFrame } from "./pixel.js";

export const KEY = 144;
const FRAME = steppedFrame(KEY, 4, 6);
const MARQUEE = { x: 8, y: 8, width: 128, height: 20 };
const MARQUEE_SCALE = 1.6;
const MARQUEE_TEXT_Y = MARQUEE.y + (MARQUEE.height - PIXEL_FONT_HEIGHT * MARQUEE_SCALE) / 2;
const MONO = 'font-family="Menlo, Consolas, monospace" font-weight="700"';

// Catppuccin Mocha, lifted for the deck's black OLED.
export const COLORS = {
  text: "#cdd6f4",
  subtext: "#a6adc8",
  dark: "#0b0b12",
  accent: "#cba6f7",
  red: "#f38ba8",
  green: "#a6e3a1",
  yellow: "#f9e2af",
  peach: "#fab387",
  blue: "#89b4fa",
  grey: "#7f849c",
  dim: "#585b70"
} as const;

export const STAGE_COLORS: Record<Stage, string> = {
  printing: COLORS.blue, preparing: COLORS.peach, paused: COLORS.yellow, finished: COLORS.green,
  failed: COLORS.red, idle: COLORS.grey, offline: COLORS.dim
};

const STAGE_WORDS: Record<Stage, string> = {
  printing: "PRINTING", preparing: "PREPARING", paused: "PAUSED", finished: "CLEAR!", failed: "GAME OVER",
  idle: "READY", offline: "OFFLINE"
};

export type PrinterKeyView = {
  player: number;
  name: string;
  stage: Stage;
  step: string;
  percent: number;
  /** "18:40 · 49M", already formatted. */
  eta: string;
  selected: boolean;
  /** Second frame of the needs-you blink. */
  flash: boolean;
  /** Animation tick, for the spark that runs along the progress frame. */
  frame: number;
};

/** A printer's cabinet: P1 or P2 in the marquee, its progress as the frame filling up, a pixel percent and stage. */
export function printerKeySvg(view: PrinterKeyView): string {
  const tone = STAGE_COLORS[view.stage];
  const running = view.stage === "printing" || view.stage === "preparing" || view.stage === "paused";
  const dim = view.stage === "idle" || view.stage === "offline";
  const filled = view.flash;
  const ink = filled ? COLORS.dark : tone;
  const marquee = marqueeBar(`P${view.player} ${view.name}`, tone, filled, dim, view.selected);
  let body: string;
  if (running) {
    const percent = `${Math.round(view.percent)}%`;
    const scale = percent.length > 3 ? 4 : 5;
    body = `${pixelText(percent, KEY / 2, 40, scale, filled ? COLORS.dark : COLORS.text)}
      ${pixelText(fitPixel(view.step || STAGE_WORDS[view.stage], 11), KEY / 2, 86, view.step.length > 9 ? 1.6 : 2, ink)}
      ${monoLine(view.eta, 128, filled ? COLORS.dark : COLORS.subtext)}`;
  } else {
    body = `${sprite(STATE_GLYPHS[view.stage] ?? STATE_GLYPHS.idle, (KEY - STATE_GLYPH_SIZE * 3.4) / 2, 40, 3.4, ink)}
      ${pixelText(STAGE_WORDS[view.stage], KEY / 2, 92, 2, ink)}
      ${monoLine(view.eta, 128, filled ? COLORS.dark : COLORS.subtext)}`;
  }
  const progress = running && !filled ? progressFrame(view.percent, tone, view.frame) : "";
  return svgKey(`${tile(tone, filled, dim)}${progress}${marquee}${body}`);
}

export type JobKeyView = { job: string; plate: number; image: string | null; layer: number; layers: number; stage: Stage };

/** The plate being printed: the layer count in the marquee, the slicer's picture of the plate when found, its name. */
export function jobKeySvg(view: JobKeyView): string {
  const tone = STAGE_COLORS[view.stage];
  const idle = !view.job;
  const title = idle ? "NO JOB" : view.layers && view.stage !== "finished" ? `L ${view.layer}/${view.layers}` : view.plate ? `PLATE ${view.plate}` : "JOB";
  const picture = view.image
    ? `<image href="${view.image}" x="30" y="31" width="84" height="84" preserveAspectRatio="xMidYMid meet"/>`
    : sprite(idle ? STATE_GLYPHS.idle : STATE_GLYPHS.preparing, (KEY - STATE_GLYPH_SIZE * 3) / 2, 46, 3, idle ? COLORS.dim : tone);
  return svgKey(`${tile(tone, false, idle)}${marqueeBar(title, tone, false, idle, false)}${picture}${monoLine(view.job, 130, COLORS.text, 12)}`);
}

export type CountKeyView = { label: string; count: number; detail: string; tone: string; flash: boolean };

/** A big pixel number with a word under it, such as the alert count. */
export function countKeySvg(view: CountKeyView): string {
  const quiet = view.count === 0;
  const tone = quiet ? COLORS.grey : view.tone;
  const ink = view.flash ? COLORS.dark : tone;
  return svgKey(`${tile(tone, view.flash, quiet)}${marqueeBar(view.label, tone, view.flash, quiet, false)}
    ${pixelText(String(view.count), KEY / 2, 40, 7, quiet ? COLORS.dim : ink)}
    ${view.detail ? pixelText(fitPixel(view.detail, 13), KEY / 2, 104, 1.6, view.flash ? COLORS.dark : COLORS.text) : ""}`);
}

export type TrayKeyView = { tray: Tray | null; slot: string; printing: boolean; frame: number };

/** One AMS slot: the spool in its own colour, its material, and how much is left when the AMS knows. */
export function trayKeySvg(view: TrayKeyView): string {
  const tray = view.tray;
  if (!tray || !tray.color) {
    return svgKey(`${tile(COLORS.dim, false, true)}${marqueeBar(view.slot, COLORS.dim, false, true, false)}
      ${spool(KEY / 2, 70, null)}${pixelText("EMPTY", KEY / 2, 112, 2, COLORS.dim)}`);
  }
  const tone = tray.color;
  const visible = luminance(tone) < 0.08 ? COLORS.subtext : tone;
  const remain = tray.remain === null ? "" : `${tray.remain}%`;
  const material = fitPixel(`${view.slot} ${tray.material}`, 13);
  const bar = tray.remain === null ? "" : levelBar(28, 114, 88, 6, tray.remain, visible);
  const active = tray.active && view.printing;
  return svgKey(`${tile(visible, false, false)}${active ? sparkFrame(visible, view.frame) : ""}${marqueeBar(material, visible, false, false, tray.active)}
    ${spool(KEY / 2, 66, tone)}
    ${remain ? `<text x="${KEY - 16}" y="${110}" ${MONO} font-size="15" fill="${COLORS.text}" text-anchor="end">${remain}</text>` : ""}
    ${bar}${monoLine(tray.name.toUpperCase(), 134, COLORS.subtext, 11)}`);
}

export type TextKeyView = { label: string; context?: string; tone?: string; danger?: boolean; disabled?: boolean; feedback?: "ok" | "error" };

/** A key that is only words, such as PAUSE or PREHEAT PLA; feedback fills it green or red for a moment. */
export function textKeySvg(view: TextKeyView): string {
  const tone = view.feedback === "ok" ? COLORS.green : view.feedback === "error" || view.danger ? COLORS.red : view.tone ?? COLORS.accent;
  const filled = view.feedback !== undefined;
  const dim = view.disabled === true && !filled;
  const lines = wrap(view.label.toUpperCase(), 10);
  const size = lines.some((line) => line.length > 8) ? 19 : 23;
  const top = 80 - ((lines.length - 1) * 26) / 2;
  const text = lines.map((line, index) =>
    `<text x="72" y="${top + index * 26}" ${MONO} font-size="${size}" fill="${filled ? COLORS.dark : dim ? COLORS.dim : COLORS.text}" text-anchor="middle">${escapeXml(line)}</text>`
  ).join("");
  return svgKey(`${tile(tone, filled, dim)}${marqueeBar(view.context ?? "", tone, filled, dim, false)}${text}`);
}

export function blankKeySvg(): string {
  return svgKey(`<rect width="${KEY}" height="${KEY}" fill="#000000"/>`);
}

// ---- Touch strip: one 800×100 picture, each dial showing its 200-wide quarter.

export type LaneView = {
  player: number;
  name: string;
  stage: Stage;
  step: string;
  percent: number;
  eta: string;
  selected: boolean;
};

export type GaugeView = {
  label: string;
  /** "245°", "STD", … */
  value: string;
  /** "/ 250°" or a second fact, small at the right. */
  detail: string;
  history: number[];
  tone: string;
  /** A target being dialled in, not yet sent. */
  pending?: string;
};

export type StripView =
  | { kind: "dash"; lane: LaneView; gauges: [GaugeView, GaugeView, GaugeView] }
  | { kind: "scoreboard"; lanes: LaneView[] }
  | { kind: "message"; heading: string; title: string; detail: string; tone: string }
  | { kind: "clear"; title: string; detail: string; tone: string }
  | { kind: "setup"; title: string; detail: string };

export function stripRegionSvg(region: number, view: StripView, feedback?: { text: string; tone: string }): string {
  let content: string;
  switch (view.kind) {
    case "dash":
      content = `${laneSvg(view.lane, 0, 200)}${view.gauges.map((gauge, index) => gaugeSvg(gauge, 200 * (index + 1))).join("")}`;
      break;
    case "scoreboard":
      content = view.lanes.length
        ? view.lanes.slice(0, 2).map((lane, index) => laneSvg(lane, index * 400, 400)).join("")
        : setupSvg("NO PRINTERS", "RUN NPM RUN SETUP");
      break;
    case "message":
      content = `${wash(view.tone)}${heading(view.heading, 28, view.tone)}
        <text x="28" y="74" ${MONO} font-size="38" fill="${COLORS.text}">${escapeXml(truncate(view.title, 24))}</text>
        <text x="772" y="74" ${MONO} font-size="20" fill="${COLORS.subtext}" text-anchor="end">${escapeXml(truncate(view.detail, 26))}</text>`;
      break;
    case "clear":
      content = `${wash(view.tone)}${pixelText(view.title, 400, 18, 5, view.tone)}
        <text x="400" y="90" ${MONO} font-size="18" fill="${COLORS.text}" text-anchor="middle">${escapeXml(view.detail)}</text>`;
      break;
    case "setup":
      content = setupSvg(view.title, view.detail);
      break;
  }
  const overlay = feedback
    ? `<rect x="${region * 200}" y="0" width="200" height="100" fill="${COLORS.dark}" fill-opacity=".92"/>${pixelText(fitPixel(feedback.text, 15), region * 200 + 100, 43, 2, feedback.tone)}`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="${region * 200} 0 200 100">
    <rect width="800" height="100" fill="#000000"/>${content}${overlay}</svg>`;
}

function laneSvg(lane: LaneView, x: number, width: number): string {
  const tone = STAGE_COLORS[lane.stage];
  const running = lane.stage === "printing" || lane.stage === "preparing" || lane.stage === "paused";
  const word = running ? lane.step || STAGE_WORDS[lane.stage] : STAGE_WORDS[lane.stage];
  const title = `${lane.selected ? ">" : ""}P${lane.player} ${lane.name}`;
  const wide = width >= 400;
  return `<defs><linearGradient id="lane${x}" gradientUnits="userSpaceOnUse" x1="${x}" y1="0" x2="${x + width}" y2="0"><stop offset="0" stop-color="${tone}" stop-opacity=".3"/><stop offset="1" stop-color="${tone}" stop-opacity="0"/></linearGradient></defs>
    <rect x="${x}" y="0" width="${width}" height="100" fill="url(#lane${x})"/>
    ${pixelText(fitPixel(title, wide ? 22 : 13), x + 12, 9, wide ? 2 : 1.6, tone, "start")}
    ${running ? `<text x="${x + 12}" y="62" ${MONO} font-size="${wide ? 36 : 30}" fill="${COLORS.text}">${Math.round(lane.percent)}%</text>` : `<text x="${x + 12}" y="62" ${MONO} font-size="${wide ? 28 : 22}" fill="${COLORS.text}">${escapeXml(word)}</text>`}
    ${lane.eta ? `<text x="${x + width - 12}" y="${wide ? 58 : 46}" ${MONO} font-size="${wide ? 22 : 15}" fill="${COLORS.subtext}" text-anchor="end">${escapeXml(lane.eta)}</text>` : ""}
    ${running ? levelBar(x + 12, 72, width - 24, 9, lane.percent, tone) : ""}
    ${running ? pixelText(fitPixel(word, wide ? 30 : 15), x + 12, 87, 1.4, tone, "start") : ""}`;
}

function gaugeSvg(gauge: GaugeView, x: number): string {
  const spark = sparkline(gauge.history, x + 12, 70, 176, 24, gauge.tone);
  return `${pixelText(gauge.label, x + 12, 9, 1.6, gauge.tone, "start")}
    ${gauge.detail ? `<text x="${x + 188}" y="20" ${MONO} font-size="14" fill="${COLORS.subtext}" text-anchor="end">${escapeXml(gauge.detail)}</text>` : ""}
    <text x="${x + 12}" y="62" ${MONO} font-size="34" fill="${gauge.pending ? COLORS.accent : COLORS.text}">${escapeXml(gauge.pending ?? gauge.value)}</text>
    ${spark}`;
}

function sparkline(values: number[], x: number, y: number, width: number, height: number, tone: string): string {
  if (values.length < 2) return `<line x1="${x}" y1="${y + height}" x2="${x + width}" y2="${y + height}" stroke="${COLORS.dim}" stroke-width="2"/>`;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = Math.max(high - low, 5);
  const step = width / (values.length - 1);
  const points = values.map((value, index) => `${(x + index * step).toFixed(1)},${(y + height - ((value - low) / span) * height).toFixed(1)}`).join(" ");
  return `<polyline points="${points}" fill="none" stroke="${tone}" stroke-width="2.5" stroke-linejoin="round"/>`;
}

function setupSvg(title: string, detail: string): string {
  return `${pixelText(title, 400, 22, 4, COLORS.accent)}
    <text x="400" y="86" ${MONO} font-size="18" fill="${COLORS.text}" text-anchor="middle">${escapeXml(detail)}</text>`;
}

function heading(text: string, x: number, tone: string): string {
  return pixelText(fitPixel(text, 40), x, 11, 2.2, tone, "start");
}

function wash(tone: string): string {
  return `<defs><linearGradient id="wash" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="520" y2="0"><stop offset="0" stop-color="${tone}" stop-opacity=".32"/><stop offset="1" stop-color="${tone}" stop-opacity="0"/></linearGradient></defs>
    <rect width="800" height="100" fill="url(#wash)"/>`;
}

// ---- Shared pieces

function svgKey(body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${KEY}" height="${KEY}" viewBox="0 0 ${KEY} ${KEY}"><rect width="${KEY}" height="${KEY}" fill="#000000"/>${body}</svg>`;
}

/** The stepped frame with a glow and a tint from the top, or filled solid for a blink or confirmation. */
function tile(tone: string, filled: boolean, dim: boolean): string {
  if (filled) return `<path d="${FRAME.path}" fill="${tone}"/>`;
  return `<defs><radialGradient id="tint" cx="50%" cy="0%" r="110%"><stop offset="0" stop-color="${tone}" stop-opacity="${dim ? 0.14 : 0.36}"/><stop offset="1" stop-color="${tone}" stop-opacity="0"/></radialGradient></defs>
    <path d="${FRAME.path}" fill="${COLORS.dark}"/><path d="${FRAME.path}" fill="url(#tint)"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="10" stroke-opacity="${dim ? 0.05 : 0.1}"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="4" stroke-opacity="${dim ? 0.4 : 0.95}"/>`;
}

function marqueeBar(text: string, tone: string, filled: boolean, dim: boolean, selected: boolean): string {
  const arrows = selected && !filled
    ? `${pixelText(">", 12, MARQUEE_TEXT_Y, MARQUEE_SCALE, COLORS.dark, "start")}${pixelText("<", 132, MARQUEE_TEXT_Y, MARQUEE_SCALE, COLORS.dark, "end")}`
    : "";
  return `<rect x="${MARQUEE.x}" y="${MARQUEE.y}" width="${MARQUEE.width}" height="${MARQUEE.height}" fill="${filled ? COLORS.dark : tone}" fill-opacity="${filled ? 1 : dim ? 0.35 : 0.9}"/>
    ${pixelText(fitPixel(text, selected ? 11 : 13), KEY / 2, MARQUEE_TEXT_Y, MARQUEE_SCALE, filled ? tone : COLORS.dark)}${arrows}`;
}

/** Progress as the frame lighting up clockwise from the top left, with a spark at its head. */
function progressFrame(percent: number, tone: string, frame: number): string {
  const lit = (Math.min(100, Math.max(0, percent)) / 100) * FRAME.length;
  const sparkOn = frame % 2 === 0;
  return `<path d="${FRAME.path}" fill="none" stroke="${COLORS.dark}" stroke-width="5"/>
    <path d="${FRAME.path}" fill="none" stroke="${COLORS.dim}" stroke-width="4" stroke-opacity=".6"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="5" stroke-dasharray="${lit.toFixed(1)} ${FRAME.length.toFixed(1)}"/>
    ${sparkOn && lit > 4 ? `<path d="${FRAME.path}" fill="none" stroke="#ffffff" stroke-width="5" stroke-dasharray="4 ${FRAME.length.toFixed(1)}" stroke-dashoffset="${(-(lit - 4)).toFixed(1)}"/>` : ""}`;
}

/** A spark running around the frame of the spool being fed. */
function sparkFrame(tone: string, frame: number): string {
  const position = ((frame % 20) / 20) * FRAME.length;
  return `<path d="${FRAME.path}" fill="none" stroke="#ffffff" stroke-width="4" stroke-opacity=".9" stroke-dasharray="14 ${FRAME.length.toFixed(1)}" stroke-dashoffset="${(-position).toFixed(1)}"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="10" stroke-opacity=".18"/>`;
}

/** A filament spool seen from the side: the colour wound round a dark hub. */
function spool(cx: number, cy: number, color: string | null): string {
  if (!color) return `<circle cx="${cx}" cy="${cy}" r="27" fill="none" stroke="${COLORS.dim}" stroke-width="4" stroke-dasharray="6 6"/>`;
  const ring = luminance(color) < 0.08 ? COLORS.subtext : "none";
  return `<circle cx="${cx}" cy="${cy}" r="29" fill="${color}" stroke="${ring}" stroke-width="2"/>
    <circle cx="${cx}" cy="${cy}" r="29" fill="none" stroke="#000000" stroke-opacity=".25" stroke-width="2" stroke-dasharray="2 4"/>
    <circle cx="${cx}" cy="${cy}" r="10" fill="${COLORS.dark}" stroke="${COLORS.subtext}" stroke-width="2"/>`;
}

/** A bar of pixel blocks, lit in proportion to `percent`. */
function levelBar(x: number, y: number, width: number, height: number, percent: number, tone: string): string {
  const blocks = Math.max(1, Math.floor(width / 9));
  const lit = Math.round((Math.min(100, Math.max(0, percent)) / 100) * blocks);
  const size = width / blocks;
  return Array.from({ length: blocks }, (_, index) =>
    `<rect x="${(x + index * size).toFixed(1)}" y="${y}" width="${(size - 2).toFixed(1)}" height="${height}" fill="${index < lit ? tone : COLORS.dim}" fill-opacity="${index < lit ? 1 : 0.45}"/>`
  ).join("");
}

function monoLine(text: string, y: number, fill: string, size = 13): string {
  return text ? `<text x="72" y="${y}" ${MONO} font-size="${size}" fill="${fill}" text-anchor="middle">${escapeXml(truncate(text, Math.floor(200 / size)))}</text>` : "";
}

/** Upper-cases, drops letters the pixel font lacks, and cuts to `cells` characters. */
export function fitPixel(text: string, cells: number): string {
  const plain = text.toUpperCase().replace(/[^A-Z0-9 .!?<>/:+%_°·-]/g, "").replace(/\s+/g, " ").trim();
  return plain.length > cells ? `${plain.slice(0, cells - 1)}.` : plain;
}

function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines.length ? lines.slice(0, 3) : [""];
}

function truncate(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, width - 1)}…` : text;
}

function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const c = ((value >> shift) & 0xff) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char] ?? char);
}
