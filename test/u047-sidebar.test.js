import assert from "node:assert/strict";
import test from "node:test";

import { sidebarInset, inRightSidebar } from "../src/model/fs-sidebar.js";
import { startFsSidebar, FS_RIGHT_VAR, FS_ATTR } from "../src/host/fs-sidebar.js";
import { createPackEnv } from "../src/packs/env.js";
import { readSettings, SETTING_IDS, createSettingsPanel } from "../src/settings.js";

test("inset is the sidebar width when open, 0 when closed, hidden, zero width or setting off", () => {
  const rect = { width: 700 };
  assert.equal(sidebarInset({ enabled: true, rect, viewportWidth: 1753 }), 700);
  assert.equal(sidebarInset({ enabled: false, rect, viewportWidth: 1753 }), 0);
  assert.equal(sidebarInset({ enabled: true, rect: null, viewportWidth: 1753 }), 0);
  assert.equal(sidebarInset({ enabled: true, rect: { width: 0 }, viewportWidth: 1753 }), 0);
  assert.equal(sidebarInset({ enabled: true, rect: { width: NaN }, viewportWidth: 1753 }), 0);
  assert.equal(sidebarInset({ enabled: true, rect: { width: 1700 }, viewportWidth: 1753 }), 1513);
});

function fake({ sidebarWidth = 700, enabled = true } = {}) {
  const props = new Map();
  const attrs = new Set();
  const outer = {
    style: { setProperty: (k, v) => props.set(k, v), removeProperty: (k) => props.delete(k) },
    setAttribute: (k) => attrs.add(k),
    removeAttribute: (k) => attrs.delete(k),
  };
  const state = { sidebar: null, width: sidebarWidth, enabled };
  if (sidebarWidth) state.sidebar = { getBoundingClientRect: () => ({ width: state.width }) };
  const doc = { body: {}, querySelector: (sel) => (sel === "#right-sidebar" ? state.sidebar : null) };
  const ros = [];
  const mos = [];
  const listeners = new Map();
  const events = [];
  const win = {
    innerWidth: 1753,
    ResizeObserver: class { constructor(cb) { this.cb = cb; this.disconnected = false; this.observed = []; ros.push(this); } observe(el) { this.observed.push(el); } disconnect() { this.disconnected = true; } },
    MutationObserver: class { constructor(cb) { this.cb = cb; this.disconnected = false; mos.push(this); } observe() {} disconnect() { this.disconnected = true; } },
    Event: class { constructor(type) { this.type = type; } },
    dispatchEvent: (e) => { events.push(e.type); return true; },
    addEventListener: (t, fn) => listeners.set(t, fn),
    removeEventListener: (t) => listeners.delete(t),
  };
  return { outer, props, attrs, state, doc, win, ros, mos, listeners, events };
}

test("lifecycle: insets, follows sidebar changes, and cleans up on stop", () => {
  const f = fake();
  const h = startFsSidebar({ doc: f.doc, win: f.win, outer: f.outer, getEnabled: () => f.state.enabled });
  assert.equal(f.props.get(FS_RIGHT_VAR), "700px");
  assert.ok(f.attrs.has(FS_ATTR));
  assert.deepEqual(f.events, ["resize"]);
  assert.equal(f.ros.length, 1);
  assert.equal(f.mos.length, 1);

  f.state.width = 500;
  f.ros[0].cb();
  assert.equal(f.props.get(FS_RIGHT_VAR), "500px");

  f.state.width = 0;
  f.ros[0].cb();
  assert.equal(f.props.has(FS_RIGHT_VAR), false);
  assert.equal(f.attrs.has(FS_ATTR), false);

  f.state.width = 600;
  f.state.sidebar = null;
  f.mos[0].cb();
  assert.equal(f.props.has(FS_RIGHT_VAR), false, "closed sidebar leaves no inset");

  f.state.sidebar = { getBoundingClientRect: () => ({ width: 600 }) };
  f.mos[0].cb();
  assert.equal(f.props.get(FS_RIGHT_VAR), "600px");

  h.stop();
  assert.equal(f.props.has(FS_RIGHT_VAR), false);
  assert.equal(f.attrs.has(FS_ATTR), false);
  assert.ok(f.mos[0].disconnected);
  assert.ok(f.ros.every((r) => r.disconnected));
  assert.equal(f.listeners.size, 0);
  h.refresh();
  assert.equal(f.props.has(FS_RIGHT_VAR), false);
});

