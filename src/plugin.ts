import streamDeck, {
  action,
  type DialAction,
  type DialDownEvent,
  type DialRotateEvent,
  type DialUpEvent,
  DeviceType,
  type KeyAction,
  type KeyDownEvent,
  type KeyUpEvent,
  SingletonAction,
  type TouchTapEvent,
  type WillAppearEvent,
  type WillDisappearEvent
} from "@elgato/streamdeck";
import { AttentionBoard, AttentionPublisher, type BoardItem, type Level, openItem } from "deck-attention";
// The SDK sends a property-inspector message only while its inspector shows; Pocket Deck's glances need the raw command.
import { connection } from "../node_modules/@elgato/streamdeck/dist/plugin/connection.js";
import { setTimeout as sleep } from "node:timers/promises";

import { CameraFeed } from "./bambu/camera.js";
import type { Command } from "./bambu/commands.js";
import { CommandRefusedError, PrinterOfflineError } from "./bambu/connection.js";
import type { Stage } from "./bambu/state.js";
import { ACCESS_CODE, maskSerial } from "./config.js";
import { type Alert, Fleet, type Printer } from "./fleet.js";
import type { DialGlance, Glance, Tone } from "./glance.js";
import { isObject } from "./guards.js";
import {
  COLORS,
  type GaugeView,
  type JobKeyView,
  keyGlance,
  keySvg,
  type KeyView,
  type LaneView,
  type PrinterKeyView,
  SETUP_HINT,
  stripGlance,
  stripRegionSvg,
  type StripView,
  type TextKeyView
} from "./render.js";

const PROFILE = "profiles/Print Deck+";
const PLUGIN = "me.alexcarvalho.printdeck";
const STREAM_DECK_LINKS = "streamdeck://plugins/message";
/** Pocket Deck sets its own deep-link prefix when it runs this plugin. */
const POCKET_LINKS = process.env.POCKET_DECK_LINKS;
/** How other plugins open this deck's alerts: a passive deep link, so Stream Deck stays in the background. */
const OPEN_LINK = `${POCKET_LINKS || STREAM_DECK_LINKS}/${PLUGIN}/attention/open?ref={ref}&streamdeck=hidden`;
/** Pocket Deck sets 0 when it runs this copy alongside Stream Deck's, which publishes. */
const PUBLISH = process.env.POCKET_DECK_PUBLISH !== "0";
const HOLD_MS = 650;
const STOP_HOLD_MS = 2000;
const TICK_MS = 1000;
const BLINK_MS = 700;
const TAKEOVER_MS = 6000;
const CLEAR_MS = 10_000;
const FEEDBACK_MS = 1600;
const CONTROLS_IDLE_MS = 30_000;
/** The camera goes back to the dashboard by itself after this long. */
const CAMERA_MS = 5 * 60_000;
const TARGET_SEND_DELAY_MS = 900;
const PROFILE_SWITCH_GRACE_MS = 1500;
const SPEED_NAMES = ["", "SILENT", "STD", "SPORT", "LUDICROUS"];
/** What each dial does, by position, for Stream Deck's and Pocket Deck's hints. */
const DIAL_TRIGGERS: Array<{ rotate: string; push: string; touch: string }> = [
  { rotate: "Printer", push: "One or both; hold: go back", touch: "One printer or both" },
  { rotate: "Nozzle °C", push: "Heater off", touch: "One printer or both" },
  { rotate: "Bed °C", push: "Heater off", touch: "One printer or both" },
  { rotate: "Speed", push: "Light", touch: "One printer or both" }
];

const fleet = new Fleet({
  info: (message) => streamDeck.logger.info(message),
  error: (message) => streamDeck.logger.error(message)
});

// ---- Deck state shared by the keys and dials

let controls: { printer: number; until: number } | null = null;
/** The live picture spread over the keys and the strip; any press ends it. */
let camera: { printer: number; feed: CameraFeed; until: number } | null = null;
let stripMode: "dash" | "scoreboard" = "dash";
let takeover: { view: StripView; until: number } | null = null;
let alertCursor = -1;
/** The alert the strip shows now, so holding Alerts opens it. */
let shownAlert: AlertEntry | null = null;
/** The STAGE CLEAR on the strip now, and when it will have been seen. */
let clearing: { printer: number; timer: NodeJS.Timeout } | null = null;
let frame = 0;
let blinkOn = false;
const dialFeedback = new Map<number, { text: string; tone: string; until: number }>();
const keyFeedback = new Map<string, { kind: "ok" | "error"; label: string; until: number }>();
/** Targets being dialled in, per printer, before they're sent. */
const pending = new Map<string, number>();
const pendingTimers = new Map<string, NodeJS.Timeout>();
const lastImage = new Map<string, string>();
/** The glance last sent to Pocket Deck for each action, as JSON. */
const lastGlance = new Map<string, string>();

const keys = new Set<KeyAction>();
const dials = new Set<DialAction>();

type KeyRole =
  | { kind: "printer"; index: number }
  | { kind: "job" }
  | { kind: "alerts" }
  | { kind: "tray"; index: number }
  | { kind: "control"; name: ControlName }
  | { kind: "none" };
type ControlName = "pause" | "stop" | "light" | "speed" | "preheat" | "cool" | "back";

