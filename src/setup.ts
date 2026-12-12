// npm run setup: finds your printers and writes ~/.config/print-deck/printers.json.
//   Access codes come from Bambu Studio when it has them, otherwise you're asked (input is not echoed).
//   Printers keep their order and names across runs; new ones are added in name order, so P1 / P2 stay stable.
//   The plugin does the same by itself, and asks for missing codes in a Print Deck key's settings.

import { discoverPrinters } from "./bambu/discover.js";
import { configPath, loadPrinters, maskSerial, mergePrinters, savePrinters, studioAccessCodes } from "./config.js";

const existing = await loadPrinters();
const studio = studioAccessCodes();
process.stdout.write("Looking for printers on your network… ");
const found = await discoverPrinters();
console.log(`${found.size} found.`);

const codes = new Map(studio);
for (const printer of mergePrinters(existing, found, studio).needCode) {
  const code = await ask(`Access code for ${printer.name} ${maskSerial(printer.serial)} (printer screen › Network/WLAN; empty to skip): `);
  if (code) codes.set(printer.serial, code);
}
const { printers } = mergePrinters(existing, found, codes);
await savePrinters(printers);

const known = new Set(existing.map((printer) => printer.serial));
console.log(`\nWrote ${configPath}`);
for (const [index, printer] of printers.entries()) {
  const source = known.has(printer.serial) ? "kept" : studio.has(printer.serial) ? "from Bambu Studio" : "entered";
  console.log(`  P${index + 1}  ${printer.name.padEnd(8)} ${maskSerial(printer.serial)}  ${(printer.host || "not found yet").padEnd(15)}  code ${source}`);
}
if (printers.some((printer) => !printer.host)) {
  console.log("\nPrinters not found yet are looked for again while the plugin runs, for example once they're switched on.");
}
console.log("Rename a printer or change the P1/P2 order by editing the file; the plugin picks up changes by itself.");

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
