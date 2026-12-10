import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { buildTree, flatten, isHiddenEl } from "../src/model/layer-tools.js";
import { createLayersTab } from "../src/view/layers-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });
const best = (fn, n = 3) => { let b = Infinity; for (let i = 0; i < n; i += 1) { const t = performance.now(); fn(); b = Math.min(b, performance.now() - t); } return b; };

function rig(initial, { selected = [], observer = false, active = true } = {}) {
  const doc = new FakeDoc();
  const observers = [];
  doc.defaultView = { innerWidth: 1200 };
  if (observer) {
    doc.defaultView.MutationObserver = class {
      constructor(cb) { this.cb = cb; this.gone = false; observers.push(this); }
      observe() {}
      disconnect() { this.gone = true; }
    };
  }
  const s = {
    elements: initial, selected: new Set(selected), subs: new Set(), writes: [], selects: [], views: [], canvas: 0, frames: [], editor: true, active,
  };
  const ed = { app: { state: { width: 1000, height: 600 } } };
  const deps = {
    doc,
    editor: () => (s.editor ? ed : null),
    elements: () => s.elements,
    selected: () => s.selected,
    onScene: (e, cb) => { s.subs.add(cb); return () => s.subs.delete(cb); },
    write: (label, next, opts) => { s.writes.push({ label, opts }); s.elements = next(s.elements); for (const cb of [...s.subs]) cb(); return true; },
    select: (ids) => { s.selects.push(ids); s.selected = new Set(ids); },
    setView: (p) => s.views.push(p),
    state: () => ed.app.state,
    focusCanvas: () => { s.canvas += 1; return true; },
    schedule: (cb) => { s.frames.push(cb); return () => { s.frames = s.frames.filter((f) => f !== cb); }; },
  };
  const tab = createLayersTab(deps);
  const pane = doc.createElement("div");
  pane.className = "plexus-sp-pane";
  doc.body.append(pane);
  const before = doc.listeners.length;
  tab.render(pane, { isActive: () => s.active });
  const list = pane.findAll("plexus-lp-list")[0];
  const q = (cls) => pane.findAll(cls);
  const flush = () => { const f = s.frames.splice(0); for (const cb of f) cb(); };
  const emit = () => { for (const cb of [...s.subs]) cb(); flush(); };
  const rows = () => q("plexus-lp-row");
  const rowOf = (key) => rows().find((r) => r.getAttribute("data-key") === key);
  const part = (key, cls) => rowOf(key).findAll(cls)[0];
  return { s, doc, tab, pane, list, q, flush, emit, rows, rowOf, part, observers, before, ed };
}

const three = () => [el("a", "rectangle"), el("b", "ellipse"), el("c", "diamond")];
const keysIn = (r) => r.rows().map((x) => x.getAttribute("data-key"));

test("only the rows in view are in the DOM, and scrolling moves the window", () => {
  const els = [];
  for (let i = 0; i < 5000; i += 1) els.push(el(`e${i}`, "rectangle"));
  const r = rig(els);
  r.list.clientHeight = 280;
  r.list.scrollTop = 0;
  fire(r.list, "scroll");
  assert.ok(r.rows().length < 40, `${r.rows().length} rows`);
  assert.equal(r.q("plexus-lp-sizer")[0].style.height, `${5000 * 28}px`);
  assert.equal(r.rows()[0].getAttribute("data-key"), "e:e4999");
  r.list.scrollTop = 28 * 2000;
  fire(r.list, "scroll");
  assert.ok(r.rows().length < 40);
  const keys = keysIn(r);
  assert.ok(keys.includes(`e:e${4999 - 2000}`));
  assert.ok(!keys.includes("e:e4999"));
  r.tab.dispose();
});

test("row names, glyph type and ARIA roles", () => {
  const r = rig(three());
  assert.equal(r.list.getAttribute("role"), "tree");
  assert.deepEqual(keysIn(r), ["e:c", "e:b", "e:a"]);
  assert.equal(r.part("e:c", "plexus-lp-name").textContent, "Diamond");
  assert.equal(r.part("e:b", "plexus-lp-glyph").getAttribute("data-type"), "ellipse");
  assert.equal(r.rowOf("e:a").getAttribute("role"), "treeitem");
  r.tab.dispose();
});

