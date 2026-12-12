import assert from "node:assert/strict";
import test from "node:test";

import { createEmbedOverlay, embedNearView, installNestedOpen } from "../src/view/embeds.js";
import { missingLabel } from "../src/model/embed-modes.js";
import { createActions } from "../src/actions.js";

function fakeEl() {
  return {
    style: {}, children: [], className: "", textContent: "", removed: false, attrs: {}, listeners: {}, hidden: false, offsetHeight: 0,
    setAttribute(k, v) { this.attrs[k] = v; },
    removeAttribute(k) { delete this.attrs[k]; },
    removeEventListener(t) { delete this.listeners[t]; },
    addEventListener(t, fn) { this.listeners[t] = fn; },
    append(...c) { for (const x of c) x.parentNode = this; this.children.push(...c); },
    dispatchEvent(e) { this.listeners[e.type]?.(e); },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const c of n.children) { if ((sel === ".rm-block__input" && c.className === "rm-block__input") || (sel === "textarea" && c.tagName === "TEXTAREA")) out.push(c); walk(c); } };
      walk(this);
      return out;
    },
    remove() { this.removed = true; },
  };
}

const anchor = (id, ref, x = 0, y = 0) => ({ id, type: "rectangle", x, y, width: 100, height: 50, angle: 0, isDeleted: false, customData: { plexus: { embed: ref } } });

function setup({ elements, content, createPage, createBlock, pageContent } = {}) {
  const body = fakeEl();
  const frames = [];
  const timers = [];
  const winListeners = [];
  const Mouse = class { constructor(type) { this.type = type; } };
  const doc = {
    body,
    defaultView: {
      requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {}, MouseEvent: Mouse,
      addEventListener: (type, fn) => winListeners.push({ type, fn }),
      removeEventListener: (type, fn) => { const i = winListeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) winListeners.splice(i, 1); },
    },
    createElement: () => fakeEl(),
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null,
  };
  const rendered = [];
  const blocks = [];
  const api = { ui: { components: {
    renderString: ({ string }) => rendered.push(string),
    renderBlock: ({ uid, el }) => {
      blocks.push(uid);
      const input = fakeEl();
      input.className = "rm-block__input";
      input.id = `block-input-w-${uid}`;
      const ta = Object.assign(fakeEl(), { tagName: "TEXTAREA", id: `block-input-w-${uid}`, value: "x", setSelectionRange() {} });
      input.listeners.click = () => { doc.activeElement = ta; };
      input.append(ta);
      el.append(input);
    },
    unmountNode() {},
  } } };
  const pulls = [];
  let live = content === undefined ? { kind: "block", uid: "abcdefghi", string: "root", pageTitle: "Pg", children: [] } : content;
  const host = {
    pullEmbedContent: async (ref) => { pulls.push(ref); return pageContent && String(ref).startsWith("[[") ? pageContent : live; },
    watchEmbed: () => () => {},
    createBlock: async (args) => { (createBlock ?? (() => {}))(args); return "newblock01"; },
  };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, selectedElementIds: {}, selectedGroupIds: {} },
    elements: elements ?? [anchor("e1", "((abcdefghi))")],
    getSceneElementsIncludingDeleted() { return this.elements; },
    updateScene() {},
  };
  let cb = null;
  const containerEl = Object.assign(fakeEl(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {} });
  const toasts = [];
  const overlay = createEmbedOverlay({
    doc, api, host, app, containerEl, subscribe: (_a, fn) => { cb = fn; return () => {}; }, sleep: async () => {}, waitQuiet: () => Promise.resolve(),
    createPage, toast: (m) => toasts.push(m),
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
  });
  const flush = async () => { while (frames.length) frames.shift()(); await new Promise((r) => setTimeout(r, 0)); };
  const liveTimers = () => timers.filter((t) => !t.cleared);
  return { frames, overlay, body, rendered, blocks, pulls, app, flush, poke: () => cb(), timers, liveTimers, winListeners, toasts, setContent: (c) => { live = c; } };
}

test("an off-screen card stays a placeholder, renders once when the view reaches it, and never re-renders", async () => {
  const t = setup({ elements: [anchor("e1", "((abcdefghi))", 5000, 5000)] });
  await t.flush();
  assert.equal(t.overlay.portalCount(), 1);
  assert.equal(t.overlay.renderedCount(), 0);
  assert.deepEqual(t.rendered, []);
  assert.deepEqual(t.pulls, []);
  assert.equal(t.body.children[0].children[0].textContent, "Block");
  t.app.state.scrollX = -4500;
  t.app.state.scrollY = -4500;
  t.poke();
  await t.flush();
  assert.equal(t.overlay.renderedCount(), 1);
  assert.deepEqual(t.rendered, ["root"]);
  t.app.state.scrollX = 0;
  t.app.state.scrollY = 0;
  t.poke();
  await t.flush();
  t.app.state.scrollX = -4500;
  t.poke();
  await t.flush();
  assert.deepEqual(t.rendered, ["root"]);
  assert.equal(t.pulls.length, 1);
  t.overlay.dispose();
});