const HOME_LAYOUT: KeyRole[][] = [
  [{ kind: "printer", index: 0 }, { kind: "printer", index: 1 }, { kind: "job" }, { kind: "alerts" }],
  [{ kind: "tray", index: 0 }, { kind: "tray", index: 1 }, { kind: "tray", index: 2 }, { kind: "tray", index: 3 }]
];
const CONTROLS_LAYOUT: KeyRole[][] = [
  [{ kind: "control", name: "pause" }, { kind: "control", name: "stop" }, { kind: "control", name: "light" }, { kind: "alerts" }],
  [{ kind: "control", name: "speed" }, { kind: "control", name: "preheat" }, { kind: "control", name: "cool" }, { kind: "control", name: "back" }]
];

function roleOf(key: KeyAction): KeyRole {
  const at = key.coordinates;
  if (!at) return { kind: "none" };
  return (controls ? CONTROLS_LAYOUT : HOME_LAYOUT)[at.row]?.[at.column] ?? { kind: "none" };
}

// ---- Rendering

function renderAll(): void {
  for (const key of keys) void renderKey(key);
  for (const dial of dials) void renderDial(dial);
}

async function renderKey(key: KeyAction): Promise<void> {
  await drawKey(key, keyView(key));
}

/** Stream Deck redraws a key on every setImage, so unchanged images aren't sent again. */
async function drawKey(key: KeyAction, view: KeyView): Promise<void> {
  const data = `data:image/svg+xml;base64,${Buffer.from(keySvg(view)).toString("base64")}`;
  if (lastImage.get(key.id) !== data) {
    lastImage.set(key.id, data);
    await key.setImage(data);
  }
  await publishGlance(key, () => keyGlance(view));
}

/**
 * Under Pocket Deck, tells it what a key or dial means, after drawing it, whenever that changed. Never under the
 * Stream Deck app, which would hand the message to a property inspector.
 */
async function publishGlance(action: KeyAction | DialAction, glance: () => Glance | DialGlance | null): Promise<void> {
  if (!POCKET_LINKS) return;
  const value = glance();
  const json = JSON.stringify(value);
  if (lastGlance.get(action.id) === json) return;
  lastGlance.set(action.id, json);
  await connection.send({ event: "sendToPropertyInspector", context: action.id, payload: { pocketDeck: { glance: value } } });
}

function keyView(key: KeyAction): KeyView {
  const feedback = keyFeedback.get(key.id);
  if (feedback && feedback.until > Date.now()) return { kind: "text", view: { label: feedback.label, feedback: feedback.kind } };
  if (camera) {
    const at = key.coordinates;
    return { kind: "camera", tile: at ? camera.feed.keys[at.row * 4 + at.column] ?? null : null };
  }
  const role = roleOf(key);
  switch (role.kind) {
    case "printer": {
      const printer = fleet.printers[role.index];
      return printer ? { kind: "printer", view: printerView(printer, role.index) } : { kind: "blank" };
    }
    case "job":
      return fleet.current ? { kind: "job", view: jobView(fleet.current) } : { kind: "blank" };
    case "alerts":
      return alertsView("ALERTS");
    case "tray": {
      const printer = fleet.current;
      const offline = !printer?.state.online;
      // A printer that's off keeps showing the spools it last reported, dimmed.
      const trays = (offline ? printer?.trays : printer?.state.trays) ?? [];
      const tray = trays[role.index] ?? null;
      return {
        kind: "tray",
        view: { tray, slot: tray?.slot ?? `SLOT ${role.index + 1}`, offline, frame, feeding: Boolean(tray?.active) && printer?.state.stage === "printing" }
      };
    }
    case "control":
      return { kind: "text", view: controlView(role.name) };
    case "none":
      return { kind: "blank" };
  }
}

function printerView(printer: Printer, index: number): PrinterKeyView {
  const { state } = printer;
  return {
    player: index + 1,
    name: printer.config.name,
    stage: state.stage,
    step: state.step,
    percent: state.percent,
    eta: etaText(printer),
    selected: fleet.printers.length > 1 && index === fleet.selected,
    flash: blinkOn && fleet.needsYou(index),
    needsYou: fleet.needsYou(index),
    seen: fleet.isSeen(index),
    frame,
    image: printer.plate,
    filament: activeFilament(printer)
  };
}

function jobView(printer: Printer): JobKeyView {
  const { state } = printer;
  return {
    job: state.job, plate: state.plate, image: printer.plate, layer: state.layer, layers: state.layers, stage: state.stage,
    filament: activeFilament(printer)
  };
}

/** The colour of the spool feeding the printer, when the AMS says which. */
function activeFilament(printer: Printer): string | null {
  return printer.state.trays.find((tray) => tray.active)?.color ?? null;
}

const ALERT_WORDS: Record<Alert["kind"], string> = { failed: "GAME OVER", paused: "PAUSED", error: "HMS ERROR", finished: "CLEAR!" };
const ALERT_TONES: Record<Alert["kind"], string> = { failed: COLORS.red, paused: COLORS.yellow, error: COLORS.red, finished: COLORS.green };

// ---- Alerts: this deck's printers first, then what other sources publish to deck-attention

type AlertEntry = { kind: "printer"; alert: Alert } | { kind: "remote"; item: BoardItem };

const LEVEL_WORDS: Record<Level, string> = { "needs-you": "NEEDS YOU", failed: "FAILED", done: "DONE", info: "INFO" };
const LEVEL_TONES: Record<Level, string> = { "needs-you": COLORS.yellow, failed: COLORS.red, done: COLORS.green, info: COLORS.blue };