test("an empty drawing says so, and a filter with no match says so", () => {
  const r = rig([]);
  const empty = r.q("plexus-lp-empty")[0];
  assert.equal(empty.hidden, false);
  assert.equal(empty.textContent, "Nothing here yet");
  const r2 = rig(three());
  const filter = r2.q("plexus-lp-filter")[0];
  filter.value = "zzz";
  fire(filter, "input");
  assert.equal(r2.q("plexus-lp-empty")[0].textContent, "No layers match");
  assert.equal(r2.rows().length, 0);
  const none = rig(three());
  none.s.editor = false;
  none.tab.refresh();
  assert.equal(none.q("plexus-lp-empty")[0].textContent, "Nothing here yet");
  for (const x of [r, r2, none]) x.tab.dispose();
});

test("click selects, ctrl-click toggles, shift-click selects the range", () => {
  const r = rig([el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle"), el("d", "rectangle")]);
  fire(r.part("e:d", "plexus-lp-name"), "click", {});
  assert.deepEqual(r.s.selects.at(-1), ["d"]);
  fire(r.part("e:b", "plexus-lp-name"), "click", { ctrlKey: true });
  assert.deepEqual(r.s.selects.at(-1).sort(), ["b", "d"]);
  fire(r.part("e:d", "plexus-lp-name"), "click", {});
  fire(r.part("e:b", "plexus-lp-name"), "click", { shiftKey: true });
  assert.deepEqual(r.s.selects.at(-1).sort(), ["b", "c", "d"]);
  assert.ok(r.rowOf("e:c").classList.contains("is-selected"));
  fire(r.part("e:a", "plexus-lp-name"), "click", { metaKey: true });
  assert.deepEqual(r.s.selects.at(-1).sort(), ["a", "b", "c", "d"]);
  r.tab.dispose();
});

test("a group row selects every member", () => {
  const r = rig([el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })]);
  fire(r.part("g:g", "plexus-lp-name"), "click", {});
  assert.deepEqual(r.s.selects.at(-1).sort(), ["a", "b"]);
  r.tab.dispose();
});

test("the canvas selection is mirrored; the list scrolls to it unless the pointer is over the list", () => {
  const els = [];
  for (let i = 0; i < 300; i += 1) els.push(el(`e${i}`, "rectangle"));
  const r = rig(els);
  r.list.clientHeight = 280;
  r.list.scrollTop = 0;
  r.s.selected = new Set(["e0"]);
  r.emit();
  assert.ok(r.list.scrollTop > 28 * 250, `scrolled to ${r.list.scrollTop}`);
  assert.ok(r.rowOf("e:e0").classList.contains("is-selected"));
  r.list.scrollTop = 0;
  fire(r.list, "scroll");
  fire(r.list, "pointerenter");
  r.s.selected = new Set(["e1"]);
  r.emit();
  assert.equal(r.list.scrollTop, 0);
  fire(r.list, "pointerleave");
  r.tab.dispose();
});

test("a selection the list made itself does not scroll the list", () => {
  const els = [];
  for (let i = 0; i < 300; i += 1) els.push(el(`e${i}`, "rectangle"));
  const r = rig(els);
  r.list.clientHeight = 280;
  r.list.scrollTop = 28 * 100;
  fire(r.list, "scroll");
  const key = r.rows()[3].getAttribute("data-key");
  fire(r.part(key, "plexus-lp-name"), "click", {});
  r.emit();
  assert.equal(r.list.scrollTop, 28 * 100);
  r.tab.dispose();
});

test("selecting something inside a collapsed group opens the group", () => {
  const r = rig([el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })]);
  fire(r.part("g:g", "plexus-lp-twist"), "click", {});
  assert.deepEqual(keysIn(r), ["g:g"]);
  r.s.selected = new Set(["a"]);
  r.emit();
  assert.ok(keysIn(r).includes("e:a"));
  r.tab.dispose();
});

