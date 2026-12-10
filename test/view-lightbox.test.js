import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { createLightbox } from "../src/view/lightbox.js";
import { makeDom } from "./viewer-dom.js";

function open(extra = {}) {
  const dom = makeDom();
  const outside = dom.makeEl("button");
  dom.doc.body.append(outside);
  outside.focus();
  const lb = createLightbox({ doc: dom.doc });
  const closed = [];
  const edits = [];
  lb.open({ url: "blob:a", w: 400, h: 300, title: "Cap", onClose: () => closed.push(1), onEdit: () => edits.push(1), ...extra });
  const root = dom.doc.body.children.find((c) => c.classes.has("plexus-lightbox"));
  const stage = root.children[0];
  const pic = stage.children[0];
  return { dom, lb, root, stage, pic, closed, edits, outside };
}

const scaleOf = (pic) => Number(/scale\(([\d.]+)\)/.exec(pic.style.transform)[1]);

test("opens synchronously as a dialog with the picture fitted and a zoom label", () => {
  const { root, pic, lb } = open();
  assert.equal(root.attrs.role, "dialog");
  assert.match(root.attrs["aria-label"], /Quick look: Cap/);
  assert.equal(pic.src, "blob:a");
  assert.ok(scaleOf(pic) > 1.5 && scaleOf(pic) <= 2);
  assert.equal(lb.isOpen(), true);
  assert.match(root.children[1].children[0].textContent, /^\d+%$/);
});

