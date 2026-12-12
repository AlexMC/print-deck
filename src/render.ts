// Key and touch-strip images in Rex Deck's Arcade look: a glowing stepped frame, a marquee bar, pixel words.
import type { Stage, Tray } from "./bambu/state.js";
import type { DialGlance, Glance, GlanceIcon, Tone } from "./glance.js";
import { PIXEL_FONT_HEIGHT, pixelText, pixelTextCells, sprite, STATE_GLYPH_SIZE, STATE_GLYPHS, steppedFrame } from "./pixel.js";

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
  idle: "READY", offline: "OFF"
};

export type PrinterKeyView = {
  player: number;
  name: string;
  stage: Stage;
  step: string;
  percent: number;
  /** "18:40 · 49M" while printing; "TURN IT ON" or "SEEN 14:20" while off. Already formatted. */
  eta: string;
  selected: boolean;
  /** Second frame of the needs-you blink. */
  flash: boolean;
  /** The printer stopped and waits for someone: paused, failed, or an HMS error. */
  needsYou: boolean;
  /** Finished, and its STAGE CLEAR seen (or the job acknowledged): the plate still wants clearing, but nothing waits. */
  seen: boolean;
  /** Animation tick, for the spark at the head of the progress frame. */
  frame: number;
  /** The plate's picture as a data: URL, once found. */
  image: string | null;
  /** The colour of the filament feeding the print, when known. */
  filament: string | null;
};

/**
 * A printer's cabinet: P1 or P2 in the marquee; while it prints, a pixel percent, what it's doing, a progress bar,
 * and the frame lighting up as far as the print has got. Switched off, it goes dark with a power symbol.
 */
export function printerKeySvg(view: PrinterKeyView): string {
  const tone = STAGE_COLORS[view.stage];
  const running = view.stage === "printing" || view.stage === "preparing" || view.stage === "paused";
  const filled = view.flash;
  const ink = filled ? COLORS.dark : tone;
  const marquee = marqueeBar(`P${view.player} ${view.name}`, tone, filled, view.stage === "idle" || view.stage === "offline", view.selected);
  if (view.stage === "offline") {
    return svgKey(`${darkTile()}${marquee}
      ${sprite(STATE_GLYPHS.offline, (KEY - STATE_GLYPH_SIZE * 3.4) / 2, 38, 3.4, COLORS.grey)}
      ${pixelText("OFF", KEY / 2, 86, 3, COLORS.grey)}
      ${pixelText(fitPixel(view.eta, 13), KEY / 2, 118, 1.6, COLORS.subtext)}`);
  }
  let body: string;
  if (running) {
    const percent = `${Math.round(view.percent)}%`;
    body = `${pixelText(percent, KEY / 2, 36, percent.length > 3 ? 4 : 5, filled ? COLORS.dark : COLORS.text)}
      ${pixelText(fitPixel(view.step || STAGE_WORDS[view.stage], 11), KEY / 2, 80, view.step.length > 9 ? 1.6 : 2, ink)}
      ${levelBar(22, 100, 100, 8, view.percent, filled ? COLORS.dark : tone)}
      ${monoLine(view.eta, 128, filled ? COLORS.dark : COLORS.subtext)}`;
  } else {
    body = `${sprite(STATE_GLYPHS[view.stage] ?? STATE_GLYPHS.idle, (KEY - STATE_GLYPH_SIZE * 3.4) / 2, 40, 3.4, ink)}
      ${pixelText(STAGE_WORDS[view.stage], KEY / 2, 92, 2, ink)}
      ${monoLine(view.eta, 128, filled ? COLORS.dark : COLORS.subtext)}`;
  }
  const progress = running && !filled ? progressFrame(view.percent, tone, view.frame) : "";
  return svgKey(`${tile(tone, filled, view.stage === "idle")}${progress}${marquee}${body}`);
}

export type JobKeyView = {
  job: string; plate: number; image: string | null; layer: number; layers: number; stage: Stage;
  /** The colour of the filament feeding the print, when known. */
  filament: string | null;
};