const board = new AttentionBoard({ exclude: [PLUGIN] });
/** Only while a Stream Deck+ is connected: otherwise Pocket Deck runs its own copy, which owns the source file. */
let publisher: AttentionPublisher | undefined;
let plusConnected = false;
/** When each printer's current alert started, for other decks to order by. */
const alertSince = new Map<string, string>();

function alertEntries(): AlertEntry[] {
  return [
    ...fleet.alerts().map((alert): AlertEntry => ({ kind: "printer", alert })),
    ...board.items.map((item): AlertEntry => ({ kind: "remote", item }))
  ];
}

/**
 * A count of alerts: on the Alerts key, all of them, this deck's and other decks'; on Open Print Deck, only the
 * printers', so one item never lights up two decks' keys on the same profile.
 */
function alertsView(label: string, entries: AlertEntry[] = alertEntries()): KeyView {
  const top = entries[0];
  const urgent = (entry: AlertEntry) => entry.kind === "printer" ? entry.alert.kind !== "finished" : entry.item.level === "needs-you" || entry.item.level === "failed";
  const levels = new Set(entries.map((entry) => entry.kind === "printer" ? ALERT_LEVELS[entry.alert.kind] : LEVEL_GLANCES[entry.item.level]));
  return {
    kind: "count",
    view: {
      label,
      count: entries.length,
      detail: !top ? "ALL CLEAR" : top.kind === "printer" ? `P${top.alert.printer + 1} ${ALERT_WORDS[top.alert.kind]}` : `${top.item.sourceName} ${LEVEL_WORDS[top.item.level]}`,
      tone: !top ? COLORS.grey : top.kind === "printer" ? ALERT_TONES[top.alert.kind] : LEVEL_TONES[top.item.level],
      flash: blinkOn && entries.some(urgent),
      level: GLANCE_URGENCY.find((level) => levels.has(level)) ?? "idle"
    }
  };
}

/** What alerts mean to Pocket Deck's skins, most urgent first. */
const GLANCE_URGENCY: Tone[] = ["blocked", "error", "done", "info"];
const ALERT_LEVELS: Record<Alert["kind"], Tone> = { failed: "error", paused: "blocked", error: "error", finished: "done" };
const LEVEL_GLANCES: Record<Level, Tone> = { "needs-you": "blocked", failed: "error", done: "done", info: "info" };

function entryView(entry: AlertEntry): StripView {
  if (entry.kind === "printer") return { ...alertView(entry.alert), ...(entry.alert.kind === "error" ? { action: "HOLD TO DISMISS" } : {}) };
  const { item } = entry;
  return {
    kind: "message", heading: `${item.sourceName} · ${LEVEL_WORDS[item.level]}`, title: item.title, detail: item.detail ?? "", tone: LEVEL_TONES[item.level],
    // Only items some deck can open get the hint; the rest are just shown.
    ...(item.openUrl ? { action: "HOLD ALERTS" } : {})
  };
}

/** Holding Alerts: a printer here is selected, and its HMS errors dismissed; another source's item is opened by its owner. */
async function openEntry(entry: AlertEntry, key: KeyAction): Promise<void> {
  if (entry.kind === "printer") {
    fleet.select(entry.alert.printer);
    if (entry.alert.kind === "error") {
      fleet.dismissErrors(entry.alert.printer);
      showFeedback({ key }, "ok", "DISMISSED");
      return;
    }
    fleet.acknowledge(entry.alert.printer);
    return;
  }
  try {
    await openBoardItem(entry.item);
    showFeedback({ key }, "ok", "OPENED");
  } catch (error) {
    streamDeck.logger.error(`Couldn't open ${entry.item.sourceName} item: ${String(error)}`);
    showFeedback({ key }, "error", "CAN'T OPEN");
  }
}

/** Under Pocket Deck, another deck's Stream Deck link opens that deck's Pocket Deck copy instead. */
function openBoardItem(item: BoardItem): Promise<void> {
  const prefix = `${STREAM_DECK_LINKS}/`;
  if (!POCKET_LINKS || !item.openUrl?.startsWith(prefix)) return openItem(item);
  return openItem({ ...item, openUrl: `${POCKET_LINKS}/${item.openUrl.slice(prefix.length)}` });
}

/** This deck's printer alerts, as deck-attention items for other decks. */
function publishAttention(): void {
  const alerts = fleet.alerts();
  const current = new Set<string>();
  publisher?.publish(alerts.flatMap((alert) => {
    const printer = fleet.printers[alert.printer];
    if (!printer) return [];
    const key = `${printer.config.serial}:${alert.kind}`;
    current.add(key);
    if (!alertSince.has(key)) alertSince.set(key, new Date().toISOString());
    const view = alertView(alert);
    return [{
      id: printer.config.serial,
      level: alert.kind === "failed" ? "failed" : alert.kind === "finished" ? "done" : "needs-you",
      title: `P${alert.printer + 1} ${printer.config.name}`,
      detail: view.kind === "message" ? [view.title, view.detail].filter(Boolean).join(" · ") : "",
      since: alertSince.get(key),
      color: ALERT_TONES[alert.kind],
      ref: printer.config.serial
    }];
  }));
  for (const key of alertSince.keys()) if (!current.has(key)) alertSince.delete(key);
}

/**
 * The printers and the bus are this copy's only while a Stream Deck+ is connected. Without one, Pocket Deck runs its
 * own copy of the plugin, so this one lets go of the printers (MQTT, camera, plate downloads) and the bus.
 */
