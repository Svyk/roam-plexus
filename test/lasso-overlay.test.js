import assert from "node:assert/strict";
import test from "node:test";

import { startLassoOverlay } from "../src/view/lasso-overlay.js";

class El extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.style = {};
    this.className = "";
    this.attrs = {};
    this.removed = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  remove() { this.removed = true; }
  setAttribute(k, v) { this.attrs[k] = v; }
  setPointerCapture(id) { this.captured = id; }
}

function setup(rect = { left: 100, top: 50, width: 400, height: 300 }) {
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.body = new El("body");
  doc.defaultView = win;
  doc.createElement = (t) => new El(t);
  doc.createElementNS = (_ns, t) => new El(t);
  const counts = { add: 0, remove: 0 };
  for (const target of [doc, win]) {
    const add = target.addEventListener.bind(target);
    const rem = target.removeEventListener.bind(target);
    target.addEventListener = (...a) => { counts.add++; add(...a); };
    target.removeEventListener = (...a) => { counts.remove++; rem(...a); };
  }
  const session = startLassoOverlay({ doc, rect, zIndex: 777 });
  const overlay = doc.body.children[0];
  return { doc, win, session, overlay, counts, path: overlay.children[0].children[0] };
}
const ptr = (type, x, y, extra = {}) => Object.assign(new Event(type, { cancelable: true, bubbles: true }), { clientX: x, clientY: y, button: 0, pointerId: 1, ...extra });
const key = (k) => Object.assign(new Event("keydown", { cancelable: true }), { key: k });

test("mounts a positioned crosshair overlay with an svg path", () => {
  const s = setup();
  assert.equal(s.overlay.className, "plexus-portal plexus-lasso-tool");
  assert.equal(s.overlay.style.left, "100px");
  assert.equal(s.overlay.style.top, "50px");
  assert.equal(s.overlay.style.width, "400px");
  assert.equal(s.overlay.style.height, "300px");
  assert.equal(s.overlay.style.zIndex, "777");
  assert.equal(s.overlay.children[0].attrs.class, "plexus-lasso");
  s.session.cancel();
});

test("a drag draws the path and resolves with the client points; shift is reported; overlay and listeners are removed", async () => {
  const s = setup();
  s.overlay.dispatchEvent(ptr("pointerdown", 150, 100));
  assert.equal(s.overlay.captured, 1);
  s.overlay.dispatchEvent(ptr("pointermove", 151, 100));
  s.overlay.dispatchEvent(ptr("pointermove", 200, 120));
  s.overlay.dispatchEvent(ptr("pointermove", 220, 180));
  assert.equal(s.path.attrs.d, "M50,50 L100,70 L120,130");
  s.overlay.dispatchEvent(ptr("pointerup", 220, 180, { shiftKey: true }));
  const result = await s.session.promise;
  assert.deepEqual(result.points, [{ x: 150, y: 100 }, { x: 200, y: 120 }, { x: 220, y: 180 }]);
  assert.equal(result.shiftKey, true);
  assert.equal(s.overlay.removed, true);
  assert.equal(s.counts.add, s.counts.remove);
});

test("pointerup away from the last sampled point adds the end point", async () => {
  const s = setup();
  s.overlay.dispatchEvent(ptr("pointerdown", 150, 100));
  s.overlay.dispatchEvent(ptr("pointerup", 160, 100));
  const result = await s.session.promise;
  assert.equal(result.points.length, 2);
  assert.equal(result.shiftKey, false);
});

test("Escape cancels and is consumed; the overlay goes away", async () => {
  const s = setup();
  const e = key("Escape");
  s.doc.dispatchEvent(e);
  assert.equal(await s.session.promise, null);
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.overlay.removed, true);
  assert.equal(s.counts.add, s.counts.remove);
});

test("other keys are ignored", async () => {
  const s = setup();
  const e = key("a");
  s.doc.dispatchEvent(e);
  assert.equal(e.defaultPrevented, false);
  assert.equal(s.overlay.removed, false);
  s.session.cancel();
  assert.equal(await s.session.promise, null);
});

test("a right button press, a wheel and a window resize cancel", async () => {
  const a = setup();
  a.overlay.dispatchEvent(ptr("pointerdown", 150, 100, { button: 2 }));
  assert.equal(await a.session.promise, null);
  const b = setup();
  b.overlay.dispatchEvent(new Event("wheel"));
  assert.equal(await b.session.promise, null);
  const c = setup();
  c.win.dispatchEvent(new Event("resize"));
  assert.equal(await c.session.promise, null);
  assert.equal(c.counts.add, c.counts.remove);
});

test("pointercancel drops the path; a later release without a press does nothing; cancel is idempotent", async () => {
  const s = setup();
  s.overlay.dispatchEvent(ptr("pointerdown", 150, 100));
  s.overlay.dispatchEvent(ptr("pointermove", 200, 100));
  s.overlay.dispatchEvent(new Event("pointercancel"));
  assert.equal(s.path.attrs.d, "");
  s.overlay.dispatchEvent(ptr("pointerup", 200, 100));
  assert.equal(s.overlay.removed, false);
  s.session.cancel();
  s.session.cancel();
  assert.equal(await s.session.promise, null);
});

test("pointer events stay inside the overlay", () => {
  const s = setup();
  let reached = 0;
  s.doc.addEventListener("pointerdown", () => { reached++; });
  const e = ptr("pointerdown", 150, 100);
  s.overlay.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true);
  assert.equal(reached, 0);
  s.session.cancel();
});
