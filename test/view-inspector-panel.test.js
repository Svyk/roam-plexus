import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { setCustom } from "../src/model/layer-tools.js";
import { createInspectorTab } from "../src/view/inspector-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });

function rig(initial, { selected = [], observer = false, active = true } = {}) {
  const doc = new FakeDoc();
  doc.defaultView = { innerWidth: 1200 };
  const observers = [];
  if (observer) {
    doc.defaultView.MutationObserver = class {
      constructor(cb) { this.cb = cb; this.gone = false; observers.push(this); }
      observe() {}
      disconnect() { this.gone = true; }
    };
  }
  const s = { elements: initial, selected: [...selected], subs: new Set(), edits: [], previews: [], ends: [], cancels: [], opens: [], tagCalls: 0, tagSelects: [], frames: [], editor: true, canvas: 0, active, snap: 0 };
  const ed = { app: {} };
  const deps = {
    doc,
    editor: () => (s.editor ? ed : null),
    elements: () => s.elements,
    selected: () => s.selected,
    onScene: (e, cb) => { s.subs.add(cb); return () => s.subs.delete(cb); },
    edit: (key, text) => { s.edits.push([key, text]); return true; },
    scrubBegin: () => { s.snap += 1; return { id: s.snap }; },
    scrubPreview: (key, text) => s.previews.push([key, text]),
    scrubEnd: (snap, key, text) => s.ends.push([snap.id, key, text]),
    scrubCancel: (snap) => s.cancels.push(snap.id),
    tagShapes: () => { s.tagCalls += 1; },
    selectTag: (t) => s.tagSelects.push(t),
    open: (link, opts) => s.opens.push([link, opts]),
    focusCanvas: () => { s.canvas += 1; return true; },
    schedule: (cb) => { s.frames.push(cb); return () => { s.frames = s.frames.filter((f) => f !== cb); }; },
  };
  const tab = createInspectorTab(deps);
  const pane = doc.createElement("div");
  pane.className = "plexus-sp-pane";
  doc.body.append(pane);
  const before = doc.listeners.length;
  tab.render(pane, { isActive: () => s.active });
  const flush = () => { const f = s.frames.splice(0); for (const cb of f) cb(); };
  const emit = () => { for (const cb of [...s.subs]) cb(); flush(); };
  const row = (key) => pane.findAll("plexus-ins-row").find((r) => r.getAttribute("data-field") === key);
  const input = (key) => row(key).findAll("plexus-ins-input")[0];
  const label = (key) => row(key).findAll("plexus-ins-label")[0];
  return { s, doc, tab, pane, flush, emit, row, input, label, before, observers };
}

test("nothing selected shows a short line and hides the fields", () => {
  const r = rig([el("a", "rectangle")]);
  assert.equal(r.pane.findAll("plexus-ins-head")[0].textContent, "Nothing selected");
  assert.equal(r.pane.findAll("plexus-ins-grid")[0].hidden, true);
  assert.equal(r.pane.findAll("plexus-ins-empty")[0].hidden, false);
  r.tab.dispose();
});

test("one selected shape fills the fields; text has no width and font size shows", () => {
  const r = rig([el("a", "rectangle", { x: 12, width: 34 }), el("t", "text", { fontSize: 22, text: "x", originalText: "x" })], { selected: ["a"] });
  assert.equal(r.input("x").value, "12");
  assert.equal(r.input("width").value, "34");
  assert.equal(r.row("fontSize").hidden, true);
  assert.equal(r.pane.findAll("plexus-ins-head")[0].textContent, "1 shape");
  r.s.selected = ["t"];
  r.emit();
  assert.equal(r.row("width").hidden, true);
  assert.equal(r.row("fontSize").hidden, false);
  assert.equal(r.input("fontSize").value, "22");
  r.tab.dispose();
});

test("mixed values show blank with a Mixed placeholder", () => {
  const r = rig([el("a", "rectangle", { x: 1 }), el("b", "rectangle", { x: 2 })], { selected: ["a", "b"] });
  assert.equal(r.input("x").value, "");
  assert.equal(r.input("x").placeholder, "Mixed");
  assert.equal(r.input("y").value, "0");
  r.tab.dispose();
});