/** The plate being printed: the layer count in the marquee, the slicer's picture of the plate when found, its name. */
export function jobKeySvg(view: JobKeyView): string {
  const tone = STAGE_COLORS[view.stage];
  const idle = !view.job;
  const picture = view.image
    ? `<image href="${view.image}" x="30" y="31" width="84" height="84" preserveAspectRatio="xMidYMid meet"/>`
    : sprite(idle ? STATE_GLYPHS.idle : STATE_GLYPHS.preparing, (KEY - STATE_GLYPH_SIZE * 3) / 2, 46, 3, idle ? COLORS.dim : tone);
  return svgKey(`${tile(tone, false, idle)}${marqueeBar(jobMarquee(view), tone, false, idle, false)}${picture}${monoLine(view.job, 130, COLORS.text, 12)}`);
}

function jobMarquee(view: JobKeyView): string {
  if (!view.job) return "NO JOB";
  return view.layers && view.stage !== "finished" ? `L ${view.layer}/${view.layers}` : view.plate ? `PLATE ${view.plate}` : "JOB";
}

export type CountKeyView = {
  label: string; count: number; detail: string; tone: string; flash: boolean;
  /** The most urgent of what it counts, for its glance. */
  level: Tone;
};

/** A big pixel number with a word under it, such as the alert count. */
export function countKeySvg(view: CountKeyView): string {
  const quiet = view.count === 0;
  const tone = quiet ? COLORS.grey : view.tone;
  const ink = view.flash ? COLORS.dark : tone;
  return svgKey(`${tile(tone, view.flash, quiet)}${marqueeBar(view.label, tone, view.flash, quiet, false)}
    ${pixelText(String(view.count), KEY / 2, 40, 7, quiet ? COLORS.dim : ink)}
    ${view.detail ? pixelText(fitPixel(view.detail, 13), KEY / 2, 104, 1.6, view.flash ? COLORS.dark : COLORS.text) : ""}`);
}

export type TrayKeyView = {
  tray: Tray | null;
  slot: string;
  /** This spool is feeding the print right now. */
  feeding: boolean;
  /** The printer is off: show its last-known spool, dimmed, rather than an empty slot. */
  offline: boolean;
  frame: number;
};

/** One AMS slot: the spool in its own colour, its material, and how much is left when the AMS knows. */
export function trayKeySvg(view: TrayKeyView): string {
  const tray = view.tray;
  if (!tray || !tray.color) {
    if (view.offline) return svgKey(`${darkTile()}${marqueeBar(view.slot, COLORS.dim, false, true, false)}${pixelText("--", KEY / 2, 70, 3, COLORS.dim)}`);
    return svgKey(`${tile(COLORS.dim, false, true)}${marqueeBar(view.slot, COLORS.dim, false, true, false)}
      ${spool(KEY / 2, 70, null, 0)}${pixelText("EMPTY", KEY / 2, 112, 2, COLORS.dim)}`);
  }
  const tone = tray.color;
  const visible = luminance(tone) < 0.08 ? COLORS.subtext : tone;
  const remain = tray.remain === null ? "" : `${tray.remain}%`;
  const material = fitPixel(`${view.slot} ${tray.material}`, 13);
  const bar = tray.remain === null ? "" : levelBar(28, 106, 88, 6, tray.remain, visible);
  const footer = view.feeding
    ? pixelText("FEEDING", KEY / 2, 120, 1.6, visible)
    : monoLine(tray.name.toUpperCase(), 130, COLORS.subtext, 11);
  const body = `${spool(KEY / 2, 62, tone, view.feeding ? view.frame : -1)}
    ${remain ? `<text x="${KEY - 16}" y="102" ${MONO} font-size="15" fill="${COLORS.text}" text-anchor="end">${remain}</text>` : ""}
    ${bar}${footer}`;
  if (view.offline) return svgKey(`${darkTile()}${marqueeBar(material, COLORS.dim, false, true, false)}<g opacity=".45">${body}</g>`);
  return svgKey(`${view.feeding ? feedingTile(visible, view.frame) : tile(visible, false, false)}${marqueeBar(material, visible, false, false, view.feeding)}${body}`);
}

export type TextKeyView = {
  label: string; context?: string; tone?: string; danger?: boolean; disabled?: boolean; feedback?: "ok" | "error";
  /** One character for the key in Pocket Deck's smallest views; ▶ when unset. */
  glyph?: string;
  /** Neutral information, such as the setup key, rather than a command. */
  info?: boolean;
};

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

