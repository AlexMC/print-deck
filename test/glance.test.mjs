import assert from "node:assert/strict";
import { test } from "node:test";

import { keyGlance, stripGlance } from "../.preview/render.js";

const plate = "data:image/png;base64,iVBORw0KGgo=";
const x1c = {
  player: 2, name: "X1C", stage: "printing", step: "", percent: 67, eta: "15:20 · 49M", selected: false, flash: false,
  needsYou: false, seen: false, frame: 3, image: plate, filament: "#d9dde3"
};
const printer = (view) => keyGlance({ kind: "printer", view: { ...x1c, ...view } });
const tray = (view) => keyGlance({ kind: "tray", view: { slot: "A1", feeding: false, offline: false, frame: 0, ...view } });

test("a printer's glance follows its stage", () => {
  assert.deepEqual(printer({}), {
    tag: "p2 x1c", title: "X1C", state: "67%", detail: "Ends 15:20 · 49m", tone: "working", glyph: "67%",
    icon: { kind: "progress", value: 0.67, image: plate }
  });
  assert.deepEqual(printer({ frame: 9, flash: true }), printer({}), "animation ticks and the blink don't resend");
  assert.deepEqual(printer({ image: null }).icon, { kind: "progress", value: 0.67, color: "#d9dde3" }, "no plate picture: the part in the filament's colour");
  assert.deepEqual(printer({ image: `data:image/png;base64,${"A".repeat(600 * 1024)}` }).icon.color, "#d9dde3", "a picture too big for Pocket Deck isn't sent");
  assert.deepEqual(printer({ step: "HEATING BED" }).detail, "Heating bed · Ends 15:20 · 49m");

  assert.deepEqual(printer({ stage: "finished", eta: "full_size_hex_spool_plate_1", needsYou: false }), {
    tag: "p2 x1c", title: "X1C", state: "CLEAR PLATE", detail: "full_size_hex_spool_plate_1", tone: "done", glyph: "✓",
    icon: { kind: "printer", color: "#d9dde3" }
  });
  const seen = printer({ stage: "finished", eta: "full_size_hex_spool_plate_1", seen: true });
  assert.deepEqual([seen.state, seen.tone], ["CLEAR PLATE", "idle"], "seen, a finished print no longer waits for you");
  assert.deepEqual(printer({ stage: "offline", eta: "SEEN 14:20", image: null, filament: null }), {
    tag: "p2 x1c", title: "X1C", state: "OFF", detail: "Seen 14:20", tone: "off", glyph: "⏻"
  });
  const paused = printer({ stage: "paused", step: "RUNOUT", needsYou: true });
  assert.deepEqual([paused.state, paused.tone, paused.blink], ["PAUSED", "blocked", true]);
  const failed = printer({ stage: "failed", eta: "benchy", needsYou: true });
  assert.deepEqual([failed.state, failed.tone, failed.glyph, failed.blink], ["FAILED", "error", "✕", true]);
  const hms = printer({ needsYou: true });
  assert.deepEqual([hms.tone, hms.blink, hms.detail], ["error", true, "HMS error · Ends 15:20 · 49m"]);
  assert.deepEqual([printer({ stage: "idle", eta: "" }).tone, printer({ stage: "idle", eta: "" }).detail], ["idle", undefined]);
});

test("spools show their colour and how much is left, when the AMS knows", () => {
  assert.deepEqual(tray({ slot: "A3", tray: { slot: "A3", color: "#26262e", material: "PLA", name: "PLA Basic", remain: null, active: false } }), {
    tag: "a3", title: "PLA Basic", state: "—", detail: "PLA · amount unknown", tone: "idle", glyph: "?",
    icon: { kind: "spool", color: "#26262e", level: null }
  });
  const feeding = tray({ feeding: true, tray: { slot: "A1", color: "#d9dde3", material: "PETG", name: "PETG HF", remain: 62, active: true } });
  assert.deepEqual([feeding.state, feeding.tone, feeding.glyph, feeding.icon.level], ["62%", "working", "62%", 0.62]);
  assert.equal(tray({ slot: "SLOT 2", tray: null }).tone, "empty");
  assert.equal(tray({ slot: "SLOT 2", tray: null, offline: true }).tone, "off");
});

test("plate, alerts and text keys", () => {
  assert.deepEqual(keyGlance({ kind: "job", view: { job: "full_size_hex_spool_plate_1", plate: 1, image: null, layer: 17, layers: 204, stage: "printing", filament: "#d9dde3" } }), {
    tag: "plate 1", title: "full size hex spool", state: "L 17/204", detail: "full_size_hex_spool_plate_1", tone: "info", glyph: "▦",
    icon: { kind: "part", color: "#d9dde3" }
  });
  assert.deepEqual(keyGlance({ kind: "count", view: { label: "ALERTS", count: 2, detail: "P1 GAME OVER", tone: "#f38ba8", flash: true, level: "error" } }), {
    tag: "alerts", title: "Alerts", state: "2 WAITING", detail: "P1 GAME OVER", tone: "error", glyph: "2", summary: true
  });
  assert.deepEqual(keyGlance({ kind: "count", view: { label: "ALERTS", count: 0, detail: "ALL CLEAR", tone: "#7f849c", flash: false, level: "idle" } }), {
    tag: "alerts", title: "Alerts", state: "CLEAR", tone: "idle", glyph: "0", summary: true
  });
  assert.deepEqual(keyGlance({ kind: "text", view: { label: "COOL DOWN", context: "HEATERS OFF", glyph: "❄", disabled: true } }), {
    tag: "print", title: "COOL DOWN", state: "HEATERS OFF", tone: "idle", glyph: "❄"
  });
  assert.equal(keyGlance({ kind: "text", view: { label: "STOPPED", feedback: "ok" } }).tone, "done");
  assert.equal(keyGlance({ kind: "blank" }), null);
  assert.equal(keyGlance({ kind: "camera", tile: null }), null);
});

test("the first dial's glance is the printer's live line", () => {
  const lane = { player: 2, name: "X1C", stage: "printing", step: "", percent: 67, eta: "", selected: false };
  const gauge = (label, value) => ({ label, value, detail: "", history: [], tone: "#fff" });
  const dash = { kind: "dash", lane, gauges: [gauge("NOZZLE", "245°"), gauge("BED", "70°"), gauge("CHAMBER", "41°")] };
  assert.deepEqual(stripGlance(dash), { line: "P2 X1C 67% · nozzle 245° · bed 70°" }, "parts that don't fit in 40 characters drop off");
  assert.deepEqual(stripGlance({ kind: "scoreboard", lanes: [{ ...lane, player: 1, name: "A1 MINI", stage: "finished" }, lane] }), { line: "P1 A1 MINI done · P2 X1C 67%" });
  assert.ok(stripGlance({ kind: "message", heading: "P1 A1 MINI · GAME OVER", title: "PRINT FAILED", detail: "", tone: "#fff" }).line.length <= 40);
});
