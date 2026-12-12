import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { mountFsCorner } from "../src/host/fs-corner.js";
import { startFsSidebar, FS_RIGHT_VAR } from "../src/host/fs-sidebar.js";

function el(tag) {
  const e = {
    tag, className: "", children: [], attrs: {}, listeners: {}, removed: false,
    appendChild(c) { e.children.push(c); return c; },
    setAttribute(k, v) { e.attrs[k] = v; },
    addEventListener(t, fn) { e.listeners[t] = fn; },
    removeEventListener(t) { delete e.listeners[t]; },
    remove() { e.removed = true; },
  };
  return e;
}

function setup() {
  const state = { open: false, opens: 0, closes: 0, changes: [] };
  const doc = { createElement: el };
  const outer = el("div");
  const h = mountFsCorner({
    doc, outer,
    isOpen: () => state.open,
    open: () => { state.opens++; state.open = true; },
    close: () => { state.closes++; state.open = false; },
    onChange: (v) => state.changes.push(v),
  });
  const wrap = outer.children[0];
  const btn = wrap.children[0];
  return { state, outer, wrap, btn, h };
}

test("mountFsCorner adds one corner with a button; click toggles and flips icon/title", () => {
  const { state, outer, wrap, btn, h } = setup();
  assert.equal(outer.children.length, 1);
  assert.equal(wrap.className, "plexus-fs-corner");
  assert.ok(btn.className.includes("plexus-fs-sidebar-btn"));
  assert.equal(btn.type, "button");
  assert.match(btn.attrs.title, /^Open the right sidebar/);
  assert.ok(btn.className.includes("bp3-icon-add-column-right"));
  btn.listeners.click({ stopPropagation() {} });
  assert.equal(state.opens, 1);
  assert.equal(state.closes, 0);
  assert.equal(btn.attrs.title, "Close the right sidebar");
  assert.equal(btn.attrs["aria-label"], "Close the right sidebar");
  assert.ok(btn.className.includes("bp3-icon-remove-column-right"));
  btn.listeners.click({ stopPropagation() {} });
  assert.equal(state.closes, 1);
  assert.match(btn.attrs.title, /^Open the right sidebar/);
  assert.deepEqual(state.changes, [true, false]);
  h.dispose();
  assert.equal(wrap.removed, true);
  assert.equal(btn.listeners.click, undefined);
});

test("pointerdown and mousedown stop propagation", () => {
  const { btn } = setup();
  let n = 0;
  const e = { stopPropagation() { n++; } };
  btn.listeners.pointerdown(e);
  btn.listeners.mousedown(e);
  assert.equal(n, 2);
});

test("mountFsCorner without doc or outer is a no-op handle", () => {
  const h = mountFsCorner({});
  h.refresh();
  h.dispose();
});

function fakeRoom() {
  const props = new Map();
  const outer = { style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) }, setAttribute() {}, removeAttribute() {} };
  const doc = { body: {}, querySelector: (s) => (s === "#right-sidebar" ? { getBoundingClientRect: () => ({ width: 700 }) } : null) };
  return { props, outer, doc, win: { innerWidth: 1753 } };
}

test("startFsSidebar calls onChange after refresh, and a forced getter insets with the setting off", () => {
  const f = fakeRoom();
  let forced = false;
  let calls = 0;
  const room = startFsSidebar({ doc: f.doc, win: f.win, outer: f.outer, getEnabled: () => forced, onChange: () => calls++ });
  assert.equal(f.props.has(FS_RIGHT_VAR), false);
  const before = calls;
  assert.ok(before >= 1);
  forced = true;
  room.refresh();
  assert.equal(f.props.get(FS_RIGHT_VAR), "700px");
  assert.ok(calls > before);
});

test("css: the minimize button moves in and the corner button has a rule", () => {
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(css, /\.excalidraw-outer-container\.full-screen > \.hoverparent > \.hoveronly \{ top: 10px; right: 12px !important; opacity: 1; \}/);
  assert.match(css, /\.plexus-fs-corner \{ position: absolute; top: 10px; right: 52px; z-index: 10; \}/);
});
