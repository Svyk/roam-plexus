import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { subscribeThemeChange } from "../src/host/theme-watch.js";
import { setup as filesSetup } from "../src/packs/files.js";
import { openFormPrompt } from "../src/view/form-prompt.js";
import { KEEP_CHOICES, prunePlan, removeOldVersions } from "../src/host/version-prune.js";
import { transferFiles, transferTypes, vetoed } from "../src/host/script-hooks.js";
import { MAX_SCENE_BYTES, isSceneFile, planSceneDrop, sceneFileOf } from "../src/model/scene-drop.js";
import { nestGuard } from "../src/model/nesting.js";
import { fitView } from "../src/model/select-tools.js";
import { nameOfDrawing, nameState } from "../src/model/drawing-name.js";
import { notesNodes, notesRegionFor } from "../src/model/slide-notes.js";
import { elementsToOutline } from "../src/model/outline.js";

// ---- item 15: theme watcher ----
function fakeDoc() {
  const observers = [];
  class MO {
    constructor(cb) { this.cb = cb; this.targets = []; this.disconnected = false; observers.push(this); }
    observe(node, opts) { this.targets.push([node, opts]); }
    disconnect() { this.disconnected = true; }
  }
  const doc = { documentElement: { n: "html" }, body: { n: "body" }, defaultView: { MutationObserver: MO } };
  return { doc, observers };
}

test("theme watch: one observer on html and body class, stopped with the last subscriber", () => {
  const { doc, observers } = fakeDoc();
  let a = 0;
  let b = 0;
  const offA = subscribeThemeChange(doc, () => { a += 1; });
  const offB = subscribeThemeChange(doc, () => { b += 1; });
  assert.equal(observers.length, 1);
  assert.deepEqual(observers[0].targets.map(([n, o]) => [n.n, o.attributeFilter, !!o.subtree]), [["html", ["class"], false], ["body", ["class"], false]]);
  observers[0].cb();
  assert.deepEqual([a, b], [1, 1]);
  offA();
  offA();
  assert.equal(observers[0].disconnected, false);
  offB();
  assert.equal(observers[0].disconnected, true);
  const offC = subscribeThemeChange(doc, () => {});
  assert.equal(observers.length, 2);
  offC();
  assert.equal(observers[1].disconnected, true);
});

test("files pack: watches the theme only while an editor is open, then matches images", () => {
  const { doc, observers } = fakeDoc();
  const timers = [];
  const win = { setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {}, MutationObserver: doc.defaultView.MutationObserver };
  doc.defaultView = win;
  let openFn = null;
  const closeFns = [];
  let editor = null;
  const env = {
    doc, win, editor: () => editor,
    onEditorOpen: (fn) => { openFn = fn; return () => {}; },
    onEditorClose: (fn) => { closeFns.push(fn); return () => {}; },
    live: () => [],
    apply: () => { throw new Error("nothing is marked, nothing may be written"); },
  };
  const off = filesSetup(env);
  assert.equal(observers.length, 0);
  editor = { app: { state: { theme: "dark" }, getFiles: () => ({}) } };
  openFn(editor);
  assert.equal(observers.length, 1);
  observers[0].cb();
  assert.equal(timers.length, 1);
  assert.doesNotThrow(() => timers[0]());
  for (const fn of closeFns) fn({});
  assert.equal(observers[0].disconnected, true);
  off();
});

// ---- item 16: swatches ----
class El extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag; this.children = []; this.style = {}; this.className = ""; this.textContent = ""; this.value = ""; this.attrs = {};
  }
  append(...nodes) { this.children.push(...nodes); }
  remove() { this.removed = true; }
  focus() {}
  select() {}
  setAttribute(k, v) { this.attrs[k] = v; }
}
const walk = (n, fn) => { if (n.removed) return; fn(n); n.children.forEach((c) => walk(c, fn)); };
const swatchesIn = (root) => { const out = []; walk(root, (n) => { if (n.className === "plexus-form-swatch" && !n.removed) out.push(n.style.backgroundColor); }); return out; };
const docOf = () => ({ createElement: (t) => new El(t), body: new El("body") });

test("form swatches: select shows the chosen option, at most six valid colours", () => {
  const doc = docOf();
  const swatches = { a: ["#fff", "#112233", "transparent", "red", "url(x)", "#000", "#111", "#222"], b: ["#abc"] };
  const h = openFormPrompt({ doc, fields: [{ key: "k", type: "select", label: "K", value: "a", options: [{ value: "a" }, { value: "b" }], swatches }] });
  assert.deepEqual(swatchesIn(h.el), ["#fff", "#112233", "transparent", "#000", "#111", "#222"]);
  const select = [];
  walk(h.el, (n) => { if (n.tag === "select") select.push(n); });
  select[0].value = "b";
  select[0].dispatchEvent(new Event("change"));
  assert.deepEqual(swatchesIn(h.el), ["#abc"]);
  h.close();
});

