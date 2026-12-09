import assert from "node:assert/strict";
import test from "node:test";

import { createPresenter, setPresentHook } from "../src/view/present.js";

function node(tag) {
  const classes = new Set();
  const n = {
    tag, style: {}, children: [], listeners: {}, attrs: {}, hidden: false, open: false, className: "", parentNode: null, _text: "",
    classLog: [],
    classList: { add: (c) => { classes.add(c); n.classLog.push(`+${c}`); }, remove: (c) => { classes.delete(c); n.classLog.push(`-${c}`); }, contains: (c) => classes.has(c) },
    get textContent() { return this._text; },
    set textContent(v) { this._text = v; if (v === "") this.children = []; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...c) { for (const x of c) { x.parentNode = this; this.children.push(x); } },
    remove() {},
    addEventListener(t, f) { this.listeners[t] = f; },
    removeEventListener(t) { delete this.listeners[t]; },
    getBoundingClientRect() { return { left: 10, top: 20, width: 800, height: 450 }; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() {},
    offsetWidth: 0,
  };
  if (tag === "canvas") {
    n.ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
    n.getContext = () => n.ctx;
    n.setPointerCapture = () => {};
  }
  return n;
}

function setup() {
  const nodes = [];
  const rafQueue = [];
  let clock = 0;
  const win = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
  const doc = { body: node("body"), defaultView: win, createElement: (tag) => { const n = node(tag); nodes.push(n); return n; } };
  const presenter = createPresenter({
    doc,
    raf: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    caf: (id) => { rafQueue[id - 1] = null; },
    now: () => clock,
    dpr: () => 1,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  const by = (cls) => nodes.find((n) => n.className.split(" ").includes(cls));
  return {
    presenter, nodes, rafQueue, by,
    dialog: () => nodes.find((n) => n.tag === "dialog"),
    hud: () => by("plexus-present-hud").textContent,
    tick: (ms) => { clock += ms; const q = rafQueue.splice(0); for (const cb of q) cb?.(); return q.filter(Boolean).length; },
    key: (k, extra = {}) => ({ key: k, preventDefault() {}, stopPropagation() {}, ...extra }),
  };
}
const slides = () => [{ name: "A", url: "u1" }, { name: "B", url: "u2" }, { name: "C", url: "u3" }];
const queued = (t) => t.rafQueue.filter(Boolean).length;

test("a timer moves to the next slide after its seconds and fills a thin bar", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 2 } });
  assert.equal(t.by("plexus-present-timer").hidden, false);
  t.tick(1000);
  assert.equal(t.by("plexus-present-timer-fill").style.width, "50%");
  assert.equal(t.hud(), "1 / 3 · A");
  t.tick(1000);
  assert.equal(t.hud(), "2 / 3 · B");
  assert.equal(t.by("plexus-present-timer-fill").style.width, "0%");
  assert.equal(queued(t), 1, "one frame loop");
});

test("a slide's own seconds beat the deck default", () => {
  const t = setup();
  const list = slides();
  list[0].seconds = 1;
  t.presenter.open({ slides: list, timer: { seconds: 10 } });
  t.tick(1000);
  assert.equal(t.hud(), "2 / 3 · B");
  t.tick(1000);
  assert.equal(t.hud(), "2 / 3 · B");
});

test("any manual move stops the auto-advance and the loop with it", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 1 } });
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  assert.equal(t.by("plexus-present-timer").hidden, true);
  assert.equal(t.by("plexus-present-tool-pause").hidden, true);
  assert.equal(t.tick(5000), 0, "no frame left to run");
  assert.equal(t.hud(), "2 / 3 · B");
});

test("a press at the end of the deck also counts as taking over", () => {
  const t = setup();
  t.presenter.open({ slides: [{ name: "A", url: "u" }], timer: { seconds: 1 } });
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  assert.equal(t.by("plexus-present-timer").hidden, true);
});

test("P pauses and resumes; the frame loop stops while paused", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 2 } });
  t.tick(1000);
  t.dialog().listeners.keydown(t.key("p"));
  assert.equal(queued(t), 0, "paused: no frames");
  assert.equal(t.by("plexus-present-tool-pause").textContent, "Resume");
  t.tick(10000);
  assert.equal(t.hud(), "1 / 3 · A");
  assert.equal(t.dialog().attrs["data-tool"] ?? "", "", "P is not the pen while a timer runs");
  t.dialog().listeners.keydown(t.key("p"));
  assert.equal(t.by("plexus-present-tool-pause").textContent, "Pause");
  t.tick(500);
  assert.equal(t.hud(), "1 / 3 · A");
  t.tick(500);
  assert.equal(t.hud(), "2 / 3 · B");
});

