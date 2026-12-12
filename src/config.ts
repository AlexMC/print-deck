import { readFileSync } from "node:fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { isObject } from "./guards.js";

export type PrinterConfig = {
  /** Shown on the deck, such as "A1 MINI". */
  name: string;
  serial: string;
  accessCode: string;
  /** IP address; empty until the printer is found on the network. */
  host: string;
};

/** Printers in player order: the first is P1. Kept outside the repo, readable only by you. */
export const configPath = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "print-deck", "printers.json");
const studioConfigPath = join(homedir(), "Library", "Application Support", "BambuStudio", "BambuStudio.conf");

export async function loadPrinters(path = configPath): Promise<PrinterConfig[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return [];
  }
  return parsePrinters(JSON.parse(text));
}

export function parsePrinters(value: unknown): PrinterConfig[] {
  const list = isObject(value) && Array.isArray(value.printers) ? value.printers : [];
  return list.filter(isObject).flatMap((printer) => {
    const { name, serial, accessCode, host } = printer;
    if (typeof serial !== "string" || typeof accessCode !== "string" || !serial || !accessCode) return [];
    return [{ name: typeof name === "string" && name ? name : modelName(serial), serial, accessCode, host: typeof host === "string" ? host : "" }];
  });
}

export async function savePrinters(printers: PrinterConfig[], path = configPath): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  // A temporary file per process: the Stream Deck app's copy of the plugin and Pocket Deck's may save at once.
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ printers }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}

/** A printer found on the network that isn't set up yet, because no access code is known for it. */
export type FoundPrinter = { serial: string; name: string; host: string };

/** Bambu Lab's LAN access codes are 8 letters or digits, shown on the printer's screen. */
export const ACCESS_CODE = /^[0-9A-Za-z]{8}$/;

/**
 * Folds printers found on the network (serial → IP) and known access codes (serial → code, such as Bambu Studio's) into
 * the printers already set up. Those keep their place, name and code, so P1 stays P1, and take a newly found IP; new
 * ones follow in name order. Printers found with no code come back in `needCode`.
 */
export function mergePrinters(
  existing: PrinterConfig[],
  found: Map<string, string>,
  codes: Map<string, string>
): { printers: PrinterConfig[]; needCode: FoundPrinter[] } {
  const known = new Set(existing.map((printer) => printer.serial));
  const kept = existing.map((printer) => ({ ...printer, host: found.get(printer.serial) ?? printer.host }));
  const added: PrinterConfig[] = [];
  const needCode: FoundPrinter[] = [];
  for (const serial of new Set([...found.keys(), ...codes.keys()])) {
    if (known.has(serial)) continue;
    const name = modelName(serial);
    const host = found.get(serial) ?? "";
    const accessCode = codes.get(serial);
    if (accessCode) added.push({ name, serial, accessCode, host });
    else needCode.push({ serial, name, host });
  }
  added.sort((left, right) => left.name.localeCompare(right.name));
  return { printers: [...kept, ...added], needCode };
}

/** A serial number shortened for display, such as "00M0…789": enough to tell printers apart. */
export function maskSerial(serial: string): string {
  return `${serial.slice(0, 4)}…${serial.slice(-3)}`;
}

/**
 * Access codes Bambu Studio saved for printers it connected to over LAN, by serial number.
 * Its config is JSON behind a comment line, and some versions write raw control characters into strings.
 */
export function studioAccessCodes(path = studioConfigPath): Map<string, string> {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return new Map();
  }
  const json = text.replace(/^#.*$/gm, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return new Map();
  }
  const codes = new Map<string, string>();
  for (const key of ["access_code", "user_access_code"]) {
    const table = isObject(parsed) ? parsed[key] : undefined;
    if (!isObject(table)) continue;
    for (const [serial, code] of Object.entries(table)) {
      if (typeof code === "string" && code && !codes.has(serial)) codes.set(serial, code);
    }
  }
  return codes;
}

// Serial-number prefixes of Bambu Lab printers. 00M (X1C) and 030 (A1 mini) are confirmed on the owner's printers.
const SERIAL_PREFIXES: Array<[string, string]> = [
  ["00M", "X1C"], ["00W", "X1"], ["03W", "X1E"], ["01S", "P1P"], ["01P", "P1S"], ["030", "A1 MINI"], ["039", "A1"],
  ["094", "H2D"], ["22E", "P2S"]
];

export function modelName(serial: string): string {
  return SERIAL_PREFIXES.find(([prefix]) => serial.startsWith(prefix))?.[1] ?? "PRINTER";
}
