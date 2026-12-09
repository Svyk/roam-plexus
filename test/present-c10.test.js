import assert from "node:assert/strict";
import test from "node:test";

import { createLiveShow } from "../src/view/live-present.js";
import { createPresenter } from "../src/view/present.js";

function node(tag, log) {
  const classes = new Set();
  const n = {
    tag, style: { setProperty(k, v) { this[k] = v; } }, children: [], listeners: {}, attrs: {}, hidden: false, open: false, className: "", parentNode: null, _text: "",
    classLog: [], animations: [],
    classList: { add: (c) => { classes.add(c); n.classLog.push(`+${c}`); }, remove: (c) => { classes.delete(c); n.classLog.push(`-${c}`); }, contains: (c) => classes.has(c) },
    get textContent() { return this._text; },
    set textContent(v) { this._text = v; if (v === "") this.children = []; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...c) { for (const x of c) { x.parentNode = this; this.children.push(x); } },
    remove() {},
    addEventListener(t, f) { (this.listeners[t] ??= []).push(f); },
    removeEventListener(t) { delete this.listeners[t]; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 450 }; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() {},
    offsetWidth: 0,
  };
  if (tag === "img") {
    n.animate = (frames, opts) => {
      const a = { frames, opts, cancelled: false, cancel() { this.cancelled = true; } };
      n.animations.push(a);
      log?.push({ node: n, frames, opts });
      return a;
    };
  }
  if (tag === "canvas") {
    n.ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
    n.getContext = () => n.ctx;
    n.setPointerCapture = () => {};
  }
  return n;
}

function setup({ reduced = false, fullscreen = "ok" } = {}) {
  const nodes = [];
  const log = [];
  const calls = { fullscreen: 0, exit: 0 };
  const win = {
    devicePixelRatio: 1, addEventListener() {}, removeEventListener() {},
    matchMedia: (q) => ({ matches: reduced && /reduce/.test(q) }),
  };
  const doc = {
    body: node("body"), defaultView: win, fullscreenElement: null,
    createElement: (tag) => { const n = node(tag, log); nodes.push(n); return n; },
    exitFullscreen: async () => { calls.exit += 1; doc.fullscreenElement = null; },
  };
  const presenter = createPresenter({
    doc, raf: () => 1, caf() {}, now: () => 0, dpr: () => 1, setTimer: () => 1, clearTimer() {},
  });
  const dialog = () => nodes.find((n) => n.tag === "dialog");
  if (fullscreen !== "none") {
    const make = doc.createElement;
    doc.createElement = (tag) => {
      const n = make(tag);
      if (tag === "dialog") {
        n.requestFullscreen = async () => {
          calls.fullscreen += 1;
          if (fullscreen === "deny") throw new Error("denied");
          doc.fullscreenElement = n;
        };
      }
      return n;
    };
  }
  const by = (cls) => nodes.find((n) => n.className.split(" ").includes(cls));
  const key = (k, extra = {}) => ({ key: k, preventDefault() {}, stopPropagation() {}, ...extra });
  return { presenter, nodes, log, calls, doc, dialog, by, key, press: (k, extra) => dialog().listeners.keydown.forEach((f) => f(key(k, extra))) };
}

const deck = (extra = {}) => [
  { name: "A", url: "u1", frameId: "fa", build: 0, group: "fa", ...extra },
  { name: "A 2/2", url: "u2", frameId: "fa", build: 1, group: "fa", effect: "zoom", ms: 480 },
  { name: "B", url: "u3", frameId: "fb", build: 0, group: "fb" },
];

test("E leaves the presenter and hands the slide's frame to onEdit", () => {
  const t = setup();
  const seen = [];
  t.presenter.open({ slides: deck(), index: 2, onEdit: (info) => seen.push(["edit", info]), onClose: (info) => seen.push(["close", info]) });
  t.press("e");
  assert.equal(t.presenter.isOpen(), false);
  assert.deepEqual(seen.map((s) => s[0]), ["close", "edit"], "the presenter is closed before the editor is asked to select");
  assert.deepEqual(seen[1][1], { frameId: "fb", index: 2, build: 0 });
  assert.deepEqual(seen[0][1], { index: 2, frameId: "fb", build: 0, name: "B" });
});

