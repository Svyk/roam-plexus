import assert from "node:assert/strict";
import test from "node:test";

import { asOwn } from "../src/host/library-watch.js";
import * as library from "../src/packs/library.js";
import { fakeGraph } from "./helpers-library-graph.js";

const rect = (id, x = 0) => ({ id, type: "rectangle", x, y: 0, width: 100, height: 50, isDeleted: false, groupIds: [], boundElements: null, version: 1 });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

function setup({ device = null, setting, libraryButton, live = [rect("a"), rect("b", 300)], forms = [], picks = [], scripted = false } = {}) {
  const g = fakeGraph({ device });
  const toasts = [];
  const actions = [];
  const picked = [];
  const formSpecs = [];
  const openHandlers = new Set();
  const closeHandlers = new Set();
  let k = 0;
  const env = {
    doc: {}, win: null,
    host: g.host, api: g.api, plexus: () => g.plexus, editor: g.editor,
    need: () => (g.editor() ? { app: g.state.app, drawingUid: "orig00001" } : (toasts.push("need"), null)),
    selected: () => live,
    settings: () => ({ ...(setting === undefined ? {} : { libraryTarget: setting }), ...(libraryButton === undefined ? {} : { libraryButton }) }),
    toast: (m, o) => { toasts.push(m); if (o?.action) actions.push(o.action); },
    insert: () => true,
    form: async (spec) => { formSpecs.push(spec); return forms.shift() ?? null; },
    pick: async (spec) => { picked.push(spec); const p = picks.shift(); return typeof p === "string" ? spec.items.find((i) => i.id === p) ?? null : null; },
    scripted: () => scripted,
    newId: () => `n${++k}`,
    center: () => ({ x: 0, y: 0 }),
    onEditorOpen: (fn) => { openHandlers.add(fn); return () => openHandlers.delete(fn); },
    onEditorClose: (fn) => { closeHandlers.add(fn); return () => closeHandlers.delete(fn); },
  };
  return { g, env, toasts, actions, picked, formSpecs, openHandlers, closeHandlers };
}
const row = (env, id) => library.commands(env).find((r) => r.id === id);
const shapesOf = (g, title) => g.host.pullBlock(g.titles.get(title)).children;
const dev = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ id: `d${i}`, name: `Shape ${i}`, elements: [rect(`e${i}`, i * 10)] })), calls: [] });

test("Add selection to library: one graph library is the default target", async () => {
  const s = setup({ device: dev(0) });
  s.g.seedPage("Plexus/Libraries/Arrows");
  await row(s.env, "add").run({});
  assert.equal(s.picked.length, 0, "nothing is asked");
  assert.equal(shapesOf(s.g, "Plexus/Libraries/Arrows").length, 2);
  assert.match(s.toasts.at(-1), /^Added 2 shapes to Arrows/);
  assert.equal(s.g.state.app.library.getLatestLibrary.length, 0);
});

test("Add selection to library: with no graph library it asks and offers a new one; This device stays an answer", async () => {
  const s = setup({ device: dev(0), picks: ["dev"] });
  await row(s.env, "add").run({});
  assert.deepEqual(s.picked[0].items.map((i) => i.id), ["dev", "new"]);
  assert.match(s.toasts.at(-1), /^Added 2 shapes to the library \(only on this computer\)/);
  const made = setup({ device: dev(0), picks: ["new"], forms: [{ name: "Fresh" }] });
  await row(made.env, "add").run({});
  assert.equal(shapesOf(made.g, "Plexus/Libraries/Fresh").length, 2);
});

test("Add selection to library: several libraries ask; the setting names one, ask, or This device", async () => {
  const two = setup({ device: dev(0), picks: ["lib:Pumps"] });
  two.g.seedPage("Plexus/Libraries/Arrows");
  two.g.seedPage("Plexus/Libraries/Pumps");
  await row(two.env, "add").run({});
  assert.equal(two.picked.length, 1);
  assert.equal(shapesOf(two.g, "Plexus/Libraries/Pumps").length, 2);

  const named = setup({ device: dev(0), setting: "pumps" });
  named.g.seedPage("Plexus/Libraries/Arrows");
  named.g.seedPage("Plexus/Libraries/Pumps");
  await row(named.env, "add").run({});
  assert.equal(named.picked.length, 0);
  assert.equal(shapesOf(named.g, "Plexus/Libraries/Pumps").length, 2);
  assert.equal(shapesOf(named.g, "Plexus/Libraries/Arrows").length, 0);

  const ask = setup({ device: dev(0), setting: "ask", picks: ["dev"] });
  ask.g.seedPage("Plexus/Libraries/Arrows");
  await row(ask.env, "add").run({});
  assert.equal(ask.picked.length, 1);

  const device = setup({ device: dev(0), setting: "This device" });
  device.g.seedPage("Plexus/Libraries/Arrows");
  await row(device.env, "add").run({});
  assert.equal(device.picked.length, 0);
  assert.equal(shapesOf(device.g, "Plexus/Libraries/Arrows").length, 0);
  assert.match(device.toasts.at(-1), /^Added 2 shapes to the library/);

  const gone = setup({ device: dev(0), setting: "Gone", picks: ["dev"] });
  gone.g.seedPage("Plexus/Libraries/Arrows");
  await row(gone.env, "add").run({});
  assert.equal(gone.picked.length, 1, "a library that no longer exists asks");
});

