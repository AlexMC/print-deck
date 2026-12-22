// Turns Bambu Lab MQTT reports into what the deck shows. Pure functions: no sockets, no clocks.
//
// Printers send a full report after "pushall" and partial ones after that (P1/A1 send only what changed),
// so reports are merged into one raw object first, then parsed.

import { isObject } from "../guards.js";

export type Stage = "offline" | "idle" | "preparing" | "printing" | "paused" | "finished" | "failed";

export type Temperature = { now: number; target: number };

export type Tray = {
  /** A1–D4 for AMS units, EXT for the external spool. */
  slot: string;
  /** #rrggbb, or null when the slot is empty. */
  color: string | null;
  /** PLA, PETG, … */
  material: string;
  /** PLA Basic, PETG HF, … */
  name: string;
  /** 0–100 when the AMS estimates it; null when unknown. */
  remain: number | null;
  active: boolean;
};

export type PrinterState = {
  online: boolean;
  stage: Stage;
  /** What a printing or paused printer is doing right now, such as HEATING BED or RUNOUT; empty while simply printing. */
  step: string;
  /** The printer stopped and waits for someone: paused, failed, or an HMS error. */
  needsYou: boolean;
  percent: number;
  /** Minutes left, as the printer estimates. */
  remaining: number;
  layer: number;
  layers: number;
  /** Job name, such as full_size_hex_spool_plate_1. */
  job: string;
  /** Plate number inside the job's 3MF. */
  plate: number;
  /** "local", "cloud", … : where the job came from. */
  source: string;
  nozzle: Temperature;
  bed: Temperature;
  /** Chamber temperature; null on printers without a chamber sensor, such as the A1 mini. */
  chamber: number | null;
  /** 1 silent, 2 standard, 3 sport, 4 ludicrous. */
  speed: number;
  light: boolean | null;
  /** Part cooling fan, 0–100. */
  fan: number;
  trays: Tray[];
  /** Relative humidity in the first AMS unit, in percent; null when the AMS doesn't report it (AMS lite). */
  humidity: number | null;
  /** Fatal and serious HMS messages, as Bambu's wiki writes them: 0300-0100-0001-0004. These need you. */
  errors: string[];
  /** Common and info HMS messages, such as 0C00-0300-0003-000B, "inspecting the first layer": not problems. */
  notices: string[];
  printError: number;
  /** How the camera streams: RTSPS (X1 with LAN live view on), JPEG frames (P1, A1), or off. */
  camera: "rtsp" | "jpeg" | "off";
};

export type RawReport = Record<string, unknown>;

/** Merges a partial report into the printer's running state: objects merge, everything else replaces. */
export function mergeReport(into: RawReport, report: RawReport): RawReport {
  for (const [key, value] of Object.entries(report)) {
    const current = into[key];
    into[key] = isObject(value) && isObject(current) ? mergeReport({ ...current }, value) : value;
  }
  return into;
}

export const OFFLINE: PrinterState = {
  online: false, stage: "offline", step: "", needsYou: false, percent: 0, remaining: 0, layer: 0, layers: 0,
  job: "", plate: 0, source: "", nozzle: { now: 0, target: 0 }, bed: { now: 0, target: 0 }, chamber: null,
  speed: 2, light: null, fan: 0, trays: [], humidity: null, errors: [], notices: [], printError: 0, camera: "off"
};

/**
 * Keeps an HMS error back until the printer has kept it `holdMs`. The A1 mini raises a fatal "Studio / Suite is not
 * compatible with this device" (0500-0500-0001-0031) for 2 seconds at a time while Bambu Studio is connected to it,
 * and withdraws it by itself; counted at once, it flashed every key red. A real fault stays, and shows `holdMs` later.
 * `since` remembers when each error first came, across reports; codes no longer reported are forgotten, so an error
 * that comes back waits again. `recheckMs` is when the next error kept back is due, if any.
 */
export function holdErrors(state: PrinterState, since: Map<string, number>, now: number, holdMs: number): { state: PrinterState; recheckMs?: number } {
  for (const code of since.keys()) if (!state.errors.includes(code)) since.delete(code);
  let recheckMs: number | undefined;
  const errors = state.errors.filter((code) => {
    const first = since.get(code) ?? now;
    since.set(code, first);
    const due = first + holdMs - now;
    if (due <= 0) return true;
    recheckMs = Math.min(recheckMs ?? due, due);
    return false;
  });
  if (errors.length === state.errors.length) return { state };
  const needsYou = state.stage === "paused" || state.stage === "failed" || errors.length > 0;
  return { state: { ...state, errors, needsYou }, ...(recheckMs === undefined ? {} : { recheckMs }) };
}

