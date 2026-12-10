import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";
import { readFileSync } from "node:fs";

import { PACKS } from "../src/packs/index.js";
import { packCommands } from "../src/packs/registry.js";
import {
  DEFAULT_ACTIONS, LABEL_MAX, MAX_BUTTONS, barBlock, chooseActions, chooseSpot, clampSpot, createSignature, kindOf, parsePins, shortLabel, stateKey, titleOf,
} from "../src/model/selection-bar-tools.js";

const sel = (byType) => ({ open: true, count: Object.values(byType).reduce((a, b) => a + b, 0), byType });
const row = (id, label, when, extra = {}) => ({ id, label, when, run: () => {}, ...extra });

test("shortLabel: own short field, trailing ellipsis, group word, whole words, at most 14 characters", () => {
  assert.equal(shortLabel({ id: "x", label: "Anything at all here", short: "Quick" }), "Quick");
  assert.equal(shortLabel({ id: "x", label: "Space evenly…" }), "Space evenly");
  assert.equal(shortLabel({ id: "x", label: "Layout: layered right" }), "Layered right");
  assert.equal(shortLabel({ id: "x", label: "Fit text width to the page" }), "Fit text width");
  assert.equal(shortLabel({ id: "x", label: "Extraordinarily" }), "Extraordinari…");
  assert.equal(shortLabel({ id: "pack.links.link-page", label: "Link shapes to page…" }), "Link page");
  for (const label of ["Select all text on the canvas", "Pen preset to selection…", "Copy link to frame, clipped"]) {
    assert.ok(shortLabel({ id: "x", label }).length <= LABEL_MAX, label);
  }
});

test("titleOf holds label, hint and hotkey", () => {
  assert.equal(titleOf({ label: "Space evenly…", hint: "Puts equal gaps between shapes", hotkey: "Alt+E" }), "Space evenly. Puts equal gaps between shapes (Alt+E)");
  assert.equal(titleOf({ label: "Reverse arrows" }), "Reverse arrows");
});

test("kindOf: one text, image, frame, arrow or line, other shape, several, none", () => {
  assert.equal(kindOf(sel({ text: 1 })), "text");
  assert.equal(kindOf(sel({ image: 1 })), "image");
  assert.equal(kindOf(sel({ frame: 1 })), "frame");
  assert.equal(kindOf(sel({ arrow: 1 })), "line");
  assert.equal(kindOf(sel({ line: 1 })), "line");
  assert.equal(kindOf(sel({ ellipse: 1 })), "shape");
  assert.equal(kindOf(sel({ rectangle: 2 })), "several");
  assert.equal(kindOf({ open: true, count: 0, byType: {} }), null);
  assert.equal(kindOf(null), null);
});

test("parsePins: JSON text or array, strings only, no duplicates, cap 12, bad input gives []", () => {
  assert.deepEqual(parsePins('["a","b","a",3,""]'), ["a", "b"]);
  assert.deepEqual(parsePins(["x", "y"]), ["x", "y"]);
  assert.deepEqual(parsePins("nope"), []);
  assert.deepEqual(parsePins('{"a":1}'), []);
  assert.deepEqual(parsePins(undefined), []);
  assert.equal(parsePins(JSON.stringify(Array.from({ length: 20 }, (_, i) => `id${i}`))).length, 12);
});

test("chooseActions: providers first, then pinned that fit, then defaults; deduped; none that say no", () => {
  const commands = [
    row("pack.text.font-up", "Font size up", undefined),
    row("pack.text.font-down", "Font size down", undefined),
    row("pack.cards.textToBlock", "Text to block…", { min: 1, types: ["text"] }),
    row("pack.links.link-page", "Link shapes to page…", { min: 1 }),
    row("pinned.img", "Image only", { min: 1, types: ["image"] }),
    row("pinned.text", "Text only", { min: 1, types: ["text"] }),
    row("pinned.any", "Works anywhere", "any"),
  ];
  const provided = [{ id: "p1", label: "Provider one", title: "Does one", run: () => "one" }, { id: "pack.text.font-up", label: "Dup", run: () => {} }];
  const out = chooseActions({ provided, pinned: ["pinned.img", "pinned.text", "pinned.any", "missing"], commands, selection: sel({ text: 1 }) });
  assert.deepEqual(out.map((a) => a.id), ["p1", "pack.text.font-up", "pinned.text", "pack.text.font-down", "pack.cards.textToBlock"]);
  assert.equal(out[0].label, "Provider one");
  assert.equal(out[0].title, "Does one");
  assert.equal(out.length, MAX_BUTTONS);
});