test("the pause button toggles the same way", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 2 } });
  const btn = t.by("plexus-present-tool-pause");
  btn.listeners.click();
  assert.equal(btn.attrs["aria-pressed"], "true");
  btn.listeners.click();
  assert.equal(btn.attrs["aria-pressed"], "false");
});

test("the last slide loops to the first, or stops when loop is off", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), index: 2, timer: { seconds: 1, loop: true } });
  t.tick(1000);
  assert.equal(t.hud(), "1 / 3 · A");
  const u = setup();
  u.presenter.open({ slides: slides(), index: 2, timer: { seconds: 1 } });
  u.tick(1000);
  assert.equal(u.hud(), "3 / 3 · C");
  assert.equal(u.by("plexus-present-timer").hidden, true);
  assert.equal(queued(u), 0);
});

test("without a timer there is no bar, no frame loop, and P is the pen", () => {
  const t = setup();
  t.presenter.open({ slides: slides() });
  assert.equal(t.by("plexus-present-timer").hidden, true);
  assert.equal(t.by("plexus-present-tool-pause").hidden, true);
  assert.equal(queued(t), 0);
  t.dialog().listeners.keydown(t.key("p"));
  assert.equal(t.dialog().attrs["data-tool"], "pen");
  t.dialog().listeners.keydown(t.key("d"));
  assert.equal(t.dialog().attrs["data-tool"], "");
});

test("closing cancels the timer frame", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 5 } });
  assert.equal(queued(t), 1);
  t.presenter.close();
  assert.equal(queued(t), 0);
  assert.equal(t.tick(10000), 0);
});

test("a bad timer is ignored", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 0 } });
  assert.equal(t.by("plexus-present-timer").hidden, true);
  assert.equal(queued(t), 0);
});

const moveLaser = (t, x, y) => t.by("plexus-present-canvas").listeners.pointermove({ clientX: x, clientY: y, pointerId: 1 });

test("laser length scales how long the trail lives", () => {
  for (const [length, alive] of [["short", false], ["medium", true], ["long", true], [undefined, true]]) {
    const t = setup();
    t.presenter.open({ slides: slides(), laser: { color: "#00ff00", decay: 1000, length } });
    t.dialog().listeners.keydown(t.key("l"));
    moveLaser(t, 100, 100);
    moveLaser(t, 110, 110);
    t.tick(600);
    assert.equal(queued(t) > 0, alive, `length ${length}`);
  }
  const t = setup();
  t.presenter.open({ slides: slides(), laser: { decay: 1000, length: "long" } });
  t.dialog().listeners.keydown(t.key("l"));
  moveLaser(t, 1, 1);
  moveLaser(t, 2, 2);
  t.tick(1500);
  assert.ok(queued(t) > 0, "long trail still alive after 1.5 s");
  t.tick(1000);
  assert.equal(queued(t), 0);
});

const linked = () => [
  { name: "A", url: "u1", links: [{ x: 0.4, y: 0.4, w: 0.2, h: 0.2, link: "[[Page A]]" }] },
  { name: "B", url: "u2" },
];

test("with the laser on, a click on a linked shape opens its link; elsewhere it does nothing", () => {
  const t = setup();
  const opened = [];
  t.presenter.open({ slides: linked(), onLink: (link, api) => opened.push([link, typeof api.close]) });
  const canvas = t.by("plexus-present-canvas");
  canvas.listeners.click({ clientX: 410, clientY: 245, stopPropagation() {} });
  assert.deepEqual(opened, [], "laser is off");
  t.dialog().listeners.keydown(t.key("l"));
  canvas.listeners.click({ clientX: 410, clientY: 245, stopPropagation() {} });
  assert.deepEqual(opened, [["[[Page A]]", "function"]]);
  canvas.listeners.click({ clientX: 20, clientY: 30, stopPropagation() {} });
  assert.equal(opened.length, 1);
});