test("wheel zooms around the pointer between 25% and 800%", () => {
  const { dom, stage, pic } = open();
  const before = scaleOf(pic);
  const up = dom.fire(stage, "wheel", { deltaY: -200, deltaMode: 0, clientX: 400, clientY: 300 });
  assert.equal(up.defaultPrevented, true);
  assert.ok(scaleOf(pic) > before);
  for (let i = 0; i < 60; i += 1) dom.fire(stage, "wheel", { deltaY: -400, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(scaleOf(pic), 8);
  for (let i = 0; i < 200; i += 1) dom.fire(stage, "wheel", { deltaY: 400, deltaMode: 0, clientX: 10, clientY: 10 });
  assert.equal(scaleOf(pic), 0.25);
});

test("keys: + - zoom, 0 is 100%, F fits, arrows pan, Escape closes and focus returns", () => {
  const { dom, root, pic, lb, closed, outside } = open();
  const fit = scaleOf(pic);
  const key = (k, extra = {}) => dom.fire(root, "keydown", { key: k, ...extra });
  key("+");
  assert.ok(scaleOf(pic) > fit);
  key("0");
  assert.equal(scaleOf(pic), 1);
  const tx = /translate\((-?[\d.]+)px/.exec(pic.style.transform)[1];
  key("ArrowRight");
  assert.ok(Number(/translate\((-?[\d.]+)px/.exec(pic.style.transform)[1]) < Number(tx));
  key("-");
  assert.ok(scaleOf(pic) < 1);
  key("f");
  assert.ok(Math.abs(scaleOf(pic) - fit) < 1e-9);
  const stopped = key("a");
  assert.equal(stopped.stopped, true);
  key("Escape");
  assert.equal(lb.isOpen(), false);
  assert.equal(closed.length, 1);
  assert.equal(dom.doc.activeElement, outside);
  assert.equal(dom.doc.body.children.some((c) => c.classes.has("plexus-lightbox")), false);
});

test("typing is isolated and a document Escape closes it; no document listener survives the close", () => {
  const { dom, root, lb } = open();
  const ev = dom.fire(root, "input");
  assert.equal(ev.stopped, true);
  assert.ok(dom.doc.listeners.keydown.length > 0);
  const esc = { key: "Escape", target: dom.doc.body, preventDefault() {}, stopPropagation() {} };
  for (const fn of [...dom.doc.listeners.keydown]) fn(esc);
  assert.equal(lb.isOpen(), false);
  assert.equal(dom.doc.listeners.keydown.length, 0);
  assert.equal((dom.win.listeners.resize ?? []).length, 0);
});

test("dragging pans, two pointers pinch, a click on the backdrop closes", () => {
  const { dom, stage, pic, lb } = open();
  const tx0 = Number(/translate\((-?[\d.]+)px/.exec(pic.style.transform)[1]);
  dom.fire(stage, "pointerdown", { pointerId: 1, clientX: 100, clientY: 100, button: 0, pointerType: "mouse" });
  dom.fire(stage, "pointermove", { pointerId: 1, clientX: 160, clientY: 100 });
  dom.fire(stage, "pointerup", { pointerId: 1 });
  const tx1 = Number(/translate\((-?[\d.]+)px/.exec(pic.style.transform)[1]);
  assert.equal(Math.round(tx1 - tx0), 60);
  const s0 = scaleOf(pic);
  dom.fire(stage, "pointerdown", { pointerId: 1, clientX: 300, clientY: 300, button: 0, pointerType: "touch" });
  dom.fire(stage, "pointerdown", { pointerId: 2, clientX: 400, clientY: 300, button: 0, pointerType: "touch" });
  dom.fire(stage, "pointermove", { pointerId: 2, clientX: 500, clientY: 300 });
  assert.ok(scaleOf(pic) > s0);
  dom.fire(stage, "pointerup", { pointerId: 1 });
  dom.fire(stage, "pointerup", { pointerId: 2 });
  return new Promise((resolve) => setTimeout(resolve, 5)).then(() => {
    dom.fire(stage, "click", { target: stage });
    assert.equal(lb.isOpen(), false);
  });
});

test("the Open drawing button closes the viewer and calls onEdit once", () => {
  const { dom, root, edits, lb } = open();
  const bar = root.children[1];
  const edit = bar.children.find((b) => b.textContent === "Open drawing");
  dom.fire(edit, "click");
  assert.equal(edits.length, 1);
  assert.equal(lb.isOpen(), false);
});

test("without onEdit there is no Open drawing button, and a missing url opens nothing", () => {
  const { root } = open({ onEdit: undefined });
  assert.equal(root.children[1].children.some((b) => b.textContent === "Open drawing"), false);
  const dom = makeDom();
  const lb = createLightbox({ doc: dom.doc });
  assert.equal(lb.open({ url: "" }), null);
  assert.equal(lb.isOpen(), false);
});

test("zooming past 150% swaps in the sharper picture once, in place", async () => {
  const sharp = [];
  const { dom, stage, pic } = open({ loadSharp: () => { sharp.push(1); return { url: "blob:sharp", w: 800, h: 600 }; } });
  dom.fire(stage, "wheel", { deltaY: -400, deltaMode: 0, clientX: 400, clientY: 300 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(pic.src, "blob:sharp");
  assert.equal(pic.style.width, "400px");
  dom.fire(stage, "wheel", { deltaY: -400, deltaMode: 0, clientX: 400, clientY: 300 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sharp.length, 1);
});

test("a second open replaces the first; dark pages can invert the picture", () => {
  const dom = makeDom();
  const lb = createLightbox({ doc: dom.doc });
  lb.open({ url: "blob:1", w: 10, h: 10 });
  lb.open({ url: "blob:2", w: 10, h: 10, invert: true });
  const roots = dom.doc.body.children.filter((c) => c.classes.has("plexus-lightbox"));
  assert.equal(roots.length, 1);
  assert.ok(roots[0].children[0].children[0].classes.has("plexus-crop--invert"));
  lb.dispose();
  assert.equal(lb.isOpen(), false);
});

test("opens fast from a cached picture", () => {
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const dom = makeDom();
    const lb = createLightbox({ doc: dom.doc });
    const t0 = performance.now();
    lb.open({ url: "blob:a", w: 4000, h: 3000 });
    best = Math.min(best, performance.now() - t0);
    lb.close();
  }
  assert.ok(best < budget(100), `took ${best}ms`);
});