test("chooseActions: a row whose when says no is never shown, defaults need no pin", () => {
  const commands = [row("pack.cards.textToBlock", "Text to block…", { min: 1, types: ["text"] }), row("pack.links.link-page", "Link shapes to page…", { min: 1 })];
  const out = chooseActions({ commands, selection: sel({ image: 1 }) });
  assert.deepEqual(out.map((a) => a.id), ["pack.links.link-page"]);
  assert.deepEqual(chooseActions({ commands, selection: { open: true, count: 0, byType: {} } }), []);
});

test("chooseActions: a click runs the command through the given runner", () => {
  const seen = [];
  const commands = [row("pack.links.link-page", "Link shapes to page…", { min: 1 })];
  const [a] = chooseActions({ commands, selection: sel({ ellipse: 1 }), run: (r) => seen.push(r.id) });
  a.run();
  assert.deepEqual(seen, ["pack.links.link-page"]);
});

test("every id in the default table is a registered command and gets a short label", () => {
  const registered = new Map(packCommands({}, { warn() {}, packs: PACKS }).map((c) => [c.id, c]));
  const core = new Set([...readFileSync(new URL("../src/extension.js", import.meta.url), "utf8").matchAll(/\bid: "([A-Za-z0-9]+)", group:/g)].map((m) => m[1]));
  for (const [kind, ids] of Object.entries(DEFAULT_ACTIONS)) {
    assert.ok(ids.length >= 3 && ids.length <= MAX_BUTTONS, kind);
    assert.equal(new Set(ids).size, ids.length, kind);
    for (const id of ids) {
      const known = registered.get(id) ?? (core.has(id) ? { id, label: id } : null);
      assert.ok(known, `${kind}: ${id} is not a registered command`);
      assert.ok(shortLabel(known).length <= LABEL_MAX, `${kind}: ${id}`);
    }
  }
});

test("createSignature: same object returns the same answer, a new object is read once", () => {
  const sig = createSignature();
  const ids = { a: true, b: false, c: true };
  const first = sig(ids);
  assert.equal(first.count, 2);
  assert.equal(first.key, "a,c,");
  assert.equal(sig(ids), first);
  assert.equal(sig({ a: true, c: true, b: false }).hash, first.hash);
  assert.notEqual(sig({ a: true, d: true }).hash, first.hash);
  assert.equal(sig({ a: true }).key, "a,");
  assert.equal(sig(null).count, 0);
  assert.equal(sig(undefined).key, "");
});

test("barBlock: every reason the bar must stay away, and null when it may show", () => {
  const sig = { count: 1, key: "a," };
  const ok = { activeTool: { type: "selection" }, cursorButton: "up" };
  assert.equal(barBlock(ok, sig), null);
  assert.equal(barBlock(null, sig), "no state");
  assert.equal(barBlock(ok, { count: 0, key: "" }), "nothing selected");
  assert.equal(barBlock({ ...ok, viewModeEnabled: true }, sig), "view mode");
  assert.equal(barBlock({ ...ok, zenModeEnabled: true }, sig), "zen mode");
  assert.equal(barBlock({ ...ok, activeTool: { type: "freedraw" } }, sig), "tool");
  assert.equal(barBlock({ ...ok, cursorButton: "down" }, sig), "pointer down");
  for (const flag of ["selectedElementsAreBeingDragged", "isResizing", "isRotating"]) assert.equal(barBlock({ ...ok, [flag]: true }, sig), "gesture", flag);
  for (const flag of ["newElement", "resizingElement", "selectionElement", "multiElement"]) assert.equal(barBlock({ ...ok, [flag]: {} }, sig), "drawing", flag);
  assert.equal(barBlock({ ...ok, editingTextElement: {} }, sig), "editing text");
  assert.equal(barBlock({ ...ok, openDialog: { name: "x" } }, sig), "dialog");
});