/** Everything a key can show: its picture and its glance come from the same view. */
export type KeyView =
  | { kind: "printer"; view: PrinterKeyView }
  | { kind: "job"; view: JobKeyView }
  | { kind: "count"; view: CountKeyView }
  | { kind: "tray"; view: TrayKeyView }
  | { kind: "text"; view: TextKeyView }
  | { kind: "camera"; tile: string | null }
  | { kind: "blank" };

export function keySvg(key: KeyView): string {
  switch (key.kind) {
    case "printer": return printerKeySvg(key.view);
    case "job": return jobKeySvg(key.view);
    case "count": return countKeySvg(key.view);
    case "tray": return trayKeySvg(key.view);
    case "text": return textKeySvg(key.view);
    case "camera": return cameraKeySvg(key.tile);
    case "blank": return blankKeySvg();
  }
}

// ---- Glances: what a key or dial means, for Pocket Deck's skins.

/** Pocket Deck drops glances with longer text or bigger pictures. */
const GLANCE_TEXT = 80;
const GLANCE_IMAGE = 512 * 1024;
const LINE = 40;

/** A key's glance; null for blank and camera keys. Animation ticks and the blink's flash don't change it. */
export function keyGlance(key: KeyView): Glance | null {
  switch (key.kind) {
    case "printer": return printerGlance(key.view);
    case "job": return jobGlance(key.view);
    case "count": return countGlance(key.view);
    case "tray": return trayGlance(key.view);
    case "text": return textGlance(key.view);
    case "camera":
    case "blank":
      return null;
  }
}

function printerGlance(view: PrinterKeyView): Glance {
  const tag = `p${view.player} ${view.name.toLowerCase()}`;
  const title = view.name;
  const percent = Math.round(view.percent);
  /** An HMS error on a printer that isn't paused or failed. */
  const hms = view.needsYou && view.stage !== "paused" && view.stage !== "failed";
  const said = (...parts: string[]) => {
    const detail = [hms ? "HMS error" : "", ...parts].filter(Boolean).join(" · ");
    return detail ? { detail: truncate(detail, GLANCE_TEXT) } : {};
  };
  const alarm = hms ? { blink: true } : {};
  switch (view.stage) {
    case "offline":
      return { tag, title, state: "OFF", ...said(sentence(view.eta.toLowerCase())), tone: "off", glyph: "⏻" };
    case "idle":
      return { tag, title, state: "READY", ...said(), tone: hms ? "error" : "idle", glyph: "–", ...alarm };
    case "finished":
      // A finished or failed printer's `eta` is its job's name.
      // Seen, the print no longer waits for you (Pocket Deck stops counting and blinking it), as Rex Deck's seen panes.
      return { tag, title, state: "CLEAR PLATE", ...said(view.eta), tone: view.seen ? "idle" : "done", glyph: "✓", icon: { kind: "printer", ...(view.filament ? { color: view.filament } : {}) } };
    case "failed":
      return { tag, title, state: "FAILED", ...said(view.eta), tone: "error", glyph: "✕", blink: true };
    case "printing":
    case "preparing":
    case "paused": {
      const icon: GlanceIcon = { kind: "progress", value: Math.min(1, Math.max(0, view.percent / 100)), ...partLook(view.image, view.filament) };
      const detail = said(sentence(view.step.toLowerCase()), view.eta ? `Ends ${view.eta.toLowerCase()}` : "");
      if (view.stage === "paused") return { tag, title, state: "PAUSED", ...detail, tone: "blocked", glyph: "!", icon, blink: true };
      const printing = view.stage === "printing";
      return {
        tag, title, state: printing ? `${percent}%` : "PREPARING", ...detail, tone: hms ? "error" : "working",
        glyph: printing && percent < 100 ? `${percent}%` : "»", icon, ...alarm
      };
    }
  }
}

function jobGlance(view: JobKeyView): Glance {
  if (!view.job) return { tag: "job", title: "No job", state: jobMarquee(view), tone: "idle", glyph: "–" };
  return {
    tag: view.plate ? `plate ${view.plate}` : "job",
    title: truncate(view.job.replace(/_plate_\d+$/, "").replaceAll("_", " "), GLANCE_TEXT),
    state: jobMarquee(view),
    detail: truncate(view.job, GLANCE_TEXT),
    tone: "info",
    glyph: "▦",
    icon: { kind: "part", ...partLook(view.image, view.filament) }
  };
}

