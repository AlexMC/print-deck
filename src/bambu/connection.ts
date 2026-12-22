import { randomUUID } from "node:crypto";
import mqtt, { type MqttClient } from "mqtt";

import type { PrinterConfig } from "../config.js";
import { isObject } from "../guards.js";
import { type Command, payload, type Request } from "./commands.js";
import { holdErrors, mergeReport, OFFLINE, parseState, type PrinterState, type RawReport } from "./state.js";

type Log = { info: (message: string) => void; error: (message: string) => void };

/** The printer turned a command down; with Bambu's authorization firmware that means Developer Mode is off. */
export class CommandRefusedError extends Error {}
export class PrinterOfflineError extends Error {}

const REPLY_WAIT_MS = 3000;
const EMIT_THROTTLE_MS = 200;
const RECONNECT_MS = 5000;
/** How long an HMS error has to stay before it counts; see holdErrors. */
const ERROR_HOLD_MS = 10_000;
/** CONNACK codes for a wrong password: 4 and 5 in MQTT 3.1.1, 134 and 135 in MQTT 5. */
const REFUSED_CODES = new Set([4, 5, 134, 135]);

/** One printer over its local MQTT broker (TLS on 8883, user bblp, the access code as password). */
export class PrinterConnection {
  state: PrinterState = OFFLINE;
  /** Product name from get_version, such as "Bambu Lab X1 Carbon". */
  product = "";
  /** The printer answered but turned the access code down on the last try; only a new code helps then. */
  refused = false;
  private client: MqttClient | undefined;
  private raw: RawReport = {};
  private readonly listeners = new Set<() => void>();
  private readonly replies = new Set<(section: string, body: Record<string, unknown>) => void>();
  private emitTimer: NodeJS.Timeout | undefined;
  /** When each HMS error the printer reports first came, and the timer that lets the next one through. */
  private readonly errorSince = new Map<string, number>();
  private holdTimer: NodeJS.Timeout | undefined;
  private failures = 0;

  constructor(readonly config: PrinterConfig, private readonly log: Log, private readonly onUnreachable: () => void) {}

  start(): void {
    if (this.client || !this.config.host) return;
    const client = mqtt.connect(`mqtts://${this.config.host}:8883`, {
      username: "bblp",
      password: this.config.accessCode,
      clientId: `print-deck-${randomUUID().slice(0, 8)}`,
      // Printers present a certificate from Bambu's own CA, issued to their serial number rather than their IP.
      rejectUnauthorized: false,
      connectTimeout: 10_000,
      reconnectPeriod: RECONNECT_MS,
      keepalive: 30
    });
    this.client = client;
    client.on("connect", () => {
      this.failures = 0;
      this.refused = false;
      this.log.info(`${this.config.name}: connected to ${this.config.host}`);
      client.subscribe(`device/${this.config.serial}/report`);
      void this.publish(payload({ kind: "pushall" }));
      void this.publish(payload({ kind: "version" }));
    });
    client.on("message", (_topic, buffer) => this.receive(buffer));
    client.on("close", () => {
      // A client stopped before a later start() must not take the new one's state down.
      if (this.client !== client) return;
      if (this.state.online) this.log.info(`${this.config.name}: disconnected`);
      this.raw = {};
      clearTimeout(this.emitTimer);
      if (this.state.online) this.setState(OFFLINE);
    });
    client.on("error", (error) => {
      this.failures++;
      if (this.failures === 1) this.log.error(`${this.config.name}: ${error.message}`);
      // A printer that's off fails the same way as one that refused, as far as `online` goes: the settings need to
      // tell them apart, so only a refusal asks for the code again.
      const refused = "code" in error && REFUSED_CODES.has(Number(error.code));
      if (refused !== this.refused) {
        this.refused = refused;
        for (const listener of this.listeners) listener();
      }
      // An IP that stopped answering may have moved (DHCP); let the fleet look for the printer again.
      if (this.failures === 3) this.onUnreachable();
    });
  }

  stop(): void {
    clearTimeout(this.emitTimer);
    clearTimeout(this.holdTimer);
    this.errorSince.clear();
    this.client?.end(true);
    this.client = undefined;
    this.raw = {};
    this.state = OFFLINE;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Sends a command and waits briefly for the printer's verdict. */
  async send(command: Command): Promise<void> {
    if (!this.client?.connected) throw new PrinterOfflineError(`${this.config.name} is offline`);
    const request = payload(command);
    const verdict = this.verdict(request);
    await this.publish(request);
    await verdict;
    // Ask for a fresh report so the deck shows the change without waiting for the next push.
    void this.publish(payload({ kind: "pushall" }));
  }

  /** Resolves on the printer's success reply or when none comes; rejects on a refusal. */
  private verdict({ section, name, sequence }: Request): Promise<void> {
    return new Promise((resolve, reject) => {
      const done = (finish: () => void) => {
        clearTimeout(timer);
        this.replies.delete(listener);
        finish();
      };
      const listener = (replySection: string, reply: Record<string, unknown>) => {
        if (replySection !== section || (reply.sequence_id !== sequence && reply.command !== name)) return;
        if (reply.result === undefined && reply.err_code === undefined) return;
        const failed = /fail/i.test(String(reply.result ?? "")) || Number(reply.err_code ?? 0) !== 0;
        if (!failed) return done(resolve);
        const reason = String(reply.reason ?? reply.err_code ?? "refused");
        done(() => reject(new CommandRefusedError(`${this.config.name} refused ${name}: ${reason}`)));
      };
      const timer = setTimeout(() => done(resolve), REPLY_WAIT_MS);
      this.replies.add(listener);
    });
  }

  private publish(request: Request): Promise<void> {
    const client = this.client;
    if (!client) return Promise.resolve();
    return new Promise((resolve, reject) => {
      client.publish(`device/${this.config.serial}/request`, JSON.stringify(request.body), (error) => error ? reject(error) : resolve());
    });
  }

  private receive(buffer: Buffer): void {
    let report: unknown;
    try {
      report = JSON.parse(buffer.toString("utf8"));
    } catch {
      return;
    }
    if (!isObject(report)) return;
    for (const [section, body] of Object.entries(report)) {
      if (isObject(body)) for (const reply of this.replies) reply(section, body);
    }
    const info = report.info;
    if (isObject(info) && info.command === "get_version" && Array.isArray(info.module)) {
      for (const module of info.module) {
        if (isObject(module) && typeof module.product_name === "string" && module.product_name) this.product = module.product_name;
      }
    }
    if (!isObject(report.print)) return;
    mergeReport(this.raw, report);
    clearTimeout(this.emitTimer);
    this.emitTimer = setTimeout(() => this.setState(parseState(this.raw)), EMIT_THROTTLE_MS);
  }

  private setState(parsed: PrinterState): void {
    clearTimeout(this.holdTimer);
    const held = holdErrors(parsed, this.errorSince, Date.now(), ERROR_HOLD_MS);
    this.state = held.state;
    if (held.recheckMs !== undefined) this.holdTimer = setTimeout(() => this.setState(parsed), held.recheckMs);
    for (const listener of this.listeners) listener();
  }
}
