import assert from "node:assert/strict";
import test from "node:test";

import { createPresenter } from "../src/view/present.js";

function node(tag) {
  const classes = new Set();
  const n = {
    tag, style: { setProperty(k, v) { this[k] = v; } }, children: [], listeners: {}, attrs: {}, hidden: false, open: false, className: "", parentNode: null, _text: "",
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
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
    doc, raf: (cb) => { rafQueue.push(cb); return rafQueue.length; }, caf: (id) => { rafQueue[id - 1] = null; },
    now: () => clock, dpr: () => 1, setTimer: () => 1, clearTimer: () => {},
  });
  const by = (cls) => nodes.find((n) => n.className.split(" ").includes(cls));
  return {
    presenter, nodes, by,
    dialog: () => nodes.find((n) => n.tag === "dialog"),
    hud: () => by("plexus-present-hud").textContent,
    tick: (ms) => { clock += ms; const q = rafQueue.splice(0); for (const cb of q) cb?.(); },
    key: (k, extra = {}) => ({ key: k, preventDefault() {}, stopPropagation() {}, ...extra }),
  };
}
const slides = () => [{ name: "A", url: "u1" }, { name: "B", url: "u2" }, { name: "C", url: "u3" }];

test("holding Space pauses the timer and releasing it resumes where it stopped", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 4 } });
  t.tick(1000);
  t.dialog().listeners.keydown(t.key(" "));
  t.tick(5000);
  assert.equal(t.hud(), "1 / 3 · A", "paused while held");
  assert.equal(t.by("plexus-present-ring").attrs["data-paused"], "1");
  t.dialog().listeners.keyup(t.key(" "));
  assert.equal(t.by("plexus-present-ring").attrs["data-paused"], undefined);
  t.tick(2000);
  assert.equal(t.hud(), "1 / 3 · A", "3 of 4 seconds used");
  t.tick(1500);
  assert.equal(t.hud(), "2 / 3 · B");
});

test("a quick Space tap still moves to the next slide", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 4 } });
  t.dialog().listeners.keydown(t.key(" "));
  t.dialog().listeners.keyup(t.key(" "));
  assert.equal(t.hud(), "2 / 3 · B");
});

test("a held key repeat does not stack holds, and a timer already paused stays paused on release", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 4 } });
  t.dialog().listeners.keydown(t.key("p"));
  t.dialog().listeners.keydown(t.key(" "));
  t.dialog().listeners.keydown(t.key(" ", { repeat: true }));
  t.tick(1000);
  t.dialog().listeners.keyup(t.key(" "));
  t.tick(10000);
  assert.equal(t.hud(), "1 / 3 · A");
});

test("the ring shows the seconds left and is hidden without a timer", () => {
  const t = setup();
  t.presenter.open({ slides: slides(), timer: { seconds: 5 } });
  assert.equal(t.by("plexus-present-ring").hidden, false);
  assert.equal(t.by("plexus-present-ring").textContent, "5");
  t.tick(2000);
  assert.equal(t.by("plexus-present-ring").textContent, "3");
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  assert.equal(t.by("plexus-present-ring").hidden, true);
  const plain = setup();
  plain.presenter.open({ slides: slides() });
  assert.equal(plain.by("plexus-present-ring").hidden, true);
});

test("Space without a timer still moves to the next slide", () => {
  const t = setup();
  t.presenter.open({ slides: slides() });
  t.dialog().listeners.keydown(t.key(" "));
  assert.equal(t.hud(), "2 / 3 · B");
});

test("onSlide hears every slide that comes on screen", () => {
  const t = setup();
  const heard = [];
  t.presenter.open({ slides: slides(), onSlide: (info) => heard.push(info?.index ?? info?.at ?? info) });
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  t.dialog().listeners.keydown(t.key("End"));
  assert.ok(heard.length >= 2);
  const boom = setup();
  boom.presenter.open({ slides: slides(), onSlide: () => { throw new Error("x"); } });
  boom.dialog().listeners.keydown(boom.key("ArrowRight"));
  assert.equal(boom.hud(), "2 / 3 · B");
});

test("a build that makes shapes leave plays an exit and settles on the new picture", () => {
  const t = setup();
  const list = [
    { name: "A", url: "u1", group: "g", build: 0 },
    { name: "A", url: "u2", group: "g", build: 1, exit: { effect: "fade-out", ms: 240, box: { x: 0, y: 0, w: 0.5, h: 0.5 } } },
  ];
  t.presenter.open({ slides: list });
  t.dialog().listeners.keydown(t.key("ArrowRight"));
  for (let i = 0; i < 20; i++) t.tick(50);
  assert.equal(t.hud().startsWith("2 / 2"), true);
  t.dialog().listeners.keydown(t.key("ArrowLeft"));
  for (let i = 0; i < 20; i++) t.tick(50);
  assert.equal(t.hud().startsWith("1 / 2"), true);
});