test("E on a slide with no frame, or with no edit hook, only says so", () => {
  const t = setup();
  t.presenter.open({ slides: [{ name: "Outline", url: "u" }], onEdit: () => assert.fail("no frame") });
  t.press("e");
  assert.equal(t.presenter.isOpen(), true);
  assert.equal(t.by("plexus-present-status").textContent, "This slide has no frame to edit");
  t.presenter.close();
  const u = setup();
  u.presenter.open({ slides: deck() });
  u.press("e");
  assert.equal(u.presenter.isOpen(), true);
});

test("E and F ignore modified keys and keep the other keys working", () => {
  const t = setup();
  t.presenter.open({ slides: deck(), onEdit: () => assert.fail("modified") });
  t.press("e", { metaKey: true });
  t.press("f", { ctrlKey: true });
  assert.equal(t.calls.fullscreen, 0);
  t.press("ArrowRight");
  assert.match(t.by("plexus-present-hud").textContent, /^2 \/ 3/);
  t.press("End");
  assert.match(t.by("plexus-present-hud").textContent, /^3 \/ 3/);
  t.press("Home");
  assert.match(t.by("plexus-present-hud").textContent, /^1 \/ 3/);
  t.press("Backspace");
  assert.match(t.by("plexus-present-hud").textContent, /^1 \/ 3/);
  t.presenter.close();
});

test("F toggles full screen and the presenter leaves it when it closes", async () => {
  const t = setup();
  t.presenter.open({ slides: deck() });
  t.press("f");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.fullscreen, 1);
  assert.equal(t.doc.fullscreenElement, t.dialog());
  t.press("f");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.exit, 1);
  t.press("f");
  await new Promise((r) => setTimeout(r, 0));
  t.presenter.close();
  assert.equal(t.calls.exit, 2);
});

test("a blocked full screen request says how to try again", async () => {
  const t = setup({ fullscreen: "deny" });
  t.presenter.open({ slides: deck() });
  t.press("f");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.by("plexus-present-status").textContent, "Full screen was blocked. Press F to try again");
  t.presenter.close();
  const none = setup({ fullscreen: "none" });
  none.presenter.open({ slides: deck() });
  none.press("f");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(none.by("plexus-present-status").textContent, "Full screen is not available here");
  none.presenter.close();
});

test("launch choices: full screen and notes open with the presenter, and are off by default", async () => {
  const t = setup({ fullscreen: "deny" });
  t.presenter.open({ slides: deck(), fullscreen: true, notes: true });
  assert.equal(t.dialog().attrs["data-notes"], "1");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.calls.fullscreen, 1);
  assert.equal(t.by("plexus-present-status").textContent, "Press F for full screen");
  t.presenter.close();
  const plain = setup();
  plain.presenter.open({ slides: deck() });
  assert.equal(plain.dialog().attrs["data-notes"], undefined);
  assert.equal(plain.calls.fullscreen, 0);
  plain.presenter.close();
});

test("a build effect animates the new image over the old one; Appear, no effect and reduced motion do not", () => {
  const t = setup();
  t.presenter.open({ slides: deck() });
  t.press("ArrowRight");
  assert.equal(t.log.length, 1);
  assert.equal(t.log[0].opts.duration, 480);
  assert.match(t.log[0].frames[0].transform, /scale/);
  const under = t.nodes.find((n) => n.className.includes("plexus-present-under"));
  assert.equal(under.hidden, false);
  assert.equal(under.src, "u1", "the old slide stays underneath");
  assert.equal(t.by("plexus-present-slide").classLog.includes("+plexus-present-reveal"), false, "the quick fade is not stacked on top");
  t.log[0].node.animations[0].onfinish();
  assert.equal(under.hidden, true);
  t.press("ArrowLeft");
  assert.equal(t.log.length, 1, "going back just shows the earlier step");
  t.presenter.close();

  const appear = setup();
  appear.presenter.open({ slides: [{ name: "A", url: "u1", frameId: "f", group: "f" }, { name: "A 2/2", url: "u2", frameId: "f", build: 1, group: "f", effect: "appear", ms: 240 }] });
  appear.press("ArrowRight");
  assert.equal(appear.log.length, 0);
  appear.presenter.close();

  const plain = setup();
  plain.presenter.open({ slides: [{ name: "A", url: "u1", group: "f" }, { name: "A 2/2", url: "u2", group: "f" }] });
  plain.press("ArrowRight");
  assert.equal(plain.log.length, 0);
  assert.ok(plain.by("plexus-present-slide").classLog.includes("+plexus-present-reveal"), "a step with no effect keeps the quick fade");
  plain.presenter.close();
});