test("the scene is watched only while the tab is showing", () => {
  const r = rig(three());
  assert.equal(r.s.subs.size, 1);
  r.s.active = false;
  r.emit();
  assert.equal(r.s.subs.size, 0);
  r.s.active = true;
  r.tab.onShow();
  assert.equal(r.s.subs.size, 1);
  r.tab.dispose();
  assert.equal(r.s.subs.size, 0);
});

test("a tab that is not showing never subscribes", () => {
  const r = rig(three(), { active: false });
  assert.equal(r.s.subs.size, 0);
  r.s.active = true;
  r.tab.onShow();
  assert.equal(r.s.subs.size, 1);
  r.tab.dispose();
});

test("hiding the pane unsubscribes at once when the page can observe attributes", () => {
  const r = rig(three(), { observer: true });
  assert.equal(r.s.subs.size, 1);
  r.s.active = false;
  r.pane.setAttribute("hidden", "");
  r.observers[0].cb();
  assert.equal(r.s.subs.size, 0);
  r.s.active = true;
  r.pane.removeAttribute("hidden");
  r.observers[0].cb();
  assert.equal(r.s.subs.size, 1);
  r.tab.dispose();
  assert.equal(r.observers[0].gone, true);
  assert.equal(r.s.subs.size, 0);
});

test("scene changes rebuild the tree once per frame, and a hidden tab catches up when shown", () => {
  const r = rig(three());
  r.s.elements = [...r.s.elements, el("d", "rectangle")];
  for (const cb of [...r.s.subs]) { cb(); cb(); cb(); }
  assert.equal(r.s.frames.length, 1);
  r.flush();
  assert.equal(keysIn(r)[0], "e:d");
  r.s.active = false;
  r.emit();
  r.s.elements = [...r.s.elements, el("e", "rectangle")];
  r.s.active = true;
  r.tab.onShow();
  assert.equal(keysIn(r)[0], "e:e");
  r.tab.dispose();
});

test("a scene event with nothing changed costs one signature pass (5,000 elements)", () => {
  const els = [];
  for (let i = 0; i < 5000; i += 1) els.push(el(`e${i}`, "rectangle"));
  const r = rig(els);
  const t = best(() => r.emit());
  assert.ok(t < budget(20), `${t.toFixed(1)} ms`);
  r.tab.dispose();
});

test("the eye hides and shows; the lock locks and unlocks", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-eye"), "click", {});
  r.flush();
  assert.equal(r.s.writes.at(-1).label, "Hide layers");
  assert.ok(isHiddenEl(r.s.elements.find((e) => e.id === "a")));
  assert.ok(r.rowOf("e:a").classList.contains("is-hidden"));
  fire(r.part("e:a", "plexus-lp-eye"), "click", {});
  assert.equal(r.s.writes.at(-1).label, "Show layers");
  assert.equal(r.s.elements.find((e) => e.id === "a").opacity, 100);
  fire(r.part("e:b", "plexus-lp-lock"), "click", {});
  r.flush();
  assert.equal(r.s.elements.find((e) => e.id === "b").locked, true);
  assert.ok(r.rowOf("e:b").classList.contains("is-locked"));
  fire(r.part("e:b", "plexus-lp-lock"), "click", {});
  assert.equal(r.s.elements.find((e) => e.id === "b").locked, false);
  assert.equal(r.s.writes.length, 4);
  r.tab.dispose();
});

test("the eye on a selected row hides every selected row and drops them from the selection", () => {
  const r = rig(three(), { selected: ["a", "b"] });
  r.tab.refresh();
  fire(r.part("e:a", "plexus-lp-eye"), "click", {});
  assert.ok(isHiddenEl(r.s.elements.find((e) => e.id === "a")));
  assert.ok(isHiddenEl(r.s.elements.find((e) => e.id === "b")));
  assert.deepEqual(r.s.writes.at(-1).opts, { select: [] });
  r.tab.dispose();
});

