import assert from "node:assert/strict";
import test from "node:test";

import {
  clampBounds, closeSidePanel, configurePanelState, openSidePanel, panelStateKey, readPanelState, registerPanelTab, registeredPanelTabs, sidePanelHandle, writePanelState,
} from "../src/view/side-panel.js";
import { createPublicApi } from "../src/api.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

function fakeStorage() {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

const tabSpec = (id, extra = {}) => ({ id, title: id.toUpperCase(), render: (pane) => { pane.textContent = id; }, ...extra });

function setup() {
  const storage = fakeStorage();
  configurePanelState({ storage, key: "plexus-ui:side-panel:test" });
  const doc = new FakeDoc();
  const winListeners = [];
  doc.defaultView = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener: (type, fn) => winListeners.push([type, fn]),
    removeEventListener: (type, fn) => { const i = winListeners.findIndex(([t, f]) => t === type && f === fn); if (i >= 0) winListeners.splice(i, 1); },
  };
  const host = doc.createElement("div");
  doc.body.append(host);
  const offs = [registerPanelTab(tabSpec("one")), registerPanelTab(tabSpec("two"))];
  const cleanup = () => {
    sidePanelHandle()?.close({ keepState: true });
    for (const off of offs) off();
    configurePanelState(null);
  };
  return { doc, host, storage, winListeners, cleanup };
}

const saved = (s) => JSON.parse(s.storage.map.get("plexus-ui:side-panel:test") ?? "null");

test("panelStateKey is per graph and safe; the override wins", () => {
  configurePanelState(null);
  const doc = { defaultView: { roamAlphaAPI: { graph: { name: "my graph/ä" } } } };
  assert.equal(panelStateKey(doc), "plexus-ui:side-panel:my_graph__");
  assert.equal(panelStateKey({}), "plexus-ui:side-panel:default");
  configurePanelState({ key: "k" });
  assert.equal(panelStateKey(doc), "k");
  configurePanelState(null);
});

test("readPanelState / writePanelState merge and drop junk", () => {
  const storage = fakeStorage();
  configurePanelState({ storage, key: "k" });
  try {
    assert.deepEqual(readPanelState({}), {});
    writePanelState({}, { floating: true, bounds: { x: 1, y: 2, width: 300, height: 400 }, junk: 1 });
    writePanelState({}, { active: "two", width: "wide" });
    assert.deepEqual(readPanelState({}), { floating: true, active: "two", bounds: { x: 1, y: 2, width: 300, height: 400 } });
    storage.setItem("k", "{broken");
    assert.deepEqual(readPanelState({}), {});
    configurePanelState({ storage: null, key: "k" });
    assert.deepEqual(writePanelState({}, { open: true }), {});
  } finally {
    configurePanelState(null);
  }
});

test("clampBounds keeps the panel on screen with a minimum size", () => {
  assert.deepEqual(clampBounds(null, 1200, 800), { x: 1200 - 360 - 24, y: 72, width: 360, height: 480 });
  const b = clampBounds({ x: 2000, y: -50, width: 100, height: 5000 }, 1200, 800);
  assert.equal(b.width, 240);
  assert.equal(b.height, 800);
  assert.ok(b.x + b.width <= 1200);
  assert.ok(b.y >= 0);
});

test("floating: the dock button undocks, the head drags, the corner resizes, all saved and clamped", () => {
  const s = setup();
  try {
    const h = openSidePanel({ doc: s.doc, host: s.host });
    assert.equal(h.isFloating(), false);
    assert.equal(s.winListeners.length, 0, "no window listener while docked");
    const floatBtn = h.el.findAll("plexus-sp-float")[0];
    fire(floatBtn, "click");
    assert.equal(h.isFloating(), true);
    assert.ok(h.el.className.includes("plexus-sp--floating"));
    assert.equal(s.winListeners.filter(([t]) => t === "resize").length, 1);
    const b0 = h.bounds();
    assert.equal(h.el.style.left, `${b0.x}px`);
    assert.equal(saved(s).floating, true);

    const head = h.el.findAll("plexus-sp-head")[0];
    fire(head, "pointerdown", { button: 0, clientX: 100, clientY: 100 });
    fire(s.doc, "pointermove", { clientX: 60, clientY: 130 });
    fire(s.doc, "pointerup", {});
    const b1 = h.bounds();
    assert.equal(b1.x, b0.x - 40);
    assert.equal(b1.y, b0.y + 30);
    assert.deepEqual(saved(s).bounds, b1);

    fire(head, "pointerdown", { button: 0, clientX: 0, clientY: 0 });
    fire(s.doc, "pointermove", { clientX: 5000, clientY: 5000 });
    fire(s.doc, "pointerup", {});
    const b2 = h.bounds();
    assert.ok(b2.x + b2.width <= 1200 && b2.y + b2.height <= 800, "kept inside the viewport");

    h.setBounds({ x: 100, y: 100, width: 300, height: 300 });
    const resizer = h.el.findAll("plexus-sp-resize")[0];
    fire(resizer, "pointerdown", { button: 0, clientX: 400, clientY: 400 });
    fire(s.doc, "pointermove", { clientX: 450, clientY: 300 });
    fire(s.doc, "pointerup", {});
    assert.deepEqual(h.bounds(), { x: 100, y: 100, width: 350, height: 200 });

    fire(floatBtn, "click");
    assert.equal(h.isFloating(), false);
    assert.equal(h.bounds(), null);
    assert.equal(s.winListeners.length, 0, "the resize listener goes with floating");
    assert.equal(saved(s).floating, false);
  } finally {
    s.cleanup();
  }
});