test("under reduced motion every effect and transition is Appear", () => {
  const t = setup({ reduced: true });
  t.presenter.open({ slides: deck(), options: { transition: "slide", transitionMs: 300 } });
  t.press("ArrowRight");
  t.press("ArrowRight");
  assert.equal(t.log.length, 0);
  assert.match(t.by("plexus-present-hud").textContent, /^3 \/ 3/);
  t.presenter.close();
});

test("slide transitions: none by default, fade or slide on request, only between slides", () => {
  const off = setup();
  off.presenter.open({ slides: deck(), index: 1 });
  off.press("ArrowRight");
  assert.equal(off.log.length, 0, "the default is no transition");
  off.presenter.close();

  const fade = setup();
  fade.presenter.open({ slides: deck(), index: 1, options: { transition: "fade", transitionMs: 300 } });
  fade.press("ArrowRight");
  assert.equal(fade.log.length, 1);
  assert.equal(fade.log[0].opts.duration, 300);
  fade.presenter.close();

  const slide = setup();
  slide.presenter.open({ slides: deck(), index: 1, options: { transition: "slide", transitionMs: 200 } });
  slide.press("ArrowRight");
  assert.equal(slide.log.length, 2, "the new slide comes in and the old one goes out");
  assert.match(slide.log[0].frames[0].transform, /100%/);
  assert.match(slide.log[1].frames[1].transform, /-100%/);
  slide.press("ArrowLeft");
  assert.match(slide.log[2].frames[0].transform, /-100%/, "going back comes in from the other side");
  slide.presenter.close();

  const within = setup();
  within.presenter.open({ slides: deck(), options: { transition: "slide", transitionMs: 200 } });
  within.press("ArrowRight");
  assert.equal(within.log.length, 1, "a step inside a slide uses its own effect, not the transition");
  assert.match(within.log[0].frames[0].transform, /scale/);
  within.presenter.close();
});

test("a slide that is still rendering is never animated", () => {
  const t = setup();
  t.presenter.open({ slides: [{ name: "A", url: null, frameId: "f", group: "f" }, { name: "A 2/2", url: "u", frameId: "f", build: 1, group: "f", effect: "fade", ms: 240 }] });
  t.press("ArrowRight");
  assert.equal(t.log.length, 0);
  t.presenter.close();
});

test("dim lifts the colour around the slide, and a zoom limit caps its size once it has loaded", () => {
  const t = setup();
  t.presenter.open({ slides: deck(), options: { dim: 40, maxZoom: 150 } });
  assert.notEqual(t.dialog().style.background, undefined);
  assert.notEqual(t.dialog().style.background, "#0b0d0f");
  const img = t.by("plexus-present-slide");
  img.naturalWidth = 400;
  img.naturalHeight = 200;
  for (const f of img.listeners.load) f();
  assert.equal(t.dialog().attrs["data-cap"], "1");
  assert.equal(t.dialog().style["--plexus-cap-w"], "600px");
  assert.equal(t.dialog().style["--plexus-cap-h"], "300px");
  t.presenter.close();
  const plain = setup();
  plain.presenter.open({ slides: deck() });
  assert.equal(plain.dialog().style.background, undefined);
  const pimg = plain.by("plexus-present-slide");
  pimg.naturalWidth = 400;
  pimg.naturalHeight = 200;
  for (const f of pimg.listeners.load) f();
  assert.equal(plain.dialog().attrs["data-cap"], undefined);
  plain.presenter.close();
});

test("closing stops running animations", () => {
  const t = setup();
  t.presenter.open({ slides: deck() });
  t.press("ArrowRight");
  const a = t.log[0].node.animations[0];
  t.presenter.close();
  assert.equal(a.cancelled, true);
});

// ----- Present live skips skipped slides -----
const liveFrame = (id, x, skip = false) => ({ id, type: "frame", x, y: 0, width: 100, height: 100, angle: 0, isDeleted: false, customData: skip ? { plexus: { skip: true } } : undefined });

test("Present live leaves skipped slides out", () => {
  const writes = [];
  const show = createLiveShow({
    frames: [liveFrame("a", 0), liveFrame("b", 200, true), liveFrame("c", 400)],
    elements: [], viewport: { width: 400, height: 400 },
    readView: () => ({ scrollX: 0, scrollY: 0, zoom: 1 }), writeView: (v) => writes.push(v),
    duration: 0,
  });
  show.start(0);
  show.next();
  assert.equal(show.index(), 1, "the second slide shown is the third frame");
  show.next();
  assert.equal(show.index(), 1, "and there are only two");
  show.exit();
});
