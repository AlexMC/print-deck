import { watch } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import type { Command } from "./bambu/commands.js";
import { PrinterConnection } from "./bambu/connection.js";
import { discoverPrinters } from "./bambu/discover.js";
import { plateImage } from "./bambu/plate.js";
import { OFFLINE, type PrinterState, type Stage, type Tray } from "./bambu/state.js";
import { configPath, loadPrinters, type PrinterConfig, savePrinters } from "./config.js";
import { isObject } from "./guards.js";

type Log = { info: (message: string) => void; error: (message: string) => void };

export const HISTORY_SAMPLES = 60;
const HISTORY_INTERVAL_MS = 10_000;
const DISCOVERY_COOLDOWN_MS = 60_000;
/** How often to look again for printers that aren't connected, such as one switched off when the plugin started. */
const DISCOVERY_INTERVAL_MS = 120_000;
const seenPath = join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "print-deck", "seen.json");

export type Printer = {
  config: PrinterConfig;
  state: PrinterState;
  /** When the job should end, from the printer's own estimate; null when nothing is running. */
  finishAt: number | null;
  /** Recent readings, oldest first, one every ten seconds. */
  history: { nozzle: number[]; bed: number[]; chamber: number[] };
  /** The plate's picture as a data URI, once found. */
  plate: string | null;
  /** When the printer last reported, this session; null if it hasn't. */
  seenAt: number | null;
  /** The AMS spools from its last report, kept while it's off. */
  trays: Tray[];
};

export type AlertKind = "failed" | "paused" | "error" | "finished";
export type Alert = { printer: number; kind: AlertKind };

/** A job ended or stopped for help: what the strip celebrates or warns about. */
export type FleetEvent = { printer: number; stage: Stage };