function followStreamDeckPlus(): void {
  const connected = streamDeck.devices.find((item) => item.type === DeviceType.StreamDeckPlus && item.isConnected) !== undefined;
  if (connected === plusConnected) return;
  plusConnected = connected;
  if (connected) {
    streamDeck.logger.info("Stream Deck+ connected: connecting to the printers");
    if (PUBLISH) {
      publisher = new AttentionPublisher(PLUGIN, "Print Deck", { handles: { [PLUGIN]: OPEN_LINK } });
      publishAttention();
    }
    fleet.resume();
  } else {
    streamDeck.logger.info("No Stream Deck+ connected: leaving the printers and the bus to Pocket Deck");
    // A closed publisher can't reopen; the next connect makes a new one.
    publisher?.close();
    publisher = undefined;
    stopCamera();
    fleet.pause();
  }
}

/** Another deck asked to open one of this deck's alerts: show Print Deck+ with that printer. */
function openFromElsewhere(serial: string): void {
  const index = fleet.printers.findIndex((printer) => printer.config.serial === serial);
  if (index < 0) return;
  const device = streamDeck.devices.find((item) => item.type === DeviceType.StreamDeckPlus && item.isConnected);
  if (device) void streamDeck.profiles.switchToProfile(device.id, PROFILE);
  fleet.select(index);
  const alert = fleet.alerts().find((item) => item.printer === index);
  if (alert) {
    showTakeover(alertView(alert));
    if (alert.kind === "finished") fleet.acknowledge(index);
  }
}

function controlView(name: ControlName): TextKeyView {
  const printer = controls ? fleet.printers[controls.printer] : undefined;
  const stage = printer?.state.stage ?? "offline";
  const running = stage === "printing" || stage === "paused" || stage === "preparing";
  const context = printer ? `P${(controls?.printer ?? 0) + 1} ${printer.config.name}` : "";
  switch (name) {
    case "pause":
      return stage === "paused"
        ? { label: "RESUME", context, tone: COLORS.yellow, glyph: "▶" }
        : { label: "PAUSE", context, tone: COLORS.yellow, disabled: !running, glyph: "‖" };
    case "stop":
      return { label: "HOLD TO STOP", context, danger: true, disabled: !running, glyph: "■" };
    case "light":
      return { label: printer?.state.light ? "LIGHT OFF" : "LIGHT ON", context, tone: COLORS.yellow, glyph: "☀" };
    case "speed":
      return { label: SPEED_NAMES[printer?.state.speed ?? 2] ?? "STD", context: "SPEED", tone: COLORS.blue, disabled: stage !== "printing", glyph: "»" };
    case "preheat":
      return { label: "PREHEAT PLA", context: "220° / 60°", tone: COLORS.peach, disabled: running, glyph: "♨" };
    case "cool":
      return { label: "COOL DOWN", context: "HEATERS OFF", tone: COLORS.blue, disabled: running, glyph: "❄" };
    case "back":
      return { label: "BACK", context: "HOME", tone: COLORS.accent, glyph: "‹" };
  }
}

async function renderDial(dial: DialAction): Promise<void> {
  const region = dial.coordinates?.column ?? 0;
  const feedback = dialFeedback.get(region);
  const live = feedback && feedback.until > Date.now() ? feedback : undefined;
  const view = stripView();
  const data = `data:image/svg+xml;base64,${Buffer.from(stripRegionSvg(region, view, live)).toString("base64")}`;
  if (lastImage.get(dial.id) !== data) {
    lastImage.set(dial.id, data);
    await dial.setFeedback({ "full-canvas": data });
  }
  // The first dial speaks for the strip in Pocket Deck's status line; the others add nothing to it.
  if (region === 0) await publishGlance(dial, () => stripGlance(view));
}

function stripView(): StripView {
  if (!fleet.printers.length) return { kind: "setup", title: "NO PRINTERS", detail: SETUP_HINT };
  if (camera) {
    const printer = fleet.printers[camera.printer];
    const progress = printer?.state.stage === "printing" ? ` ${Math.round(printer.state.percent)}%` : "";
    return { kind: "camera", tiles: camera.feed.dials, title: `P${camera.printer + 1} ${printer?.config.name ?? ""}${progress}` };
  }
  if (takeover && takeover.until > Date.now()) return takeover.view;
  takeover = null;
  if (stripMode === "scoreboard") return { kind: "scoreboard", lanes: fleet.printers.map((printer, index) => laneView(printer, index)) };
  const printer = fleet.current;
  if (!printer) return { kind: "scoreboard", lanes: [] };
  if (!printer.state.online) {
    return {
      kind: "offline", name: `P${fleet.selected + 1} ${printer.config.name}`,
      detail: printer.seenAt ? `Last seen ${clock(printer.seenAt)}; it reconnects when it's back.` : "Switch it on: the deck finds it by itself."
    };
  }
  return { kind: "dash", lane: laneView(printer, fleet.selected), gauges: gauges(printer) };
}

function laneView(printer: Printer, index: number): LaneView {
  return {
    player: index + 1, name: printer.config.name, stage: printer.state.stage, step: printer.state.step,
    percent: printer.state.percent, eta: etaText(printer), selected: fleet.printers.length > 1 && index === fleet.selected
  };
}

