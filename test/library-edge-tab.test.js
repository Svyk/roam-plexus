import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import * as browser from "../src/packs/browser.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import {
  COMPACT_HEIGHT_PX, LIBRARY_EDGE_TAB_CLASS, LIBRARY_MANAGED_CLASS, LIBRARY_TAB_HINT,
  isCompactHeight, mountLibraryEdgeTab,
} from "../src/view/library-edge-tab.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

function setupEditor({ settings = {}, fullScreen = true, height = 700, theme = "light" } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = fullScreen ? "excalidraw-outer-container full-screen" : "excalidraw-outer-container";
  outer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height, right: 1000, bottom: height });
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);

  const g = fakeGraph({ outer });
  g.state.editor.el = canvasEl;
  g.state.app.state = {
    width: 1000, height, zoom: { value: 1 }, scrollX: 0, scrollY: 0, theme, openSidebar: null, toast: null,
  };
  const changeListeners = new Set();
  g.state.app.onChangeEmitter = {
    on: (cb) => { changeListeners.add(cb); return () => { changeListeners.delete(cb); }; },
    trigger: (els, appState) => { for (const cb of [...changeListeners]) cb(els, appState, {}); },
  };
  g.state.app.getSceneElementsIncludingDeleted = () => [];

  const openHandlers = new Set();
  const closeHandlers = new Set();
  const settingHandlers = new Set();
  const settingBox = { ...settings };

  const env = {
    doc,
    win: {
      localStorage: { getItem: () => null, setItem: () => {} },
      URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
    },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [],
    live: () => [],
    selected: () => [],
    select: () => true,
    setAppState: () => true,
    insert: () => true,
    apply: () => true,
    toast: () => {},
    scripted: () => false,
    form: async () => null,
    pick: async () => null,
    newId: () => "n1",
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async () => {} }),
    host: { ...g.host, blockInfo: () => null },
    api: { ...g.api, data: { ...g.api.data, addPullWatch: () => {}, removePullWatch: () => {}, q: () => [] } },
    settings: () => ({ ...settingBox }),
    onEditorOpen: (fn) => { openHandlers.add(fn); return () => openHandlers.delete(fn); },
    onEditorClose: (fn) => { closeHandlers.add(fn); return () => closeHandlers.delete(fn); },
    onSettingChange: (fn) => { settingHandlers.add(fn); return () => settingHandlers.delete(fn); },
  };

  return {
    doc, outer, env, g, settingBox,
    fireOpen: () => { for (const fn of [...openHandlers]) fn(g.editor()); },
    fireClose: () => { for (const fn of [...closeHandlers]) fn({ drawingUid: "orig00001" }); },
    changeSetting: (key, value) => {
      settingBox[key] = value;
      for (const fn of [...settingHandlers]) fn(key, value);
    },
  };
}

test("edge tab: mounted only when setting is Plexus library, and hides native button via scoped CSS class", () => {
  const nativeMode = setupEditor({ settings: { libraryButton: "Excalidraw library" } });
  const offNative = browser.setup(nativeMode.env);
  try {
    assert.equal(nativeMode.outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 0, "no edge tab in Excalidraw library mode");
    assert.equal(nativeMode.outer.classList.contains(LIBRARY_MANAGED_CLASS), false, "native Library button not hidden");

    // Switching setting live to Plexus library mounts the edge tab and hides the native button.
    nativeMode.changeSetting("libraryButton", "Plexus library");
    assert.equal(nativeMode.outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 1);
    assert.equal(nativeMode.outer.classList.contains(LIBRARY_MANAGED_CLASS), true);

    // Switching back removes it cleanly.
    nativeMode.changeSetting("libraryButton", "Excalidraw library");
    assert.equal(nativeMode.outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 0);
    assert.equal(nativeMode.outer.classList.contains(LIBRARY_MANAGED_CLASS), false);
  } finally {
    offNative();
    closeSidePanel();
  }
});