test("it follows the shapes as they are dragged, one paint per animation frame", () => {
  const r = rig([el("a", "rectangle", { x: 0 })], { selected: ["a"] });
  assert.equal(r.s.subs.size, 1);
  r.s.elements = [el("a", "rectangle", { x: 5 })];
  for (const cb of [...r.s.subs]) cb();
  for (const cb of [...r.s.subs]) cb();
  assert.equal(r.s.frames.length, 1);
  assert.equal(r.input("x").value, "0");
  r.flush();
  assert.equal(r.input("x").value, "5");
  r.tab.dispose();
});

test("a field being typed in is not overwritten by the scene", () => {
  const r = rig([el("a", "rectangle", { x: 0 })], { selected: ["a"] });
  const x = r.input("x");
  x.value = "99";
  fire(x, "input");
  r.s.elements = [el("a", "rectangle", { x: 7 })];
  r.emit();
  assert.equal(x.value, "99");
  r.tab.dispose();
});

test("Enter commits one edit and gives the canvas its keys back", () => {
  const r = rig([el("a", "rectangle", { x: 0 })], { selected: ["a"] });
  const x = r.input("x");
  x.value = "40";
  fire(x, "input");
  fire(x, "keydown", { key: "Enter" });
  assert.deepEqual(r.s.edits, [["x", "40"]]);
  assert.equal(r.s.canvas, 1);
  fire(x, "blur");
  assert.equal(r.s.edits.length, 1);
  r.tab.dispose();
});

test("leaving the field commits; an unchanged field commits nothing; Escape reverts", () => {
  const r = rig([el("a", "rectangle", { x: 3 })], { selected: ["a"] });
  const x = r.input("x");
  fire(x, "blur");
  assert.equal(r.s.edits.length, 0);
  x.value = "8";
  fire(x, "input");
  fire(x, "blur");
  assert.deepEqual(r.s.edits, [["x", "8"]]);
  x.value = "55";
  fire(x, "input");
  fire(x, "keydown", { key: "Escape" });
  assert.equal(x.value, "3");
  assert.equal(r.s.edits.length, 1);
  assert.equal(r.s.canvas, 1);
  r.tab.dispose();
});

test("arrow keys step by 1, Shift by 10, from the value shown", () => {
  const r = rig([el("a", "rectangle", { width: 100, strokeWidth: 2 })], { selected: ["a"] });
  fire(r.input("width"), "keydown", { key: "ArrowUp" });
  fire(r.input("width"), "keydown", { key: "ArrowDown", shiftKey: true });
  fire(r.input("strokeWidth"), "keydown", { key: "ArrowUp" });
  assert.deepEqual(r.s.edits, [["width", "101"], ["width", "90"], ["strokeWidth", "2.5"]]);
  r.tab.dispose();
});

test("an arrow key on a mixed field sends a relative change", () => {
  const r = rig([el("a", "rectangle", { x: 1 }), el("b", "rectangle", { x: 2 })], { selected: ["a", "b"] });
  fire(r.input("x"), "keydown", { key: "ArrowUp" });
  fire(r.input("x"), "keydown", { key: "ArrowDown", shiftKey: true });
  assert.deepEqual(r.s.edits, [["x", "+1"], ["x", "-10"]]);
  r.tab.dispose();
});

test("typing +20 into a multi-selection sends the text as typed", () => {
  const r = rig([el("a", "rectangle"), el("b", "rectangle")], { selected: ["a", "b"] });
  const w = r.input("width");
  w.value = "+20";
  fire(w, "input");
  fire(w, "keydown", { key: "Enter" });
  assert.deepEqual(r.s.edits, [["width", "+20"]]);
  r.tab.dispose();
});

test("the corners drop-down commits at once", () => {
  const r = rig([el("a", "rectangle")], { selected: ["a"] });
  const sel = r.input("roundness");
  sel.value = "round";
  fire(sel, "change");
  assert.deepEqual(r.s.edits, [["roundness", "round"]]);
  r.tab.dispose();
});

test("dragging a label scrubs: previews each frame, one end on release, listeners gone", () => {
  const r = rig([el("a", "rectangle", { x: 10 })], { selected: ["a"] });
  const base = r.doc.listeners.length;
  fire(r.label("x"), "pointerdown", { button: 0, clientX: 100 });
  assert.equal(r.doc.listeners.length, base + 3);
  fire(r.doc, "pointermove", { clientX: 120 });
  fire(r.doc, "pointermove", { clientX: 140 });
  assert.equal(r.input("x").value, "30");
  assert.equal(r.s.previews.length, 0);
  r.flush();
  assert.deepEqual(r.s.previews, [["x", "30"]]);
  fire(r.doc, "pointerup", {});
  assert.deepEqual(r.s.ends, [[1, "x", "30"]]);
  assert.equal(r.doc.listeners.length, base);
  assert.equal(r.s.edits.length, 0);
  r.tab.dispose();
});

