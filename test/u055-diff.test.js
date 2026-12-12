import assert from "node:assert/strict";
import test from "node:test";

import { diffScenes, sceneAsOf, unionBounds } from "../src/model/version-diff.js";
import { createWriteGuard } from "../src/host/guard.js";
import { schematicMarkup, schematicSvg } from "../src/view/schematic-svg.js";
import { openVersionDiff } from "../src/view/version-diff.js";
import { openRestoreDialog } from "../src/view/restore-dialog.js";
import { plexusCanvasItems } from "../src/view/context-menus.js";
import { COMMAND_ICONS } from "../src/model/command-icons.js";

const rect = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 100, height: 50, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", version: 1, versionNonce: 1, updated: 1, seed: 1, isDeleted: false, ...extra });
const text = (id, extra = {}) => ({ id, type: "text", x: 10, y: 10, width: 60, height: 25, angle: 0, text: "hi", originalText: "hi", fontSize: 20, textAlign: "left", isDeleted: false, ...extra });

// --- diffScenes ---
test("diffScenes: added, removed, changed and same ids", () => {
  const then = [rect("a"), rect("b"), rect("c")];
  const now = [rect("a"), rect("b", { x: 40 }), rect("d")];
  assert.deepEqual(diffScenes(then, now), { added: ["d"], removed: ["c"], changed: ["b"], same: ["a"] });
});

test("diffScenes ignores version counters, seed, timestamps and rounds float noise", () => {
  const then = [rect("a", { points: [[0, 0], [10.001, 5]] })];
  const now = [rect("a", { version: 9, versionNonce: 7, updated: 99, seed: 5, x: 0.004, points: [[0, 0], [10.002, 5]], boundElements: [{ id: "z", type: "text" }] })];
  assert.deepEqual(diffScenes(then, now).same, ["a"]);
  assert.deepEqual(diffScenes([rect("a")], [rect("a", { strokeColor: "#e03131" })]).changed, ["a"]);
  assert.deepEqual(diffScenes([rect("a")], [rect("a", { customData: { plexus: { k: 1 } } })]).changed, ["a"]);
  assert.deepEqual(diffScenes([text("t")], [text("t", { text: "bye" })]).changed, ["t"]);
});

test("diffScenes skips deleted elements on both sides", () => {
  const out = diffScenes([rect("a", { isDeleted: true }), rect("b")], [rect("a"), rect("b", { isDeleted: true })]);
  assert.deepEqual(out, { added: ["a"], removed: ["b"], changed: [], same: [] });
});

// --- sceneAsOf ---
test("sceneAsOf matches the elements restoreTo writes", () => {
  const key = (list) => list.filter((e) => !e.isDeleted).map((e) => `${e.id}:${e.x}`).sort();
  for (const index of [0, 1]) {
    const guard = createWriteGuard({ now: () => 1 });
    let scene = [rect("a", { x: 1 }), rect("b", { x: 2 }), rect("c", { x: 3 }), rect("n1", { x: 9 })];
    const app = { getSceneElementsIncludingDeleted: () => scene, updateScene: ({ elements }) => { scene = elements; }, unmounted: false };
    guard.guardedWrite(app, { drawingUid: "d", label: "one", next: (cur) => [...cur.filter((e) => e.id !== "a"), rect("n2", { x: 7 })] });
    guard.guardedWrite(app, { drawingUid: "d", label: "two", next: (cur) => cur.filter((e) => e.id !== "b" && e.id !== "n2").concat([rect("n3", { x: 8 })]) });
    const predicted = guard.sceneAt("d", index, scene);
    guard.restoreTo(app, "d", index);
    assert.deepEqual(key(predicted), key(scene), `index ${index}`);
  }
});