test("edge tab: real focusable button with book icon, fast tip, toggles Library panel through the same callback, and moves when panel opens", async () => {
  const s = setupEditor({ settings: { libraryButton: "Plexus library" }, theme: "dark" });
  const beforeListeners = countListeners(s.doc);
  const off = browser.setup(s.env);
  try {
    const tabs = s.outer.findAll(LIBRARY_EDGE_TAB_CLASS);
    assert.equal(tabs.length, 1);
    const tab = tabs[0];
    assert.equal(tab.tag, "button");
    assert.equal(tab.type, "button");
    assert.equal(tab.getAttribute("tabindex"), null, "focusable without negative tabindex");
    assert.equal(tab.getAttribute("aria-label"), "Library");
    assert.equal(tab.getAttribute("aria-pressed"), "false");
    assert.equal(tab.title, "", "no native title on edge tab");
    assert.equal(tab.classList.contains("plexus-dark"), true, "follows dark editor theme");
    assert.match(tab.findAll("plexus-lib-tab-ico")[0].innerHTML, /^<svg /);
    assert.equal(tab.findAll("plexus-lib-tab-label")[0].textContent, "Library");
    assert.equal(tab.style.right, "0px");

    // Keyboard focus shows the fast tip with Library + description.
    fire(tab, "focus");
    const tip = s.doc.body.findAll("plexus-fast-tip")[0];
    assert.ok(tip && !tip.hidden);
    assert.equal(tip.findAll("plexus-fast-tip-name")[0].textContent, "Library");
    assert.equal(tip.findAll("plexus-fast-tip-desc")[0].textContent, LIBRARY_TAB_HINT);
    assert.equal(tab.getAttribute("aria-describedby"), tip.getAttribute("id"));
    fire(tab, "blur");

    // Clicking the edge tab opens the Plexus Library panel, sets pressed state, and moves tab against panel's left edge.
    fire(tab, "click");
    await settle();
    const h = sidePanelHandle();
    assert.ok(h && h.isOpen(), "panel opened");
    assert.equal(h.activeTab(), "library");
    assert.equal(tab.getAttribute("aria-pressed"), "true");
    assert.equal(tab.classList.contains("plexus-lib-tab--panel-open"), true);
    assert.equal(tab.style.right, `${h.width()}px`, "tab moves to panel's left edge");

    // Resizing the panel moves the tab along with it.
    h.setWidth(420);
    assert.equal(tab.style.right, "420px");

    // Collapsing the panel moves the tab to the collapsed strip edge and clears pressed state.
    h.collapse(true);
    assert.equal(tab.style.right, "28px");
    assert.equal(tab.getAttribute("aria-pressed"), "false");

    // Clicking the tab while collapsed expands the Library panel again.
    fire(tab, "click");
    assert.equal(h.isCollapsed(), false);
    assert.equal(tab.style.right, "420px");
    assert.equal(tab.getAttribute("aria-pressed"), "true");

    // Switching to another tab keeps the tab docked against the panel but clears pressed state.
    h.show("drawings");
    assert.equal(tab.getAttribute("aria-pressed"), "false");
    assert.equal(tab.style.right, "420px");

    // Clicking while on another tab switches back to Library; clicking again closes the panel.
    fire(tab, "click");
    assert.equal(h.activeTab(), "library");
    assert.equal(tab.getAttribute("aria-pressed"), "true");

    fire(tab, "click");
    assert.equal(sidePanelHandle(), null);
    assert.equal(tab.getAttribute("aria-pressed"), "false");
    assert.equal(tab.style.right, "0px", "tab returns to the right edge when panel closes");
  } finally {
    off();
    closeSidePanel();
  }
  assert.equal(s.outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 0, "tab removed on extension unload");
  assert.equal(s.outer.classList.contains(LIBRARY_MANAGED_CLASS), false);
  assert.equal(countListeners(s.doc), beforeListeners, "every listener cleaned up");
});

