import assert from "node:assert/strict";
import test from "node:test";

import { createLens } from "../src/view/embed-lens.js";
import { makeDom } from "./viewer-dom.js";

const geometry = { origin: [90, 90], region: { x: 0, y: 0, w: 220, h: 120 }, whole: { x: 0, y: 0, w: 520, h: 420 } };
const marks = [
  { id: "m1", link: "[[Page A]]", label: "Page A", x: 10, y: 10, w: 50, h: 20 },
  { id: "m2", link: "[[Far]]", label: "Far", x: 480, y: 380, w: 20, h: 20 },
];

function setup(extra = {}) {
  const dom = makeDom();
  const root = dom.makeEl("span");
  dom.doc.body.append(root);
  const calls = { settle: [], keep: [], link: [], close: 0 };
  const lens = createLens({
    doc: dom.doc, root, image: { url: "blob:whole", w: 520, h: 420 }, geometry, boxW: 220, boxH: 120, marks,
    canKeep: true,
    onSettle: (s) => calls.settle.push(s),
    onKeep: (s) => calls.keep.push(s),
    onLink: (m, o) => calls.link.push([m.id, o.sidebar]),
    onClose: () => { calls.close += 1; },
    ...extra,
  });
  const byClass = (c) => root.children.find((n) => n.classes.has(c));
  const stage = byClass("plexus-lens-stage");
  const ui = byClass("plexus-lens-ui");
  const map = byClass("plexus-lens-map");
  const img = stage.children[0];
  const slider = ui.children[0];
  const keep = ui.children[1];
  const markEls = () => stage.children[1].children;
  return { dom, root, lens, calls, stage, ui, map, img, slider, keep, markEls };
}

test("the lens starts on the region, shows only the marks in view, and puts the whole drawing in the map", () => {
  const { root, img, slider, map, markEls } = setup();
  assert.ok(root.classes.has("plexus-lens-on"));
  assert.equal(img.src, "blob:whole");
  assert.equal(img.style.width, "520px");
  assert.equal(img.style.transform, "translate(0px, 0px) scale(1)");
  assert.equal(slider.value, "0");
  assert.equal(markEls().length, 1);
  assert.equal(markEls()[0].style.left, "10px");
  assert.equal(map.children[0].src, "blob:whole");
  assert.ok(Number.parseFloat(map.style.width) > 0);
});

test("the slider moves only the picture while it slides and settles once on release", () => {
  const { dom, slider, img, markEls, calls, lens } = setup();
  slider.value = "100";
  dom.fire(slider, "input");
  assert.notEqual(img.style.transform, "translate(0px, 0px) scale(1)");
  assert.equal(markEls().length, 2);
  assert.equal(calls.settle.length, 0);
  dom.fire(slider, "change");
  assert.deepEqual(calls.settle, [{ t: 1, center: null }]);
  lens.step(-1);
  assert.equal(lens.state().t, 0.9);
  assert.equal(calls.settle.length, 2);
  assert.equal(img.src, "blob:whole");
});

test("a click on the map moves the view centre there", () => {
  const { dom, map, calls, lens } = setup();
  map.rect = { left: 0, top: 0, width: 73, height: 59 };
  dom.fire(map, "click", { clientX: 70, clientY: 55 });
  const st = lens.state();
  assert.ok(st.center[0] > 400 && st.center[1] > 300);
  const v = lens.view();
  assert.ok(v.x + v.w <= 520 + 1e-9 && v.y + v.h <= 420 + 1e-9);
  assert.equal(calls.settle.length, 1);
});

test("a link mark opens its page, Shift asks for the sidebar", () => {
  const { dom, markEls, calls } = setup();
  const ev = dom.fire(markEls()[0], "click", { shiftKey: false });
  assert.equal(ev.stopped, true);
  dom.fire(markEls()[0], "click", { shiftKey: true });
  assert.deepEqual(calls.link, [["m1", false], ["m1", true]]);
  assert.equal(markEls()[0].getAttribute("role"), "link");
});

test("Keep reports the current state; without a writer it is disabled", () => {
  const { dom, keep, calls } = setup();
  dom.fire(keep, "click");
  assert.deepEqual(calls.keep, [{ t: 0, center: null }]);
  const off = setup({ canKeep: false });
  assert.equal(off.keep.disabled, true);
  off.dom.fire(off.keep, "click");
  assert.deepEqual(off.calls.keep, []);
});

test("keys in the lens controls never reach Roam; Escape closes; dispose removes every node", () => {
  const { dom, ui, map, root, calls, lens } = setup();
  const typed = dom.fire(ui, "keydown", { key: "j" });
  assert.equal(typed.stopped, true);
  dom.fire(ui, "keydown", { key: "Escape" });
  assert.equal(calls.close, 1);
  const pressed = dom.fire(map, "mousedown");
  assert.equal(pressed.stopped, true);
  lens.dispose();
  assert.equal(root.children.length, 0);
  assert.equal(root.classes.has("plexus-lens-on"), false);
});
