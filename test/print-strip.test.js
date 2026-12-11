import assert from "node:assert/strict";
import test from "node:test";

import { openPrintStrip } from "../src/view/print-strip.js";
import { makeDom } from "./viewer-dom.js";

const papers = [{ value: "a4", label: "A4" }, { value: "letter", label: "Letter" }];

function open(extra = {}) {
  const { doc, fire } = makeDom();
  const calls = [];
  const handle = openPrintStrip({
    doc, papers, state: { count: "2 pages", hasPages: true, selected: 1, paper: "a4", numbering: "none", printEmpty: false },
    onAdd: (d) => calls.push(["add", d]), onRotate: () => calls.push(["rotate"]), onRemove: () => calls.push(["remove"]),
    onCover: () => calls.push(["cover"]), onNumbering: (v) => calls.push(["numbering", v]), onEmpty: (v) => calls.push(["empty", v]),
    onPaper: (v) => calls.push(["paper", v]), onPrint: () => calls.push(["print"]), onClose: () => calls.push(["close"]),
    focusCanvas: () => calls.push(["focus"]), ...extra,
  });
  const q = (sel) => doc.body.querySelector(sel);
  const click = (cls) => fire(q(`button.${cls}`), "click", {});
  return { doc, handle, calls, q, click, fire };
}

test("the strip docks in the body with the count and every control", () => {
  const t = open();
  assert.ok(t.q("div.plexus-pstrip"));
  assert.equal(t.q("div.plexus-pstrip-count").textContent, "2 pages");
  for (const cls of ["right", "below", "rotate", "remove", "cover", "print", "done"]) assert.ok(t.q(`button.plexus-pstrip-${cls}`), cls);
  assert.equal(t.q("select.plexus-pstrip-paper").children.length, 2);
  assert.equal(t.q("select.plexus-pstrip-numbering").children.length, 3);
});

test("each button reports its action", () => {
  const t = open();
  t.click("plexus-pstrip-right");
  t.click("plexus-pstrip-below");
  t.click("plexus-pstrip-rotate");
  t.click("plexus-pstrip-remove");
  t.click("plexus-pstrip-cover");
  t.click("plexus-pstrip-print");
  assert.deepEqual(t.calls.map((c) => c.join(":")), ["add:right", "add:below", "rotate", "remove", "cover", "print"]);
});

test("rotate and remove need a selected page; print needs a page and is off while busy", () => {
  const t = open();
  t.handle.refresh({ selected: 0 });
  assert.equal(t.q("button.plexus-pstrip-rotate").disabled, true);
  assert.equal(t.q("button.plexus-pstrip-remove").disabled, true);
  t.handle.refresh({ selected: 2, hasPages: true, busy: true });
  assert.equal(t.q("button.plexus-pstrip-rotate").disabled, false);
  assert.equal(t.q("button.plexus-pstrip-print").disabled, true);
  t.handle.refresh({ busy: false, hasPages: false, count: "No pages yet" });
  assert.equal(t.q("button.plexus-pstrip-print").disabled, true);
  assert.equal(t.q("div.plexus-pstrip-count").textContent, "No pages yet");
});

test("numbering, paper and the empty switch report their values", () => {
  const t = open();
  const num = t.q("select.plexus-pstrip-numbering");
  num.value = "name";
  t.fire(num, "change", {});
  const box = t.q("input.plexus-pstrip-empty-box");
  box.checked = true;
  t.fire(box, "change", {});
  const paper = t.q("select.plexus-pstrip-paper");
  paper.value = "letter";
  t.fire(paper, "change", {});
  assert.deepEqual(t.calls, [["numbering", "name"], ["empty", true], ["paper", "letter"]]);
});

test("keys stay inside the strip; Escape closes it and gives the canvas focus back", () => {
  const t = open();
  const root = t.q("div.plexus-pstrip");
  const typed = t.fire(root, "keydown", { key: "a" });
  assert.equal(typed.stopped, true);
  assert.deepEqual(t.calls, []);
  const esc = t.fire(root, "keydown", { key: "Escape" });
  assert.equal(esc.defaultPrevented, true);
  assert.equal(t.q("div.plexus-pstrip"), null);
  assert.deepEqual(t.calls, [["close"], ["focus"]]);
  assert.equal(t.handle.isOpen(), false);
});

test("opening a second strip closes the first; close is idempotent; a failing callback does not break the strip", () => {
  const t = open({ onAdd: () => { throw new Error("boom"); } });
  t.click("plexus-pstrip-right");
  assert.ok(t.q("div.plexus-pstrip"));
  const second = openPrintStrip({ doc: t.doc, papers, state: {} });
  assert.equal(t.handle.isOpen(), false);
  assert.ok(second.isOpen());
  second.close();
  second.close();
  assert.equal(openPrintStrip({ doc: null }), null);
});