test("a click on a label without moving writes nothing; pointer cancel puts the scene back", () => {
  const r = rig([el("a", "rectangle", { x: 10 })], { selected: ["a"] });
  fire(r.label("x"), "pointerdown", { button: 0, clientX: 100 });
  fire(r.doc, "pointerup", {});
  assert.equal(r.s.ends.length, 0);
  assert.equal(r.s.cancels.length, 0);
  fire(r.label("x"), "pointerdown", { button: 0, clientX: 100 });
  fire(r.doc, "pointermove", { clientX: 130 });
  fire(r.doc, "pointercancel", {});
  assert.deepEqual(r.s.cancels, [1]);
  assert.equal(r.s.ends.length, 0);
  r.tab.dispose();
});

test("scrubbing a mixed field does nothing", () => {
  const r = rig([el("a", "rectangle", { x: 1 }), el("b", "rectangle", { x: 2 })], { selected: ["a", "b"] });
  const base = r.doc.listeners.length;
  fire(r.label("x"), "pointerdown", { button: 0, clientX: 0 });
  assert.equal(r.doc.listeners.length, base);
  r.tab.dispose();
});

test("hidden tags show as chips; a page tag opens the page, a plain tag selects by tag, the button tags", () => {
  const a = setCustom(el("a", "rectangle", { link: "[[Plan]]" }), { tags: ["#Idea", "plain"], note: "later" });
  const r = rig([a], { selected: ["a"] });
  const chips = r.pane.findAll("plexus-ins-chip");
  assert.deepEqual(chips.map((c) => c.textContent), ["#Idea", "plain"]);
  assert.equal(r.pane.findAll("plexus-ins-note")[0].textContent, "later");
  fire(chips[0], "click", { shiftKey: true });
  assert.deepEqual(r.s.opens.at(-1), [{ kind: "page", title: "Idea" }, { sidebar: true }]);
  fire(chips[1], "click", {});
  assert.deepEqual(r.s.tagSelects, ["plain"]);
  fire(chips[0], "click", { altKey: true });
  assert.deepEqual(r.s.tagSelects, ["plain", "#Idea"]);
  fire(r.pane.findAll("plexus-ins-small")[0], "click");
  assert.equal(r.s.tagCalls, 1);
  r.tab.dispose();
});

test("links list opens pages and blocks", () => {
  const t = el("t", "text", { text: "see [[Other]] and ((abcdefghi))", originalText: "see [[Other]] and ((abcdefghi))" });
  const r = rig([t], { selected: ["t"] });
  const links = r.pane.findAll("plexus-ins-link");
  assert.equal(links.length, 2);
  fire(links[0], "click", {});
  fire(links[1], "click", { shiftKey: true });
  assert.deepEqual(r.s.opens, [[{ kind: "page", title: "Other" }, { sidebar: false }], [{ kind: "block", uid: "abcdefghi" }, { sidebar: true }]]);
  r.tab.dispose();
});

test("the scene is watched only while the tab shows", () => {
  const r = rig([el("a", "rectangle")], { selected: ["a"], observer: true, active: false });
  assert.equal(r.s.subs.size, 0);
  r.s.active = true;
  r.tab.onShow();
  assert.equal(r.s.subs.size, 1);
  r.s.active = false;
  r.observers[0].cb();
  assert.equal(r.s.subs.size, 0);
  r.tab.dispose();
  assert.equal(r.observers[0].gone, true);
});

test("a closed editor shows a line; dispose removes every listener and an open scrub", () => {
  const r = rig([el("a", "rectangle")], { selected: ["a"] });
  fire(r.label("x"), "pointerdown", { button: 0, clientX: 0 });
  fire(r.doc, "pointermove", { clientX: 20 });
  r.tab.dispose();
  assert.equal(r.doc.listeners.length, r.before);
  assert.equal(countListeners(r.pane), 0);
  assert.equal(r.s.subs.size, 0);
  assert.deepEqual(r.s.cancels, [1]);
  const r2 = rig([el("a", "rectangle")], { selected: ["a"] });
  r2.s.editor = false;
  r2.tab.refresh();
  assert.equal(r2.pane.findAll("plexus-ins-head")[0].textContent, "No drawing open");
  r2.tab.dispose();
});
