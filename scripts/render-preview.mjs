// Renders the deck as it looks with an X1C mid-print (a real report) and an A1 mini heating up,
// to artifacts/preview/*.svg and .png (needs rsvg-convert).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

import { device, views } from "./preview-views.mjs";

const out = "artifacts/preview";
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const [name, view] of Object.entries(views)) {
  writeFileSync(`${out}/${name}.svg`, device(view.keys, view.strip));
  execFileSync("rsvg-convert", ["-w", "1000", `${out}/${name}.svg`, "-o", `${out}/${name}.png`]);
}
console.log(`Wrote ${Object.keys(views).map((name) => `${out}/${name}.png`).join(", ")}`);
