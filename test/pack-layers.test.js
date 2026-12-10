import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { expandSelection } from "../src/model/elements.js";
import { hideElement, isHiddenEl } from "../src/model/layer-tools.js";
import * as layers from "../src/packs/layers.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc } from "./helpers-fake-dom.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });

function fakeEnv({ elements = [], selected = [], editor = true, scripted = false } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);
  const s = { elements, selected: new Set(selected), toasts: [], applies: [], forms: [], subs: new Set(), views: [], selects: [] };
  const app = { state: { width: 1000, height: 600 }, onChangeEmitter: { on: (cb) => { s.subs.add(cb); return () => s.subs.delete(cb); } } };
  const ed = { app, el: canvasEl, outer, drawingUid: "uid000001" };
  const handlers = { open: new Set(), close: new Set() };
  const liveSel = () => {
    const ids = expandSelection(s.elements, [...s.selected]);
    return s.elements.filter((e) => !e.isDeleted && ids.has(e.id));
  };
  const env = {
    doc,
    win: doc.defaultView,
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : (s.toasts.push("need"), null)),
    all: () => s.elements,
    live: () => s.elements.filter((e) => !e.isDeleted),
    selectedIds: () => [...s.selected],
    selected: liveSel,
    needSelection: (_ed, { min = 1, message = "Select something first" } = {}) => {
      const els = liveSel();
      if (els.length < min) { s.toasts.push(message); return null; }
      return els;
    },
    apply: (_ed, label, next, opts) => { s.applies.push({ label, opts }); s.elements = next(s.elements); return true; },
    select: (_ed, ids) => { s.selects.push(ids); s.selected = new Set(ids); return true; },
    setAppState: (_ed, patch) => { s.views.push(patch); return true; },
    toast: (m) => s.toasts.push(m),
    scripted: () => scripted,
    form: async (spec) => { s.formSpec = spec; return s.forms.shift() ?? null; },
    onEditorOpen: (fn) => { handlers.open.add(fn); return () => handlers.open.delete(fn); },
    onEditorClose: (fn) => { handlers.close.add(fn); return () => handlers.close.delete(fn); },
    settings: () => ({}),
  };
  return { env, doc, outer, s, handlers, ed };
}

const byId = (rows, id) => rows.find((r) => r.id === id);
const finish = (cleanup) => { closeSidePanel(); cleanup(); };

test("pack: id, group and four commands with when and hint", () => {
  assert.equal(layers.id, "layers");
  assert.equal(layers.group, "Select and view");
  const { env } = fakeEnv();
  const rows = layers.commands(env);
  assert.deepEqual(rows.map((r) => r.id), ["layers", "name", "hide", "show-all"]);
  assert.deepEqual(rows.map((r) => r.label), ["Layers", "Name layer…", "Hide selection", "Show all hidden"]);
  assert.equal(byId(rows, "layers").when, "any");
  assert.deepEqual(byId(rows, "name").when, { min: 1 });
  assert.deepEqual(byId(rows, "hide").when, { min: 1 });
  assert.equal(byId(rows, "show-all").when, "any");
  for (const row of rows) {
    assert.ok(row.hint.length > 0 && row.hint.length <= 60, row.hint);
    assert.ok(Array.isArray(row.keywords) && row.keywords.length);
    assert.equal(typeof row.run, "function");
  }
});

test("Layers opens the panel on the Layers tab; a second run focuses the filter box", async () => {
  const f = fakeEnv({ elements: [el("a", "rectangle")] });
  const cleanup = layers.setup(f.env);
  const rows = layers.commands(f.env);
  await byId(rows, "layers").run();
  const handle = sidePanelHandle();
  assert.ok(handle?.isOpen());
  assert.equal(handle.activeTab(), "layers");
  assert.ok(handle.tabIds().includes("layers"));
  assert.equal(handle.el.findAll("plexus-lp-row").length, 1);
  assert.equal(f.s.subs.size, 1);
  const filter = handle.el.findAll("plexus-lp-filter")[0];
  filter.focused = false;
  await byId(rows, "layers").run();
  assert.equal(sidePanelHandle(), handle);
  assert.equal(filter.focused, true);
  finish(cleanup);
  assert.equal(f.s.subs.size, 0);
});

test("Layers in a scripted run opens nothing", async () => {
  const f = fakeEnv({ scripted: true });
  const cleanup = layers.setup(f.env);
  await byId(layers.commands(f.env), "layers").run();
  assert.equal(sidePanelHandle(), null);
  assert.equal(f.s.toasts.length, 1);
  finish(cleanup);
});

