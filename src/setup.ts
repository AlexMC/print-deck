// npm run setup: finds your printers and writes ~/.config/print-deck/printers.json.
//   Access codes come from Bambu Studio when it has them, otherwise you're asked (input is not echoed).
//   Printers keep their order and names across runs; new ones are added in name order, so P1 / P2 stay stable.

import { discoverPrinters } from "./bambu/discover.js";
import { configPath, loadPrinters, modelName, type PrinterConfig, savePrinters, studioAccessCodes } from "./config.js";

const existing = await loadPrinters();
const studio = studioAccessCodes();
process.stdout.write("Looking for printers on your network… ");
const found = await discoverPrinters();
console.log(`${found.size} found.`);

const known = new Map(existing.map((printer) => [printer.serial, printer]));
const serials = [...new Set([...existing.map((printer) => printer.serial), ...found.keys(), ...studio.keys()])];
const printers: PrinterConfig[] = [];
for (const serial of serials) {
  const previous = known.get(serial);
  const accessCode = previous?.accessCode ?? studio.get(serial) ?? await ask(`Access code for ${modelName(serial)} ${mask(serial)} (printer screen › Network/WLAN; empty to skip): `);
  if (!accessCode) continue;
  printers.push({ name: previous?.name ?? modelName(serial), serial, accessCode, host: found.get(serial) ?? previous?.host ?? "" });
}
const ordered = [
  ...printers.filter((printer) => known.has(printer.serial)),
  ...printers.filter((printer) => !known.has(printer.serial)).sort((left, right) => left.name.localeCompare(right.name))
];
await savePrinters(ordered);

console.log(`\nWrote ${configPath}`);
for (const [index, printer] of ordered.entries()) {
  const source = known.get(printer.serial) ? "kept" : studio.has(printer.serial) ? "from Bambu Studio" : "entered";
  console.log(`  P${index + 1}  ${printer.name.padEnd(8)} ${mask(printer.serial)}  ${(printer.host || "not found yet").padEnd(15)}  code ${source}`);
}
if (ordered.some((printer) => !printer.host)) {
  console.log("\nPrinters not found yet are looked for again while the plugin runs, for example once they're switched on.");
}
console.log("Rename a printer or change the P1/P2 order by editing the file; the plugin picks up changes by itself.");

function mask(serial: string): string {
  return `${serial.slice(0, 4)}…${serial.slice(-3)}`;
}

/** Reads a line without echoing it: the access code is a password. */
function ask(question: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY) return Promise.resolve("");
  process.stdout.write(question);
  input.setRawMode(true);
  input.resume();
  return new Promise((resolve) => {
    let answer = "";
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") process.exit(130);
        if (char === "\r" || char === "\n") {
          input.off("data", onData);
          input.setRawMode(false);
          input.pause();
          process.stdout.write("\n");
          resolve(answer.trim());
          return;
        }
        answer = char === "\u007f" ? answer.slice(0, -1) : answer + char;
      }
    };
    input.on("data", onData);
  });
}