function gauges(printer: Printer): [GaugeView, GaugeView, GaugeView] {
  const { state, history } = printer;
  const serial = printer.config.serial;
  const heater = (label: string, value: { now: number; target: number }, values: number[], key: string): GaugeView => {
    const dialled = pending.get(`${serial}:${key}`);
    return {
      label,
      value: state.online ? `${value.now}°` : "--",
      detail: value.target ? `→ ${value.target}°` : "OFF",
      history: values,
      tone: value.target ? COLORS.peach : COLORS.blue,
      pending: dialled === undefined ? undefined : dialled ? `→${dialled}°` : "→OFF"
    };
  };
  const speed = SPEED_NAMES[state.speed] ?? "STD";
  const third: GaugeView = state.chamber !== null
    ? { label: "CHAMBER", value: `${state.chamber}°`, detail: `${speed}${state.light ? " · LIGHT" : ""}`, history: history.chamber, tone: COLORS.green }
    : { label: "SPEED", value: speed, detail: `FAN ${state.fan}%`, history: [], tone: COLORS.accent };
  return [heater("NOZZLE", state.nozzle, history.nozzle, "nozzle"), heater("BED", state.bed, history.bed, "bed"), third];
}

function etaText(printer: Printer): string {
  const { state } = printer;
  if (!state.online) return printer.seenAt ? `SEEN ${clock(printer.seenAt)}` : "TURN IT ON";
  if (state.stage === "finished" || state.stage === "failed") return state.job;
  if (printer.finishAt === null) return "";
  const hours = Math.floor(state.remaining / 60);
  const minutes = state.remaining % 60;
  return `${clock(printer.finishAt)} · ${hours ? `${hours}H ` : ""}${minutes}M`;
}