test("setup registers the tab and cleanup removes it, the listeners and the panel subscription", async () => {
  const f = fakeEnv({ elements: [el("a", "rectangle")] });
  const cleanup = layers.setup(f.env);
  assert.equal(f.handlers.open.size, 1);
  assert.equal(f.handlers.close.size, 1);
  await byId(layers.commands(f.env), "layers").run();
  const handle = sidePanelHandle();
  cleanup();
  assert.equal(f.handlers.open.size, 0);
  assert.equal(f.handlers.close.size, 0);
  assert.ok(!handle.tabIds().includes("layers"));
  closeSidePanel();
  assert.equal(f.s.subs.size, 0);
});

test("opening a drawing while the panel is open re-aims it at the new editor", async () => {
  const f = fakeEnv({ elements: [el("a", "rectangle")] });
  const cleanup = layers.setup(f.env);
  await byId(layers.commands(f.env), "layers").run();
  for (const fn of f.handlers.open) fn(f.ed);
  assert.ok(sidePanelHandle().isOpen());
  finish(cleanup);
});

const panelsIn = (doc) => doc.body.children.filter((c) => c.className.split(" ").includes("plexus-sp"));
const docListeners = (doc) => doc.listeners.filter((l) => l.type === "keydown" || l.type === "pointerdown").length;

test("closing the editor closes the side panel and removes its document listeners; opening again works", async () => {
  const f = fakeEnv({ elements: [el("a", "rectangle")] });
  const cleanup = layers.setup(f.env);
  const rows = layers.commands(f.env);
  await byId(rows, "layers").run();
  assert.equal(panelsIn(f.doc).length, 1);
  assert.ok(docListeners(f.doc) > 0);
  for (const fn of f.handlers.close) fn({ drawingUid: "uid000001" });
  assert.equal(panelsIn(f.doc).length, 0);
  assert.equal(docListeners(f.doc), 0);
  assert.equal(sidePanelHandle(), null);
  await byId(rows, "layers").run();
  assert.equal(panelsIn(f.doc).length, 1);
  finish(cleanup);
});

test("the pack cleanup closes an open side panel", async () => {
  const f = fakeEnv({ elements: [el("a", "rectangle")] });
  const cleanup = layers.setup(f.env);
  await byId(layers.commands(f.env), "layers").run();
  assert.equal(panelsIn(f.doc).length, 1);
  cleanup();
  assert.equal(panelsIn(f.doc).length, 0);
  assert.equal(docListeners(f.doc), 0);
  closeSidePanel();
});

test("the panel openers are interactive rows", () => {
  const { env } = fakeEnv();
  assert.equal(byId(layers.commands(env), "layers").interactive, true);
  assert.equal(byId(layers.commands(env), "hide").interactive, undefined);
});

test("Name layer: no editor, nothing selected and several things selected write nothing", async () => {
  const none = fakeEnv({ editor: false });
  await byId(layers.commands(none.env), "name").run();
  assert.equal(none.s.applies.length, 0);
  const empty = fakeEnv({ elements: [el("a", "rectangle")] });
  await byId(layers.commands(empty.env), "name").run();
  assert.equal(empty.s.applies.length, 0);
  assert.equal(empty.s.toasts.length, 1);
  const two = fakeEnv({ elements: [el("a", "rectangle"), el("b", "rectangle")], selected: ["a", "b"] });
  await byId(layers.commands(two.env), "name").run();
  assert.equal(two.s.applies.length, 0);
  assert.match(two.s.toasts[0], /one element or one group/);
});

test("Name layer: one write, the name is stored, the element stays selected", async () => {
  const f = fakeEnv({ elements: [el("a", "rectangle"), el("b", "rectangle")], selected: ["a"] });
  f.s.forms.push({ name: "Header" });
  await byId(layers.commands(f.env), "name").run();
  assert.equal(f.s.applies.length, 1);
  assert.equal(f.s.applies[0].label, "Name layer");
  assert.equal(f.s.elements.find((e) => e.id === "a").customData.plexus.name, "Header");
  assert.deepEqual(f.s.applies[0].opts, { select: ["a"] });
  assert.equal(f.s.formSpec.fields[0].value, "");
  f.s.forms.push({ name: "Header" });
  await byId(layers.commands(f.env), "name").run();
  assert.equal(f.s.formSpec.fields[0].value, "Header");
  assert.equal(f.s.applies.length, 1);
});

