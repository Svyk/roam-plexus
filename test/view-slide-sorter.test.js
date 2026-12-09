import assert from "node:assert/strict";
import test from "node:test";

import { openSlideSorter } from "../src/view/slide-sorter.js";

function node(tag) {
  const n = {
    tag, style: {}, children: [], listeners: {}, attrs: {}, hidden: false, className: "", parentNode: null, _text: "", removed: false,
    focused: 0, clientWidth: 0, offsetWidth: 0,
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...c) { for (const x of c) { x.parentNode = this; this.children.push(x); } },
    replaceChildren(...c) { this.children = []; this.append(...c); },
    remove() { this.removed = true; },
    addEventListener(t, f) { (this.listeners[t] ??= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] ?? []).filter((x) => x !== f); },
    focus() { this.focused += 1; n.doc && (n.doc.activeElement = n); },
    select() {},
    scrollIntoView() {},
  };
  return n;
}

function setup({ count = 3, observer = false, thumb } = {}) {
  const urls = { made: [], revoked: [] };
  const intersect = [];
  class FakeObserver {
    constructor(cb) { this.cb = cb; this.targets = []; intersect.push(this); }
    observe(t) { this.targets.push(t); }
    unobserve(t) { this.targets = this.targets.filter((x) => x !== t); }
    disconnect() { this.disconnected = true; this.targets = []; }
    fire(t) { this.cb([{ isIntersecting: true, target: t }]); }
  }
  const view = {
    URL: { createObjectURL: (b) => { const u = `blob:${urls.made.length}`; urls.made.push([u, b]); return u; }, revokeObjectURL: (u) => urls.revoked.push(u) },
    ...(observer ? { IntersectionObserver: FakeObserver } : {}),
  };
  const doc = { body: node("body"), defaultView: view, createElement: (tag) => node(tag), activeElement: null };
  const data = Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: `Slide ${String.fromCharCode(65 + i)}`, index: i, skip: false, seconds: null, aspect: 16 / 9, key: `s${i}:1` }));
  const calls = [];
  const loaded = [];
  const opts = {
    doc,
    rows: () => data.map((r, i) => ({ ...r, index: i })),
    thumb: thumb ?? (async (row) => { loaded.push(row.id); return { blob: row.id }; }),
    onMove: (id, to) => { calls.push(["move", id, to]); const i = data.findIndex((r) => r.id === id); const [r] = data.splice(i, 1); data.splice(to, 0, r); },
    onSkip: (id) => { calls.push(["skip", id]); const r = data.find((x) => x.id === id); r.skip = !r.skip; },
    onRename: (id, name) => { calls.push(["rename", id, name]); data.find((x) => x.id === id).name = name; },
    onSeconds: (id, s) => { calls.push(["seconds", id, s]); },
    onPresent: (id) => calls.push(["present", id]),
    onClose: () => calls.push(["closed"]),
  };
  const open = (extra = {}) => openSlideSorter({ ...opts, ...extra });
  const key = (k, extra = {}) => ({ key: k, target: { tag: "div" }, stopped: false, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...extra });
  return { doc, view, urls, intersect, data, calls, loaded, open, key, opts };
}
const cardsOf = (h) => h.el.children[1].children;
const flush = () => new Promise((r) => setTimeout(r, 0));
const fire = (n, type, e = {}) => { for (const f of n.listeners[type] ?? []) f({ stopPropagation() {}, preventDefault() {}, ...e }); };
const press = (h, e) => { for (const f of h.el.listeners.keydown ?? []) f(e); return e; };

test("shows one card per slide with its number, name and skipped state", () => {
  const t = setup({ count: 3 });
  t.data[1].skip = true;
  const h = t.open();
  const cards = cardsOf(h);
  assert.equal(cards.length, 3);
  assert.match(cards[0].attrs["aria-label"], /^1\. Slide A$/);
  assert.match(cards[1].attrs["aria-label"], /\(skipped\)$/);
  assert.ok(cards[1].className.includes("plexus-sorter-skip"));
  assert.equal(cards[2].children[0].children[0].textContent, "3");
  assert.equal(h.el.attrs.role, "dialog");
  assert.equal(h.el.style.zIndex, "100003");
  h.close();
});

test("a nameless slide is shown as Slide N", () => {
  const t = setup({ count: 2 });
  t.data[1].name = "";
  const h = t.open();
  assert.match(cardsOf(h)[1].attrs["aria-label"], /Slide 2/);
  h.close();
});