function clock(time: number): string {
  const at = new Date(time);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

function startCamera(index: number, key: KeyAction): void {
  const printer = fleet.printers[index];
  if (!printer?.state.online) return showFeedback({ key }, "error", "PRINTER OFF");
  camera?.feed.stop();
  const feed = new CameraFeed(printer.config, printer.state.camera, scheduleRender, (reason) => {
    if (camera?.feed !== feed) return;
    camera = null;
    streamDeck.logger.error(`${printer.config.name} camera: ${reason}`);
    showFeedback({ key }, "error", reason);
  });
  camera = { printer: index, feed, until: Date.now() + CAMERA_MS };
  feed.start();
  renderAll();
}

function stopCamera(): void {
  if (!camera) return;
  camera.feed.stop();
  camera = null;
  renderAll();
}

// ---- Commands and feedback

async function command(index: number, sent: Command, source: { key?: KeyAction; region?: number }, done?: string): Promise<void> {
  try {
    await fleet.send(index, sent);
    if (done) showFeedback(source, "ok", done);
  } catch (error) {
    const label = error instanceof CommandRefusedError ? "DEV MODE OFF" : error instanceof PrinterOfflineError ? "OFFLINE" : "FAILED";
    streamDeck.logger.error(String(error));
    showFeedback(source, "error", label);
  }
}

function showFeedback(source: { key?: KeyAction; region?: number }, kind: "ok" | "error", label: string): void {
  const until = Date.now() + FEEDBACK_MS;
  if (kind === "error") {
    // Stream Deck's own sign that an action failed, as Elgato asks, under the message saying why.
    if (source.key) void source.key.showAlert();
    for (const dial of dials) if (source.region !== undefined && (dial.coordinates?.column ?? 0) === source.region) void dial.showAlert();
  }
  if (source.key) keyFeedback.set(source.key.id, { kind, label, until });
  if (source.region !== undefined) dialFeedback.set(source.region, { text: label, tone: kind === "ok" ? COLORS.green : COLORS.red, until });
  renderAll();
  setTimeout(renderAll, FEEDBACK_MS + 50);
}

function showTakeover(view: StripView, ms = TAKEOVER_MS): void {
  takeover = { view, until: Date.now() + ms };
  renderAll();
  setTimeout(renderAll, ms + 50);
}

/**
 * A finished print waits for you until you've seen its STAGE CLEAR, as a finished Rex pane waits until you look at
 * it: shown to its end while Print Deck+'s strip is in view (on the deck, or in Pocket Deck) and not under the
 * camera, it counts as seen. One that finished out of sight plays its STAGE CLEAR when the strip is back.
 */
function showClear(printer: number): void {
  const name = `P${printer + 1} ${fleet.printers[printer]?.config.name ?? ""}`;
  const job = fleet.printers[printer]?.state.job ?? "";
  showTakeover({ kind: "clear", title: "STAGE CLEAR", detail: `${name} · ${job}`, tone: COLORS.green }, CLEAR_MS);
  if (clearing) clearTimeout(clearing.timer);
  clearing = {
    printer,
    timer: setTimeout(() => {
      clearing = null;
      if (dials.size && !camera) fleet.acknowledge(printer);
      else clearUnseen();
    }, CLEAR_MS)
  };
}

/** The strip is in view: a finished print nobody has seen yet (it finished out of sight, or before this started) plays its STAGE CLEAR. */
function clearUnseen(): void {
  if (clearing || !dials.size || camera) return;
  const unseen = fleet.alerts().find((alert) => alert.kind === "finished");
  if (unseen) showClear(unseen.printer);
}

function enterControls(index: number): void {
  if (!fleet.printers[index]) return;
  controls = { printer: index, until: Date.now() + CONTROLS_IDLE_MS };
  fleet.select(index);
  renderAll();
}

function leaveControls(): void {
  controls = null;
  renderAll();
}

/** Dials a heater target; sends it once the dial rests. */
function dialTarget(region: number, key: "nozzle" | "bed", ticks: number): void {
  const printer = fleet.current;
  if (!printer) return;
  const id = `${printer.config.serial}:${key}`;
  const max = key === "nozzle" ? 300 : 110;
  const start = pending.get(id) ?? printer.state[key].target;
  const next = Math.min(max, Math.max(0, start + ticks * 5));
  pending.set(id, next);
  clearTimeout(pendingTimers.get(id));
  pendingTimers.set(id, setTimeout(() => {
    pending.delete(id);
    pendingTimers.delete(id);
    void command(fleet.selected, key === "nozzle" ? { kind: "nozzle", target: next } : { kind: "bed", target: next }, { region }, next ? `SET ${next}°` : "OFF");
  }, TARGET_SEND_DELAY_MS));
  renderAll();
}

function alertView(alert: Alert): StripView {
  const printer = fleet.printers[alert.printer];
  const name = `P${alert.printer + 1} ${printer?.config.name ?? ""}`;
  const state = printer?.state;
  const detail = alert.kind === "error" ? state?.errors[0] ?? "" : state?.step || state?.job || "";
  const title = alert.kind === "finished" ? state?.job ?? "" : alert.kind === "paused" ? state?.step || "PAUSED" : alert.kind === "error" ? `${state?.errors.length ?? 0} HMS ERROR` : "PRINT FAILED";
  return { kind: "message", heading: `${name} · ${ALERT_WORDS[alert.kind]}`, title, detail, tone: ALERT_TONES[alert.kind] };
}

// ---- Actions

@action({ UUID: "me.alexcarvalho.printdeck.key" })
class DeckKey extends SingletonAction {
  private readonly downAt = new Map<string, number>();
  private readonly holdTimers = new Map<string, NodeJS.Timeout>();
  private readonly held = new Set<string>();

  override onWillAppear(event: WillAppearEvent): void {
    if (!event.action.isKey()) return;
    keys.add(event.action);
    lastImage.delete(event.action.id);
    void renderKey(event.action);
  }

  override onWillDisappear(event: WillDisappearEvent): void {
    for (const key of keys) if (key.id === event.action.id) keys.delete(key);
  }

  override onKeyDown(event: KeyDownEvent): void {
    const key = event.action;
    if (!key.isKey() || camera) return;
    const role = roleOf(key);
    this.downAt.set(key.id, Date.now());
    this.held.delete(key.id);
    if (controls) controls.until = Date.now() + CONTROLS_IDLE_MS;
    const holdMs = role.kind === "control" && role.name === "stop" ? STOP_HOLD_MS : role.kind === "printer" || role.kind === "alerts" ? HOLD_MS : 0;
    if (!holdMs) return;
    this.holdTimers.set(key.id, setTimeout(() => {
      this.holdTimers.delete(key.id);
      this.held.add(key.id);
      if (role.kind === "printer") enterControls(role.index);
      else if (role.kind === "alerts") {
        const showing = takeover !== null && takeover.until > Date.now() ? shownAlert : null;
        const entry = showing ?? alertEntries()[0];
        if (entry) void openEntry(entry, key);
      } else if (controls) void command(controls.printer, { kind: "stop" }, { key }, "STOPPED");
    }, holdMs));
  }

  override async onKeyUp(event: KeyUpEvent): Promise<void> {
    const key = event.action;
    if (!key.isKey()) return;
    if (camera) return stopCamera();
    clearTimeout(this.holdTimers.get(key.id));
    this.holdTimers.delete(key.id);
    if (this.held.delete(key.id)) return;
    const role = roleOf(key);
    switch (role.kind) {
      case "printer":
        if (!fleet.printers[role.index]) return;
        fleet.select(role.index);
        fleet.acknowledge(role.index);
        return;
      case "job":
        return startCamera(fleet.selected, key);
      case "alerts": {
        const entries = alertEntries();
        if (!entries.length) {
          shownAlert = null;
          showTakeover({ kind: "message", heading: "ALERTS", title: "All clear", detail: "", tone: COLORS.green }, 2500);
          return;
        }
        alertCursor = (alertCursor + 1) % entries.length;
        const entry = entries[alertCursor];
        shownAlert = entry;
        showTakeover(entryView(entry));
        if (entry.kind === "printer") {
          fleet.select(entry.alert.printer);
          if (entry.alert.kind === "finished") fleet.acknowledge(entry.alert.printer);
        }
        return;
      }
      case "tray": {
        const tray = fleet.current?.state.trays[role.index];
        if (!tray?.color) return;
        const left = tray.remain === null ? "AMOUNT UNKNOWN" : `${tray.remain}% LEFT`;
        showTakeover({ kind: "message", heading: `${tray.slot} · ${tray.material}${tray.active ? " · FEEDING" : ""}`, title: tray.name, detail: left, tone: tray.color }, 4000);
        return;
      }
      case "control":
        return this.control(role.name, key);
      case "none":
        return;
    }
  }

  private async control(name: ControlName, key: KeyAction): Promise<void> {
    if (!controls) return;
    const index = controls.printer;
    const state = fleet.printers[index]?.state;
    if (!state) return;
    const running = state.stage === "printing" || state.stage === "paused" || state.stage === "preparing";
    switch (name) {
      case "pause":
        if (!running) return showFeedback({ key }, "error", "NOT PRINTING");
        return command(index, { kind: state.stage === "paused" ? "resume" : "pause" }, { key }, state.stage === "paused" ? "RESUMED" : "PAUSED");
      case "stop":
        return showFeedback({ key }, "error", "HOLD 2 SEC");
      case "light":
        return command(index, { kind: "light", on: !state.light }, { key });
      case "speed":
        if (state.stage !== "printing") return showFeedback({ key }, "error", "NOT PRINTING");
        return command(index, { kind: "speed", level: (state.speed % 4) + 1 }, { key });
      case "preheat":
        if (running) return showFeedback({ key }, "error", "PRINTING");
        await command(index, { kind: "nozzle", target: 220 }, { key });
        return command(index, { kind: "bed", target: 60 }, { key }, "HEATING");
      case "cool":
        if (running) return showFeedback({ key }, "error", "PRINTING");
        await command(index, { kind: "nozzle", target: 0 }, { key });
        return command(index, { kind: "bed", target: 0 }, { key }, "COOLING");
      case "back":
        return leaveControls();
    }
  }
}

@action({ UUID: "me.alexcarvalho.printdeck.dial" })
class DeckDial extends SingletonAction {
  private readonly holdTimers = new Map<string, NodeJS.Timeout>();
  private readonly held = new Set<string>();

  override onWillAppear(event: WillAppearEvent): void {
    if (!event.action.isDial()) return;
    dials.add(event.action);
    lastImage.delete(event.action.id);
    void renderDial(event.action);
    // One action serves all four dials; each says what it does where it sits.
    void event.action.setTriggerDescription(DIAL_TRIGGERS[event.action.coordinates?.column ?? 0]);
    clearUnseen();
  }

  override onWillDisappear(event: WillDisappearEvent): void {
    for (const dial of dials) if (dial.id === event.action.id) dials.delete(dial);
  }

  override onDialRotate(event: DialRotateEvent): void {
    if (camera) return stopCamera();
    const region = event.action.coordinates?.column ?? 0;
    const ticks = event.payload.ticks;
    takeover = null;
    switch (region) {
      case 0: {
        const count = fleet.printers.length;
        if (count) fleet.select((((fleet.selected + ticks) % count) + count) % count);
        return renderAll();
      }
      case 1:
        return dialTarget(region, "nozzle", ticks);
      case 2:
        return dialTarget(region, "bed", ticks);
      case 3: {
        const printer = fleet.current;
        if (!printer) return;
        if (printer.state.stage !== "printing") return showFeedback({ region }, "error", "NOT PRINTING");
        const level = Math.min(4, Math.max(1, printer.state.speed + Math.sign(ticks)));
        if (level !== printer.state.speed) void command(fleet.selected, { kind: "speed", level }, { region }, SPEED_NAMES[level]);
        return;
      }
    }
  }

  override onDialDown(event: DialDownEvent): void {
    const dial = event.action;
    this.held.delete(dial.id);
    if (camera || (dial.coordinates?.column ?? 0) !== 0) return;
    this.holdTimers.set(dial.id, setTimeout(() => {
      this.holdTimers.delete(dial.id);
      this.held.add(dial.id);
      void this.leaveProfile(dial);
    }, HOLD_MS));
  }

  override async onDialUp(event: DialUpEvent): Promise<void> {
    const dial = event.action;
    clearTimeout(this.holdTimers.get(dial.id));
    this.holdTimers.delete(dial.id);
    if (this.held.delete(dial.id)) return;
    if (camera) return stopCamera();
    const region = dial.coordinates?.column ?? 0;
    const printer = fleet.current;
    switch (region) {
      case 0:
        stripMode = stripMode === "dash" ? "scoreboard" : "dash";
        takeover = null;
        return renderAll();
      case 1:
      case 2: {
        if (!printer) return;
        if (printer.state.stage === "printing") return showFeedback({ region }, "error", "PRINTING");
        const target: Command = region === 1 ? { kind: "nozzle", target: 0 } : { kind: "bed", target: 0 };
        return command(fleet.selected, target, { region }, "OFF");
      }
      case 3:
        if (!printer) return;
        return command(fleet.selected, { kind: "light", on: !printer.state.light }, { region }, printer.state.light ? "LIGHT OFF" : "LIGHT ON");
    }
  }

  override onTouchTap(event: TouchTapEvent): void {
    if (camera) return stopCamera();
    if (event.payload.hold) return;
    stripMode = stripMode === "dash" ? "scoreboard" : "dash";
    takeover = null;
    renderAll();
  }

  /** Stream Deck goes back only from a profile the plugin opened; otherwise the dial says how to come in. */
  private async leaveProfile(dial: DialAction): Promise<void> {
    await streamDeck.profiles.switchToProfile(dial.device.id);
    await sleep(PROFILE_SWITCH_GRACE_MS);
    if ([...dials].some((item) => item.id === dial.id)) showFeedback({ region: 0 }, "error", "NO WAY BACK");
  }
}

/** For other profiles: the printer that matters most right now, and a press to open Print Deck+. */
@action({ UUID: "me.alexcarvalho.printdeck.open" })
class OpenDeckKey extends SingletonAction {
  override onWillAppear(event: WillAppearEvent): void {
    if (!event.action.isKey()) return;
    openKeys.add(event.action);
    lastImage.delete(event.action.id);
    void renderOpenKey(event.action);
  }

  override onWillDisappear(event: WillDisappearEvent): void {
    for (const key of openKeys) if (key.id === event.action.id) openKeys.delete(key);
  }

  override async onKeyDown(event: KeyDownEvent): Promise<void> {
    if (event.action.device.type !== DeviceType.StreamDeckPlus) return;
    await streamDeck.profiles.switchToProfile(event.action.device.id, PROFILE);
  }
}

const openKeys = new Set<KeyAction>();

async function renderOpenKey(key: KeyAction): Promise<void> {
  const rank: Record<Stage, number> = { failed: 0, paused: 1, printing: 2, preparing: 3, finished: 4, idle: 5, offline: 6 };
  const best = fleet.printers
    .map((printer, index) => ({ printer, index }))
    .sort((left, right) => rank[left.printer.state.stage] - rank[right.printer.state.stage])[0];
  // A printer waiting on you wins; otherwise the printer that matters most.
  const printerAlerts = alertEntries().filter((entry) => entry.kind === "printer");
  const view: KeyView = printerAlerts.length
    ? alertsView("PRINT DECK", printerAlerts)
    : best
      ? { kind: "printer", view: { ...printerView(best.printer, best.index), selected: false } }
      : { kind: "text", view: { label: "PRINT DECK", context: "SETUP", glyph: "⚙", info: true } };
  await drawKey(key, view);
}

// ---- Printer setup, in a Print Deck key's settings (its property inspector, setup.html)

type SetupRequest = { kind: "find" } | { kind: "code"; serial: string; accessCode: string };

function setupRequest(payload: unknown): SetupRequest | null {
  const request = isObject(payload) ? payload.printDeckSetup : undefined;
  if (!isObject(request)) return null;
  if (request.kind === "find") return { kind: "find" };
  if (request.kind === "code" && typeof request.serial === "string" && typeof request.accessCode === "string") {
    return { kind: "code", serial: request.serial, accessCode: request.accessCode.trim() };
  }
  return null;
}

/** What the settings show: the printers set up, those found that need an access code, and whether a search runs. */
function setupState() {
  return {
    printDeckSetup: {
      searching: fleet.searching,
      printers: fleet.printers.map((printer, index) => ({
        player: `P${index + 1}`,
        name: printer.config.name,
        serial: printer.config.serial,
        masked: maskSerial(printer.config.serial),
        host: printer.config.host,
        online: printer.state.online,
        refused: printer.refused
      })),
      needCode: fleet.needCode.map((printer) => ({ ...printer, masked: maskSerial(printer.serial) }))
    }
  };
}

let lastSetupState = "";

/** Sends the setup to the settings when they show and whenever it changes; nothing goes out while they're closed. */
function sendSetupState(force = false): void {
  if (!streamDeck.ui.action) return;
  const state = setupState();
  const text = JSON.stringify(state);
  if (!force && text === lastSetupState) return;
  lastSetupState = text;
  void streamDeck.ui.sendToPropertyInspector(state);
}

streamDeck.ui.onDidAppear(() => sendSetupState(true));
streamDeck.ui.onSendToPlugin((event) => {
  const request = setupRequest(event.payload);
  if (!request) return;
  if (request.kind === "find") {
    void fleet.findPrinters().catch((error) => streamDeck.logger.error(`Couldn't look for printers: ${String(error)}`));
  } else if (ACCESS_CODE.test(request.accessCode)) {
    void fleet.setAccessCode(request.serial, request.accessCode).catch((error) => streamDeck.logger.error(`Couldn't save the access code: ${String(error)}`));
  }
});
fleet.subscribe(() => sendSetupState());

// ---- Wiring

let renderQueued = false;
function scheduleRender(): void {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => {
    renderQueued = false;
    renderAll();
    for (const key of openKeys) void renderOpenKey(key);
  }, 80);
}