test("form swatches: radio shows them after each option; fields without swatches are unchanged", async () => {
  const doc = docOf();
  let got = null;
  const h = openFormPrompt({
    doc, onSubmit: (v) => { got = v; },
    fields: [
      { key: "r", type: "radio", label: "R", value: "y", options: [{ value: "x" }, { value: "y" }], swatches: { x: ["#111"], y: ["#222", "#333"] } },
      { key: "s", type: "select", label: "S", value: "p", options: [{ value: "p" }] },
    ],
  });
  assert.deepEqual(swatchesIn(h.el), ["#111", "#222", "#333"]);
  const buttons = [];
  walk(h.el, (n) => { if (n.tag === "button") buttons.push(n); });
  buttons[0].dispatchEvent(new Event("click"));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(got, { r: "y", s: "p" });
});

// ---- item 10: old versions ----
test("prunePlan keeps the newest N and returns the rest oldest first", () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ key: ["g", "d", i], t: i }));
  assert.deepEqual(prunePlan(entries, 10).map((e) => e.t), [0, 1]);
  assert.deepEqual(prunePlan(entries.slice(0, 3), 5), []);
  assert.equal(prunePlan(entries, 0).length, 2);
  assert.deepEqual(KEEP_CHOICES, [5, 10, 20]);
});

test("removeOldVersions asks, prunes and toasts; nothing to remove writes nothing", async () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ key: ["g", "d", i], t: i }));
  const calls = [];
  const store = { isEnabled: () => true, list: async () => entries, prune: async (uid, keys) => { calls.push(keys.length); return keys.length; } };
  const toasts = [];
  const res = await removeOldVersions({ store, drawingUid: "d", form: async (spec) => { assert.match(spec.fields[0].hint, /12 versions saved/); return { keep: "10" }; }, toast: (m) => toasts.push(m) });
  assert.deepEqual(res, { count: 2, removed: 2 });
  assert.deepEqual(calls, [2]);
  assert.deepEqual(toasts, ["Removed 2 versions"]);
  const few = await removeOldVersions({ store: { ...store, list: async () => entries.slice(0, 4) }, drawingUid: "d", form: async () => { throw new Error("no form"); }, toast: (m) => toasts.push(m) });
  assert.deepEqual(few, { count: 0, removed: 0 });
  assert.equal(toasts.at(-1), "No old versions to remove");
  const scripted = await removeOldVersions({ store, drawingUid: "d", form: async () => null, toast() {}, scripted: () => true });
  assert.deepEqual(scripted, { count: 2, removed: 0 });
  assert.equal(calls.length, 1);
});

// ---- item 11: script hooks ----
test("vetoed is true only when the hook returns false, and never throws", () => {
  assert.equal(vetoed(() => ({ hook: () => false }), "paste", {}), true);
  assert.equal(vetoed(() => ({ hook: () => true }), "paste", {}), false);
  assert.equal(vetoed(() => ({ hook: () => undefined }), "drop", {}), false);
  assert.equal(vetoed(() => null, "drop", {}), false);
  assert.equal(vetoed(() => ({ hook: () => { throw new Error("x"); } }), "drop", {}), false);
  assert.deepEqual(transferTypes({ types: ["Files", "text/plain"] }), ["Files", "text/plain"]);
  assert.deepEqual(transferFiles({ files: [{ name: "a.png", type: "image/png", size: 3 }] }), [{ name: "a.png", type: "image/png", size: 3 }]);
});

// ---- item 12: scene drop ----
const rect = (id, x) => ({ id, type: "rectangle", x, y: 0, width: 10, height: 10, angle: 0, isDeleted: false, version: 1, versionNonce: 1, seed: 1, groupIds: [], frameId: null, boundElements: null, index: null });
const sceneText = (els) => JSON.stringify({ type: "excalidraw", version: 2, elements: els, files: {} });

test("scene drop: file tests and the 20 MB limit", () => {
  assert.equal(isSceneFile({ name: "A.EXCALIDRAW" }), true);
  assert.equal(isSceneFile({ name: "a.png" }), false);
  assert.equal(sceneFileOf([{ name: "a.excalidraw" }])?.name, "a.excalidraw");
  assert.equal(sceneFileOf([{ name: "a.excalidraw" }, { name: "b.excalidraw" }]), null);
  assert.equal(MAX_SCENE_BYTES, 20 * 1024 * 1024);
  assert.equal(planSceneDrop("not json"), null);
});

