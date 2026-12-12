import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { MATH_BAD_STROKE, formulaOf, mathFileId, mathId, resetSizePatches } from "../src/model/mm-math.js";
import { applyOps, makeSizer, mmOf, nodeId, reconcile, textId } from "../src/model/mmsync.js";
import { treeFromPull } from "../src/model/mindmap.js";
import { createMindMap } from "../src/view/mindmap.js";
import * as extras from "../src/packs/extras.js";

const measure = (s, fs) => s.length * fs * 0.5;
const sizes = makeSizer(measure);
const blk = (uid, string, children = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })) });
const SVG = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><g/></svg>`;
const drawn = (w = 80, h = 30) => ({ svg: SVG(w, h), width: w, height: h });
const tick = () => new Promise((r) => setTimeout(r, 0));

function plan(string, mathOf, extra = {}) {
  const tree = treeFromPull(blk("R", "Root", [blk("a", string)]), {});
  const ops = reconcile({ elements: [], tree, sizes, textOf: (u, n) => n.string, layout: "right", mathOf, ...extra });
  return { tree, ops, elements: applyOps([], ops) };
}
const get = (els, id) => els.find((e) => e.id === id);

test("formulaOf: a block that is one $$ formula is a formula; mixed text and two formulas are text", () => {
  assert.deepEqual(formulaOf("$$x^2 + 1$$"), { tex: "x^2 + 1" });
  assert.deepEqual(formulaOf("  $$\\frac{a}{b}$$ "), { tex: "\\frac{a}{b}" });
  assert.equal(formulaOf("area is $$x^2$$"), null);
  assert.equal(formulaOf("$$a$$ and $$b$$"), null);
  assert.equal(formulaOf("$$$$"), null);
  assert.equal(formulaOf("plain"), null);
  assert.equal(formulaOf(`$$${"x".repeat(2001)}$$`), null);
});

test("a formula block becomes a picture node: image over the node, sized from the drawing, text hidden", () => {
  const { ops, elements } = plan("$$x^2$$", () => drawn(80, 30));
  assert.equal(ops.pendingMath, undefined);
  const img = get(elements, mathId("R", "a"));
  const node = get(elements, nodeId("R", "a"));
  const txt = get(elements, textId("R", "a"));
  assert.equal(img.type, "image");
  assert.equal(img.fileId, mathFileId("x^2", 20));
  assert.equal(img.locked, true);
  assert.deepEqual([img.width, img.height], [80, 30]);
  assert.equal(node.width, 80 + 28);
  assert.equal(node.height, 30 + 20);
  assert.equal(txt.strokeColor, "transparent");
  assert.equal(txt.originalText, "$$x^2$$");
  assert.equal(mmOf(node).math, true);
  assert.deepEqual([mmOf(img).mathOf, mmOf(img).tex, mmOf(img).fs, mmOf(img).w, mmOf(img).h], ["a", "x^2", 20, 80, 30]);
  const cx = (e) => e.x + e.width / 2;
  const cy = (e) => e.y + e.height / 2;
  assert.ok(Math.abs(cx(img) - cx(node)) < 0.6 && Math.abs(cy(img) - cy(node)) < 0.6, "picture sits in the middle of the node");
  assert.ok(get(elements, "pmm-R-a-e"), "connected like any node");
});

test("mixed text plus math stays a text node with the raw text", () => {
  let asked = 0;
  const { ops, elements } = plan("area is $$x^2$$", () => { asked++; return drawn(); });
  assert.equal(asked, 0);
  assert.equal(ops.pendingMath, undefined);
  assert.equal(get(elements, mathId("R", "a")), undefined);
  const txt = get(elements, textId("R", "a"));
  assert.equal(txt.strokeColor, "#1e1e1e");
  assert.equal(txt.originalText, "area is $$x^2$$");
});

test("a formula not drawn yet stays text and is listed once for the view", () => {
  const { ops, elements } = plan("$$x^2$$", () => null);
  assert.deepEqual(ops.pendingMath, [{ tex: "x^2", display: true, size: 20 }]);
  assert.equal(get(elements, mathId("R", "a")), undefined);
  assert.equal(get(elements, textId("R", "a")).strokeColor, "#1e1e1e");
});

test("a formula the renderer rejects is a text node with the raw source and a red dashed outline", () => {
  const { ops, elements } = plan("$$\\frac{$$", () => ({ error: "bad" }));
  assert.equal(ops.pendingMath, undefined);
  const node = get(elements, nodeId("R", "a"));
  assert.equal(node.strokeStyle, "dashed");
  assert.equal(node.strokeColor, MATH_BAD_STROKE);
  assert.equal(get(elements, mathId("R", "a")), undefined);
  assert.equal(get(elements, textId("R", "a")).originalText, "$$\\frac{$$");
  assert.equal(get(elements, textId("R", "a")).strokeColor, "#1e1e1e");
});

test("a second pass changes nothing; editing the block to plain text removes the picture and shows the text again", () => {
  const first = plan("$$x^2$$", () => drawn());
  const again = reconcile({ elements: first.elements, tree: first.tree, sizes, textOf: (u, n) => n.string, layout: "right", mathOf: () => drawn() });
  assert.deepEqual([again.add.length, again.update.length, again.remove.length], [0, 0, 0]);
  const tree = treeFromPull(blk("R", "Root", [blk("a", "plain words")]), {});
  const ops = reconcile({ elements: first.elements, tree, sizes, textOf: (u, n) => n.string, layout: "right", mathOf: () => drawn() });
  assert.ok(ops.remove.includes(mathId("R", "a")));
  const next = applyOps(first.elements, ops);
  assert.equal(get(next, textId("R", "a")).strokeColor, "#1e1e1e");
  assert.equal(get(next, textId("R", "a")).originalText, "plain words");
});

test("a wide formula is scaled to fit; its natural size stays in the marker", () => {
  const { elements } = plan("$$wide$$", () => drawn(900, 60));
  const img = get(elements, mathId("R", "a"));
  assert.equal(img.width, 600);
  assert.equal(img.height, 40);
  assert.equal(mmOf(img).w, 900);
});

// ---- view: cache, batches, failures ----

function viewSetup({ raw, engine }) {
  const rafQ = [];
  const raf = (fn) => { rafQ.push(fn); return rafQ.length; };
  const flush = async () => {
    for (let n = 0; n < 60; n++) {
      const q = rafQ.splice(0);
      for (const fn of q) fn?.();
      await tick();
    }
  };
  const frame = async () => {
    const q = rafQ.splice(0);
    for (const fn of q) fn?.();
    for (let n = 0; n < 5; n++) await tick();
  };
  const tree0 = treeFromPull(raw, {});
  let elements = applyOps([], reconcile({ elements: [], tree: tree0, sizes, textOf: (u, n) => n.string, layout: "right" }));
  const listeners = { change: new Set(), up: new Set(), scroll: new Set() };
  const files = [];
  const app = {
    state: { cursorButton: "up", selectedElementIds: {}, isLoading: false, zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0 },
    scene: { nonce: 1, getSceneNonce() { return this.nonce; } },
    files: {},
    getSceneElementsIncludingDeleted: () => elements,
    addFiles: (list) => { files.push(...list); for (const f of list) app.files[f.id] = f; },
    updateScene(u) { if (u.elements) { elements = u.elements; app.scene.nonce += 1; } },
    onChangeEmitter: { on: (cb) => { listeners.change.add(cb); return () => listeners.change.delete(cb); } },
    onScrollChangeEmitter: { on: (cb) => { listeners.scroll.add(cb); return () => listeners.scroll.delete(cb); } },
    onPointerUpEmitter: { on: (cb) => { listeners.up.add(cb); return () => listeners.up.delete(cb); } },
  };
  const containerEl = { children: [], append(n) { this.children.push(n); }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {}, focus() {} };
  const body = { children: [], append(el) { this.children.push(el); } };
  const doc = {
    body, visibilityState: "visible", addEventListener() {}, removeEventListener() {},
    defaultView: { addEventListener() {}, removeEventListener() {} },
    createElement: () => ({ style: {}, className: "", addEventListener() {}, removeEventListener() {}, children: [], append(c) { this.children.push(c); }, querySelectorAll() { return []; }, remove() {}, focus() {}, select() {} }),
  };
  let cb = null;
  const writer = {
    pullTree: () => raw,
    watchTree: (uid, fn) => { cb = fn; return () => {}; },
    isBusy: () => false,
  };
  const native = { activeEditor: () => ({ app }), selectedElementIds: () => [], viewportRectOf: () => ({ left: 0, top: 0, width: 100, height: 40 }), zoomTo() {} };
  const measurer = { measure, ensureFonts: async () => false, clear() {} };
  const mm = createMindMap({ doc, api: { util: { generateUID: () => "gen" }, data: { pull: () => ({}) } }, writer, measurer, native, toaster: { show() {} }, raf, caf() {}, now: () => Date.now(), getMathEngine: () => engine });
  const unmount = mm.mount({ app, containerEl, outerEl: null, zIndex: 100 });
  return { app, flush, frame, files, unmount, push: (r) => cb(r), els: () => elements };
}

function countingEngine({ fail = () => false } = {}) {
  const calls = [];
  return {
    calls,
    available: () => true,
    tex2svg: async (tex, o) => {
      calls.push({ tex, size: o.fontSize });
      if (fail(tex)) throw new Error("ParseError");
      return SVG(10 + tex.length * 5, 24);
    },
  };
}

test("view: formula nodes render once per formula; a refresh reuses the cache, a changed block renders only itself", async () => {
  const engine = countingEngine();
  const raw = blk("R", "Root", [blk("a", "$$x^2$$"), blk("b", "$$x^2$$"), blk("c", "$$y^3$$"), blk("d", "words")]);
  const t = viewSetup({ raw, engine });
  await t.flush();
  assert.deepEqual(engine.calls.map((c) => c.tex).sort(), ["x^2", "y^3"], "two distinct formulas, three nodes");
  const imgs = () => t.els().filter((e) => !e.isDeleted && e.type === "image");
  assert.deepEqual(imgs().map((e) => e.id).sort(), [mathId("R", "a"), mathId("R", "b"), mathId("R", "c")]);
  assert.ok(t.files.length >= 2 && t.files.every((f) => f.mimeType === "image/svg+xml"), "the drawing holds the picture files");
  for (const e of imgs()) assert.ok(t.app.files[e.fileId], "every picture has its file");
  t.push(raw);
  await t.flush();
  assert.equal(engine.calls.length, 2, "refresh with the same text draws nothing");
  raw[":block/children"][0][":block/string"] = "$$z$$";
  t.push(raw);
  await t.flush();
  assert.equal(engine.calls.length, 3, "only the changed block renders");
  assert.equal(engine.calls.at(-1).tex, "z");
  assert.equal(imgs().length, 3);
  t.unmount();
});

test("view: formulas render in batches of ten, one frame apart", async () => {
  const engine = countingEngine();
  const kids = Array.from({ length: 25 }, (_, i) => blk(`n${i}`, `$$f${i}$$`));
  const t = viewSetup({ raw: blk("R", "Root", kids), engine });
  const deltas = [];
  let prev = 0;
  for (let n = 0; n < 12; n++) {
    await t.frame();
    if (engine.calls.length !== prev) deltas.push(engine.calls.length - prev);
    prev = engine.calls.length;
  }
  assert.deepEqual(deltas, [10, 10, 5]);
  assert.equal(t.els().filter((e) => !e.isDeleted && e.type === "image").length, 25);
  t.unmount();
});

test("view: a formula the renderer rejects shows its source with a red dashed outline, is tried once, and raises no toast", async () => {
  const engine = countingEngine({ fail: (tex) => tex === "\\bad" });
  const raw = blk("R", "Root", [blk("a", "$$\\bad$$"), blk("b", "$$ok$$")]);
  const t = viewSetup({ raw, engine });
  await t.flush();
  const a = t.els().find((e) => e.id === nodeId("R", "a"));
  assert.equal(a.strokeStyle, "dashed");
  assert.equal(a.strokeColor, MATH_BAD_STROKE);
  assert.equal(t.els().find((e) => e.id === textId("R", "a")).originalText, "$$\\bad$$");
  assert.ok(t.els().find((e) => e.id === mathId("R", "b") && !e.isDeleted));
  t.push(raw);
  await t.flush();
  assert.equal(engine.calls.filter((c) => c.tex === "\\bad").length, 1, "failure is cached, not retried");
  t.unmount();
});

// ---- reset size ----

const formulaImage = (id, w, h, nat) => ({
  ...baseElement(id, "image", 10, 20, w, h), fileId: `f${id}`, status: "saved", scale: [1, 1], crop: null,
  customData: { plexusTex: { tex: "x", display: true, fontSize: 20, color: "#1e1e1e", width: nat.width, height: nat.height } },
});

test("resetSizePatches: pictures go to natural size and keep their corner; a node stands for its picture; others are left", () => {
  const a = formulaImage("a", 200, 100, { width: 60, height: 30 });
  const b = formulaImage("b", 20, 10, { width: 60, height: 30 });
  const ok = formulaImage("ok", 60, 30, { width: 60, height: 30 });
  const { elements } = plan("$$x^2$$", () => drawn(80, 30));
  const node = get(elements, nodeId("R", "a"));
  const img = { ...get(elements, mathId("R", "a")), width: 160, height: 60 };
  const scene = [a, b, ok, ...elements.filter((e) => e.id !== img.id), img];
  const out = resetSizePatches([a, b, ok, node, baseElement("r", "rectangle", 0, 0, 5, 5)], scene);
  assert.deepEqual(out.map((p) => p.id), ["a", "b", mathId("R", "a")]);
  assert.deepEqual(out[0].patch, { width: 60, height: 30 });
  assert.deepEqual(out[2].patch, { width: 80, height: 30 });
});

function packEnv({ scene, selected }) {
  const log = { writes: [], toasts: [] };
  const app = {};
  const editor = { app, drawingUid: "d" };
  const env = {
    log, win: {}, doc: { body: {} }, api: {},
    editor: () => editor, need: () => editor,
    all: () => scene, selected: () => selected,
    toast: (m) => log.toasts.push(m), scripted: () => false,
    apply: (_ed, label, next) => { log.writes.push({ label, result: next(scene) }); return true; },
  };
  return { env, log };
}

test("Reset LaTeX size: several selected pictures and a mind map node reset in one write", () => {
  const a = formulaImage("a", 200, 100, { width: 60, height: 30 });
  const b = formulaImage("b", 20, 10, { width: 50, height: 25 });
  const { elements } = plan("$$x^2$$", () => drawn(80, 30));
  const node = get(elements, nodeId("R", "a"));
  const scene = [a, b, ...elements.map((e) => (e.id === mathId("R", "a") ? { ...e, width: 150, height: 50 } : e))];
  const t = packEnv({ scene, selected: [a, b, node] });
  const row = extras.commands(t.env, {}).find((r) => r.id === "latex-reset-size");
  assert.ok(row);
  assert.equal(row.when.match(a), true);
  assert.equal(row.when.match(node), true);
  assert.equal(row.when.match(baseElement("r", "rectangle", 0, 0, 5, 5)), false);
  row.run({});
  assert.equal(t.log.writes.length, 1, "one write, one undo step");
  assert.equal(t.log.writes[0].label, "Reset LaTeX size");
  const out = new Map(t.log.writes[0].result.map((e) => [e.id, e]));
  assert.deepEqual([out.get("a").width, out.get("a").height], [60, 30]);
  assert.deepEqual([out.get("b").width, out.get("b").height], [50, 25]);
  assert.deepEqual([out.get(mathId("R", "a")).width, out.get(mathId("R", "a")).height], [80, 30]);
  assert.equal(out.get("a").x, 10, "top-left corner stays");
  assert.deepEqual(t.log.toasts, []);
});

test("Reset LaTeX size: nothing to reset says so", () => {
  const ok = formulaImage("ok", 60, 30, { width: 60, height: 30 });
  const t = packEnv({ scene: [ok], selected: [ok] });
  extras.commands(t.env, {}).find((r) => r.id === "latex-reset-size").run({});
  assert.deepEqual(t.log.toasts, ["Already at natural size"]);
  assert.equal(t.log.writes.length, 0);
});