fleet.subscribe(() => {
  publishAttention();
  clearUnseen();
  scheduleRender();
});
board.subscribe(() => {
  streamDeck.logger.info(`deck-attention: ${board.items.length} item(s) from other decks`);
  scheduleRender();
});
streamDeck.system.onDidReceiveDeepLink((event) => {
  const ref = event.url.queryParameters.get("ref");
  streamDeck.logger.info(`Deep link ${event.url.path} for ${ref ?? "nothing"}`);
  if (event.url.path === "/attention/open" && ref) openFromElsewhere(ref);
});
fleet.onEvent(({ printer, stage }) => {
  const config = fleet.printers[printer]?.config;
  const name = `P${printer + 1} ${config?.name ?? ""}`;
  const job = fleet.printers[printer]?.state.job ?? "";
  if (stage === "finished") showClear(printer);
  else if (stage === "failed") showTakeover({ kind: "clear", title: "GAME OVER", detail: `${name} · ${job}`, tone: COLORS.red }, CLEAR_MS);
  else showTakeover(alertView({ printer, kind: "paused" }), CLEAR_MS);
});

setInterval(() => {
  frame++;
  if (controls && controls.until < Date.now()) controls = null;
  if (camera && (camera.until < Date.now() || !fleet.printers[camera.printer]?.state.online)) stopCamera();
  scheduleRender();
}, TICK_MS);
setInterval(() => {
  const wasOn = blinkOn;
  blinkOn = !blinkOn && fleet.printers.some((_, index) => fleet.needsYou(index));
  if (blinkOn !== wasOn) scheduleRender();
}, BLINK_MS);

streamDeck.actions.registerAction(new DeckKey());
streamDeck.actions.registerAction(new DeckDial());
streamDeck.actions.registerAction(new OpenDeckKey());
streamDeck.devices.onDeviceDidConnect(() => followStreamDeckPlus());
streamDeck.devices.onDeviceDidDisconnect(() => followStreamDeckPlus());
// Pocket Deck forgets a glance when its action disappears; the next appearance sends it again.
streamDeck.actions.onWillDisappear((event) => lastGlance.delete(event.action.id));
void streamDeck.connect();
void fleet.start().catch((error) => streamDeck.logger.error(`Couldn't start: ${String(error)}`));
board.start();