test("the eye on a frame row hides its children too", () => {
  const r = rig([el("x", "rectangle", { frameId: "F" }), el("F", "frame")]);
  fire(r.part("e:F", "plexus-lp-eye"), "click", {});
  assert.ok(r.s.elements.every(isHiddenEl));
  r.tab.dispose();
});

test("rename in place: double-click, Enter saves, Escape cancels", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-name"), "dblclick", {});
  let input = r.pane.querySelector(".plexus-lp-rename");
  assert.ok(input);
  assert.equal(input.value, "Rectangle");
  input.value = "Header";
  fire(input, "input", {});
  fire(input, "keydown", { key: "Enter" });
  r.flush();
  assert.equal(r.s.writes.at(-1).label, "Name layer");
  assert.equal(r.s.elements.find((e) => e.id === "a").customData.plexus.name, "Header");
  assert.equal(r.pane.querySelector(".plexus-lp-rename"), null);
  assert.equal(r.part("e:a", "plexus-lp-name").textContent, "Header");
  const writes = r.s.writes.length;
  fire(r.part("e:b", "plexus-lp-name"), "dblclick", {});
  input = r.pane.querySelector(".plexus-lp-rename");
  input.value = "Nope";
  fire(input, "input", {});
  fire(input, "keydown", { key: "Escape" });
  assert.equal(r.s.writes.length, writes);
  assert.equal(r.pane.querySelector(".plexus-lp-rename"), null);
  r.tab.dispose();
});

test("rename: F2, and an Escape that reaches the document first still cancels", () => {
  const r = rig(three());
  r.s.selected = new Set(["c"]);
  fire(r.list, "keydown", { key: "ArrowDown" });
  fire(r.list, "keydown", { key: "F2" });
  assert.equal(r.tab.state().renaming, "e:c");
  fire(r.doc, "keydown", { key: "Escape" });
  assert.equal(r.tab.state().renaming, null);
  assert.equal(r.s.writes.length, 0);
  r.tab.dispose();
});

test("rename: blur cancels and an unchanged name writes nothing", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-name"), "dblclick", {});
  const input = r.pane.querySelector(".plexus-lp-rename");
  fire(input, "blur", {});
  assert.equal(r.tab.state().renaming, null);
  fire(r.part("e:a", "plexus-lp-name"), "dblclick", {});
  fire(r.pane.querySelector(".plexus-lp-rename"), "keydown", { key: "Enter" });
  assert.equal(r.s.writes.length, 0);
  r.tab.dispose();
});

test("rename a group row stores the name on its members", () => {
  const r = rig([el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })]);
  fire(r.part("g:g", "plexus-lp-name"), "dblclick", {});
  const input = r.pane.querySelector(".plexus-lp-rename");
  input.value = "Cards";
  fire(input, "input", {});
  fire(input, "keydown", { key: "Enter" });
  r.flush();
  assert.equal(r.part("g:g", "plexus-lp-name").textContent, "Cards");
  r.tab.dispose();
});

test("drag a row above another: one write, the draw order changes", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-name"), "pointerdown", { button: 0, clientX: 10, clientY: 70 });
  fire(r.doc, "pointermove", { clientX: 10, clientY: 3 });
  assert.equal(r.q("plexus-lp-drop")[0].hidden, false);
  fire(r.doc, "pointerup", {});
  assert.equal(r.s.writes.length, 1);
  assert.equal(r.s.writes[0].label, "Move layers");
  assert.deepEqual(r.s.elements.map((e) => e.id), ["b", "c", "a"]);
  assert.deepEqual(r.s.writes[0].opts, { select: ["a"] });
  assert.equal(r.doc.listeners.length, r.before);
  r.tab.dispose();
});