test("stateKey changes with the selection, the tool and each gesture flag, and with nothing else", () => {
  const sig = createSignature()({ a: true });
  const base = stateKey({ activeTool: { type: "selection" } }, sig);
  assert.equal(stateKey({ activeTool: { type: "selection" }, scrollX: 40, zoom: { value: 2 } }, sig), base);
  assert.notEqual(stateKey({ activeTool: { type: "freedraw" } }, sig), base);
  assert.notEqual(stateKey({ activeTool: { type: "selection" } }, createSignature()({ b: true })), base);
  assert.notEqual(stateKey({ activeTool: { type: "selection" }, cursorButton: "down" }, sig), base);
  assert.notEqual(stateKey({ activeTool: { type: "selection" }, viewModeEnabled: true }, sig), base);
});

test("clampSpot keeps the bar 8 px inside the canvas and never throws", () => {
  const state = { offsetLeft: 100, width: 600 };
  assert.equal(clampSpot({ x: 110, y: 10, above: true }, 200, state).x, 208);
  assert.equal(clampSpot({ x: 690, y: 10, above: true }, 200, state).x, 592);
  assert.equal(clampSpot({ x: 400, y: 10 }, 200, state).x, 400);
  assert.equal(clampSpot({ x: 5, y: 10 }, 900, state).x, 400);
  assert.deepEqual(clampSpot({ x: 5, y: 10 }, 0, state), { x: 5, y: 10 });
  assert.equal(clampSpot(null, 100, state), null);
});

test("the selection signature of 200 selected ids is fast when the same object comes back", () => {
  const ids = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`e${i}`, true]));
  const sig = createSignature();
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    for (let i = 0; i < 1000; i += 1) stateKey({ activeTool: { type: "selection" } }, sig(ids));
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(20), `took ${best} ms`);
});

const SEL = { minX: 100, minY: 300, maxX: 150, maxY: 340 };
const ST = { zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, scrollX: 0, scrollY: 0, width: 1000, height: 800 };
const WIN = { width: 1400, height: 900 };
const BAR = { width: 100, height: 40 };
const TODAY = { x: 125, y: 292, above: true };
const choose = (obstacles, over = {}) => chooseSpot({ spot: TODAY, bounds: SEL, state: ST, size: BAR, win: WIN, obstacles, ...over });

test("chooseSpot keeps today's spot when nothing is in the way, and returns null without a spot", () => {
  assert.deepEqual(choose([]), { x: 125, y: 292, above: true });
  assert.deepEqual(choose([{ left: 600, top: 0, right: 900, bottom: 100 }]), { x: 125, y: 292, above: true });
  assert.equal(choose([], { spot: null }), null);
});

test("chooseSpot goes below when the spot above is covered, then above shifted right, then below shifted right", () => {
  const above = { left: 0, top: 240, right: 300, bottom: 300 };
  assert.deepEqual(choose([above]), { x: 125, y: 348, above: false });
  const both = [{ left: 0, top: 240, right: 300, bottom: 400 }];
  assert.deepEqual(choose(both), { x: 358, y: 292, above: true });
  const tall = [{ left: 0, top: 240, right: 300, bottom: 400 }, { left: 300, top: 240, right: 500, bottom: 300 }];
  assert.deepEqual(choose(tall), { x: 558, y: 292, above: true });
  const stairs = [{ left: 0, top: 240, right: 300, bottom: 400 }, ...[350, 500, 650, 800].map((left) => ({ left, top: 240, right: left + 110, bottom: 300 }))];
  assert.deepEqual(choose(stairs), { x: 358, y: 348, above: false });
});

test("chooseSpot keeps today's spot when nothing is free, and rejects boxes outside the window", () => {
  assert.deepEqual(choose([{ left: 0, top: 0, right: 1400, bottom: 900 }]), { x: 125, y: 292, above: true });
  assert.deepEqual(choose([{ left: 0, top: 240, right: 300, bottom: 300 }], { win: { width: 1400, height: 360 } }), { x: 358, y: 292, above: true });
  const high = chooseSpot({ spot: { x: 125, y: 20, above: true }, bounds: { minX: 100, minY: 28, maxX: 150, maxY: 60 }, state: ST, size: BAR, win: WIN, obstacles: [{ left: 0, top: 0, right: 300, bottom: 10 }] });
  assert.deepEqual(high, { x: 125, y: 68, above: false });
});

test("chooseSpot ignores empty obstacle boxes and a bar with no size", () => {
  assert.deepEqual(choose([{ left: 0, top: 240, right: 0, bottom: 300 }, null]), { x: 125, y: 292, above: true });
  assert.deepEqual(choose([{ left: 0, top: 240, right: 300, bottom: 300 }], { size: { width: 0, height: 0 } }), { x: 125, y: 292, above: true });
});
