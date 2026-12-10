import assert from "node:assert/strict";
import test from "node:test";

import { openPrintDialog } from "../src/view/print-dialog.js";
import { printPages } from "../src/view/print.js";
import { makeDom } from "./viewer-dom.js";

const fields = () => [
  { key: "paper", type: "select", label: "Paper", value: "a4", options: [{ value: "a4", label: "A4" }, { value: "custom", label: "Custom" }] },
  { key: "width", type: "number", label: "Width", value: 200, min: 50, max: 2000, show: (v) => v.paper === "custom" },
  { key: "range", type: "text", label: "Pages", value: "" },
  { key: "marks", type: "checkbox", label: "Marks", value: false },
];
const page = (n, item = n - 1) => ({ number: n, orient: "p", w: 210, h: 297, item, cells: 1 });

function open(extra = {}) {
  const dom = makeDom();
  dom.win.URL = { created: [], revoked: [], createObjectURL(b) { const u = `blob:${this.created.length}`; this.created.push(u); return u; }, revokeObjectURL(u) { this.revoked.push(u); } };
  const canvas = dom.doc.createElement("canvas");
  dom.doc.body.append(canvas);
  dom.doc.activeElement = canvas;
  const calls = { submit: [], closed: 0, plans: [] };
  const handle = openPrintDialog({
    doc: dom.doc, fields: fields(),
    plan: (values) => { calls.plans.push(values); return { summary: `${values.paper} ${values.range}`.trim(), preview: { pages: [page(1), page(2)], more: 0 } }; },
    thumb: async () => ({ blob: true }),
    onSubmit: (values) => { calls.submit.push(values); },
    onClose: () => { calls.closed += 1; },
    ...extra,
  });
  return { ...dom, handle, calls, canvas, root: handle?.el };
}
const rowOf = (root, label) => root.children[1].children.find((r) => r.children.some((c) => c.textContent === label));
const control = (row) => row.children.find((c) => c.tag === "input" || c.tag === "select");
const flush = () => new Promise((r) => setTimeout(r, 0));

test("opens with a title, the fields, a count and a strip; rows that do not apply are hidden", () => {
  const t = open();
  assert.ok(t.root.classes.has("plexus-print-dialog"));
  assert.equal(t.root.attrs.role, "dialog");
  assert.equal(t.root.querySelector("div.plexus-form-title").textContent, "Print or save as PDF");
  assert.equal(t.root.querySelector("div.plexus-print-count").textContent, "a4");
  assert.equal(rowOf(t.root, "Width").hidden, true);
  assert.equal(rowOf(t.root, "Paper").hidden, false);
  assert.equal(t.root.querySelector("div.plexus-print-strip").children.length, 2);
  assert.equal(t.doc.activeElement, control(rowOf(t.root, "Paper")));
});

test("changing a field updates the count and shows the rows that now apply", () => {
  const t = open();
  const paper = control(rowOf(t.root, "Paper"));
  paper.value = "custom";
  t.fire(paper, "change");
  assert.equal(t.root.querySelector("div.plexus-print-count").textContent, "custom");
  assert.equal(rowOf(t.root, "Width").hidden, false);
  const range = control(rowOf(t.root, "Pages"));
  range.value = "1-3";
  t.fire(range, "input");
  assert.equal(t.root.querySelector("div.plexus-print-count").textContent, "custom 1-3");
});

test("an error from the plan shows in the dialog", () => {
  const t = open({ plan: () => ({ summary: "", error: "Margin is bad", preview: { pages: [], more: 0 } }) });
  assert.equal(t.root.querySelector("div.plexus-form-error").textContent, "Margin is bad");
  assert.equal(t.root.querySelector("div.plexus-print-strip").hidden, true);
});

