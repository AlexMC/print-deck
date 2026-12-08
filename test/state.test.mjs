import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { zipSync } from "fflate";

import { payload } from "../.preview/bambu/commands.js";
import { candidateNames, pngFrom3mf } from "../.preview/bambu/plate.js";
import { mergeReport, parseState } from "../.preview/bambu/state.js";
import { modelName, parsePrinters, studioAccessCodes } from "../.preview/config.js";
import { jobKeySvg, printerKeySvg, stripRegionSvg, trayKeySvg } from "../.preview/render.js";

const x1c = JSON.parse(readFileSync(new URL("./fixtures/x1c-printing.json", import.meta.url), "utf8"));

test("an X1C report mid-print reads as the printer showed it", () => {
  const state = parseState(structuredClone(x1c));
  assert.equal(state.stage, "printing");
  assert.equal(state.step, "", "stg_cur 0 is plain printing");
  assert.equal(state.percent, 67);
  assert.equal(state.remaining, 49);
  assert.deepEqual([state.layer, state.layers], [17, 204]);
  assert.equal(state.job, "full_size_hex_spool_plate_1");
  assert.equal(state.plate, 1);
  assert.equal(state.source, "cloud");
  assert.deepEqual(state.nozzle, { now: 245, target: 245 });
  assert.deepEqual(state.bed, { now: 70, target: 70 });
  assert.equal(state.chamber, 41, "newer X1C firmware reports the chamber under device.ctc");
  assert.equal(state.speed, 2);
  assert.equal(state.light, true);
  assert.equal(state.humidity, 47);
  assert.deepEqual(state.errors, []);
  assert.equal(state.needsYou, false);
  assert.deepEqual(state.trays.map((tray) => [tray.slot, tray.material, tray.name, tray.color, tray.remain, tray.active]), [
    ["A1", "PETG", "PETG HF", "#000000", null, true],
    ["A2", "PLA", "PLA Basic", "#c12e1f", null, false],
    ["A3", "PLA", "PLA Basic", "#000000", null, false],
    ["A4", "PLA", "PLA Matte", "#9b9ea0", null, false]
  ], "0 % from an AMS that isn't estimating reads as unknown, not empty");
});

test("partial reports update only what they carry, as P1 and A1 printers send them", () => {
  const raw = mergeReport({}, structuredClone(x1c));
  mergeReport(raw, { print: { mc_percent: 68, layer_num: 18 } });
  mergeReport(raw, { print: { gcode_state: "PAUSE", stg_cur: 6, hms: [{ attr: 0x07000300, code: 0x00010001 }] } });
  const state = parseState(raw);
  assert.deepEqual([state.percent, state.layer, state.nozzle.now], [68, 18, 245]);
  assert.equal(state.stage, "paused");
  assert.equal(state.step, "RUNOUT");
  assert.deepEqual(state.errors, ["0700-0300-0001-0001"]);
  assert.equal(state.needsYou, true);
});

test("older firmware fields and packed temperatures both read", () => {
  const packed = parseState({ print: { gcode_state: "IDLE", device: { extruder: { info: [{ temp: (220 << 16) | 180 }] }, bed: { info: { temp: (60 << 16) | 55 } } } } });
  assert.deepEqual([packed.nozzle, packed.bed], [{ now: 180, target: 220 }, { now: 55, target: 60 }]);
  assert.equal(packed.chamber, null, "the A1 mini has no chamber sensor");
  const older = parseState({ print: { gcode_state: "FINISH", chamber_temper: 33.6, ams: { tray_now: "254", ams: [] }, vt_tray: { tray_type: "TPU", tray_color: "FFFFFFFF", remain: 40 } } });
  assert.equal(older.chamber, 34);
  assert.equal(older.stage, "finished");
  assert.deepEqual(older.trays, [{ slot: "EXT", color: "#ffffff", material: "TPU", name: "TPU", remain: 40, active: true }]);
});

test("commands carry the sequence id the printer will echo", () => {
  const pause = payload({ kind: "pause" });
  assert.equal(pause.section, "print");
  assert.equal(pause.body.print.sequence_id, pause.sequence);
  assert.equal(pause.body.print.command, "pause");
  assert.equal(payload({ kind: "speed", level: 9 }).body.print.param, "4");
  assert.equal(payload({ kind: "nozzle", target: 219.6 }).body.print.param, "M104 S220\n");
  assert.equal(payload({ kind: "fan", percent: 50 }).body.print.param, "M106 P1 S128\n");
  const light = payload({ kind: "light", on: false });
  assert.deepEqual([light.section, light.body.system.led_node, light.body.system.led_mode], ["system", "chamber_light", "off"]);
});