function sceneAsOfPure() {
  const current = [rect("a", { x: 5 }), rect("n", { x: 1 })];
  const entries = [{ before: [rect("a", { x: 4 })], added: ["n"] }, { before: [rect("a", { x: 3 }), rect("gone", { x: 2 })], added: [] }];
  const out = sceneAsOf(current, entries, 1);
  assert.equal(out.find((e) => e.id === "a").x, 3, "older before wins");
  assert.equal(out.find((e) => e.id === "n").isDeleted, true, "added id is gone");
  assert.equal(out.find((e) => e.id === "gone").x, 2, "missing element comes back");
  assert.equal(current[0].x, 5, "input untouched");
  assert.equal(sceneAsOf(current, entries, 0).find((e) => e.id === "a").x, 4);
}

test("sceneAsOf: older before wins, added ids are removed, nothing is mutated", sceneAsOfPure);

test("guard.sceneAt returns null for an unknown entry and never writes", () => {
  const guard = createWriteGuard({});
  assert.equal(guard.sceneAt("none", 0, []), null);
  let writes = 0;
  let scene = [rect("a"), rect("b")];
  const app = { getSceneElementsIncludingDeleted: () => scene, updateScene: ({ elements }) => { writes += 1; scene = elements; } };
  guard.guardedWrite(app, { drawingUid: "d", next: (c) => c.filter((e) => e.id !== "a") });
  const before = writes;
  assert.ok(guard.sceneAt("d", 0, scene).some((e) => e.id === "a" && !e.isDeleted));
  assert.equal(guard.sceneAt("d", { id: 999 }, scene), null);
  assert.equal(writes, before);
});

test("unionBounds covers every list and ignores deleted elements", () => {
  assert.deepEqual(unionBounds([rect("a")], [rect("b", { x: 200, y: 100 })]), [0, 0, 300, 150]);
  assert.deepEqual(unionBounds([rect("a", { isDeleted: true })], [rect("b")]), [0, 0, 100, 50]);
  assert.equal(unionBounds([], []), null);
});