// From ha-bambulab's CURRENT_STAGE_IDS (MIT), shortened for the deck's pixel font.
const STEPS: Record<number, string> = {
  1: "LEVELING", 2: "HEATING BED", 3: "VIBRATION CAL", 4: "CHANGING", 5: "PAUSED", 6: "RUNOUT",
  7: "HEATING", 8: "EXTRUSION CAL", 9: "SCANNING BED", 10: "1ST LAYER", 11: "PLATE CHECK", 12: "LIDAR CAL",
  13: "HOMING", 14: "CLEANING", 15: "TEMP CHECK", 16: "PAUSED", 17: "COVER FELL", 18: "LIDAR CAL",
  19: "FLOW CAL", 20: "NOZZLE TEMP", 21: "BED TEMP", 22: "UNLOADING", 23: "SKIPPED STEP", 24: "LOADING",
  25: "NOISE CAL", 26: "AMS LOST", 27: "HEATBREAK FAN", 28: "CHAMBER TEMP", 29: "COOLING", 30: "PAUSED",
  31: "NOISE CAL", 32: "NOZZLE COVERED", 33: "CUTTER", 34: "1ST LAYER", 35: "NOZZLE CLOG",
  49: "HEATING CHAMBER", 50: "COOLING BED", 51: "CAL LINES", 52: "CHECKING", 54: "HEATING BED"
};

export function parseState(raw: RawReport): PrinterState {
  const print = isObject(raw.print) ? raw.print : {};
  const device = isObject(print.device) ? print.device : {};
  const stage = stageOf(String(print.gcode_state ?? ""));
  const stepId = num(print.stg_cur, -1);
  const step = stage === "printing" || stage === "paused" || stage === "preparing" ? STEPS[stepId] ?? "" : "";
  const hms = hmsMessages(print.hms);
  const printError = num(print.print_error, 0);
  // Fatal messages always need you. A serious one only when the printer stopped for it: paused or failed, or
  // showing an error on its screen (`print_error`). Bambu files advisories as serious too, and prints on through
  // them: the X1C's "filament exposure metering failed" (0C00-0300-0002-0001) only warns that its first-layer
  // inspection may be less accurate.
  const stopped = stage === "paused" || stage === "failed" || printError !== 0;
  const isError = (message: { severity: number }) => message.severity === 1 || (message.severity === 2 && stopped);
  const errors = hms.filter(isError).map((message) => message.code);
  return {
    online: true,
    stage,
    step,
    needsYou: stage === "paused" || stage === "failed" || errors.length > 0,
    percent: clamp(num(print.mc_percent, 0), 0, 100),
    remaining: Math.max(0, num(print.mc_remaining_time, 0)),
    layer: num(print.layer_num, 0),
    layers: num(print.total_layer_num, 0),
    job: String(print.subtask_name ?? "").replace(/\.(gcode\.)?3mf$|\.gcode$/i, ""),
    plate: plateNumber(print),
    source: String(print.print_type ?? ""),
    nozzle: temperature(print.nozzle_temper, print.nozzle_target_temper, extruderTemp(device)),
    bed: temperature(print.bed_temper, print.bed_target_temper, path(device, "bed", "info", "temp")),
    chamber: chamberTemp(print, device),
    speed: clamp(num(print.spd_lvl, 2), 1, 4),
    light: lightOn(print.lights_report),
    fan: Math.round((num(print.cooling_fan_speed, 0) / 15) * 100),
    trays: traysOf(print),
    humidity: humidityOf(print),
    errors,
    notices: hms.filter((message) => !isError(message)).map((message) => message.code),
    printError,
    camera: cameraOf(print)
  };
}

/** X1 printers report their RTSPS address, or "disable" when LAN live view is off; P1 and A1 report none. */
function cameraOf(print: Record<string, unknown>): PrinterState["camera"] {
  const url = path(print, "ipcam", "rtsp_url");
  if (url === undefined) return "jpeg";
  return typeof url === "string" && url.startsWith("rtsp") ? "rtsp" : "off";
}

function stageOf(state: string): Stage {
  switch (state.toUpperCase()) {
    case "PREPARE":
    case "SLICING":
    case "INIT":
      return "preparing";
    case "RUNNING":
      return "printing";
    case "PAUSE":
      return "paused";
    case "FINISH":
      return "finished";
    case "FAILED":
      return "failed";
    default:
      return "idle";
  }
}

