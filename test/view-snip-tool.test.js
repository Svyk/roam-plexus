import assert from "node:assert/strict";
import test from "node:test";

import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";
import { startSnipTool } from "../src/view/snip-tool.js";
import { snapTargets } from "../src/model/snip.js";
import { baseElement } from "../src/model/embeds.js";

// Screen = scene * 2 + 100 (zoom 2, canvas at 100,100).
const toScene = (x, y) => ({ x: (x - 100) / 2, y: (y - 100) / 2 });
const toScreen = (x, y) => ({ x: x * 2 + 100, y: y * 2 + 100 });
const area = { left: 100, top: 100, width: 800, height: 600 };

function open(opts = {}) {
  const doc = new FakeDoc();
  const timers = [];
  const handle = startSnipTool({ doc, area, toScene, toScreen, unitsPerPx: 0.5, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {}, ...opts });
  const overlay = doc.body.children.find((n) => n.className.includes("plexus-snip-tool"));
  return { doc, handle, overlay, timers };
}

const drag = (doc, overlay, from, to, mods = {}) => {
  fire(overlay, "pointerdown", { button: 0, clientX: from[0], clientY: from[1], pointerId: 1, ...mods });
  fire(doc, "pointermove", { clientX: to[0], clientY: to[1], ...mods });
  fire(doc, "pointerup", { button: 0, clientX: to[0], clientY: to[1], ...mods });
};

test("a drag resolves the box in scene units, shows the size, and the overlay goes after the trailing click", async () => {
  const { doc, handle, overlay, timers } = open();
  assert.ok(overlay);
  assert.equal(overlay.style.left, "100px");
  assert.equal(overlay.getAttribute("aria-label"), "Snip part of drawing");
  fire(overlay, "pointerdown", { button: 0, clientX: 120, clientY: 140, pointerId: 1 });
  fire(doc, "pointermove", { clientX: 220, clientY: 200 });
  const size = overlay.findAll("plexus-snip-size")[0];
  assert.equal(size.textContent, "50 × 30");
  assert.equal(overlay.findAll("plexus-snip-box")[0].style.width, "100px");
  fire(doc, "pointerup", { button: 0, clientX: 220, clientY: 200 });
  assert.deepEqual(await handle.promise, { x1: 10, y1: 20, x2: 60, y2: 50 });
  assert.equal(overlay.parentNode, doc.body);
  const click = fire(overlay, "click", {});
  assert.equal(click.defaultPrevented, true);
  timers.forEach((fn) => fn());
  assert.equal(overlay.parentNode, null);
  assert.equal(doc.listeners.length, 0);
});

test("Escape cancels and removes every listener and node", async () => {
  const { doc, handle, overlay } = open();
  const key = fire(doc, "keydown", { key: "Escape" });
  assert.equal(key.defaultPrevented, true);
  assert.equal(await handle.promise, null);
  assert.equal(overlay.parentNode, null);
  assert.equal(countListeners(doc.body), 0);
  assert.equal(doc.listeners.length, 0);
});

test("keys never reach the page while the tool is up", () => {
  const { doc, handle } = open();
  let reached = false;
  doc.body.addEventListener("keydown", () => { reached = true; });
  fire(doc.body, "keydown", { key: "a" });
  assert.equal(reached, false);
  handle.cancel();
});

test("Shift keeps the box square", async () => {
  const { doc, handle, overlay } = open();
  drag(doc, overlay, [100, 100], [180, 140], { shiftKey: true });
  assert.deepEqual(await handle.promise, { x1: 0, y1: 0, x2: 40, y2: 40 });
});

test("edges snap to element bounds; Alt turns snapping off", async () => {
  const targets = snapTargets([baseElement("a", "rectangle", 20, 20, 40, 40)]);
  // Element bounds 20..60 with a 4 margin: 16 and 64. Pointer ends at scene 62 (within 6 px = 3 units at zoom 2).
  let t = open({ targets });
  drag(t.doc, t.overlay, [100, 100], [224, 224]);
  assert.deepEqual(await t.handle.promise, { x1: 0, y1: 0, x2: 64, y2: 64 });
  t = open({ targets });
  drag(t.doc, t.overlay, [100, 100], [224, 224], { altKey: true });
  assert.deepEqual(await t.handle.promise, { x1: 0, y1: 0, x2: 62, y2: 62 });
});

test("holding Space moves the box instead of resizing it", async () => {
  const { doc, handle, overlay } = open();
  fire(overlay, "pointerdown", { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  fire(doc, "pointermove", { clientX: 140, clientY: 140 });
  fire(doc, "keydown", { key: " ", code: "Space" });
  fire(doc, "pointermove", { clientX: 160, clientY: 180 });
  fire(doc, "keyup", { key: " ", code: "Space" });
  fire(doc, "pointerup", { button: 0, clientX: 160, clientY: 180 });
  assert.deepEqual(await handle.promise, { x1: 10, y1: 20, x2: 30, y2: 40 });
});

test("a click with no drag keeps the tool up; a press outside cancels", async () => {
  const { doc, handle, overlay } = open();
  drag(doc, overlay, [300, 300], [302, 302]);
  assert.equal(overlay.parentNode, doc.body);
  fire(doc.body, "pointerdown", { button: 0, clientX: 5, clientY: 5 });
  assert.equal(await handle.promise, null);
});

test("no area, no tool", async () => {
  const doc = new FakeDoc();
  assert.equal(await startSnipTool({ doc, area: { left: 0, top: 0, width: 0, height: 10 }, toScene, toScreen }).promise, null);
  assert.equal(doc.body.children.length, 0);
});