test("a reopened panel comes back floating, on the saved tab; closing by a person is saved", () => {
  const s = setup();
  try {
    let h = openSidePanel({ doc: s.doc, host: s.host });
    h.show("two");
    h.setFloating(true);
    h.setBounds({ x: 50, y: 60, width: 400, height: 300 });
    h.close({ keepState: true });
    assert.equal(saved(s).active, "two");
    h = openSidePanel({ doc: s.doc, host: s.host });
    assert.equal(h.isFloating(), true);
    assert.equal(h.activeTab(), "two");
    assert.deepEqual(h.bounds(), { x: 50, y: 60, width: 400, height: 300 });
    h.close();
    assert.equal(saved(s).open, false);
    assert.equal(s.winListeners.length, 0, "closing drops the resize listener");
  } finally {
    s.cleanup();
  }
});

test("tabs carry icon and order; registeredPanelTabs lists them in order", () => {
  const s = setup();
  const offs = [registerPanelTab(tabSpec("zed", { icon: "Z", order: -1, persist: true }))];
  try {
    const list = registeredPanelTabs();
    assert.equal(list[0].id, "zed");
    assert.equal(list[0].icon, "Z");
    assert.equal(list[0].persist, true);
    const h = openSidePanel({ doc: s.doc, host: s.host });
    const first = h.el.findAll("plexus-sp-tab")[0];
    assert.equal(first.findAll("plexus-sp-tab-icon")[0]?.textContent, "Z");
    assert.deepEqual(h.tabs().map((t) => t.id), ["zed", "one", "two"]);
  } finally {
    for (const off of offs) off();
    s.cleanup();
  }
});

test("RoamPlexus.panel: setFloating, isFloating, activeTab, tabs, restoreState and a persisted tab", () => {
  const s = setup();
  const bags = new Map();
  const emitter = {
    on(type, cb) { if (!bags.has(type)) bags.set(type, new Set()); bags.get(type).add(cb); },
    off(type, cb) { bags.get(type)?.delete(cb); },
    emit(type, d) { for (const cb of [...(bags.get(type) || [])]) cb(d); },
  };
  let activeApp = null;
  const disposers = [];
  const scenes = { activeApp: () => activeApp, activeOuter: () => s.host, onDispose: (cb) => { disposers.push(cb); return () => {}; } };
  const api = createPublicApi({ host: {}, actions: {}, emitter, version: "x", scenes, win: { document: s.doc } });
  try {
    assert.equal(api.panel.isFloating(), false);
    assert.equal(api.panel.activeTab(), null);
    assert.deepEqual(api.panel.tabs().map((t) => t.id), ["one", "two"]);
    assert.throws(() => api.panel.setFloating("yes"), /true or false/);
    assert.equal(api.panel.setFloating(true), true);
    assert.equal(api.panel.isFloating(), true);
    assert.equal(api.panel.activeTab(), "one");
    const remove = api.panel.registerTab({ id: "notes", title: "Notes", icon: "N", order: 5, render: (pane) => { pane.textContent = "n"; } });
    api.panel.open("notes");
    assert.equal(api.panel.activeTab(), "notes");
    assert.ok(api.panel.tabs().some((t) => t.id === "notes" && t.active));
    assert.equal(saved(s).active, "script:notes");
    remove();
    api.panel.close();
    assert.equal(api.panel.activeTab(), null);

    // A persisted tab that was showing at the last reload comes back with the next open drawing.
    writePanelState(s.doc, { open: true, active: "script:keep", floating: false });
    const restored = [];
    const off = api.panel.registerTab({ id: "keep", title: "Keep", persist: true, onRestore: (st) => restored.push(st), render: (pane) => { pane.textContent = "k"; } });
    assert.equal(sidePanelHandle()?.isOpen?.() ?? false, false, "no editor open yet, nothing opens");
    activeApp = {};
    emitter.emit("editor-open", {});
    assert.equal(api.panel.activeTab(), "keep");
    assert.equal(restored.length, 1);
    assert.equal(restored[0].active, "keep");
    assert.equal(bags.get("editor-open").size, 0, "the restore listener is removed once it ran");
    off();

    closeSidePanel({ keepState: true });
    writePanelState(s.doc, { open: true, active: "two" });
    const st = api.panel.restoreState();
    assert.equal(st.restored, true);
    assert.equal(st.active, "two");
    assert.equal(api.panel.activeTab(), "two");
    assert.throws(() => api.panel.registerTab({ id: "x", title: "X", render() {}, order: "first" }), /order/);
    assert.throws(() => api.panel.registerTab({ id: "x", title: "X", render() {}, persist: 1 }), /persist/);
  } finally {
    for (const cb of disposers) cb();
    s.cleanup();
  }
});

test("a persisted tab's pending restore is dropped on unload", () => {
  const s = setup();
  const bags = new Map();
  const emitter = { on(t, cb) { if (!bags.has(t)) bags.set(t, new Set()); bags.get(t).add(cb); }, off(t, cb) { bags.get(t)?.delete(cb); } };
  const disposers = [];
  const scenes = { activeApp: () => null, activeOuter: () => null, onDispose: (cb) => { disposers.push(cb); return () => {}; } };
  const api = createPublicApi({ host: {}, actions: {}, emitter, version: "x", scenes, win: { document: s.doc } });
  try {
    writePanelState(s.doc, { open: true, active: "script:later" });
    api.panel.registerTab({ id: "later", title: "Later", persist: true, render() {} });
    assert.equal(bags.get("editor-open").size, 1);
    for (const cb of disposers) cb();
    assert.equal(bags.get("editor-open").size, 0);
  } finally {
    s.cleanup();
  }
});