test("edge tab: double mount / hot reload leaves exactly one tab, and unmount removes it cleanly", () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  outer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 600, right: 1000, bottom: 600 });
  doc.body.append(outer);

  const first = mountLibraryEdgeTab({ doc, container: outer, onToggle: () => {} });
  assert.equal(outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 1);

  // Second mount (hot reload before first disposed) replaces the stale tab -> still exactly 1 tab.
  const second = mountLibraryEdgeTab({ doc, container: outer, onToggle: () => {} });
  assert.equal(outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 1);
  assert.equal(outer.findAll(LIBRARY_EDGE_TAB_CLASS)[0], second.el);

  // Disposing the superseded first handle must NOT remove the second tab or managed class.
  first.dispose();
  assert.equal(outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 1);
  assert.equal(outer.classList.contains(LIBRARY_MANAGED_CLASS), true);

  // Disposing the live handle removes the tab and managed class.
  second.dispose();
  assert.equal(outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 0);
  assert.equal(outer.classList.contains(LIBRARY_MANAGED_CLASS), false);

  // Also test double browser.setup / editor open cycle.
  const s = setupEditor();
  const off1 = browser.setup(s.env);
  const off2 = browser.setup(s.env);
  s.fireOpen();
  assert.equal(s.outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 1, "exactly one tab after double mount");
  s.fireClose();
  assert.equal(s.outer.findAll(LIBRARY_EDGE_TAB_CLASS).length, 0, "removed on editor unmount");
  off1();
  off2();
  closeSidePanel();
});

test("edge tab: shrinks to icon-only below 220 px editor height and expands again when taller", () => {
  assert.equal(isCompactHeight(219), true);
  assert.equal(isCompactHeight(150), true);
  assert.equal(isCompactHeight(COMPACT_HEIGHT_PX), false);
  assert.equal(isCompactHeight(400), false);
  assert.equal(isCompactHeight(0), false);

  const doc = new FakeDoc();
  let height = 180;
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container";
  outer.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height, right: 500, bottom: height });
  doc.body.append(outer);

  let roCb = null;
  let disconnected = false;
  class FakeRO {
    constructor(cb) { roCb = cb; }
    observe() {}
    disconnect() { disconnected = true; }
  }

  const handle = mountLibraryEdgeTab({ doc, container: outer, onToggle: () => {}, ResizeObserverImpl: FakeRO });
  const label = handle.el.findAll("plexus-lib-tab-label")[0];
  assert.equal(handle.el.classList.contains("plexus-lib-tab--compact"), true, "compact below 220 px");
  assert.equal(label.hidden, true, "label hidden in compact mode");

  height = 320;
  roCb();
  assert.equal(handle.el.classList.contains("plexus-lib-tab--compact"), false, "full tab at 320 px");
  assert.equal(label.hidden, false);

  height = 200;
  roCb();
  assert.equal(handle.el.classList.contains("plexus-lib-tab--compact"), true);
  assert.equal(label.hidden, true);

  handle.dispose();
  assert.equal(disconnected, true);
});

test("edge tab CSS: hides native Library trigger only inside .plexus-lib-managed and follows dark/light tokens", () => {
  const css = readFileSync(new URL("../src/packs/browser.css", import.meta.url), "utf8");
  assert.match(css, /\.plexus-lib-managed label\.sidebar-trigger__label-element\[title="Library"\]/);
  assert.match(css, /\.plexus-portal\.plexus-lib-tab \{[^}]*width:\s*28px/);
  assert.match(css, /:root\.bp3-dark \.plexus-portal\.plexus-lib-tab/);
  assert.match(css, /\.plexus-portal\.plexus-lib-tab\.plexus-lib-tab--compact \.plexus-lib-tab-label \{[^}]*display:\s*none/);
  assert.doesNotMatch(css, /body:has\(/);
});