function countGlance(view: CountKeyView): Glance {
  return {
    tag: view.label.toLowerCase(),
    title: view.label.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()),
    state: view.count ? `${view.count} WAITING` : "CLEAR",
    ...(view.count && view.detail ? { detail: view.detail } : {}),
    tone: view.count ? view.level : "idle",
    glyph: String(view.count),
    summary: true
  };
}

function trayGlance(view: TrayKeyView): Glance {
  const tray = view.tray;
  const tag = view.slot.toLowerCase();
  if (!tray?.color) {
    return view.offline
      ? { tag, title: "Unknown", state: "—", tone: "off", glyph: "⏻" }
      : { tag, title: "Empty", state: "EMPTY", tone: "empty", glyph: "–" };
  }
  const known = tray.remain !== null;
  return {
    tag,
    title: tray.name || tray.material,
    state: known ? `${tray.remain}%` : "—",
    detail: [tray.material, view.feeding ? "feeding" : "", known ? "" : "amount unknown"].filter(Boolean).join(" · "),
    tone: view.offline ? "off" : view.feeding ? "working" : "idle",
    glyph: !known ? "?" : tray.remain === 100 ? "100" : `${tray.remain}%`,
    icon: { kind: "spool", color: tray.color, level: tray.remain === null ? null : tray.remain / 100 }
  };
}

function textGlance(view: TextKeyView): Glance {
  const tone: Tone = view.feedback === "ok" ? "done" : view.feedback === "error" ? "error" : view.disabled ? "idle" : view.info ? "info" : "actions";
  return {
    tag: "print",
    title: view.label,
    state: view.feedback === "ok" ? "DONE" : view.feedback === "error" ? "FAILED" : (view.context || view.label).toUpperCase(),
    tone,
    glyph: view.feedback === "ok" ? "✓" : view.feedback === "error" ? "✕" : view.glyph ?? "▶"
  };
}

/** The part drawn from the plate's picture when it fits Pocket Deck's limit, else in the filament's colour. */
function partLook(image: string | null, color: string | null): { image: string } | { color: string } | Record<string, never> {
  if (image && image.length <= GLANCE_IMAGE) return { image };
  return color ? { color } : {};
}

/** The strip's status line, as the first dial reports it: the printer's state and live temperatures. */
export function stripGlance(view: StripView): DialGlance {
  switch (view.kind) {
    case "dash":
      return { line: fitLine([`P${view.lane.player} ${view.lane.name} ${laneState(view.lane)}`, ...view.gauges.map((gauge) => `${gauge.label.toLowerCase()} ${gauge.value}`)]) };
    case "scoreboard":
      return { line: fitLine(view.lanes.map((lane) => `P${lane.player} ${lane.name} ${laneState(lane)}`)) };
    case "message":
      return { line: fitLine([view.heading, view.title]) };
    case "clear":
      return { line: fitLine([view.title, view.detail]) };
    case "setup":
      return { line: fitLine([view.title]) };
    case "offline":
      return { line: fitLine([`${view.name} off`]) };
    case "camera":
      return { line: fitLine([view.title]) };
  }
}

function laneState(lane: LaneView): string {
  const percent = `${Math.round(lane.percent)}%`;
  switch (lane.stage) {
    case "printing": return percent;
    case "paused": return `paused ${percent}`;
    case "preparing": return "preparing";
    case "finished": return "done";
    case "failed": return "failed";
    case "idle": return "ready";
    case "offline": return "off";
  }
}

/** Joins the parts that fit in a status line, in order; the first is cut to fit if it must. */
function fitLine(parts: string[]): string {
  let line = "";
  for (const part of parts.filter(Boolean)) {
    const next = line ? `${line} · ${part}` : part;
    if (next.length > LINE) return line || truncate(part, LINE);
    line = next;
  }
  return line;
}