test("thumbnails load one at a time, once, and are revoked on close", async () => {
  const t = setup({ count: 3 });
  const h = t.open();
  await flush();
  await flush();
  assert.deepEqual(t.loaded, ["s0", "s1", "s2"]);
  assert.equal(t.urls.made.length, 3);
  assert.equal(cardsOf(h)[0].children[0].attrs["data-state"], "ready");
  h.refresh();
  await flush();
  assert.deepEqual(t.loaded, ["s0", "s1", "s2"], "same keys, no second render");
  h.close();
  assert.equal(t.urls.revoked.length, 3);
});

test("with an observer nothing loads until a card is seen", async () => {
  const t = setup({ count: 3, observer: true });
  const h = t.open();
  await flush();
  assert.deepEqual(t.loaded, []);
  const obs = t.intersect.at(-1);
  obs.fire(cardsOf(h)[1]);
  await flush();
  assert.deepEqual(t.loaded, ["s1"]);
  h.close();
  assert.equal(obs.disconnected, true);
});

test("a thumbnail that fails marks the card and does not stop the next one", async () => {
  const t = setup({ count: 2, thumb: async (row) => { if (row.id === "s0") throw new Error("x"); return {}; } });
  const origWarn = console.warn;
  console.warn = () => {};
  const h = t.open();
  await flush();
  await flush();
  console.warn = origWarn;
  assert.equal(cardsOf(h)[0].children[0].attrs["data-state"], "failed");
  assert.equal(cardsOf(h)[1].children[0].attrs["data-state"], "ready");
  h.close();
});

test("arrow keys move focus; Alt+Arrow reorders and keeps focus on the slide", () => {
  const t = setup({ count: 3 });
  const h = t.open({ focusId: "s0" });
  let e = press(h, t.key("ArrowRight"));
  assert.equal(e.stopped, true);
  assert.equal(cardsOf(h)[1].attrs.tabindex, "0");
  press(h, t.key("ArrowRight", { altKey: true }));
  assert.deepEqual(t.calls.at(-1), ["move", "s1", 2]);
  assert.deepEqual(t.data.map((r) => r.id), ["s0", "s2", "s1"]);
  assert.equal(cardsOf(h)[2].attrs["data-slide"], "s1");
  assert.equal(cardsOf(h)[2].attrs.tabindex, "0");
  press(h, t.key("ArrowRight", { altKey: true }));
  assert.equal(t.calls.filter((c) => c[0] === "move").length, 1, "already last");
  press(h, t.key("ArrowLeft", { altKey: true }));
  assert.deepEqual(t.calls.at(-1), ["move", "s1", 1]);
  h.close();
});

test("X and Space skip, Enter presents, Home and End jump", () => {
  const t = setup({ count: 3 });
  const h = t.open({ focusId: "s1" });
  press(h, t.key("x"));
  assert.deepEqual(t.calls.at(-1), ["skip", "s1"]);
  assert.ok(cardsOf(h)[1].className.includes("plexus-sorter-skip"));
  press(h, t.key(" "));
  assert.equal(t.data[1].skip, false);
  press(h, t.key("Enter"));
  assert.deepEqual(t.calls.at(-1), ["present", "s1"]);
  press(h, t.key("End"));
  press(h, t.key("Enter"));
  assert.deepEqual(t.calls.at(-1), ["present", "s2"]);
  press(h, t.key("Home"));
  press(h, t.key("Enter"));
  assert.deepEqual(t.calls.at(-1), ["present", "s0"]);
  h.close();
});

test("Enter on a button does not present; the button handles it", () => {
  const t = setup({ count: 2 });
  const h = t.open({ focusId: "s0" });
  press(h, t.key("Enter", { target: { tag: "button" } }));
  assert.equal(t.calls.filter((c) => c[0] === "present").length, 0);
  h.close();
});

test("F2 renames in place: Enter commits, Escape cancels", () => {
  const t = setup({ count: 2 });
  const h = t.open({ focusId: "s0" });
  press(h, t.key("F2"));
  let input = cardsOf(h)[0].children[1].children[0].children[0];
  assert.equal(input.tag, "input");
  assert.equal(input.value, "Slide A");
  input.value = "Intro";
  fire(input, "keydown", { key: "Enter" });
  assert.deepEqual(t.calls.at(-1), ["rename", "s0", "Intro"]);
  assert.match(cardsOf(h)[0].attrs["aria-label"], /Intro/);
  press(h, t.key("F2"));
  input = cardsOf(h)[0].children[1].children[0].children[0];
  input.value = "Nope";
  fire(input, "keydown", { key: "Escape" });
  assert.equal(t.calls.filter((c) => c[0] === "rename").length, 1);
  assert.equal(h.isOpen(), true, "Escape in the rename box does not close the sorter");
  h.close();
});

