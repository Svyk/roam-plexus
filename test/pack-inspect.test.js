import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as inspect from "../src/packs/inspect.js";
import { closeAllSidePanels, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 100, 50), ...extra });

function rig({ elements = [rect("a")], selection = ["a"], scripted = false } = {}) {
  const doc = new FakeDoc();
  const frames = [];
  doc.defaultView = { innerWidth: 1200, requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame: () => {} };
  const s = { elements, selection, writes: [], toasts: [], frames };
  const app = { onChangeEmitter: { on: () => () => {} } };
  const ed = { app, el: { focus() {} }, outer: null };
  const env = {
    doc, scripted: () => scripted,
    editor: () => ed,
    all: () => s.elements,
    selectedIds: () => s.selection,
    measure: (text, size) => ({ width: text.length * size, height: size }),
    toast: (m) => s.toasts.push(m),
    apply: (_ed, label, next, opts) => { s.writes.push({ label, undo: opts?.undo }); s.elements = next(s.elements); return true; },
  };
  const rows = Object.fromEntries(inspect.commands(env).map((r) => [r.id, r]));
  const flush = () => { const f = frames.splice(0); for (const cb of f) cb(); };
  return { env, s, doc, rows, flush, off: inspect.setup(env) };
}
const field = (doc, key) => doc.body.findAll("plexus-ins-row").find((r) => r.getAttribute("data-field") === key);

test("one command, Inspector, opens the Inspect tab and never a scripted one", () => {
  const r = rig();
  assert.equal(inspect.id, "inspect");
  assert.deepEqual(Object.keys(r.rows), ["inspect"]);
  assert.equal(r.rows.inspect.label, "Inspector");
  assert.equal(r.rows.inspect.when, "any");
  assert.ok(r.rows.inspect.hint.length <= 60);
  r.rows.inspect.run();
  assert.equal(sidePanelHandle().activeTab(), "inspect");
  r.off();
  assert.equal(sidePanelHandle(), null);

  const scripted = rig({ scripted: true });
  scripted.rows.inspect.run();
  assert.equal(sidePanelHandle(), null);
  assert.equal(scripted.s.toasts.length, 1);
  scripted.off();
});

test("typing a value and pressing Enter writes one undoable step", () => {
  const r = rig();
  r.rows.inspect.run();
  const input = field(r.doc, "x").findAll("plexus-ins-input")[0];
  input.value = "40";
  fire(input, "input");
  fire(input, "keydown", { key: "Enter" });
  assert.equal(r.s.writes.length, 1);
  assert.equal(r.s.writes[0].label, "Set x");
  assert.equal(r.s.writes[0].undo, undefined);
  assert.equal(r.s.elements[0].x, 40);
  r.off();
});

test("an invalid entry toasts and writes nothing; the same value is a no-op", () => {
  const r = rig();
  r.rows.inspect.run();
  const input = field(r.doc, "opacity").findAll("plexus-ins-input")[0];
  input.value = "abc";
  fire(input, "input");
  fire(input, "keydown", { key: "Enter" });
  assert.equal(r.s.writes.length, 0);
  assert.equal(r.s.toasts.length, 1);
  const same = field(r.doc, "x").findAll("plexus-ins-input")[0];
  same.value = "0";
  fire(same, "input");
  fire(same, "keydown", { key: "Enter" });
  assert.equal(r.s.writes.length, 0);
  r.off();
});

test("Shift+ArrowUp steps by ten", () => {
  const r = rig();
  r.rows.inspect.run();
  const input = field(r.doc, "y").findAll("plexus-ins-input")[0];
  fire(input, "keydown", { key: "ArrowUp", shiftKey: true });
  assert.equal(r.s.elements[0].y, 10);
  r.off();
});

test("a relative +20 applies to every selected shape", () => {
  const r = rig({ elements: [rect("a", { x: 5 }), rect("b", { x: 50 })], selection: ["a", "b"] });
  r.rows.inspect.run();
  const input = field(r.doc, "x").findAll("plexus-ins-input")[0];
  input.value = "+20";
  fire(input, "input");
  fire(input, "keydown", { key: "Enter" });
  assert.deepEqual(r.s.elements.map((e) => e.x), [25, 70]);
  r.off();
});

test("scrubbing previews without history, then restores and writes one step", () => {
  const r = rig();
  r.rows.inspect.run();
  const label = field(r.doc, "x").findAll("plexus-ins-label")[0];
  const idle = r.doc.listeners.length;
  fire(label, "pointerdown", { clientX: 100, button: 0 });
  assert.ok(r.doc.listeners.length > idle);
  fire(r.doc, "pointermove", { clientX: 130 });
  r.flush();
  assert.ok(r.s.writes.length >= 1);
  assert.ok(r.s.writes.every((w) => w.undo === false));
  const previewed = r.s.elements[0].x;
  assert.notEqual(previewed, 0);
  fire(r.doc, "pointerup", {});
  const labels = r.s.writes.map((w) => `${w.label}:${w.undo}`);
  assert.equal(r.s.writes.filter((w) => w.undo === undefined).length, 1);
  assert.equal(r.s.writes.at(-1).label, "Set x");
  assert.equal(r.s.elements[0].x, previewed);
  assert.ok(labels.length >= 3);
  assert.equal(r.doc.listeners.length, idle);
  r.off();
});

test("cancelling a scrub puts the original back with no history", () => {
  const r = rig();
  r.rows.inspect.run();
  const label = field(r.doc, "x").findAll("plexus-ins-label")[0];
  fire(label, "pointerdown", { clientX: 100, button: 0 });
  fire(r.doc, "pointermove", { clientX: 160 });
  r.flush();
  fire(r.doc, "pointercancel", {});
  assert.equal(r.s.elements[0].x, 0);
  assert.ok(r.s.writes.every((w) => w.undo === false));
  r.off();
});

test("dispose closes the panel and drops the tab and its scene subscription", () => {
  const r = rig();
  r.rows.inspect.run();
  r.off();
  assert.equal(sidePanelHandle(), null);
  assert.equal(r.doc.body.findAll("plexus-sp").length, 0);
  closeAllSidePanels(r.doc);
});