test("printer config and Bambu Studio's saved codes", () => {
  assert.deepEqual(parsePrinters({ printers: [{ serial: "00M0ABC", accessCode: "1234" }, { serial: "", accessCode: "x" }, "junk"] }),
    [{ name: "X1C", serial: "00M0ABC", accessCode: "1234", host: "" }]);
  assert.equal(modelName("0309DA000000000"), "A1 MINI");
  const dir = mkdtempSync(join(tmpdir(), "print-deck-"));
  try {
    const conf = join(dir, "BambuStudio.conf");
    // Studio writes a comment line first and sometimes raw control characters inside strings.
    writeFileSync(conf, '# generated\n{"app": {"x": "a\u0001b"}, "access_code": {"00M0ABC": "11112222"}, "user_access_code": {"00M0ABC": "other", "0309XYZ": "33334444"}}');
    assert.deepEqual([...studioAccessCodes(conf)], [["00M0ABC", "11112222"], ["0309XYZ", "33334444"]]);
    assert.deepEqual([...studioAccessCodes(join(dir, "missing.conf"))], []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the plate picture comes from the job's 3MF, the plate's small preview first", () => {
  assert.deepEqual([...candidateNames("Full Size Hex-Spool_plate_2")], ["full_size_hex_spool_plate_2", "full_size_hex_spool"]);
  const big = new Uint8Array([1]);
  const small = new Uint8Array([2]);
  const other = new Uint8Array([3]);
  const archive = zipSync({ "Metadata/plate_2.png": big, "Metadata/plate_2_small.png": small, "Metadata/plate_1.png": other });
  assert.deepEqual([...pngFrom3mf(archive, 2)], [2]);
  assert.deepEqual([...pngFrom3mf(archive, 3)], [3], "a plate without a picture falls back to plate 1");
  assert.equal(pngFrom3mf(new Uint8Array([1, 2, 3]), 1), null);
});

test("keys and strip draw the Arcade look from printer state", () => {
  const base = { player: 2, name: "X1C", stage: "printing", step: "", percent: 50, eta: "18:40 · 49M", selected: true, flash: false, frame: 0 };
  const half = printerKeySvg(base);
  assert.match(half, /stroke-dasharray="(\d+\.\d) (\d+\.\d)"/);
  const [, lit, total] = half.match(/stroke-dasharray="(\d+\.\d) (\d+\.\d)"/).map(Number);
  assert.ok(Math.abs(lit / total - 0.5) < 0.01, "the frame lights up as far as the print has got");
  assert.match(half, />18:40 · 49M<\/text>/);
  const blink = printerKeySvg({ ...base, stage: "paused", flash: true });
  assert.match(blink, /<path d="M10 4[^"]+" fill="#f9e2af"\/>/, "a printer that needs you blinks its key in yellow");
  assert.doesNotMatch(blink, /stroke-dasharray/, "no progress frame over the blink");
  assert.doesNotMatch(printerKeySvg({ ...base, stage: "idle" }), /stroke-dasharray/);

  const tray = trayKeySvg({ tray: { slot: "A2", color: "#c12e1f", material: "PLA", name: "PLA Basic", remain: 80, active: false }, slot: "A2", printing: true, frame: 0 });
  assert.match(tray, /<circle cx="72" cy="66" r="29" fill="#c12e1f"/);
  assert.match(tray, />80%<\/text>/);
  assert.match(tray, />PLA BASIC<\/text>/);
  const black = trayKeySvg({ tray: { slot: "A1", color: "#000000", material: "PETG", name: "PETG HF", remain: null, active: true }, slot: "A1", printing: true, frame: 3 });
  assert.match(black, /r="29" fill="#000000" stroke="#a6adc8"/, "a black spool gets an outline on the black key");
  assert.doesNotMatch(black, /%<\/text>/, "no percentage when the AMS doesn't know");
  assert.match(black, /stroke="#ffffff"[^>]*stroke-dasharray="14 /, "the spool being fed has a spark running round it");

  const job = jobKeySvg({ job: "hex_spool", plate: 1, image: "data:image/png;base64,AAAA", layer: 17, layers: 204, stage: "printing" });
  assert.match(job, /<image href="data:image\/png;base64,AAAA"/);
  assert.match(job, />hex_spool<\/text>/);

  const lane = { player: 1, name: "A1 MINI", stage: "printing", step: "HEATING BED", percent: 12, eta: "21:15 · 2H 3M", selected: true };
  const gauge = { label: "NOZZLE", value: "245°", detail: "→ 250°", history: [240, 243, 245], tone: "#fab387" };
  const regions = [0, 1, 2, 3].map((region) => stripRegionSvg(region, { kind: "dash", lane, gauges: [gauge, { ...gauge, label: "BED", pending: "→70°" }, gauge] }));
  assert.match(regions[1], /viewBox="200 0 200 100"/);
  assert.match(regions[0], />12%<\/text>/);
  assert.match(regions[0], /<polyline points="212.0,/);
  assert.match(regions[0], />→70°<\/text>/, "a target being dialled shows instead of the reading");
  const feedback = stripRegionSvg(3, { kind: "scoreboard", lanes: [lane] }, { text: "DEV MODE OFF", tone: "#f38ba8" });
  assert.match(feedback, /<rect x="600" y="0" width="200" height="100" fill="#0b0b12"/);
  for (const svg of [half, tray, job, ...regions]) assert.doesNotMatch(svg, /<style|<filter|foreignObject|<script/);
});