test("Add selection to library: a cancelled pick writes nothing; nothing selected still toasts", async () => {
  const s = setup({ device: dev(0), picks: [] });
  await row(s.env, "add").run({});
  assert.deepEqual(s.g.state.app.library && s.g.log.opens, []);
  const none = setup({ device: dev(0), live: [] });
  await row(none.env, "add").run({});
  assert.deepEqual(none.toasts, ["Select something first"]);
});

test("Move device shapes: one form lists every shape ticked, a library and Move or Copy", async () => {
  const device = dev(3);
  const s = setup({ device, forms: [{ i0: true, i1: false, i2: true, target: "Plant", mode: "move" }] });
  s.g.seedPage("Plexus/Libraries/Plant");
  await row(s.env, "moveDevice").run({});
  const spec = s.formSpecs[0];
  const boxes = spec.fields.filter((f) => f.type === "checkbox");
  assert.equal(boxes.length, 3);
  assert.ok(boxes.every((f) => f.value === true));
  assert.match(boxes[0].label, /^Shape 0 \(1 element\)/);
  assert.deepEqual(spec.fields.find((f) => f.key === "target").options.map((o) => o.value), ["Plant", "new"]);
  assert.deepEqual(spec.fields.find((f) => f.key === "mode").options.map((o) => o.value), ["move", "copy"]);
  assert.deepEqual(shapesOf(s.g, "Plexus/Libraries/Plant").map((c) => c.string), ["Shape 0", "Shape 2"]);
  assert.deepEqual(device.items.map((i) => i.id), ["d1"]);
  assert.equal(s.g.log.opens.filter((o) => o.uid === "orig00001").length, 1, "the drawing is reopened once for the whole batch");
  assert.equal(s.toasts.at(-1), "Moved 2 shapes to Plant");
});

test("Move device shapes: Copy keeps the shapes on this computer", async () => {
  const device = dev(2);
  const s = setup({ device, forms: [{ i0: true, i1: true, target: "Plant", mode: "copy" }] });
  s.g.seedPage("Plexus/Libraries/Plant");
  await row(s.env, "moveDevice").run({});
  assert.equal(shapesOf(s.g, "Plexus/Libraries/Plant").length, 2);
  assert.equal(device.items.length, 2);
  assert.equal(s.toasts.at(-1), "Copied 2 shapes to Plant");
});

test("Move device shapes: New library… creates the page first", async () => {
  const s = setup({ device: dev(1), forms: [{ i0: true, target: "new", mode: "move" }, { name: "Fresh" }] });
  await row(s.env, "moveDevice").run({});
  assert.equal(shapesOf(s.g, "Plexus/Libraries/Fresh").length, 1);
  assert.equal(s.toasts.at(-1), "Moved 1 shape to Fresh");
});

test("Move device shapes: an empty device item is not listed and stays where it is", async () => {
  const device = { items: [{ id: "d0", name: "Good", elements: [rect("e0")] }, { id: "d1", name: "Hollow", elements: [] }], calls: [] };
  const s = setup({ device, forms: [{ i0: true, target: "Plant", mode: "move" }] });
  s.g.seedPage("Plexus/Libraries/Plant");
  await row(s.env, "moveDevice").run({});
  assert.equal(s.formSpecs[0].fields.filter((f) => f.type === "checkbox").length, 1);
  assert.deepEqual(device.items.map((i) => i.id), ["d1"]);
  assert.equal(s.toasts.at(-1), "Moved 1 shape to Plant");
});