test("the strip shows at most what the plan gives and the count of the rest", () => {
  const pages = Array.from({ length: 12 }, (_, i) => page(i + 1, i));
  const t = open({ plan: () => ({ summary: "30 pages", preview: { pages, more: 18 } }) });
  const strip = t.root.querySelector("div.plexus-print-strip");
  assert.equal(strip.children.filter((c) => c.classes.has("plexus-print-page")).length, 12);
  assert.equal(strip.querySelector("div.plexus-print-more").textContent, "+ 18 more");
});

test("thumbnails load one at a time, lazily, and each item once", async () => {
  const asked = [];
  let active = 0;
  let peak = 0;
  const t = open({
    thumb: async (item) => { asked.push(item); active += 1; peak = Math.max(peak, active); await flush(); active -= 1; return { item }; },
    plan: () => ({ summary: "x", preview: { pages: [page(1, 0), page(2, 1), page(3, 0)], more: 0 } }),
  });
  assert.deepEqual(asked, []);
  await flush();
  await flush();
  await flush();
  await flush();
  assert.deepEqual(asked.sort(), [0, 1]);
  assert.equal(peak, 1);
  const cards = t.root.querySelector("div.plexus-print-strip").children;
  assert.deepEqual(cards.map((c) => c.attrs["data-state"]), ["ready", "ready", "ready"]);
  assert.equal(cards[0].children.filter((c) => c.tag === "img").length, 1);
  const paper = control(rowOf(t.root, "Paper"));
  t.fire(paper, "change");
  await flush();
  assert.deepEqual(asked.sort(), [0, 1]);
});

test("thumbnails paint when card.children is a real collection (no array methods) and the pump ends", async () => {
  class Collection {
    constructor() { this.length = 0; }
    push(c) { this[this.length] = c; this.length += 1; return this.length; }
    *[Symbol.iterator]() { for (let i = 0; i < this.length; i += 1) yield this[i]; }
  }
  const dom = makeDom();
  dom.win.URL = { createObjectURL: () => "blob:x", revokeObjectURL() {} };
  const made = dom.doc.createElement.bind(dom.doc);
  dom.doc.createElement = (tag) => {
    const node = made(tag);
    if (tag === "div") {
      Object.defineProperty(node, "className", {
        configurable: true,
        get() { return [...node.classes].join(" "); },
        set(v) {
          node.classes = new Set(String(v).split(/\s+/).filter(Boolean));
          if (node.classes.has("plexus-print-page")) node.children = new Collection();
        },
      });
    }
    return node;
  };
  let pages = [page(1, 0)];
  const handle = openPrintDialog({
    doc: dom.doc, fields: fields(), plan: () => ({ summary: "x", preview: { pages, more: 0 } }),
    thumb: async (item) => ({ item }),
  });
  await flush();
  await flush();
  await flush();
  const strip = handle.el.querySelector("div.plexus-print-strip");
  const imgs = (card) => Array.from(card.children).filter((c) => c.tag === "img").length;
  assert.equal(strip.children[0].attrs["data-state"], "ready");
  assert.equal(imgs(strip.children[0]), 1);
  pages = [page(1, 0), page(2, 1)];
  handle.refresh();
  await flush();
  await flush();
  await flush();
  assert.equal(strip.children[1].attrs["data-state"], "ready");
  assert.equal(imgs(strip.children[1]), 1);
  handle.close();
});

test("a thumbnail that fails marks the card failed and does not stop the rest", async () => {
  const t = open({
    thumb: async (item) => { if (item === 0) throw new Error("no"); return { item }; },
    plan: () => ({ summary: "x", preview: { pages: [page(1, 0), page(2, 1)], more: 0 } }),
  });
  await flush();
  await flush();
  await flush();
  assert.deepEqual(t.root.querySelector("div.plexus-print-strip").children.map((c) => c.attrs["data-state"]), ["failed", "ready"]);
});