test("scene drop: add keeps the drawing, replace marks it deleted, selection is the new elements", () => {
  let n = 0;
  const newId = () => `n${++n}`;
  const add = planSceneDrop(sceneText([rect("a", 0), rect("b", 20)]), { mode: "add", center: { x: 100, y: 100 }, newId });
  assert.equal(add.count, 2);
  const current = [rect("old", 0)];
  const out = add.next(current);
  assert.equal(out.length, 3);
  assert.equal(out[0], current[0]);
  assert.deepEqual(add.select.sort(), out.slice(1).map((e) => e.id).sort());
  const rep = planSceneDrop(sceneText([rect("a", 0)]), { mode: "replace", center: { x: 0, y: 0 }, newId });
  const out2 = rep.next(current);
  assert.equal(out2[0].isDeleted, true);
  assert.equal(out2.length, 2);
});

test("scene drop: 5,000 elements merge fast", () => {
  const els = Array.from({ length: 5000 }, (_, i) => rect(`e${i}`, i));
  const text = sceneText(els);
  planSceneDrop(text, { mode: "add", center: { x: 0, y: 0 }, newId: (() => { let k = 0; return () => `w${++k}`; })() });
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const t = performance.now();
    const plan = planSceneDrop(text, { mode: "add", center: { x: 0, y: 0 }, newId: (() => { let k = 0; return () => `z${i}-${++k}`; })() });
    plan.next([]);
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `best of 3 took ${best.toFixed(1)} ms`);
});

// ---- item 13: fit zoom cap ----
test("fitView caps the zoom at maxZoom", () => {
  const bounds = { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  const canvas = { width: 1000, height: 1000 };
  assert.ok(fitView(bounds, canvas, 40).zoom > 2);
  assert.equal(fitView(bounds, canvas, 40, 1).zoom, 1);
});

// ---- item 14: nesting guard ----
test("nestGuard refuses a direct loop, a two-step loop and runaway depth", () => {
  const map = { root: ["a"], a: ["b"], b: ["root"] };
  const kids = (u) => map[u] ?? [];
  assert.equal(nestGuard("root", "root", kids).ok, false);
  assert.equal(nestGuard("root", "a", kids).ok, false);
  const clean = { a: ["b"], b: [] };
  assert.equal(nestGuard("root", "a", (u) => clean[u] ?? []).ok, true);
  const chain = (u) => [`${u}x`];
  const deep = nestGuard("root", "a", chain);
  assert.equal(deep.ok, false);
  assert.ok(deep.label);
});

// ---- item 5: names ----
test("nameOfDrawing reads a direct Name:: child, then one under roam/meta::", () => {
  const blocks = {
    d1: { children: [{ uid: "n", string: "Name:: Direct" }] },
    d2: { children: [{ uid: "m", string: "roam/meta::" }] },
    m: { children: [{ uid: "mn", string: "Name:: Meta" }] },
  };
  const pull = (u) => blocks[u] ?? { children: [] };
  assert.equal(nameOfDrawing(pull, "d1"), "Direct");
  assert.equal(nameOfDrawing(pull, "d2"), "Meta");
  assert.deepEqual(nameState(pull, "d2").metaChildren.map((c) => c.uid), ["mn"]);
  assert.equal(nameOfDrawing(pull, "none"), "");
});

// ---- item 9: slide notes in the outline ----
test("notesNodes builds nodes and notesRegionFor prefers a region that has children", () => {
  const blocks = { r: { children: [{ uid: "a", string: "One" }, { uid: "e", string: " " }] }, a: { children: [{ uid: "b", string: "Two" }] }, e: { children: [{ uid: "c", string: "Lifted" }] } };
  const pull = (u) => blocks[u] ?? { children: [] };
  assert.deepEqual(notesNodes(pull, "r"), [{ string: "One", heading: 0, children: [{ string: "Two", heading: 0, children: [] }] }, { string: "Lifted", heading: 0, children: [] }]);
  assert.deepEqual(notesNodes(pull, "r", { cap: 1 }).length, 1);
  const regions = [
    { uid: "f", region: { supported: true, kind: "frame", frameId: "F" } },
    { uid: "c", region: { supported: true, kind: "cframe", frameId: "F" } },
  ];
  assert.equal(notesRegionFor(regions, "F", () => 0).uid, "c");
  assert.equal(notesRegionFor(regions, "F", (u) => (u === "f" ? 2 : 0)).uid, "f");
  assert.equal(notesRegionFor(regions, "X"), null);
});

test("elementsToOutline puts the notes under their slide heading", () => {
  const frame = { id: "F", type: "frame", name: "Intro", x: 0, y: 0, width: 100, height: 100, isDeleted: false };
  const notes = new Map([["F", [{ string: "Say hello", heading: 0, children: [] }]]]);
  const out = elementsToOutline([frame], { notes });
  const text = JSON.stringify(out);
  assert.match(text, /Intro/);
  assert.match(text, /Say hello/);
});
