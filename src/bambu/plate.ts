import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { Client } from "basic-ftp";
import { unzipSync } from "fflate";

import type { PrinterConfig } from "../config.js";

const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024;
/** Where your own sliced projects live; searched when the printer doesn't have the job's file. */
const LOCAL_ROOTS = [join(homedir(), "Projects", "3dprinting"), join(homedir(), "Downloads")];
const LOCAL_SEARCH_DEPTH = 4;

/**
 * The slicer's picture of the plate being printed, as a PNG, or null when the job's 3MF can't be found.
 * Jobs sent over LAN or from the SD card leave their 3MF on the printer's storage; jobs sent through
 * Bambu's cloud don't, so those fall back to a 3MF of the same name in your local projects.
 */
export async function plateImage(printer: PrinterConfig, job: string, plate: number): Promise<Buffer | null> {
  if (!job) return null;
  const names = candidateNames(job);
  const fromPrinter = await printerFile(printer, names).catch(() => null);
  const bytes = fromPrinter ?? await localFile(names);
  return bytes ? pngFrom3mf(bytes, plate) : null;
}

/** Normalized file names a job's 3MF may have: the job itself, or its project without "_plate_N". */
export function candidateNames(job: string): Set<string> {
  const base = normalize(job);
  const project = base.replace(/_plate_\d+$/, "");
  return new Set([base, project]);
}

/** The plate's preview from a sliced 3MF, preferring the slicer's small version: it goes into every key image. */
export function pngFrom3mf(bytes: Uint8Array, plate: number): Buffer | null {
  const index = plate > 0 ? plate : 1;
  const wanted = [`Metadata/plate_${index}_small.png`, `Metadata/plate_${index}.png`, "Metadata/plate_1_small.png", "Metadata/plate_1.png"];
  try {
    const files = unzipSync(bytes, { filter: (file) => wanted.includes(file.name) });
    const png = wanted.map((name) => files[name]).find(Boolean);
    return png ? Buffer.from(png) : null;
  } catch {
    return null;
  }
}

function normalize(name: string): string {
  return name.toLowerCase().replace(/\.(gcode\.)?3mf$/, "").replace(/[\s-]+/g, "_");
}

async function printerFile(printer: PrinterConfig, names: Set<string>): Promise<Uint8Array | null> {
  if (!printer.host) return null;
  const client = new Client(15_000);
  try {
    // FTPS on 990, implicit TLS, same user and code as MQTT.
    await client.access({
      host: printer.host, port: 990, user: "bblp", password: printer.accessCode, secure: "implicit",
      secureOptions: { rejectUnauthorized: false }
    });
    for (const dir of ["/", "/cache"]) {
      const listing = await client.list(dir).catch(() => []);
      const match = listing.find((file) => file.isFile && /\.3mf$/i.test(file.name) && !file.name.startsWith("._") && names.has(normalize(file.name)));
      if (!match || match.size > MAX_DOWNLOAD_BYTES) continue;
      const chunks: Buffer[] = [];
      await client.downloadTo(new Writable({ write(chunk: Buffer, _encoding, callback) { chunks.push(chunk); callback(); } }), `${dir === "/" ? "" : dir}/${match.name}`);
      return new Uint8Array(Buffer.concat(chunks));
    }
    return null;
  } finally {
    client.close();
  }
}

async function localFile(names: Set<string>): Promise<Uint8Array | null> {
  for (const root of LOCAL_ROOTS) {
    const path = await findFile(root, names, LOCAL_SEARCH_DEPTH);
    if (path) return new Uint8Array(await readFile(path));
  }
  return null;
}

async function findFile(dir: string, names: Set<string>, depth: number): Promise<string | null> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const file = entries.find((entry) => entry.isFile() && /\.3mf$/i.test(entry.name) && names.has(normalize(entry.name)));
  if (file) return join(dir, file.name);
  if (depth === 0) return null;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const found = await findFile(join(dir, entry.name), names, depth - 1);
    if (found) return found;
  }
  return null;
}