test("Print submits the values; a throw shows the message and keeps the dialog open", async () => {
  let fail = true;
  const t = open({ onSubmit: (v) => { if (fail) throw new Error("Pick fewer pages"); t.calls.submit.push(v); } });
  const buttons = t.root.children.at(-1).children;
  t.fire(buttons[0], "click");
  await flush();
  assert.equal(t.root.querySelector("div.plexus-form-error").textContent, "Pick fewer pages");
  assert.equal(t.handle.isOpen(), true);
  fail = false;
  control(rowOf(t.root, "Marks")).checked = true;
  t.fire(buttons[0], "click");
  await flush();
  assert.equal(t.handle.isOpen(), false);
  assert.deepEqual(t.calls.submit[0], { paper: "a4", width: "200", range: "", marks: true });
  assert.equal(t.calls.closed, 1);
});

test("keys stay inside: nothing reaches the page; Enter prints, Escape closes", async () => {
  const t = open();
  const range = control(rowOf(t.root, "Pages"));
  for (const type of ["keyup", "keypress", "beforeinput", "paste", "copy", "cut"]) assert.equal(t.fire(range, type).stopped, true, type);
  assert.equal(t.fire(range, "keydown", { key: "a" }).stopped, true);
  t.fire(range, "keydown", { key: "Enter", target: range });
  await flush();
  assert.equal(t.calls.submit.length, 1);
  assert.equal(t.handle.isOpen(), false);
  const u = open();
  const ev = u.fire(u.root, "keydown", { key: "Escape", target: u.root });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(u.handle.isOpen(), false);
  assert.equal(u.calls.submit.length, 0);
});

test("Enter on a button does not submit twice; Cancel closes without submitting", async () => {
  const t = open();
  const [save, cancel] = t.root.children.at(-1).children;
  t.fire(save, "keydown", { key: "Enter", target: save });
  assert.equal(t.calls.submit.length, 0);
  t.fire(cancel, "click");
  assert.equal(t.handle.isOpen(), false);
  assert.equal(t.calls.submit.length, 0);
});

test("closing removes the dialog and every listener, revokes thumbnail urls, returns focus, and is idempotent", async () => {
  const t = open();
  await flush();
  await flush();
  const nodes = [t.root, ...t.root.children[1].children.map(control)];
  t.handle.close();
  t.handle.close();
  assert.equal(t.calls.closed, 1);
  assert.equal(t.root.isConnected, false);
  for (const n of nodes) assert.equal(Object.values(n.listeners).flat().length, 0);
  assert.equal(t.win.URL.revoked.length, t.win.URL.created.length);
  assert.ok(t.win.URL.created.length > 0);
  assert.equal(t.doc.activeElement, t.canvas);
});

test("a thumbnail that arrives after close is revoked and not painted", async () => {
  let release;
  const t = open({ thumb: () => new Promise((r) => { release = r; }), plan: () => ({ summary: "x", preview: { pages: [page(1, 0)], more: 0 } }) });
  await flush();
  t.handle.close();
  release({ late: true });
  await flush();
  await flush();
  assert.equal(t.win.URL.revoked.length, t.win.URL.created.length);
});

test("only one dialog at a time", () => {
  const dom = makeDom();
  const make = () => openPrintDialog({ doc: dom.doc, fields: fields(), plan: () => ({ summary: "", preview: { pages: [], more: 0 } }) });
  const a = make();
  const b = make();
  assert.equal(a.isOpen(), false);
  assert.equal(b.isOpen(), true);
  b.close();
});

test("printPages writes a finished sheet document when html is given", async () => {
  const written = [];
  const iframe = { tag: "iframe", style: {}, setAttribute() {}, remove() {}, contentWindow: { focus() {}, addEventListener() {}, removeEventListener() {} }, contentDocument: { open() {}, write: (h) => written.push(h), close() {}, images: [] } };
  const doc = { body: { append() {} }, createElement: () => iframe };
  const printed = [];
  const job = printPages({ doc, html: "<html>SHEET</html>", pages: [{ url: "x" }], print: (w) => printed.push(w) });
  assert.deepEqual(await job.done, { printed: true });
  assert.deepEqual(written, ["<html>SHEET</html>"]);
  assert.equal(printed.length, 1);
});