test("drag onto a frame row puts the element in the frame; a small move is just a click", () => {
  const r = rig([el("z", "rectangle"), el("F", "frame")]);
  fire(r.part("e:z", "plexus-lp-name"), "pointerdown", { button: 0, clientX: 10, clientY: 42 });
  fire(r.doc, "pointermove", { clientX: 11, clientY: 43 });
  fire(r.doc, "pointerup", {});
  assert.equal(r.s.writes.length, 0);
  fire(r.part("e:z", "plexus-lp-name"), "pointerdown", { button: 0, clientX: 10, clientY: 42 });
  fire(r.doc, "pointermove", { clientX: 10, clientY: 14 });
  fire(r.doc, "pointerup", {});
  assert.equal(r.s.elements.find((e) => e.id === "z").frameId, "F");
  r.tab.dispose();
});

test("dragging a selected row moves every selected row; a drop on itself does nothing", () => {
  const r = rig([el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle"), el("d", "rectangle")], { selected: ["a", "b"] });
  r.tab.refresh();
  fire(r.part("e:a", "plexus-lp-name"), "pointerdown", { button: 0, clientX: 10, clientY: 100 });
  fire(r.doc, "pointermove", { clientX: 10, clientY: 3 });
  fire(r.doc, "pointerup", {});
  assert.deepEqual(r.s.elements.map((e) => e.id), ["c", "d", "a", "b"]);
  r.flush();
  const writes = r.s.writes.length;
  fire(r.part("e:a", "plexus-lp-name"), "pointerdown", { button: 0, clientX: 10, clientY: 10 });
  fire(r.doc, "pointermove", { clientX: 10, clientY: 40 });
  fire(r.doc, "pointerup", {});
  assert.equal(r.s.writes.length, writes);
  r.tab.dispose();
});

test("pointer cancel ends a drag without writing and leaves no listener", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-name"), "pointerdown", { button: 0, clientX: 10, clientY: 70 });
  fire(r.doc, "pointermove", { clientX: 10, clientY: 3 });
  fire(r.doc, "pointercancel", {});
  assert.equal(r.s.writes.length, 0);
  assert.equal(r.doc.listeners.length, r.before);
  r.tab.dispose();
});

test("keyboard: arrows move and select, Right and Left expand and collapse, Home and End", () => {
  const r = rig([el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] }), el("o", "rectangle")]);
  fire(r.list, "keydown", { key: "ArrowDown" });
  assert.deepEqual(r.s.selects.at(-1), ["o"]);
  assert.equal(r.tab.state().focusKey, "e:o");
  fire(r.list, "keydown", { key: "ArrowDown" });
  assert.equal(r.tab.state().focusKey, "g:g");
  fire(r.list, "keydown", { key: "ArrowLeft" });
  assert.deepEqual(r.tab.state().collapsed, ["g:g"]);
  assert.deepEqual(keysIn(r), ["e:o", "g:g"]);
  fire(r.list, "keydown", { key: "ArrowRight" });
  assert.deepEqual(r.tab.state().collapsed, []);
  fire(r.list, "keydown", { key: "ArrowRight" });
  assert.equal(r.tab.state().focusKey, "e:b");
  fire(r.list, "keydown", { key: "ArrowLeft" });
  assert.equal(r.tab.state().focusKey, "g:g");
  fire(r.list, "keydown", { key: "End" });
  assert.equal(r.tab.state().focusKey, "e:a");
  fire(r.list, "keydown", { key: "Home" });
  assert.equal(r.tab.state().focusKey, "e:o");
  fire(r.list, "keydown", { key: "ArrowUp" });
  assert.equal(r.tab.state().focusKey, "e:o");
  fire(r.list, "keydown", { key: "ArrowDown", shiftKey: true });
  assert.deepEqual(r.s.selects.at(-1).sort(), ["a", "b", "o"]);
  r.tab.dispose();
});