function sentence(text: string): string {
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text;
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
  /** `action`, when set, says what to do next, bottom right, as Rex Deck's attention view does. */
  | { kind: "message"; heading: string; title: string; detail: string; tone: string; action?: string }
  | { kind: "clear"; title: string; detail: string; tone: string }
  | { kind: "setup"; title: string; detail: string }
  | { kind: "offline"; name: string; detail: string }
  /** The camera across the strip: one JPEG tile per dial, null until the first frame. */
  | { kind: "camera"; tiles: Array<string | null>; title: string };

export function stripRegionSvg(region: number, view: StripView, feedback?: { text: string; tone: string }): string {
  let content: string;
  switch (view.kind) {
    case "dash":
      content = `${laneSvg(view.lane, 0, 200)}${view.gauges.map((gauge, index) => gaugeSvg(gauge, 200 * (index + 1))).join("")}`;
      break;
    case "scoreboard":
      content = view.lanes.length
        ? view.lanes.slice(0, 2).map((lane, index) => laneSvg(lane, index * 400, 400)).join("")
        : setupSvg("NO PRINTERS", SETUP_HINT);
      break;
    case "message":
      content = `${wash(view.tone)}${heading(view.heading, 28, view.tone)}
        <text x="28" y="74" ${MONO} font-size="38" fill="${COLORS.text}">${escapeXml(truncate(view.title, 24))}</text>
        ${view.action
          ? `<text x="772" y="54" ${MONO} font-size="18" fill="${COLORS.subtext}" text-anchor="end">${escapeXml(truncate(view.detail, 30))}</text>
             <text x="772" y="80" ${MONO} font-size="21" fill="${COLORS.text}" text-anchor="end">${escapeXml(view.action)}</text>`
          : `<text x="772" y="74" ${MONO} font-size="20" fill="${COLORS.subtext}" text-anchor="end">${escapeXml(truncate(view.detail, 26))}</text>`}`;
      break;
    case "clear":
      content = `${wash(view.tone)}${pixelText(view.title, 400, 18, 5, view.tone)}
        <text x="400" y="90" ${MONO} font-size="18" fill="${COLORS.text}" text-anchor="middle">${escapeXml(view.detail)}</text>`;
      break;
    case "setup":
      content = setupSvg(view.title, view.detail);
      break;
    case "offline":
      content = `${sprite(STATE_GLYPHS.offline, 30, 22, 5, COLORS.grey)}
        ${pixelText(fitPixel(`${view.name} IS OFF`, 26), 110, 24, 3, COLORS.grey, "start")}
        <text x="110" y="82" ${MONO} font-size="18" fill="${COLORS.subtext}">${escapeXml(view.detail)}</text>`;
      break;
    case "camera": {
      const tile = view.tiles[region];
      content = tile
        ? `<image href="${tile}" x="${region * 200}" y="0" width="200" height="100"/>`
        : pixelText("CONNECTING", region * 200 + 100, 43, 2, COLORS.grey);
      const title = fitPixel(view.title, 16);
      if (region === 0) {
        content += `<rect x="0" y="0" width="${(pixelTextCells(title) * 1.6 + 38).toFixed(1)}" height="22" fill="#000000" fill-opacity=".7"/>
          <rect x="8" y="6" width="10" height="10" fill="${COLORS.red}"/>${pixelText(title, 26, 5.4, 1.6, COLORS.text, "start")}`;
      }
      if (region === 3) {
        content += `<rect x="676" y="78" width="124" height="22" fill="#000000" fill-opacity=".7"/>${pixelText("PRESS: BACK", 792, 83.4, 1.6, COLORS.text, "end")}`;
      }
      break;
    }
  }
  const overlay = feedback
    ? `<rect x="${region * 200}" y="0" width="200" height="100" fill="${COLORS.dark}" fill-opacity=".92"/>${pixelText(fitPixel(feedback.text, 15), region * 200 + 100, 43, 2, feedback.tone)}`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="${region * 200} 0 200 100">
    <rect width="800" height="100" fill="#000000"/>${content}${overlay}</svg>`;
}

/** One key's share of the camera picture, edge to edge; a dim CONNECTING until the first frame arrives. */
export function cameraKeySvg(tile: string | null): string {
  if (!tile) return svgKey(`${darkTile()}${pixelText("CONNECTING", KEY / 2, 66, 1.6, COLORS.grey)}`);
  return svgKey(`<image href="${tile}" x="0" y="0" width="${KEY}" height="${KEY}"/>`);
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

/** What the strip says before any printer is set up: setup runs from the repo or from the installed plugin. */
export const SETUP_HINT = "Run Print Deck's setup: see Install in its README";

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

/** A switched-off cabinet: no tint, no glow, just a faint outline. */
function darkTile(): string {
  return `<path d="${FRAME.path}" fill="#050508"/><path d="${FRAME.path}" fill="none" stroke="${COLORS.dim}" stroke-width="3" stroke-opacity=".6"/>`;
}

/** The frame of the spool being fed: thick, in the spool's colour, its glow pulsing every second. */
function feedingTile(tone: string, frame: number): string {
  const pulse = frame % 2 === 0 ? 0.42 : 0.16;
  return `<defs><radialGradient id="tint" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="${tone}" stop-opacity="${pulse}"/><stop offset="1" stop-color="${tone}" stop-opacity="0"/></radialGradient></defs>
    <path d="${FRAME.path}" fill="${COLORS.dark}"/><path d="${FRAME.path}" fill="url(#tint)"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="16" stroke-opacity="${pulse / 2}"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="7"/>`;
}

function marqueeBar(text: string, tone: string, filled: boolean, dim: boolean, selected: boolean): string {
  const arrows = selected && !filled
    ? `${pixelText(">", 12, MARQUEE_TEXT_Y, MARQUEE_SCALE, COLORS.dark, "start")}${pixelText("<", 132, MARQUEE_TEXT_Y, MARQUEE_SCALE, COLORS.dark, "end")}`
    : "";
  return `<rect x="${MARQUEE.x}" y="${MARQUEE.y}" width="${MARQUEE.width}" height="${MARQUEE.height}" fill="${filled ? COLORS.dark : tone}" fill-opacity="${filled ? 1 : dim ? 0.35 : 0.9}"/>
    ${pixelText(fitPixel(text, selected ? 11 : 13), KEY / 2, MARQUEE_TEXT_Y, MARQUEE_SCALE, filled ? tone : COLORS.dark)}${arrows}`;
}

/** Progress as a thick frame lighting up clockwise from the top left, over a dark track, with a spark at its head. */
function progressFrame(percent: number, tone: string, frame: number): string {
  const lit = (Math.min(100, Math.max(0, percent)) / 100) * FRAME.length;
  const sparkOn = frame % 2 === 0;
  return `<path d="${FRAME.path}" fill="none" stroke="#000000" stroke-width="9"/>
    <path d="${FRAME.path}" fill="none" stroke="${COLORS.dim}" stroke-width="5" stroke-opacity=".5"/>
    <path d="${FRAME.path}" fill="none" stroke="${tone}" stroke-width="8" stroke-dasharray="${lit.toFixed(1)} ${FRAME.length.toFixed(1)}"/>
    ${sparkOn && lit > 6 ? `<path d="${FRAME.path}" fill="none" stroke="#ffffff" stroke-width="8" stroke-dasharray="6 ${FRAME.length.toFixed(1)}" stroke-dashoffset="${(-(lit - 6)).toFixed(1)}"/>` : ""}`;
}

/**
 * A filament spool seen from the side: the colour wound round a dark hub with three spokes.
 * `turn` ≥ 0 turns the spokes a step per tick, for the spool being fed; -1 keeps it still.
 */
function spool(cx: number, cy: number, color: string | null, turn: number): string {
  if (!color) return `<circle cx="${cx}" cy="${cy}" r="27" fill="none" stroke="${COLORS.dim}" stroke-width="4" stroke-dasharray="6 6"/>`;
  const ring = luminance(color) < 0.08 ? COLORS.subtext : "none";
  const angle = turn >= 0 ? (turn * 40) % 360 : 0;
  const spokes = [0, 120, 240].map((offset) =>
    `<rect x="${cx - 2.5}" y="${cy - 26}" width="5" height="15" fill="${ring === "none" ? COLORS.dark : COLORS.subtext}" transform="rotate(${angle + offset} ${cx} ${cy})"/>`
  ).join("");
  return `<circle cx="${cx}" cy="${cy}" r="29" fill="${color}" stroke="${ring}" stroke-width="2"/>
    ${spokes}<circle cx="${cx}" cy="${cy}" r="10" fill="${COLORS.dark}" stroke="${COLORS.subtext}" stroke-width="2"/>`;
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