test("near-view margin is half a screen, and unreadable geometry counts as near", () => {
  const rect = { left: 0, top: 0, right: 1000, bottom: 800 };
  const state = { scrollX: 0, scrollY: 0, zoom: { value: 1 } };
  const at = (x, y) => ({ x, y, width: 100, height: 50, angle: 0 });
  assert.equal(embedNearView(at(1400, 0), state, rect), true);
  assert.equal(embedNearView(at(1600, 0), state, rect), false);
  assert.equal(embedNearView(at(0, -440), state, rect), true);
  assert.equal(embedNearView(at(0, -600), state, rect), false);
  assert.equal(embedNearView(at(1600, 0), state, {}), true);
});

test("cards activate a few per frame", async () => {
  const many = Array.from({ length: 10 }, (_, i) => anchor(`e${i}`, "((abcdefghi))", i * 10, 0));
  const t = setup({ elements: many });
  const step = async () => { t.frames.shift()(); await new Promise((r) => setTimeout(r, 0)); };
  assert.equal(t.overlay.renderedCount(), 0);
  await step();
  assert.equal(t.overlay.renderedCount(), 4);
  await step();
  assert.equal(t.overlay.renderedCount(), 8);
  await step();
  assert.equal(t.overlay.renderedCount(), 10);
  t.overlay.dispose();
});

function nestedSetup({ nested = null, editable = true, selected = true } = {}) {
  const listeners = {};
  const containerEl = { addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener() {} };
  const calls = { open: [], edit: 0 };
  installNestedOpen({
    containerEl, app: { state: {} }, nestedUid: () => (selected ? nested : null), open: (uid) => calls.open.push(uid),
    canEdit: () => editable, edit: () => { calls.edit += 1; },
  });
  const ev = (extra) => ({ target: containerEl, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; }, ...extra });
  return { listeners, containerEl, calls, ev };
}

test("double-click edits a block embed and opens a nested drawing card", async () => {
  const plain = nestedSetup();
  const canvas = { tagName: "CANVAS" };
  const e1 = plain.ev({ target: canvas });
  plain.listeners.dblclick(e1);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(plain.calls.edit, 1);
  assert.equal(e1.stopped, true);
  const nested = nestedSetup({ nested: "drw000001" });
  nested.listeners.dblclick(nested.ev({ target: canvas }));
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(nested.calls.open, ["drw000001"]);
  assert.equal(nested.calls.edit, 0);
  const none = nestedSetup({ editable: false });
  const e3 = none.ev({ target: canvas });
  none.listeners.dblclick(e3);
  assert.equal(none.calls.edit, 0);
  assert.equal(e3.stopped, undefined);
});

test("Enter on a selected block embed edits it, and a nested drawing card still opens", async () => {
  const plain = nestedSetup();
  const e1 = plain.ev({ key: "Enter" });
  plain.listeners.keydown(e1);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(plain.calls.edit, 1);
  const nested = nestedSetup({ nested: "drw000001" });
  nested.listeners.keydown(nested.ev({ key: "Enter" }));
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(nested.calls.open, ["drw000001"]);
  assert.equal(nested.calls.edit, 0);
  const shifted = nestedSetup();
  shifted.listeners.keydown(shifted.ev({ key: "Enter", shiftKey: true }));
  assert.equal(shifted.calls.edit, 0);
});

test("a page embed edits as live blocks, one per top-level block", async () => {
  const t = setup({
    elements: [anchor("e1", "[[My Page]]")],
    pageContent: { kind: "page", uid: "pageuid01", title: "My Page", children: [{ uid: "child0001", string: "a" }, { uid: "child0002", string: "b" }] },
  });
  await t.flush();
  assert.equal(await t.overlay.edit("e1"), true);
  assert.deepEqual(t.blocks, ["child0001", "child0002"]);
  assert.equal(t.overlay.editState(), "active");
  await t.overlay.leave();
  t.overlay.dispose();
});

test("an empty page embed shows one empty row and creates the block on first focus", async () => {
  const created = [];
  const t = setup({
    elements: [anchor("e1", "[[Empty Page]]")],
    pageContent: { kind: "page", uid: "pageuid01", title: "Empty Page", children: [] },
    createBlock: (args) => created.push(args),
  });
  await t.flush();
  assert.equal(await t.overlay.edit("e1"), true);
  assert.deepEqual(created, []);
  assert.deepEqual(t.blocks, []);
  const inner = t.body.children[0].children[1].children[0];
  const row = inner.children.find((c) => c.className === "plexus-embed-newblock");
  assert.ok(row);
  row.listeners.focus();
  row.listeners.pointerdown();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(created, [{ parentUid: "pageuid01", order: "last", string: "" }]);
  assert.deepEqual(t.blocks, ["newblock01"]);
  await t.overlay.leave();
  t.overlay.dispose();
});