test("setting off or no sidebar leaves the drawing alone", () => {
  const off = fake({ enabled: false });
  startFsSidebar({ doc: off.doc, win: off.win, outer: off.outer, getEnabled: () => off.state.enabled });
  assert.equal(off.props.size, 0);
  assert.deepEqual(off.events, []);
  const none = fake({ sidebarWidth: 0 });
  startFsSidebar({ doc: none.doc, win: none.win, outer: none.outer });
  assert.equal(none.props.size, 0);
});

test("key guard recognises targets inside the right sidebar", () => {
  const inside = { closest: (sel) => (sel === "#right-sidebar" ? {} : null) };
  const canvas = { closest: () => null };
  assert.equal(inRightSidebar(inside), true);
  assert.equal(inRightSidebar(canvas), false);
  assert.equal(inRightSidebar(null), false);
});

test("pack env.listen skips key events from the sidebar and keeps canvas keys", () => {
  const doc = new EventTarget();
  const env = createPackEnv({ doc });
  const seen = [];
  const off = env.listen(doc, "keydown", (e) => seen.push(e.target.id), { capture: true });
  const evt = (target) => {
    const e = new Event("keydown");
    Object.defineProperty(e, "target", { value: target });
    doc.dispatchEvent(e);
  };
  evt({ id: "sidebar", closest: (s) => (s === "#right-sidebar" ? {} : null) });
  evt({ id: "canvas", closest: () => null });
  assert.deepEqual(seen, ["canvas"]);
  off();
  evt({ id: "later", closest: () => null });
  assert.deepEqual(seen, ["canvas"]);
});

test("the setting defaults on, reads through and is in the panel", () => {
  assert.equal(SETTING_IDS.fsSidebarRoom, "fs-sidebar-room");
  const mk = (v) => readSettings({ settings: { get: (k) => (k === "fs-sidebar-room" ? v : undefined) } });
  assert.equal(mk(undefined).fsSidebarRoom, true);
  assert.equal(mk(false).fsSidebarRoom, false);
  assert.equal(mk("false").fsSidebarRoom, false);
  assert.ok(createSettingsPanel().settings.some((x) => x.id === "fs-sidebar-room"));
});

test("css: in sidebar room the Library edge tab sits at the drawing's right edge, not the window's", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(css, /\.excalidraw-outer-container\.full-screen\[data-plexus-fs-room\] > \.plexus-portal\.plexus-lib-tab \{ right: calc\(var\(--plexus-fs-right\) \+ var\(--plexus-lib-tab-right, 0px\)\) !important; \}/);
});

test("the room is mirrored on <body> for the Plexus side panel, and cleared with it", () => {
  const f = fake();
  const bodyProps = new Map();
  const bodyAttrs = new Set();
  f.doc.body = { style: { setProperty: (k, v) => bodyProps.set(k, v), removeProperty: (k) => bodyProps.delete(k) }, setAttribute: (k) => bodyAttrs.add(k), removeAttribute: (k) => bodyAttrs.delete(k) };
  const h = startFsSidebar({ doc: f.doc, win: f.win, outer: f.outer });
  assert.equal(bodyProps.get(FS_RIGHT_VAR), "700px");
  assert.ok(bodyAttrs.has(FS_ATTR));
  h.stop();
  assert.equal(bodyProps.has(FS_RIGHT_VAR), false);
  assert.equal(bodyAttrs.has(FS_ATTR), false);
});

test("css: in sidebar room the side panel sits at the drawing's edge and the narrowed drawing makes room for both", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(css, /\.excalidraw-outer-container\.full-screen\[data-plexus-fs-room\]\.plexus-sp-narrowed \{ right: calc\(var\(--plexus-fs-right\) \+ var\(--plexus-sp-w\)\) !important; \}/);
  assert.match(css, /body\[data-plexus-fs-room\] > \.plexus-portal\.plexus-sp:not\(\.plexus-sp--main\) \{ right: calc\(var\(--plexus-fs-right\) \+ var\(--plexus-sp-offset, 0px\)\) !important; \}/);
});