test("typing in an input never triggers a shortcut", () => {
  const t = setup({ count: 2 });
  const h = t.open({ focusId: "s0" });
  const e = press(h, t.key("x", { target: { tag: "input" } }));
  assert.equal(e.stopped, true);
  assert.equal(t.calls.length, 0);
  h.close();
});

test("the eye button skips, double click presents, the seconds box sets seconds", () => {
  const t = setup({ count: 2 });
  const h = t.open();
  const card = cardsOf(h)[1];
  fire(card.children[0].children[1], "click");
  assert.deepEqual(t.calls.at(-1), ["skip", "s1"]);
  fire(cardsOf(h)[1], "dblclick", { target: { tag: "div" } });
  assert.deepEqual(t.calls.at(-1), ["present", "s1"]);
  fire(cardsOf(h)[1], "dblclick", { target: { tag: "input" } });
  assert.equal(t.calls.filter((c) => c[0] === "present").length, 1);
  const secs = cardsOf(h)[0].children[1].children[1];
  secs.value = "15";
  fire(secs, "change");
  assert.deepEqual(t.calls.at(-1), ["seconds", "s0", 15]);
  secs.value = "";
  fire(secs, "change");
  assert.deepEqual(t.calls.at(-1), ["seconds", "s0", null]);
  secs.value = "-3";
  fire(secs, "change");
  assert.deepEqual(t.calls.at(-1), ["seconds", "s0", null]);
  h.close();
});

test("dragging a card onto another moves it to that place", () => {
  const t = setup({ count: 3 });
  const h = t.open();
  const [a, , c] = cardsOf(h);
  fire(a, "dragstart", { dataTransfer: { setData() {} } });
  let prevented = false;
  fire(c, "dragover", { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  fire(c, "drop");
  assert.deepEqual(t.calls.at(-1), ["move", "s0", 2]);
  assert.deepEqual(t.data.map((r) => r.id), ["s1", "s2", "s0"]);
  const [x] = cardsOf(h);
  fire(x, "drop");
  assert.equal(t.calls.filter((k) => k[0] === "move").length, 1, "a drop with no drag does nothing");
  h.close();
});

test("Escape and Done close it once; listeners go and a second open replaces the first", () => {
  const t = setup({ count: 2 });
  const h = t.open();
  assert.equal(press(h, t.key("Escape")).prevented, true);
  assert.equal(h.isOpen(), false);
  assert.equal(h.el.removed, true);
  assert.equal(t.calls.filter((c) => c[0] === "closed").length, 1);
  h.close();
  assert.equal(t.calls.filter((c) => c[0] === "closed").length, 1);
  assert.equal(h.el.listeners.keydown.length, 0);
  const a = t.open();
  const b = t.open();
  assert.equal(a.isOpen(), false);
  assert.equal(b.isOpen(), true);
  fire(b.el.children[0].children[2], "click");
  assert.equal(b.isOpen(), false);
});

test("input events are isolated from the page", () => {
  const t = setup({ count: 1 });
  const h = t.open();
  let stopped = 0;
  for (const type of ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"]) {
    fire(h.el, type, { stopPropagation() { stopped += 1; } });
  }
  assert.equal(stopped, 7);
  h.close();
});

test("more than 200 slides show 200 and a Show more button", () => {
  const t = setup({ count: 250 });
  const h = t.open();
  assert.equal(cardsOf(h).length, 200);
  const more = h.el.children[2];
  assert.equal(more.hidden, false);
  assert.match(more.textContent, /50 left/);
  fire(more, "click");
  assert.equal(cardsOf(h).length, 250);
  assert.equal(h.el.children[2].hidden, true);
  h.close();
});

test("an empty deck opens an empty grid without throwing", () => {
  const t = setup({ count: 0 });
  const h = t.open();
  assert.equal(cardsOf(h).length, 0);
  press(h, t.key("ArrowRight"));
  press(h, t.key("Enter"));
  assert.equal(t.calls.length, 0);
  h.close();
});