test("the pointer cursor shows over a link while the laser is on", () => {
  const t = setup();
  t.presenter.open({ slides: linked(), onLink: () => {} });
  t.dialog().listeners.keydown(t.key("l"));
  moveLaser(t, 410, 245);
  assert.equal(t.by("plexus-present-canvas").style.cursor, "pointer");
  moveLaser(t, 20, 30);
  assert.equal(t.by("plexus-present-canvas").style.cursor, "");
});

test("link boxes follow the letter-boxed image, not the whole dialog", () => {
  const t = setup();
  const opened = [];
  t.presenter.open({ slides: linked(), onLink: (link) => opened.push(link) });
  const img = t.by("plexus-present-slide");
  img.naturalWidth = 400;
  img.naturalHeight = 400;
  t.dialog().listeners.keydown(t.key("l"));
  const canvas = t.by("plexus-present-canvas");
  // 800x450 box, square image: 450x450 centred, left edge at 10 + 175
  canvas.listeners.click({ clientX: 10 + 175 + 225, clientY: 20 + 225, stopPropagation() {} });
  assert.deepEqual(opened, ["[[Page A]]"]);
  canvas.listeners.click({ clientX: 10 + 10, clientY: 20 + 225, stopPropagation() {} });
  assert.equal(opened.length, 1);
});

test("an onLink that throws shows a notice and keeps the presenter open", () => {
  const t = setup();
  const origWarn = console.warn;
  console.warn = () => {};
  t.presenter.open({ slides: linked(), onLink: () => { throw new Error("boom"); } });
  t.dialog().listeners.keydown(t.key("l"));
  t.by("plexus-present-canvas").listeners.click({ clientX: 410, clientY: 245, stopPropagation() {} });
  console.warn = origWarn;
  assert.equal(t.presenter.isOpen(), true);
  assert.equal(t.by("plexus-present-status").hidden, false);
});

test("the close callback handed to onLink closes the presenter", () => {
  const t = setup();
  t.presenter.open({ slides: linked(), onLink: (_l, api) => api.close() });
  t.dialog().listeners.keydown(t.key("l"));
  t.by("plexus-present-canvas").listeners.click({ clientX: 410, clientY: 245, stopPropagation() {} });
  assert.equal(t.presenter.isOpen(), false);
});

test("moving between reveal steps of one frame fades; moving to another frame does not", () => {
  const t = setup();
  t.presenter.open({ slides: [{ name: "Intro 1/2", url: "a" }, { name: "Intro 2/2", url: "b" }, { name: "Next", url: "c" }] });
  const img = t.by("plexus-present-slide");
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  assert.ok(img.classLog.includes("+plexus-present-reveal"));
  const count = img.classLog.length;
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  assert.equal(img.classLog.length, count);
});

test("an explicit group on a slide fades too", () => {
  const t = setup();
  t.presenter.open({ slides: [{ name: "X", url: "a", group: "g" }, { name: "Y", url: "b", group: "g" }] });
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  assert.ok(t.by("plexus-present-slide").classLog.includes("+plexus-present-reveal"));
});

test("a present hook can add a timer, laser length and links, and its unsubscribe works", () => {
  const t = setup();
  const off = setPresentHook((args) => ({ ...args, timer: { seconds: 3 }, laser: { ...args.laser, length: "long" } }));
  t.presenter.open({ slides: slides() });
  assert.equal(t.by("plexus-present-timer").hidden, false);
  t.presenter.close();
  off();
  const u = setup();
  u.presenter.open({ slides: slides() });
  assert.equal(u.by("plexus-present-timer").hidden, true);
});

test("a hook that throws or returns nothing leaves the call as it was", () => {
  const origWarn = console.warn;
  console.warn = () => {};
  const off = setPresentHook(() => { throw new Error("bad"); });
  const t = setup();
  t.presenter.open({ slides: slides() });
  assert.equal(t.presenter.isOpen(), true);
  off();
  const off2 = setPresentHook(() => undefined);
  const u = setup();
  u.presenter.open({ slides: slides() });
  assert.equal(u.hud(), "1 / 3 · A");
  off2();
  console.warn = origWarn;
});

test("an older hook's unsubscribe does not remove a newer hook", () => {
  const offA = setPresentHook((args) => ({ ...args, timer: { seconds: 1 } }));
  const offB = setPresentHook((args) => ({ ...args, timer: { seconds: 2 } }));
  offA();
  const t = setup();
  t.presenter.open({ slides: slides() });
  assert.equal(t.by("plexus-present-timer").hidden, false);
  offB();
});