test("Move device shapes: cancel, no box ticked, no shapes, scripted, no editor and no library page write nothing", async () => {
  const cancel = setup({ device: dev(2), forms: [] });
  cancel.g.seedPage("Plexus/Libraries/Plant");
  await row(cancel.env, "moveDevice").run({});
  assert.equal(shapesOf(cancel.g, "Plexus/Libraries/Plant").length, 0);
  assert.equal(cancel.toasts.length, 0);

  const unticked = setup({ device: dev(2), forms: [{ i0: false, i1: false, target: "Plant", mode: "move" }] });
  unticked.g.seedPage("Plexus/Libraries/Plant");
  await row(unticked.env, "moveDevice").run({});
  assert.equal(unticked.toasts.at(-1), "Tick at least one shape");
  assert.equal(shapesOf(unticked.g, "Plexus/Libraries/Plant").length, 0);

  const empty = setup({ device: dev(0) });
  await row(empty.env, "moveDevice").run({});
  assert.equal(empty.toasts.at(-1), "No shapes are saved on this computer");

  const scripted = setup({ device: dev(1), scripted: true, forms: [{ i0: true, target: "Plant", mode: "move" }] });
  await row(scripted.env, "moveDevice").run({});
  assert.match(scripted.toasts.at(-1), /scripted run/);
  assert.equal(scripted.formSpecs.length, 0);

  const noEditor = setup({ device: dev(1) });
  noEditor.g.state.editor = null;
  await row(noEditor.env, "moveDevice").run({});
  assert.deepEqual(noEditor.toasts, ["need"]);

  const noDevice = setup({ device: null });
  await row(noDevice.env, "moveDevice").run({});
  assert.equal(noDevice.toasts.at(-1), "The library is not available here");
});

test("Move device shapes is interactive and sits in the list with a short label", () => {
  const r = row(setup().env, "moveDevice");
  assert.equal(r.interactive, true);
  assert.equal(r.when, "any");
  assert.ok(r.label.length <= 30 && r.label.endsWith("…"));
  assert.ok(r.hint.length <= 60);
});

test("setup: with Excalidraw library setting, a native Add to library offers to move what it saved; the action moves it to the graph library", async () => {
  const device = dev(0);
  const s = setup({ device, libraryButton: "Excalidraw library" });
  s.g.seedPage("Plexus/Libraries/Plant");
  const off = library.setup(s.env);
  for (const fn of s.openHandlers) fn({ app: s.g.state.app });
  await s.g.state.app.updateLibrary({ libraryItems: [{ id: "nat1", name: "Native", elements: [rect("n1")] }], merge: true });
  await settle();
  assert.equal(s.toasts.at(-1), "Saved on this computer only");
  assert.equal(s.actions[0].label, "Move to Plant");
  s.actions[0].run();
  await settle();
  for (let i = 0; i < 100 && !/^Moved/.test(s.toasts.at(-1)); i++) await tick();
  assert.equal(s.toasts.at(-1), "Moved 1 shape to Plant");
  assert.deepEqual(shapesOf(s.g, "Plexus/Libraries/Plant").map((c) => c.string), ["Native"]);
  assert.deepEqual(device.items, []);
  off();
});

test("setup: Plexus's own library writes do not raise the toast; closing the drawing stops the watch", async () => {
  const device = dev(0);
  const s = setup({ device });
  const original = s.g.state.app.updateLibrary;
  const off = library.setup(s.env);
  for (const fn of s.openHandlers) fn({ app: s.g.state.app });
  assert.notEqual(s.g.state.app.updateLibrary, original);
  await asOwn(() => s.g.state.app.updateLibrary({ libraryItems: [{ id: "own1", name: "Mine", elements: [rect("o")] }], merge: true }));
  await settle();
  assert.equal(s.toasts.length, 0);
  for (const fn of s.closeHandlers) fn();
  assert.equal(s.g.state.app.updateLibrary, original);
  off();
  assert.equal(s.openHandlers.size, 0);
  assert.equal(s.closeHandlers.size, 0);
});

test("setup: with Excalidraw library setting and several graph libraries the toast action opens a chooser", async () => {
  const s = setup({ device: dev(0), libraryButton: "Excalidraw library", picks: ["lib:Pumps"] });
  s.g.seedPage("Plexus/Libraries/Arrows");
  s.g.seedPage("Plexus/Libraries/Pumps");
  library.setup(s.env);
  for (const fn of s.openHandlers) fn({ app: s.g.state.app });
  await s.g.state.app.updateLibrary({ libraryItems: [{ id: "nat1", name: "Native", elements: [rect("n1")] }], merge: true });
  await settle();
  assert.equal(s.actions[0].label, "Move to a library…");
  s.actions[0].run();
  for (let i = 0; i < 100 && !/^Moved/.test(s.toasts.at(-1)); i++) await tick();
  assert.equal(s.picked[0].title, "Move to library");
  assert.deepEqual(s.picked[0].items.map((i) => i.id), ["lib:Arrows", "lib:Pumps", "new"]);
  assert.equal(shapesOf(s.g, "Plexus/Libraries/Pumps").length, 1);
});
