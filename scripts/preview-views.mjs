// The decks the README previews and the Marketplace pictures draw: an X1C mid-print (a real report, its serial and
// identifiers removed) and an A1 mini heating up. Needs the renderers built into .preview/ (npm run preview does it).
import { readFileSync } from "node:fs";

import { parseState } from "../.preview/bambu/state.js";
import { blankKeySvg, countKeySvg, jobKeySvg, printerKeySvg, stripRegionSvg, textKeySvg, trayKeySvg } from "../.preview/render.js";

const x1c = parseState(JSON.parse(readFileSync("test/fixtures/x1c-printing.json", "utf8")));
x1c.trays[0].remain = 62;
x1c.trays[1].remain = 85;
x1c.trays[3].remain = 14;
const a1 = parseState({
  print: {
    gcode_state: "RUNNING", stg_cur: 2, mc_percent: 0, mc_remaining_time: 123, layer_num: 0, total_layer_num: 96,
    subtask_name: "controller_shelf_support", nozzle_temper: 140, nozzle_target_temper: 220, bed_temper: 48, bed_target_temper: 60,
    spd_lvl: 2, cooling_fan_speed: "0", lights_report: [{ node: "chamber_light", mode: "on" }],
    ams: { tray_now: "1", ams: [{ id: "0", tray: [
      { id: "0", tray_type: "PLA", tray_sub_brands: "PLA Basic", tray_color: "FFFFFFFF", remain: 100 },
      { id: "1", tray_type: "PLA", tray_sub_brands: "PLA Matte", tray_color: "F2A33AFF", remain: 47 },
      { id: "2" },
      { id: "3", tray_type: "PETG", tray_sub_brands: "PETG HF", tray_color: "2850E0FF", remain: 0 }
    ] }] }
  }
});
const plate = `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M10 72 50 56 90 72 50 88Z" fill="#45475a"/><path d="M50 40 70 50 70 64 50 74 30 64 30 50Z" fill="#9b9ea0"/><path d="M50 40 70 50 50 60 30 50Z" fill="#c6c8ca"/><circle cx="50" cy="50" r="5" fill="#45475a"/></svg>`).toString("base64")}`;

const printers = [
  { player: 1, name: "A1 MINI", state: a1, eta: "16:52 · 2H 3M" },
  { player: 2, name: "X1C", state: x1c, eta: "15:20 · 49M" }
];
const lane = (printer, selected) => ({ player: printer.player, name: printer.name, stage: printer.state.stage, step: printer.state.step, percent: printer.state.percent, eta: printer.eta, selected });
const printerKey = (printer, selected) => printerKeySvg({ ...lane(printer, selected), flash: false, frame: 0 });

const history = (from, to) => Array.from({ length: 40 }, (_, index) => Math.round(from + (to - from) * Math.min(1, index / 25) + Math.sin(index) * 1.5));
const home = [
  printerKey(printers[0], false),
  printerKey(printers[1], true),
  jobKeySvg({ job: x1c.job, plate: x1c.plate, image: plate, layer: x1c.layer, layers: x1c.layers, stage: x1c.stage }),
  countKeySvg({ label: "ALERTS", count: 1, detail: "P1 CLEAR!", tone: "#a6e3a1", flash: false }),
  ...x1c.trays.slice(0, 4).map((tray) => trayKeySvg({ tray, slot: tray.slot, feeding: tray.active, offline: false, frame: 0 }))
];
const controls = [
  textKeySvg({ label: "PAUSE", context: "P2 X1C", tone: "#f9e2af" }),
  textKeySvg({ label: "HOLD TO STOP", context: "P2 X1C", danger: true }),
  textKeySvg({ label: "LIGHT OFF", context: "P2 X1C", tone: "#f9e2af" }),
  countKeySvg({ label: "ALERTS", count: 0, detail: "ALL CLEAR", tone: "#7f849c", flash: false }),
  textKeySvg({ label: "STD", context: "SPEED", tone: "#89b4fa" }),
  textKeySvg({ label: "PREHEAT PLA", context: "220° / 60°", tone: "#fab387", disabled: true }),
  textKeySvg({ label: "COOL DOWN", context: "HEATERS OFF", tone: "#89b4fa", disabled: true }),
  textKeySvg({ label: "BACK", context: "HOME", tone: "#cba6f7" })
];
const gauges = [
  { label: "NOZZLE", value: "245°", detail: "→ 245°", history: history(30, 245), tone: "#fab387" },
  { label: "BED", value: "70°", detail: "→ 70°", history: history(25, 70), tone: "#fab387" },
  { label: "CHAMBER", value: "41°", detail: "STD · LIGHT", history: history(28, 41), tone: "#a6e3a1" }
];
export const views = {
  home: { keys: home, strip: { kind: "dash", lane: lane(printers[1], true), gauges } },
  both: { keys: home, strip: { kind: "scoreboard", lanes: printers.map((printer, index) => lane(printer, index === 1)) } },
  controls: { keys: controls, strip: { kind: "dash", lane: lane(printers[1], true), gauges } },
  clear: { keys: [printerKeySvg({ ...lane(printers[0], false), stage: "finished", eta: "controller_shelf_support", flash: false, frame: 0 }), ...home.slice(1)], strip: { kind: "clear", title: "STAGE CLEAR", detail: "P1 A1 MINI · controller_shelf_support", tone: "#a6e3a1" } },
  // The A1 mini switched off and selected: a dark cabinet, its last spools dimmed, the strip saying it's off.
  offline: {
    keys: [
      printerKeySvg({ ...lane(printers[0], true), stage: "offline", eta: "SEEN 09:42", flash: false, frame: 0 }),
      printerKey(printers[1], false),
      jobKeySvg({ job: "", plate: 0, image: null, layer: 0, layers: 0, stage: "offline" }),
      countKeySvg({ label: "ALERTS", count: 0, detail: "ALL CLEAR", tone: "#7f849c", flash: false }),
      ...a1.trays.slice(0, 4).map((tray, index) => trayKeySvg({ tray, slot: tray.slot ?? `SLOT ${index + 1}`, feeding: false, offline: true, frame: 0 }))
    ],
    strip: { kind: "offline", name: "P1 A1 MINI", detail: "Last seen 09:42; it reconnects when it's back." }
  }
};

/** A whole Stream Deck + as the plugin draws it, 800 × 466: keys 144 px on a 160 px pitch, the strip in four quarters. */
export function device(keys, strip) {
  const placedKeys = keys.map((svg, index) => place(svg ?? blankKeySvg(), 88 + (index % 4) * 160, 18 + Math.floor(index / 4) * 160)).join("\n");
  const placedStrip = [0, 1, 2, 3].map((region) => place(stripRegionSvg(region, strip), region * 200, 348)).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="466" viewBox="0 0 800 466">
    <rect width="800" height="466" rx="28" fill="#101015"/>
    ${placedKeys}
    <rect y="342" width="800" height="112" rx="10" fill="#050507"/>
    ${placedStrip}
  </svg>`;
}

// Each key is its own image: nested inline, the keys' gradients would share ids and the first key's would tint them all.
function place(svg, x, y) {
  const width = /width="(\d+)"/.exec(svg)?.[1];
  const height = /height="(\d+)"/.exec(svg)?.[1];
  return `<image x="${x}" y="${y}" width="${width}" height="${height}" href="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}"/>`;
}
