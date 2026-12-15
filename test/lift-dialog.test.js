import assert from "node:assert/strict";
import test from "node:test";

import { makeDom } from "./viewer-dom.js";
import { openLiftDialog, overlayMarkup } from "../src/view/lift-dialog.js";

const walk = (n, fn) => { fn(n); for (const c of n.children ?? []) walk(c, fn); };
const find = (root, pred) => { let out = null; walk(root, (n) => { if (!out && pred(n)) out = n; }); return out; };
const key = (key, extra = {}) => ({ type: "keydown", key, target: { tag: "input" }, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...extra });

function open(over = {}) {
  const dom = makeDom();
  const log = { changes: [], applied: [], cancelled: 0 };
  const dlg = openLiftDialog({
    doc: dom.doc, photo: { url: "blob:x", width: 1000, height: 800 }, delay: 10,
    onChange: (v, r) => log.changes.push([r, v]),
    onApply: (v) => { log.applied.push(v); },
    onCancel: () => { log.cancelled += 1; },
    ...over,
  });
  return { dom, dlg, log };
}

test("overlayMarkup draws bands, strokes and four corner handles in photo pixels, and clamps colours", () => {
  const svg = overlayMarkup(
    { bands: [{ color: "#ffd400", points: [[0, 0], [10, 0], [10, 5], [0, 5]] }], strokes: [{ color: "javascript:x", width: 2.04, points: [[1, 1], [5, 5]] }] },
    { width: 1000, height: 800 },
    [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }],
  );
  assert.match(svg, /viewBox="0 0 1000 800"/);
  assert.match(svg, /class="plexus-lift-band"/);
  assert.match(svg, /stroke="#1e1e1e"/, "a bad colour falls back");
  assert.equal((svg.match(/data-corner=/g) ?? []).length, 4);
  assert.equal((overlayMarkup({}, { width: 10, height: 10 }).match(/data-corner/g) ?? []).length, 0);
});

test("the dialog writes nothing by itself: Escape cancels, Enter applies with the current values, keys stay inside", async () => {
  const a = open();
  const esc = key("Escape");
  a.dlg.el.dispatchEvent(esc);
  assert.equal(esc.stopped, true);
  assert.equal(a.log.cancelled, 1);
  assert.equal(a.dlg.isOpen(), false);
  assert.equal(a.log.applied.length, 0);
  const b = open();
  b.dlg.setView({ canApply: true, label: "Sheet 0x64, A4, printed Dec 14" });
  const enter = key("Enter");
  b.dlg.el.dispatchEvent(enter);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(b.log.applied.length, 1);
  assert.deepEqual(b.log.applied[0].toggles, { pen: true, highlighter: true, other: true });
  assert.equal(b.log.applied[0].strength, 50);
  assert.equal(b.dlg.isOpen(), false);
});

test("Apply stays off until the view allows it", async () => {
  const t = open();
  t.dlg.setView({ canApply: false, message: "No print record for this sheet" });
  t.dlg.el.dispatchEvent(key("Enter"));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(t.log.applied.length, 0);
  assert.equal(t.dlg.isOpen(), true);
  t.dlg.close();
});

test("a corner drag moves the corner in photo pixels and lifts again only on release", () => {
  const t = open();
  t.dlg.setView({ canApply: false, corners: [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }] });
  t.dlg.moveCorner(2, 500, 400);
  assert.equal(t.log.changes.length, 0, "moving alone does not re-lift");
  t.dlg.moveCorner(2, 510, 410, { commit: true });
  assert.equal(t.log.changes.length, 1);
  assert.equal(t.log.changes[0][0], "corners");
  assert.deepEqual(t.log.changes[0][1].corners[2], { x: 510, y: 410 });
  t.dlg.close();
});

test("Enter within the debounce after typing a note keeps the text and applies it; the flushed change only re-plans", async () => {
  const t = open({ delay: 200 });
  t.dlg.setView({ canApply: true, notes: [{ text: "" }] });
  const input = find(t.dlg.el, (n) => n.attrs?.["data-note"] === "0");
  input.value = "hello";
  input.dispatchEvent({ type: "input", stopPropagation() {} });
  t.dlg.el.dispatchEvent(key("Enter"));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(t.log.changes.map((c) => c[0]), ["notes"], "the real reason, not a lift-again one");
  assert.equal(t.log.applied.length, 1, "Apply goes on at once");
  assert.deepEqual(t.log.applied[0].notes, ["hello"]);
});

test("a Strength change waiting in the debounce is still a lift-again change when Enter flushes it", async () => {
  const t = open({ delay: 200 });
  t.dlg.setView({ canApply: true, notes: [{ text: "" }] });
  const slider = find(t.dlg.el, (n) => n.type === "range");
  slider.value = "70";
  slider.dispatchEvent({ type: "input", stopPropagation() {} });
  const input = find(t.dlg.el, (n) => n.attrs?.["data-note"] === "0");
  input.value = "kept";
  input.dispatchEvent({ type: "input", stopPropagation() {} });
  t.dlg.el.dispatchEvent(key("Enter"));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(t.log.changes.map((c) => c[0]), ["strength"]);
  assert.equal(t.log.changes[0][1].strength, 70);
  assert.deepEqual(t.log.changes[0][1].notes, ["kept"]);
  assert.equal(t.log.applied.length, 0, "it lifts again first");
  t.dlg.close();
});

test("every close the owner did not ask for reports to it: a newer dialog, handle.close(); Apply and Open report nothing", async () => {
  const dom = makeDom();
  const mk = (log, over = {}) => openLiftDialog({ doc: dom.doc, photo: { url: "blob:x", width: 10, height: 10 }, delay: 10, onApply: () => {}, onOpen: () => {}, onCancel: () => { log.cancelled += 1; }, ...over });
  const first = { cancelled: 0 };
  const a = mk(first);
  const second = { cancelled: 0 };
  const b = mk(second);
  assert.equal(a.isOpen(), false);
  assert.equal(first.cancelled, 1, "replaced by a newer dialog");
  b.close();
  assert.equal(second.cancelled, 1, "closed from outside");
  b.close();
  assert.equal(second.cancelled, 1, "once");
  const applied = { cancelled: 0 };
  const c = mk(applied);
  c.setView({ canApply: true });
  c.el.dispatchEvent(key("Enter"));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(c.isOpen(), false);
  assert.equal(applied.cancelled, 0, "Apply is not a cancel");
  const opened = { cancelled: 0 };
  const d = mk(opened);
  d.setView({ open: "uid000001" });
  find(d.el, (n) => n.tag === "button" && n.textContent === "Open").dispatchEvent({ type: "click", stopPropagation() {} });
  assert.equal(d.isOpen(), false);
  assert.equal(opened.cancelled, 0, "Open is not a cancel");
});