export class Fleet {
  printers: Printer[] = [];
  selected = 0;
  /** Until you pick a printer, the deck follows one that's online. */
  private chosen = false;
  private connections: PrinterConnection[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly eventListeners = new Set<(event: FleetEvent) => void>();
  private readonly plateRequests = new Map<string, Promise<string | null>>();
  /** Finished jobs you have looked at, by printer serial → job key. */
  private seen: Record<string, string> = {};
  private discovering: Promise<void> | undefined;
  private lastDiscovery = 0;
  private configText = "";
  /** Paused, the fleet holds no printer connections and looks for no printers; it starts paused, until resume(). */
  private paused = true;

  constructor(private readonly log: Log) {}

  async start(): Promise<void> {
    this.seen = await loadSeen();
    await this.reload();
    setInterval(() => this.sample(), HISTORY_INTERVAL_MS);
    setInterval(() => {
      if (this.printers.some((printer) => !printer.state.online)) void this.rediscover();
    }, DISCOVERY_INTERVAL_MS);
    // Watch the folder: saving the file replaces it, which a watch on the file itself would lose.
    await mkdir(dirname(configPath), { recursive: true });
    watch(dirname(configPath), () => void this.reload());
    // The other copy of this plugin (the Stream Deck app's, or Pocket Deck's) marks jobs seen too.
    await mkdir(dirname(seenPath), { recursive: true });
    watch(dirname(seenPath), () => void this.reloadSeen());
  }

  /** Jobs the other copy has seen are seen here too: its marks join these rather than replace them. */
  private async reloadSeen(): Promise<void> {
    const theirs = await loadSeen();
    const merged = { ...this.seen, ...theirs };
    if (JSON.stringify(merged) === JSON.stringify(this.seen)) return;
    this.seen = merged;
    this.emit();
  }

  /** Drops every printer connection; the printers read as off until resume(). */
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.connections.forEach((connection, index) => {
      connection.stop();
      this.update(index);
    });
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    for (const connection of this.connections) connection.start();
    if (this.connections.some((connection) => !connection.config.host)) void this.rediscover();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onEvent(listener: (event: FleetEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  select(index: number): void {
    if (index < 0 || index >= this.printers.length) return;
    this.chosen = true;
    if (index === this.selected) return;
    this.selected = index;
    this.emit();
  }

  get current(): Printer | undefined {
    return this.printers[this.selected];
  }

  send(index: number, command: Command): Promise<void> {
    const connection = this.connections[index];
    if (!connection) return Promise.reject(new Error("No such printer"));
    return connection.send(command);
  }

  /** What waits for you, most urgent first: failures, pauses, HMS errors, then finished jobs you haven't seen. */
  alerts(): Alert[] {
    const rank: Record<AlertKind, number> = { failed: 0, paused: 1, error: 2, finished: 3 };
    return this.printers.flatMap((printer, index): Alert[] => {
      const { stage, errors } = printer.state;
      if (stage === "failed") return [{ printer: index, kind: "failed" }];
      if (stage === "paused") return [{ printer: index, kind: "paused" }];
      if (errors.length) return [{ printer: index, kind: "error" }];
      if (stage === "finished" && this.seen[printer.config.serial] !== jobKey(printer.state)) return [{ printer: index, kind: "finished" }];
      return [];
    }).sort((left, right) => rank[left.kind] - rank[right.kind]);
  }

  /** Whether a printer's finished job has been seen: its key then stops saying it waits for you. */
  isSeen(index: number): boolean {
    const printer = this.printers[index];
    return printer?.state.stage === "finished" && this.seen[printer.config.serial] === jobKey(printer.state);
  }

  /** Marks a printer's finished job as seen, so it leaves the alerts. */
  acknowledge(index: number): void {
    const printer = this.printers[index];
    if (!printer || printer.state.stage !== "finished") return;
    const key = jobKey(printer.state);
    if (this.seen[printer.config.serial] === key) return;
    this.seen[printer.config.serial] = key;
    void saveSeen(this.seen).catch((error) => this.log.error(`Couldn't save seen jobs: ${String(error)}`));
    this.emit();
  }

  private async reload(): Promise<void> {
    const text = await readFile(configPath, "utf8").catch(() => "");
    if (text === this.configText && this.connections.length) return;
    this.configText = text;
    const configs = await loadPrinters();
    for (const connection of this.connections) connection.stop();
    this.connections = configs.map((config, index) => {
      const connection = new PrinterConnection(config, this.log, () => void this.rediscover());
      connection.subscribe(() => this.update(index));
      return connection;
    });
    this.printers = configs.map((config) => ({
      config, state: OFFLINE, finishAt: null, history: { nozzle: [], bed: [], chamber: [] }, plate: null, seenAt: null, trays: []
    }));
    this.selected = Math.min(this.selected, Math.max(0, configs.length - 1));
    this.log.info(`Printers: ${configs.map((config) => `${config.name} (${config.host || "no IP yet"})`).join(", ") || "none configured"}`);
    if (!this.paused) for (const connection of this.connections) connection.start();
    if (configs.some((config) => !config.host)) void this.rediscover();
    this.emit();
  }

  /** Finds printers without an IP, or whose IP stopped answering, by the serial in their TLS certificate. */
  private rediscover(): Promise<void> {
    if (this.paused || this.discovering || Date.now() - this.lastDiscovery < DISCOVERY_COOLDOWN_MS) return this.discovering ?? Promise.resolve();
    this.lastDiscovery = Date.now();
    this.discovering = (async () => {
      const found = await discoverPrinters();
      const configs = this.connections.map((connection) => connection.config);
      let changed = false;
      for (const config of configs) {
        const host = found.get(config.serial);
        if (host && host !== config.host) {
          this.log.info(`${config.name}: found at ${host}`);
          config.host = host;
          changed = true;
        }
      }
      // Saving reloads the fleet through the folder watch.
      if (changed) await savePrinters(configs);
    })().catch((error) => this.log.error(`Discovery failed: ${String(error)}`)).finally(() => {
      this.discovering = undefined;
    });
    return this.discovering;
  }

  private update(index: number): void {
    const printer = this.printers[index];
    const connection = this.connections[index];
    if (!printer || !connection) return;
    const previous = printer.state;
    const state = connection.state;
    printer.state = state;
    if (state.online) {
      printer.seenAt = Date.now();
      printer.trays = state.trays;
    }
    if (!this.chosen && state.online && !this.printers[this.selected]?.state.online) this.selected = index;
    const running = state.stage === "printing" || state.stage === "preparing" || state.stage === "paused";
    if (!running) printer.finishAt = null;
    else if (state.remaining !== previous.remaining || printer.finishAt === null) printer.finishAt = Date.now() + state.remaining * 60_000;
    if (state.job !== previous.job || state.plate !== previous.plate) printer.plate = null;
    if (state.online && state.job && !printer.plate) void this.loadPlate(index);
    const ended = previous.online && previous.stage !== state.stage && ["finished", "failed", "paused"].includes(state.stage);
    if (ended) for (const listener of this.eventListeners) listener({ printer: index, stage: state.stage });
    this.emit();
  }

  private async loadPlate(index: number): Promise<void> {
    const printer = this.printers[index];
    if (!printer) return;
    const key = `${printer.config.serial}|${printer.state.job}|${printer.state.plate}`;
    let request = this.plateRequests.get(key);
    if (!request) {
      request = plateImage(printer.config, printer.state.job, printer.state.plate)
        .then((png) => png ? `data:image/png;base64,${png.toString("base64")}` : null)
        .catch((error) => {
          this.log.error(`${printer.config.name}: couldn't load the plate picture: ${String(error)}`);
          return null;
        });
      this.plateRequests.set(key, request);
    }
    const image = await request;
    const current = this.printers[index];
    if (!image || !current || `${current.config.serial}|${current.state.job}|${current.state.plate}` !== key) return;
    current.plate = image;
    this.emit();
  }

  private sample(): void {
    for (const printer of this.printers) {
      if (!printer.state.online) continue;
      push(printer.history.nozzle, printer.state.nozzle.now);
      push(printer.history.bed, printer.state.bed.now);
      if (printer.state.chamber !== null) push(printer.history.chamber, printer.state.chamber);
    }
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

function jobKey(state: PrinterState): string {
  return `${state.job}|${state.plate}|${state.layers}`;
}

function push(values: number[], value: number): void {
  values.push(value);
  if (values.length > HISTORY_SAMPLES) values.shift();
}

async function loadSeen(): Promise<Record<string, string>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(seenPath, "utf8"));
    if (!isObject(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

async function saveSeen(seen: Record<string, string>): Promise<void> {
  await mkdir(dirname(seenPath), { recursive: true });
  await writeFile(`${seenPath}.tmp`, JSON.stringify(seen));
  await rename(`${seenPath}.tmp`, seenPath);
}