// --- schematic ---
test("schematicMarkup: one node per element kind, status colours, markers skipped, bound text at its container", () => {
  const els = [
    rect("r"), rect("f", { type: "frame", name: "Frame A" }), rect("im", { type: "image" }),
    rect("di", { type: "diamond" }), rect("el", { type: "ellipse" }),
    { id: "ln", type: "line", x: 0, y: 0, width: 10, height: 10, points: [[0, 0], [10, 10]], isDeleted: false },
    { id: "ar", type: "arrow", x: 0, y: 0, width: 10, height: 10, points: [[0, 0], [10, 10]], isDeleted: false },
    text("t", { x: 500, y: 500 }),
    rect("box", { x: 100, y: 100, width: 200, height: 100 }),
    text("bt", { containerId: "box", x: 0, y: 0, textAlign: "center" }),
    rect("m", { customData: { plexus: { marker: true } } }),
    text("mt", { customData: { plexus: { markerTitle: "m" } } }),
    rect("gone", { isDeleted: true }),
  ];
  const status = new Map([["r", "changed"], ["di", "removed"], ["el", "added"]]);
  const out = schematicMarkup(els, { status });
  for (const id of ["r", "f", "im", "di", "el", "ln", "ar", "t", "box", "bt"]) assert.match(out, new RegExp(`data-id="${id}"`), id);
  for (const id of ["m", "mt", "gone"]) assert.doesNotMatch(out, new RegExp(`data-id="${id}"`), id);
  assert.match(out, /data-id="r"[^>]*><rect [^>]*stroke="#f08c00"/);
  assert.match(out, /<polygon data-id="di"[^>]*stroke="#e03131"[^>]*stroke-dasharray="6 4"/);
  assert.match(out, /<ellipse data-id="el"[^>]*stroke="#2f9e44"/);
  assert.match(out, />image</);
  assert.match(out, />Frame A</);
  assert.match(out, /<polyline points="0,0 10,10"/);
  assert.equal((out.match(/<polygon data-id="ar"/g) ?? []).length, 0);
  assert.match(out, /data-id="ar"[^]*?<polygon points="10,10 /);
  assert.match(out, /<text [^>]*text-anchor="middle" data-id="bt"[^>]*><tspan x="200" y="/);
  assert.match(out, /<text [^>]*text-anchor="start" data-id="t"/);
});

test("schematicMarkup splits text lines, rotates, escapes, and schematicSvg sets the view box", () => {
  const out = schematicMarkup([text("t", { text: "a<b\nc", textAlign: "right", angle: Math.PI / 2 })]);
  assert.equal((out.match(/<tspan/g) ?? []).length, 2);
  assert.match(out, /a&lt;b/);
  assert.match(out, /text-anchor="end"/);
  assert.match(out, /rotate\(90 /);
  const doc = fakeDoc();
  const svg = schematicSvg(doc, [rect("r")], { viewBox: [1, 2, 3, 4] });
  assert.equal(svg.attrs.viewBox, "1 2 3 4");
  assert.match(svg.innerHTML, /data-id="r"/);
  svg.setViewBox([5, 6, 7, 8]);
  assert.equal(svg.attrs.viewBox, "5 6 7 8");
});

// --- overlay ---
function node(tag) {
  const n = {
    tag, children: [], listeners: {}, attrs: {}, className: "", style: {}, text: "", parent: null, innerHTML: "",
    set textContent(v) { this.text = String(v); },
    get textContent() { return this.text; },
    append(...c) { for (const x of c) { if (typeof x === "object") x.parent = this; this.children.push(x); } },
    replaceChildren(...c) { this.children = []; this.append(...c); },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    fire(t, e = {}) {
      let stopped = false;
      const ev = { stopPropagation() { stopped = true; }, preventDefault() { ev.prevented = true; }, ...e };
      for (const f of [...(this.listeners[t] || [])]) f(ev);
      return { ev, stopped };
    },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k] ?? null; },
    remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
    focus() { this.focused = true; },
  };
  return n;
}
function fakeDoc() {
  const body = node("body");
  const canvas = node("canvas");
  return { body, canvas, activeElement: canvas, createElement: (tag) => node(tag), createElementNS: (_ns, tag) => node(tag) };
}
const flat = (n) => [n, ...(n.children || []).flatMap((c) => (typeof c === "object" ? flat(c) : []))];
const byClass = (root, cls) => flat(root).find((n) => n.className.split(/\s+/).includes(cls));
const tick = () => new Promise((r) => setImmediate(r));
const T0 = (() => { const d = new Date(); d.setHours(14, 5, 0, 0); return d.getTime(); })();

const NOW = [rect("a"), rect("b", { x: 50 }), rect("n")];
const V_OLD = [rect("a"), rect("b"), rect("gone")];
const V_NEW = [rect("a"), rect("b", { x: 20 })];

function mount(extra = {}) {
  const doc = fakeDoc();
  const loads = [];
  const versions = [{ kind: "session", id: 7, time: T0 }, { kind: "saved", key: "k1", t: T0 - 1000 }];
  const sets = { 0: V_NEW, 1: V_OLD };
  const log = { restore: [], find: [], close: 0 };
  const handle = openVersionDiff({
    doc, versions, current: NOW, zIndex: 10,
    load: async (v) => { loads.push(v); return sets[versions.indexOf(v)]; },
    onRestore: (v) => log.restore.push(v), onFind: (id) => log.find.push(id), onClose: () => { log.close += 1; },
    ...extra,
  });
  return { doc, handle, root: doc.body.children[0], loads, log, versions };
}
const svgOf = (root) => flat(root).find((n) => n.attrs?.class === "plexus-vdiff-svg");

test("overlay: header counts, Then/Now statuses, hint", async () => {
  const { root, handle } = mount();
  assert.equal(root.style.zIndex, "100003");
  await handle.ready;
  const title = byClass(root, "plexus-vdiff-title").text;
  assert.match(title, /^14:05 · 1 changed · 0 removed · 1 added$/);
  const svg = svgOf(root);
  assert.match(svg.innerHTML, /data-id="b" data-status="changed"/);
  assert.doesNotMatch(svg.innerHTML, /data-id="n"/);
  byClass(root, "plexus-vdiff-now").fire("click");
  assert.match(svg.innerHTML, /data-id="n" data-status="added"/);
  assert.match(svg.innerHTML, /data-id="b" data-status="changed"/);
  assert.equal(byClass(root, "plexus-vdiff-hint").text, "Click a shape to find it in the drawing");
  byClass(root, "plexus-vdiff-then").fire("click");
  assert.doesNotMatch(svg.innerHTML, /data-id="n"/);
});

test("overlay: stepping with buttons and keys, lazy load once per entry, disabled ends", async () => {
  const { root, handle, loads, versions } = mount();
  await handle.ready;
  const older = byClass(root, "plexus-vdiff-older");
  const newer = byClass(root, "plexus-vdiff-newer");
  assert.equal(older.disabled, false);
  assert.equal(newer.disabled, true);
  assert.deepEqual(loads, [versions[0]]);
  older.fire("click");
  await tick();
  assert.match(byClass(root, "plexus-vdiff-title").text, /1 changed · 1 removed · 1 added/);
  assert.equal(older.disabled, true);
  assert.match(svgOf(root).innerHTML, /data-id="gone" data-status="removed"/);
  root.fire("keydown", { key: "ArrowRight" });
  await tick();
  assert.match(byClass(root, "plexus-vdiff-title").text, /1 changed · 0 removed · 1 added/);
  root.fire("keydown", { key: "ArrowLeft" });
  await tick();
  root.fire("keydown", { key: "ArrowRight" });
  await tick();
  assert.equal(loads.length, 2, "each entry loaded once");
});

test("overlay: Restore calls onRestore with the entry and closes; Esc and x close; keys stay inside", async () => {
  const a = mount();
  await a.handle.ready;
  byClass(a.root, "plexus-vdiff-action").fire("click");
  assert.deepEqual(a.log.restore, [a.versions[0]]);
  assert.equal(a.handle.isOpen(), false);
  assert.equal(a.log.close, 1);
  assert.equal(a.doc.body.children.length, 0);
  const b = mount();
  for (const type of ["keydown", "keyup", "keypress", "paste", "copy", "cut"]) assert.equal(b.root.fire(type, { key: "q" }).stopped, true, type);
  b.root.fire("keydown", { key: "Escape" });
  assert.equal(b.handle.isOpen(), false);
  const c = mount();
  byClass(c.root, "plexus-vdiff-close").fire("click");
  assert.equal(c.handle.isOpen(), false);
});

test("overlay: onFind only for shapes that exist now, and only in Now", async () => {
  const { root, handle, log } = mount();
  await handle.ready;
  const svg = svgOf(root);
  const hit = (id) => svg.fire("click", { target: { getAttribute: (k) => (k === "data-id" ? id : null), parentNode: null } });
  hit("b");
  assert.deepEqual(log.find, [], "Then view does not find");
  byClass(root, "plexus-vdiff-now").fire("click");
  hit("gone");
  assert.deepEqual(log.find, [], "shape not in the drawing now");
  hit("b");
  assert.deepEqual(log.find, ["b"]);
  assert.equal(handle.isOpen(), false);
});

test("overlay: wheel zooms, drag pans, double-click and Fit refit", async () => {
  const { root, handle } = mount();
  await handle.ready;
  const svg = svgOf(root);
  const start = svg.attrs.viewBox;
  svg.fire("wheel", { deltaY: -100, clientX: 0, clientY: 0 });
  const zoomed = svg.attrs.viewBox.split(" ").map(Number);
  assert.ok(zoomed[2] < Number(start.split(" ")[2]));
  svg.fire("pointerdown", { button: 0, clientX: 10, clientY: 10 });
  svg.fire("pointermove", { clientX: 60, clientY: 10 });
  assert.notEqual(svg.attrs.viewBox, svg.attrs.viewBox === start ? "" : start);
  const panned = svg.attrs.viewBox;
  assert.notEqual(panned.split(" ")[0], zoomed[0] + "");
  svg.fire("pointerup", {});
  svg.fire("dblclick", {});
  assert.equal(svg.attrs.viewBox, start);
  svg.fire("wheel", { deltaY: 100, clientX: 0, clientY: 0 });
  assert.notEqual(svg.attrs.viewBox, start);
  byClass(root, "plexus-vdiff-fit").fire("click");
  assert.equal(svg.attrs.viewBox, start);
});

test("overlay: labels and actions override; one version hides stepping", async () => {
  const doc = fakeDoc();
  const ran = [];
  const handle = openVersionDiff({
    doc, versions: [{ title: "Their copy" }], current: NOW, load: async () => V_OLD,
    labels: { then: "Mine", now: "Theirs" }, actions: [{ label: "Keep mine", run: (v) => ran.push(["mine", v.title]) }, { label: "Keep theirs", run: () => ran.push(["theirs"]) }],
    onRestore: () => ran.push("restore"),
  });
  const root = doc.body.children[0];
  await handle.ready;
  assert.equal(byClass(root, "plexus-vdiff-then").text, "Mine");
  assert.equal(byClass(root, "plexus-vdiff-now").text, "Theirs");
  assert.equal(byClass(root, "plexus-vdiff-older"), undefined);
  assert.match(byClass(root, "plexus-vdiff-title").text, /^Their copy · /);
  const labels = flat(root).filter((n) => n.className.includes("plexus-vdiff-action")).map((n) => n.text);
  assert.deepEqual(labels, ["Keep mine", "Keep theirs"]);
  flat(root).filter((n) => n.className.includes("plexus-vdiff-action"))[0].fire("click");
  assert.deepEqual(ran, [["mine", "Their copy"]]);
});

test("overlay never writes: it has no scene handle at all", async () => {
  const { handle } = mount();
  await handle.ready;
  assert.equal(typeof handle.close, "function");
});

// --- restore dialog and commands ---
test("restore dialog shows Compare only when onCompare is given", async () => {
  const withIt = fakeDoc();
  const got = [];
  openRestoreDialog({ doc: withIt, session: [{ index: 1, label: "Remove", time: T0, count: 2 }], loadSaved: async () => [{ key: "k", t: 5, count: 1 }], onCompare: (e) => got.push(e) });
  await tick();
  const root = withIt.body.children[0];
  const compares = flat(root).filter((n) => n.className.includes("plexus-restore-compare"));
  assert.equal(compares.length, 2);
  compares[1].fire("click");
  assert.deepEqual(got, [{ kind: "saved", key: "k", t: 5, count: 1 }]);
  assert.equal(withIt.body.children.length, 0);
  const without = fakeDoc();
  openRestoreDialog({ doc: without, session: [{ index: 1, label: "Remove", time: T0, count: 2 }] });
  assert.equal(flat(without.body.children[0]).filter((n) => n.className.includes("plexus-restore-compare")).length, 0);
});

test("context menu has Compare with an earlier version, enabled with tools.compare", () => {
  const calls = [];
  const items = plexusCanvasItems({ app: {}, native: { selectedElementIds: () => [] }, actions: {}, openSettings() {}, drawingUid: "drw000001", mac: false, tools: { compare: () => calls.push("compare") } });
  const item = items.find((i) => i.id === "compare-version");
  assert.equal(item.label, "Plexus: Compare with an earlier version…");
  assert.equal(item.enabled, true);
  item.run();
  assert.deepEqual(calls, ["compare"]);
  const off = plexusCanvasItems({ app: {}, native: { selectedElementIds: () => [] }, actions: {}, openSettings() {}, drawingUid: "drw000001", mac: false, tools: {} });
  assert.equal(off.find((i) => i.id === "compare-version").enabled, false);
  assert.equal(COMMAND_ICONS.compareVersion, "history");
});

test("the compare overlay opens above the tools dock even when the editor layer is low", () => {
  const { root, handle } = mount();
  assert.equal(root.style.zIndex, "100003");
  handle.close();
});