test("a page that is not made yet offers Make page, creates it with the title, and fills in", async () => {
  const made = [];
  const t = setup({
    elements: [anchor("e1", "[[Fresh Page]]")],
    content: null,
    createPage: async (title) => { made.push(title); t.setContent({ kind: "page", uid: "pageuid01", title, children: [] }); },
  });
  for (let i = 0; i < 8; i++) await t.flush();
  await t.flush();
  const root = t.body.children[0];
  assert.equal(root.children[0].textContent, "Page not made yet");
  assert.equal(root.children[1].children[0].textContent, "Fresh Page");
  const make = root.children[1].children.find((c) => c.textContent === "Make page");
  assert.ok(make);
  make.listeners.click({ stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 0));
  await t.flush();
  assert.deepEqual(made, ["Fresh Page"]);
  assert.equal(t.body.children[0].children[0].textContent, "Fresh Page");
  t.overlay.dispose();
});

test("the missing-page re-check timer and focus listener run only while such a card exists", async () => {
  const t = setup({ elements: [anchor("e1", "[[Fresh Page]]")], content: null });
  for (let i = 0; i < 4; i++) await t.flush();
  await t.flush();
  const timer = t.liveTimers().find((x) => x.ms === 10000);
  assert.ok(timer);
  assert.equal(t.winListeners.filter((l) => l.type === "focus").length, 1);
  t.setContent({ kind: "page", uid: "pageuid01", title: "Fresh Page", children: [] });
  const before = t.pulls.length;
  t.winListeners.find((l) => l.type === "focus").fn();
  await new Promise((r) => setTimeout(r, 0));
  await t.flush();
  assert.equal(t.pulls.length, before + 1);
  assert.equal(t.body.children[0].children[0].textContent, "Fresh Page");
  assert.equal(t.liveTimers().filter((x) => x.ms === 10000).length, 0);
  assert.equal(t.winListeners.filter((l) => l.type === "focus").length, 0);
  t.overlay.dispose();
});

test("the missing label for a page is Page not made yet", () => {
  assert.equal(missingLabel("[[Gone]]"), "Page not made yet");
});

test("canQuickEditEmbed: block and existing page cards edit, drawings and unknown pages do not", () => {
  let ref = "((blk000001))";
  const blocks = { blk000001: { string: "hello" }, drw000001: { string: "{{[[excalidraw]]}}" } };
  const el = () => ({ id: "e1", type: "rectangle", isDeleted: false, customData: { plexus: { embed: ref } } });
  const actions = createActions({
    host: { pullBlock: (u) => blocks[u] ?? null, pageUidByTitle: (t) => (t === "Real" ? "pageuid01" : null) }, cache: {}, cold: {}, spotlight() {}, getSettings: () => ({}), doc: {},
    native: { activeEditor: () => ({ app: { getSceneElements: () => [el()] }, drawingUid: "cur000001" }), selectedElementIds: () => ["e1"] },
    toaster: { show() {} }, api: {},
    getEmbedOverlay: () => ({ editState: () => "idle" }),
  });
  assert.equal(actions.canQuickEditEmbed(), true);
  ref = "((drw000001))";
  assert.equal(actions.canQuickEditEmbed(), false);
  ref = "[[Real]]";
  assert.equal(actions.canQuickEditEmbed(), true);
  ref = "[[Nope]]";
  assert.equal(actions.canQuickEditEmbed(), false);
  ref = "plexus:today";
  assert.equal(actions.canQuickEditEmbed(), false);
});

test("a card that was fit to its content fits again after an edit", async () => {
  const writes = [];
  let height = 120;
  const el = { id: "e1", type: "rectangle", isDeleted: false, x: 0, y: 0, width: 360, height: 120, customData: { plexus: { embed: "((blk000001))" } } };
  const app = { getSceneElements: () => [el] };
  const overlay = {
    editState: () => "idle",
    measure: () => height,
    edit: async (id, { onLeave }) => { height = 180; await onLeave({ trigger: "escape" }); return true; },
  };
  const actions = createActions({
    host: { pullBlock: () => ({ string: "hello" }) }, cache: {}, cold: {}, spotlight() {}, getSettings: () => ({}), doc: {},
    native: { activeEditor: () => ({ app, drawingUid: "cur000001" }), selectedElementIds: () => ["e1"] },
    toaster: { show() {} },
    api: { data: { pull: () => ({ ":block/parents": [] }) } },
    guard: { guardedWrite: (_app, { next, label }) => { writes.push({ label, out: next([el]) }); return true; } },
    getEmbedOverlay: () => overlay,
  });
  assert.equal(await actions.editEmbed(), true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].out[0].height, 180);
  height = 200;
  el.height = 100;
  writes.length = 0;
  overlay.measure = () => height;
  assert.equal(await actions.editEmbed(), true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(writes.length, 0);
});