/** Newer firmware also packs temperatures as (target << 16) | current under `device`. */
function temperature(now: unknown, target: unknown, packed: unknown): Temperature {
  if (now !== undefined) return { now: Math.round(num(now, 0)), target: Math.round(num(target, 0)) };
  const value = num(packed, 0);
  return { now: value & 0xffff, target: (value >> 16) & 0xffff };
}

function extruderTemp(device: Record<string, unknown>): unknown {
  const info = path(device, "extruder", "info");
  return Array.isArray(info) && isObject(info[0]) ? info[0].temp : undefined;
}

/** The X1C reported `chamber_temper` on older firmware and `device.ctc.info.temp` on newer. */
function chamberTemp(print: Record<string, unknown>, device: Record<string, unknown>): number | null {
  const value = path(device, "ctc", "info", "temp") ?? print.chamber_temper;
  return value === undefined ? null : Math.round(num(value, 0));
}

function lightOn(report: unknown): boolean | null {
  if (!Array.isArray(report)) return null;
  const chamber = report.find((light) => isObject(light) && light.node === "chamber_light");
  return isObject(chamber) ? chamber.mode === "on" : null;
}

function plateNumber(print: Record<string, unknown>): number {
  if (print.plate_idx !== undefined) return num(print.plate_idx, 0);
  return num(String(print.gcode_file ?? "").match(/plate_(\d+)\.gcode/)?.[1], 0);
}

function traysOf(print: Record<string, unknown>): Tray[] {
  const ams = isObject(print.ams) ? print.ams : {};
  const units = Array.isArray(ams.ams) ? ams.ams.filter(isObject) : [];
  // tray_now counts slots across units (unit × 4 + slot); 254 is the external spool, 255 none.
  const now = num(ams.tray_now, 255);
  const trays: Tray[] = [];
  for (const unit of units) {
    const unitId = num(unit.id, trays.length / 4);
    const slots = Array.isArray(unit.tray) ? unit.tray.filter(isObject) : [];
    for (const tray of slots) {
      const index = num(tray.id, 0);
      trays.push(trayOf(tray, `${String.fromCharCode(65 + unitId)}${index + 1}`, now === unitId * 4 + index));
    }
  }
  if (isObject(print.vt_tray) && print.vt_tray.tray_type) trays.push(trayOf(print.vt_tray, "EXT", now === 254));
  return trays;
}

function trayOf(tray: Record<string, unknown>, slot: string, active: boolean): Tray {
  const material = String(tray.tray_type ?? "").trim();
  const remain = num(tray.remain, -1);
  return {
    slot,
    color: material ? colorOf(tray.tray_color) : null,
    material,
    name: String(tray.tray_sub_brands ?? "").trim() || material,
    // The AMS reports 0 (or -1) when it isn't estimating, so 0 reads as unknown rather than empty.
    remain: remain > 0 && remain <= 100 ? remain : null,
    active
  };
}

function colorOf(value: unknown): string | null {
  const hex = String(value ?? "").match(/^[0-9a-f]{6}/i)?.[0];
  return hex ? `#${hex.toLowerCase()}` : null;
}

function humidityOf(print: Record<string, unknown>): number | null {
  const units = path(print, "ams", "ams");
  const raw = Array.isArray(units) && isObject(units[0]) ? units[0].humidity_raw : undefined;
  if (raw === undefined) return null;
  const percent = num(raw, -1);
  return percent >= 0 && percent <= 100 ? Math.round(percent) : null;
}

/**
 * HMS messages with their severity, the top half of `code`: 1 fatal, 2 serious, 3 common, 4 info
 * (ha-bambulab's HMS_SEVERITY_LEVELS). The printer reports routine steps at "common", such as its
 * first-layer inspection; which ones are errors, `parseState` decides.
 */
function hmsMessages(hms: unknown): Array<{ code: string; severity: number }> {
  if (!Array.isArray(hms)) return [];
  return hms.filter(isObject).map((entry) => {
    const attr = num(entry.attr, 0) >>> 0;
    const code = num(entry.code, 0) >>> 0;
    const hex = (value: number) => value.toString(16).toUpperCase().padStart(4, "0");
    return { code: [hex(attr >>> 16), hex(attr & 0xffff), hex(code >>> 16), hex(code & 0xffff)].join("-"), severity: code >>> 16 };
  });
}

function path(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isObject(current)) return undefined;
    current = current[key];
  }
  return current;
}

function num(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}