test("Name layer: a group gets one name for every member; a cancelled form writes nothing", async () => {
  const f = fakeEnv({ elements: [el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })], selected: ["a"] });
  await byId(layers.commands(f.env), "name").run();
  assert.equal(f.s.applies.length, 0);
  f.s.forms.push({ name: "Cards" });
  await byId(layers.commands(f.env), "name").run();
  assert.equal(f.s.applies.length, 1);
  assert.ok(f.s.elements.every((e) => e.customData.plexus.groups.g === "Cards"));
});

test("Name layer: a frame is renamed through its own name", async () => {
  const f = fakeEnv({ elements: [el("F", "frame", { name: "Old" })], selected: ["F"] });
  f.s.forms.push({ name: "Intro" });
  await byId(layers.commands(f.env), "name").run();
  assert.equal(f.s.elements[0].name, "Intro");
  assert.equal(f.s.formSpec.fields[0].value, "Old");
});

test("Hide selection: nothing selected toasts; a selection is hidden in one write and deselected", async () => {
  const empty = fakeEnv({ elements: [el("a", "rectangle")] });
  byId(layers.commands(empty.env), "hide").run();
  assert.equal(empty.s.applies.length, 0);
  assert.equal(empty.s.toasts.length, 1);
  const f = fakeEnv({ elements: [el("a", "rectangle", { opacity: 40 }), el("b", "rectangle")], selected: ["a"] });
  byId(layers.commands(f.env), "hide").run();
  assert.equal(f.s.applies.length, 1);
  assert.deepEqual(f.s.applies[0].opts, { select: [] });
  const a = f.s.elements.find((e) => e.id === "a");
  assert.equal(a.opacity, 0);
  assert.equal(a.locked, true);
  assert.deepEqual(a.customData.plexus.hidden, { opacity: 40, locked: false });
  assert.equal(isHiddenEl(f.s.elements.find((e) => e.id === "b")), false);
});

test("Hide selection: a group and bound text are hidden together; already hidden says so", async () => {
  const f = fakeEnv({
    elements: [el("a", "rectangle", { groupIds: ["g"], boundElements: [{ id: "t", type: "text" }] }), el("t", "text", { text: "x", containerId: "a", groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })],
    selected: ["a"],
  });
  byId(layers.commands(f.env), "hide").run();
  assert.ok(f.s.elements.every(isHiddenEl));
  const g = fakeEnv({ elements: [hideElement(el("a", "rectangle"))], selected: ["a"] });
  byId(layers.commands(g.env), "hide").run();
  assert.equal(g.s.applies.length, 0);
  assert.deepEqual(g.s.toasts, ["Already hidden"]);
});

test("Show all hidden: nothing hidden toasts; otherwise one write restores everything and selects it", async () => {
  const none = fakeEnv({ elements: [el("a", "rectangle")] });
  byId(layers.commands(none.env), "show-all").run();
  assert.equal(none.s.applies.length, 0);
  assert.deepEqual(none.s.toasts, ["Nothing is hidden"]);
  const f = fakeEnv({ elements: [hideElement(el("a", "rectangle", { opacity: 55 })), hideElement(el("b", "rectangle", { locked: true })), el("c", "rectangle")] });
  byId(layers.commands(f.env), "show-all").run();
  assert.equal(f.s.applies.length, 1);
  assert.equal(f.s.applies[0].label, "Show all hidden");
  assert.deepEqual(f.s.applies[0].opts.select.sort(), ["a", "b"]);
  assert.equal(f.s.elements.find((e) => e.id === "a").opacity, 55);
  assert.equal(f.s.elements.find((e) => e.id === "b").locked, true);
  assert.ok(f.s.elements.every((e) => !isHiddenEl(e)));
  assert.deepEqual(f.s.toasts, ["Showed 2 elements"]);
});

test("Show all hidden: a bound text is restored but not selected on its own", async () => {
  const f = fakeEnv({ elements: [hideElement(el("a", "rectangle")), hideElement(el("t", "text", { text: "x", containerId: "a" }))] });
  byId(layers.commands(f.env), "show-all").run();
  assert.deepEqual(f.s.applies[0].opts.select, ["a"]);
});

test("commands without an editor never write", async () => {
  const f = fakeEnv({ editor: false });
  const rows = layers.commands(f.env);
  byId(rows, "hide").run();
  byId(rows, "show-all").run();
  assert.equal(f.s.applies.length, 0);
});