test("keyboard: Space toggles the eye, Enter zooms, Escape returns to the canvas, Alt+Arrow reorders", () => {
  const r = rig(three());
  fire(r.list, "keydown", { key: "ArrowDown" });
  fire(r.list, "keydown", { key: "ArrowDown" });
  assert.equal(r.tab.state().focusKey, "e:b");
  fire(r.list, "keydown", { key: " " });
  assert.ok(isHiddenEl(r.s.elements.find((e) => e.id === "b")));
  fire(r.list, "keydown", { key: "Enter" });
  assert.equal(r.s.views.length, 1);
  assert.ok(r.s.views[0].zoom.value <= 1);
  fire(r.list, "keydown", { key: "Escape" });
  assert.equal(r.s.canvas, 1);
  r.s.selected = new Set(["b"]);
  r.s.elements = three();
  r.tab.refresh();
  fire(r.list, "keydown", { key: "ArrowUp", altKey: true });
  assert.deepEqual(r.s.elements.map((e) => e.id), ["a", "c", "b"]);
  assert.equal(r.s.writes.at(-1).label, "Move layers forward");
  fire(r.list, "keydown", { key: "ArrowDown", altKey: true });
  assert.equal(r.s.writes.at(-1).label, "Move layers back");
  assert.deepEqual(r.s.elements.map((e) => e.id), ["a", "b", "c"]);
  r.tab.dispose();
});

test("filter box narrows the rows; Arrow Down moves to the list; Escape clears then leaves", () => {
  const r = rig([el("a", "rectangle"), el("b", "ellipse", { customData: { plexus: { name: "Moon" } } })]);
  const filter = r.q("plexus-lp-filter")[0];
  filter.value = "moon";
  fire(filter, "input", {});
  assert.deepEqual(keysIn(r), ["e:b"]);
  fire(filter, "keydown", { key: "Escape" });
  assert.equal(filter.value, "");
  assert.equal(r.rows().length, 2);
  fire(filter, "keydown", { key: "Escape" });
  assert.equal(r.s.canvas, 1);
  fire(filter, "keydown", { key: "ArrowDown" });
  assert.equal(r.doc.activeElement, r.list);
  r.tab.dispose();
});

test("toggles: only this frame, hide locked, collapse all", () => {
  const r = rig([el("x", "rectangle", { frameId: "F" }), el("F", "frame"), el("o", "rectangle", { locked: true }), el("g1", "rectangle", { groupIds: ["g"] }), el("g2", "rectangle", { groupIds: ["g"] })], { selected: ["x"] });
  r.tab.refresh();
  const [frameBtn, lockedBtn, collapseBtn] = r.q("plexus-lp-toggle");
  fire(frameBtn, "click", {});
  assert.deepEqual(keysIn(r), ["e:F", "e:x"]);
  assert.equal(frameBtn.getAttribute("aria-pressed"), "true");
  fire(frameBtn, "click", {});
  assert.ok(keysIn(r).includes("e:o"));
  fire(lockedBtn, "click", {});
  assert.ok(!keysIn(r).includes("e:o"));
  fire(collapseBtn, "click", {});
  assert.ok(!keysIn(r).includes("e:g1"));
  assert.ok(!keysIn(r).includes("e:x"));
  assert.equal(collapseBtn.textContent, "Expand all");
  fire(collapseBtn, "click", {});
  assert.ok(keysIn(r).includes("e:g1"));
  r.tab.dispose();
});

test("dispose removes every listener and the subscription", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-name"), "dblclick", {});
  r.tab.dispose();
  assert.equal(r.s.subs.size, 0);
  assert.equal(countListeners(r.pane), 0);
  assert.equal(r.doc.listeners.length, r.before);
  assert.equal(r.s.frames.length, 0);
});

test("a rename draft survives a scene refresh", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-name"), "dblclick", {});
  const input = r.pane.querySelector(".plexus-lp-rename");
  input.value = "Half typed";
  fire(input, "input", {});
  r.s.elements = [...r.s.elements, el("d", "rectangle")];
  r.emit();
  assert.equal(r.pane.querySelector(".plexus-lp-rename").value, "Half typed");
  r.tab.dispose();
});

test("rebuild keeps the tree sane when elements vanish under a focus or a rename", () => {
  const r = rig(three());
  fire(r.part("e:a", "plexus-lp-name"), "dblclick", {});
  r.s.elements = r.s.elements.filter((e) => e.id !== "a");
  r.emit();
  assert.equal(r.tab.state().renaming, null);
  assert.equal(flatten(buildTree(r.s.elements)).length, 2);
  r.tab.dispose();
});
