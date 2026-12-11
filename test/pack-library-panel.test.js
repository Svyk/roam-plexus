import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  LIBRARIES_QUERY, LIBRARY_EMPTY_GRAPH, NATIVE_ADD_NOTE, SHAPES_QUERY, builtinLibraries, registerBuiltinLibrary,
} from "../src/model/library-store.js";
import * as browser from "../src/packs/browser.js";
import * as library from "../src/packs/library.js";
import { SETTING_IDS, createSettingsPanel, readSettings } from "../src/settings.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await tick(); } throw new Error("timed out"); };

// Two-item starter fixture matching the Starter Library item contract: { id, status: "published", created: 0, name, elements }.
const TWO_ITEM_FIXTURE = [
  { id: "st-box", status: "published", created: 0, name: "Process step", elements: [el("s1", "rectangle", 0, 0, 120, 60)] },
  { id: "st-dec", status: "published", created: 0, name: "Decision", elements: [el("s2", "diamond", 0, 0, 80, 80)] },
];

function makeTrigger(doc, outer, { title = "Library", defaultClass = true } = {}) {
  const label = doc.createElement("label");
  label.className = "sidebar-trigger__label-element";
  label.title = title;
  label.setAttribute("title", title);
  const input = doc.createElement("input");
  input.type = "checkbox";
  input.className = "ToolIcon_type_checkbox";
  const box = doc.createElement("div");
  box.className = defaultClass ? "sidebar-trigger default-sidebar-trigger" : "sidebar-trigger";
  const text = doc.createElement("div");
  text.className = "sidebar-trigger__label";
  text.textContent = title;
  box.append(text);
  label.append(input, box);
  outer.append(label);
  return { label, input, box, text };
}

function setup({ device = null, settings = {}, selected = [], seed = false, initialSidebar = null, theme = "light" } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);

  const g = fakeGraph({ device, outer });
  const toasts = [];
  const toastActions = [];
  const inserts = [];
  const picks = [];
  const saved = new Map();
  const openHandlers = new Set();
  const closeHandlers = new Set();
  const changeListeners = new Set();
  const toggleCalls = [];
  let k = 0;

  g.state.editor.el = canvasEl;
  g.state.app.state = {
    width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0,
    theme, openSidebar: initialSidebar, toast: null,
  };
  g.state.app.getSceneElementsIncludingDeleted = () => selected;
  g.state.app.onChangeEmitter = {
    on: (cb) => { changeListeners.add(cb); return () => { changeListeners.delete(cb); }; },
    trigger: (els, appState) => { for (const cb of [...changeListeners]) cb(els, appState, {}); },
  };
  g.state.app.toggleSidebar = ({ name, tab, force } = {}) => {
    toggleCalls.push({ name, tab, force });
    if (force === false || name == null) g.state.app.state.openSidebar = null;
    else g.state.app.state.openSidebar = { name, ...(tab ? { tab } : {}) };
    g.state.app.onChangeEmitter.trigger(selected, g.state.app.state);
    return !!g.state.app.state.openSidebar;
  };
  g.state.app.updateScene = ({ appState } = {}) => {
    if (appState) Object.assign(g.state.app.state, appState);
  };
  if (device && g.state.app.library) {
    // Excalidraw 0.18 actionAddToLibrary calls app.library.setLibrary([...])
    g.state.app.library.setLibrary = async (nextItems) => {
      device.calls.push({ libraryItems: nextItems, merge: false, via: "setLibrary" });
      device.items = nextItems.map((it) => ({ ...it }));
      return device.items;
    };
  }

  if (seed) {
    g.seedPage("Plexus/Libraries/Arrows", [{ name: "Up arrow", elements: [el("a", "rectangle", 0, 0, 40, 20)] }]);
  }

  const settingBox = { ...settings };
  const env = {
    doc,
    win: {
      localStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, v) => saved.set(key, v) },
      URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} },
    },
    editor: g.editor,
    need: () => g.editor(),
    all: () => selected,
    live: () => selected,
    selected: () => selected,
    select: () => true,
    setAppState: () => true,
    insert: (e, label, els) => { inserts.push({ label, els }); return true; },
    apply: () => true,
    toast: (m, o) => { toasts.push(m); if (o?.action) toastActions.push(o.action); },
    scripted: () => false,
    form: async () => null,
    pick: async (spec) => { env.lastPick = spec; const p = picks.shift(); return typeof p === "string" ? spec.items.find((i) => i.id === p) ?? null : null; },
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async () => {} }),
    host: { ...g.host, blockInfo: () => null },
    api: {
      ...g.api,
      data: {
        ...g.api.data,
        addPullWatch: () => {},
        removePullWatch: () => {},
        q: (query, ...args) => (query === LIBRARIES_QUERY || query === SHAPES_QUERY ? g.api.data.q(query, ...args) : []),
      },
    },
    settings: () => ({ ...settingBox }),
    onEditorOpen: (fn) => { openHandlers.add(fn); return () => openHandlers.delete(fn); },
    onEditorClose: (fn) => { closeHandlers.add(fn); return () => closeHandlers.delete(fn); },
  };
  const fireOpen = () => { for (const fn of [...openHandlers]) fn(g.editor()); };
  const fireClose = () => { for (const fn of [...closeHandlers]) fn({ drawingUid: "orig00001" }); };
  return { env, doc, outer, g, toasts, toastActions, inserts, picks, saved, settingBox, changeListeners, toggleCalls, fireOpen, fireClose };
}

const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tiles = (doc) => activePane(doc).findAll("plexus-rb-tile");
const names = (doc) => tiles(doc).map((t) => t.findAll("plexus-rb-name")[0].textContent);
const chips = (doc) => activePane(doc).findAll("plexus-rb-lib-chip");
const activeChip = (doc) => chips(doc).find((c) => c.attrs["aria-pressed"] === "true");
const addSelBtn = (doc) => activePane(doc).findAll("plexus-rb-add-sel")[0];
const inlineBox = (doc) => activePane(doc).findAll("plexus-rb-lib-inline")[0];
const nameInput = (doc) => activePane(doc).findAll("plexus-rb-lib-name")[0];
const createBtn = (doc) => activePane(doc).findAll("plexus-rb-lib-create")[0];
const addTargetBtn = (doc) => activePane(doc).findAll("plexus-rb-lib-add")[0];
const targetSelect = (doc) => activePane(doc).findAll("plexus-rb-lib-target")[0];
const cancelBtn = (doc) => activePane(doc).findAll("plexus-rb-lib-cancel")[0];

// ---- 1. Setting "Library button opens"
test("settings: Library button opens defaults to Plexus library and accepts Excalidraw library", () => {
  const api = (store = {}) => ({ settings: { get: (id) => store[id] } });
  assert.equal(SETTING_IDS.libraryButton, "library-button");
  assert.equal(readSettings(api()).libraryButton, "Plexus library");
  assert.equal(readSettings(api({ "library-button": "Excalidraw library" })).libraryButton, "Excalidraw library");
  assert.equal(readSettings(api({ "library-button": "Plexus library" })).libraryButton, "Plexus library");
  assert.equal(readSettings(api({ "library-button": "bogus" })).libraryButton, "Plexus library");
  const item = createSettingsPanel().settings.find((s) => s.id === "library-button");
  assert.ok(item);
  assert.equal(item.name, "Library button opens");
  assert.equal(item.action.type, "select");
  assert.deepEqual(item.action.items, ["Plexus library", "Excalidraw library"]);
});

// ---- 2. Trigger interception for each setting value
test("Library trigger: under Plexus library (default), capture-phase pointerdown and click open docked Library tab and clicking again closes it", async () => {
  const s = setup({ seed: true, theme: "dark" });
  const trigger = makeTrigger(s.doc, s.outer);
  let nativeClicks = 0;
  let nativeDowns = 0;
  trigger.label.addEventListener("pointerdown", () => { nativeDowns += 1; });
  trigger.label.addEventListener("click", () => { nativeClicks += 1; });

  const before = countListeners(s.doc);
  const offBrowser = browser.setup(s.env);
  try {
    const down = fire(trigger.text, "pointerdown", {});
    assert.equal(down.defaultPrevented, true);
    assert.equal(nativeDowns, 0, "stopped in capture phase before reaching trigger");

    const click = fire(trigger.text, "click", {});
    assert.equal(click.defaultPrevented, true);
    assert.equal(nativeClicks, 0, "native sidebar trigger click never ran");
    await settle();

    const panel = panelOf(s.doc);
    assert.ok(panel, "Plexus panel opened");
    assert.equal(sidePanelHandle().activeTab(), "library");
    assert.equal(s.outer.classList.contains("plexus-sp-narrowed"), true, "panel is docked to the editor");
    assert.equal(panel.classList.contains("plexus-dark"), true, "dark theme follows app.state.theme");

    // Clicking the trigger again while Library tab is showing closes the panel.
    const clickAgain = fire(trigger.label, "click", {});
    assert.equal(clickAgain.defaultPrevented, true);
    assert.equal(sidePanelHandle(), null);
    assert.equal(panelOf(s.doc), undefined);
  } finally {
    offBrowser();
    closeSidePanel();
  }
  assert.equal(countListeners(s.doc), before, "every trigger and panel listener cleaned up");
});

test("Library trigger: under Excalidraw library setting, pointerdown and click pass through untouched", async () => {
  const s = setup({ settings: { libraryButton: "Excalidraw library" } });
  const trigger = makeTrigger(s.doc, s.outer);
  let nativeClicks = 0;
  let nativeDowns = 0;
  trigger.label.addEventListener("pointerdown", () => { nativeDowns += 1; });
  trigger.label.addEventListener("click", () => { nativeClicks += 1; });

  const offBrowser = browser.setup(s.env);
  try {
    const down = fire(trigger.text, "pointerdown", {});
    assert.equal(down.defaultPrevented, false);
    assert.equal(nativeDowns, 1);

    const click = fire(trigger.text, "click", {});
    assert.equal(click.defaultPrevented, false);
    assert.equal(nativeClicks, 1);
    await settle();
    assert.equal(sidePanelHandle(), null);
  } finally {
    offBrowser();
    closeSidePanel();
  }
});

test("Library trigger: a non-library sidebar trigger is never intercepted", () => {
  const s = setup();
  const other = makeTrigger(s.doc, s.outer, { title: "Comments", defaultClass: false });
  let hits = 0;
  other.label.addEventListener("click", () => { hits += 1; });
  const offBrowser = browser.setup(s.env);
  try {
    const click = fire(other.text, "click", {});
    assert.equal(click.defaultPrevented, false);
    assert.equal(hits, 1);
    assert.equal(sidePanelHandle(), null);
  } finally {
    offBrowser();
    closeSidePanel();
  }
});

// ---- 3. Native sidebar suppression
test("native sidebar suppression: opening native library sidebar via shortcut or restored state closes it via toggleSidebar and opens Plexus Library", async () => {
  // Restored state on editor open
  const restored = setup({ initialSidebar: { name: "default", tab: "library" }, seed: true });
  const offRestored = browser.setup(restored.env);
  try {
    assert.equal(restored.g.state.app.state.openSidebar, null);
    assert.deepEqual(restored.toggleCalls, [{ name: "default", tab: undefined, force: false }]);
    assert.equal(sidePanelHandle()?.activeTab(), "library");
  } finally {
    offRestored();
    closeSidePanel();
  }

  // Opened later (e.g. keyboard shortcut or Excalidraw command)
  const later = setup({ seed: true });
  const offLater = browser.setup(later.env);
  try {
    assert.equal(sidePanelHandle(), null);
    later.g.state.app.state.openSidebar = { name: "default", tab: "library" };
    later.g.state.app.onChangeEmitter.trigger([], later.g.state.app.state);
    await settle();
    assert.equal(later.g.state.app.state.openSidebar, null);
    assert.deepEqual(later.toggleCalls, [{ name: "default", tab: undefined, force: false }]);
    assert.equal(sidePanelHandle()?.activeTab(), "library");

    // Canvas search tab in default sidebar must NOT be suppressed.
    closeSidePanel();
    later.toggleCalls.length = 0;
    later.g.state.app.state.openSidebar = { name: "default", tab: "search" };
    later.g.state.app.onChangeEmitter.trigger([], later.g.state.app.state);
    assert.deepEqual(later.g.state.app.state.openSidebar, { name: "default", tab: "search" });
    assert.equal(later.toggleCalls.length, 0);
    assert.equal(sidePanelHandle(), null);

    // Editor close removes the onChangeEmitter subscription.
    later.fireClose();
    assert.equal(later.changeListeners.size, 0);
  } finally {
    offLater();
    closeSidePanel();
  }

  // Under Excalidraw library setting, native sidebar stays open.
  const nativeMode = setup({ settings: { libraryButton: "Excalidraw library" }, initialSidebar: { name: "default", tab: "library" } });
  const offNative = browser.setup(nativeMode.env);
  try {
    assert.deepEqual(nativeMode.g.state.app.state.openSidebar, { name: "default", tab: "library" });
    assert.equal(nativeMode.toggleCalls.length, 0);
    assert.equal(sidePanelHandle(), null);
  } finally {
    offNative();
    closeSidePanel();
  }
});

// ---- 4. Add selection: existing library, no library (inline flow), read-only chip
test("Add selection with an existing graph library adds directly in one click and returns on the Library tab after reopen", async () => {
  const s = setup({ seed: true, selected: [el("r1", "rectangle", 0, 0, 80, 40)] });
  const trigger = makeTrigger(s.doc, s.outer);
  const offBrowser = browser.setup(s.env);
  try {
    fire(trigger.label, "click", {});
    await settle();
    assert.equal(activeChip(s.doc).textContent, "Arrows");
    assert.deepEqual(names(s.doc), ["Up arrow"]);

    fire(addSelBtn(s.doc), "click", {});
    await until(() => /^Added 1 shape to Arrows/.test(s.toasts.at(-1) ?? ""));
    await settle();

    assert.equal(inlineBox(s.doc).hidden, true, "no inline name prompt needed");
    assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Arrows").length, 2);
    assert.equal(s.g.editor().drawingUid, "orig00001", "drawing reopened");
    assert.equal(sidePanelHandle()?.activeTab(), "library", "panel returned on the Library tab");
    assert.equal(activeChip(s.doc).textContent, "Arrows");
    assert.equal(names(s.doc).length, 2);
  } finally {
    offBrowser();
    closeSidePanel();
  }
});

test("Add selection with no graph library turns into an inline name field prefilled 'My shapes' and creates + adds in one step", async () => {
  const s = setup({ seed: false, selected: [el("r1", "rectangle", 0, 0, 80, 40)] });
  const trigger = makeTrigger(s.doc, s.outer);
  const offBrowser = browser.setup(s.env);
  try {
    fire(trigger.label, "click", {});
    await settle();
    assert.equal(activeChip(s.doc).textContent, "This computer");

    fire(addSelBtn(s.doc), "click", {});
    assert.equal(addSelBtn(s.doc).hidden, true, "Add selection button turned into inline form");
    assert.equal(inlineBox(s.doc).hidden, false);
    assert.equal(nameInput(s.doc).placeholder, "Name your library");
    assert.equal(nameInput(s.doc).value, "My shapes");
    assert.equal(s.doc.activeElement, nameInput(s.doc), "name input focused");

    // Cancel restores the button and writes nothing.
    fire(cancelBtn(s.doc), "click", {});
    assert.equal(inlineBox(s.doc).hidden, true);
    assert.equal(addSelBtn(s.doc).hidden, false);
    assert.equal(s.g.titles.size, 0);

    // Open again, keep default "My shapes" (or rename), click Create and add.
    fire(addSelBtn(s.doc), "click", {});
    nameInput(s.doc).value = "My shapes";
    fire(createBtn(s.doc), "click", {});
    await until(() => /^Added 1 shape to My shapes/.test(s.toasts.at(-1) ?? ""));
    await settle();

    assert.ok(s.g.titles.has("Plexus/Libraries/My shapes"));
    assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/My shapes").length, 1);
    assert.equal(sidePanelHandle()?.activeTab(), "library");
    assert.equal(activeChip(s.doc).textContent, "My shapes");
    assert.equal(names(s.doc).length, 1);
  } finally {
    offBrowser();
    closeSidePanel();
  }
});

test("Add selection with a read-only built-in chip selected opens the inline name/target flow (both Add and Create work)", async () => {
  const unreg = registerBuiltinLibrary({ id: "starter-test", name: "Starter", items: TWO_ITEM_FIXTURE });
  const s = setup({ seed: true, selected: [el("r1", "rectangle", 0, 0, 80, 40)] });
  const trigger = makeTrigger(s.doc, s.outer);
  const offBrowser = browser.setup(s.env);
  try {
    fire(trigger.label, "click", {});
    await settle();
    // Switch to the read-only Starter chip.
    fire(chips(s.doc).find((c) => c.textContent === "Starter"), "click", {});
    await settle();
    assert.equal(activeChip(s.doc).textContent, "Starter");

    // Click Add selection -> inline bar offers both existing target (Add) and new name (Create).
    fire(addSelBtn(s.doc), "click", {});
    assert.equal(inlineBox(s.doc).hidden, false);
    assert.equal(targetSelect(s.doc).value, "Arrows");
    assert.equal(nameInput(s.doc).value, "My shapes");

    // Option 1: Add to existing graph library "Arrows"
    fire(addTargetBtn(s.doc), "click", {});
    await until(() => /^Added 1 shape to Arrows/.test(s.toasts.at(-1) ?? ""));
    await settle();
    assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Arrows").length, 2);

    // Switch back to Starter and use Option 2: Create a brand new graph library in one step.
    fire(chips(s.doc).find((c) => c.textContent === "Starter"), "click", {});
    await settle();
    fire(addSelBtn(s.doc), "click", {});
    nameInput(s.doc).value = "Flow shapes";
    fire(nameInput(s.doc), "keydown", { key: "Enter" });
    await until(() => /^Added 1 shape to Flow shapes/.test(s.toasts.at(-1) ?? ""));
    await settle();
    assert.ok(s.g.titles.has("Plexus/Libraries/Flow shapes"));
    assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Flow shapes").length, 1);
    assert.equal(activeChip(s.doc).textContent, "Flow shapes");
  } finally {
    offBrowser();
    closeSidePanel();
    unreg();
  }
});

// ---- 5. Native "Add to library" routing for each setting value
test("native Add to library: under Plexus library with one graph library, routes to that library and keeps device items intact", async () => {
  const existing = { id: "keep-me", name: "Old device shape", elements: [el("d0", "rectangle", 0, 0, 20, 20)] };
  const device = { items: [existing], calls: [] };
  const s = setup({ device, seed: true });
  const offBrowser = browser.setup(s.env);
  const offLib = library.setup(s.env);
  try {
    s.fireOpen();
    const newItem = { id: "nat-1", status: "unpublished", created: 1, name: "Valve", elements: [el("v1", "ellipse", 0, 0, 40, 40)] };
    // Exact Excalidraw 0.18 actionAddToLibrary call: app.library.setLibrary([newItem, ...existing])
    await s.g.state.app.library.setLibrary([newItem, existing]);
    await until(() => /^Added 1 shape to Arrows/.test(s.toasts.at(-1) ?? ""));
    await settle();

    assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Arrows").length, 2);
    assert.deepEqual(device.items.map((i) => i.id), ["keep-me"], "device library untouched and intact");
    assert.equal(device.calls.length, 0, "native setLibrary did not write to device");
    assert.equal(s.toasts.includes(NATIVE_ADD_NOTE), false, "no 'Saved on this computer only' toast");
  } finally {
    offLib();
    offBrowser();
    closeSidePanel();
  }
});

test("native Add to library: under Plexus library when target resolves to ask, opens Library tab with name field focused instead of saving to device", async () => {
  const existing = { id: "keep-me", name: "Old device shape", elements: [el("d0", "rectangle", 0, 0, 20, 20)] };
  const device = { items: [existing], calls: [] };
  const s = setup({ device, seed: false });
  const offBrowser = browser.setup(s.env);
  const offLib = library.setup(s.env);
  try {
    s.fireOpen();
    const newItem = { id: "nat-ask", status: "unpublished", created: 1, name: "Pump", elements: [el("p1", "ellipse", 0, 0, 50, 50)] };
    await s.g.state.app.library.setLibrary([newItem, existing]);
    await settle();

    assert.deepEqual(device.items.map((i) => i.id), ["keep-me"], "not saved to device; existing items intact");
    assert.equal(device.calls.length, 0);
    assert.equal(s.toasts.includes(NATIVE_ADD_NOTE), false);
    assert.equal(sidePanelHandle()?.activeTab(), "library", "opened Plexus Library tab");
    assert.equal(inlineBox(s.doc).hidden, false, "inline Add selection field opened");
    assert.equal(s.doc.activeElement, nameInput(s.doc), "Add selection name field focused");

    // Completing the inline name flow creates the graph library and saves the intercepted shape.
    nameInput(s.doc).value = "My shapes";
    fire(createBtn(s.doc), "click", {});
    await until(() => /^Added 1 shape to My shapes/.test(s.toasts.at(-1) ?? ""));
    await settle();
    assert.deepEqual(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/My shapes").map((r) => r[1]), ["Pump"]);
    assert.deepEqual(device.items.map((i) => i.id), ["keep-me"], "device items still intact");
  } finally {
    offLib();
    offBrowser();
    closeSidePanel();
  }
});

test("native Add to library: under Plexus library with libraryTarget='This device', saves to device without 'Saved on this computer only' toast", async () => {
  const device = { items: [], calls: [] };
  const s = setup({ device, seed: true, settings: { libraryTarget: "This device" } });
  const offBrowser = browser.setup(s.env);
  const offLib = library.setup(s.env);
  try {
    s.fireOpen();
    await s.g.state.app.updateLibrary({ libraryItems: [{ id: "dev-1", name: "Local", elements: [el("l1", "rectangle", 0, 0, 20, 20)] }], merge: true });
    await settle();
    assert.deepEqual(device.items.map((i) => i.id), ["dev-1"]);
    assert.equal(s.toasts.includes(NATIVE_ADD_NOTE), false);
    assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Arrows").length, 1);
  } finally {
    offLib();
    offBrowser();
    closeSidePanel();
  }
});

test("native Add to library: under Excalidraw library setting, saves to device and shows 'Saved on this computer only' toast", async () => {
  const device = { items: [], calls: [] };
  const s = setup({ device, seed: true, settings: { libraryButton: "Excalidraw library" } });
  const offBrowser = browser.setup(s.env);
  const offLib = library.setup(s.env);
  try {
    s.fireOpen();
    await s.g.state.app.library.setLibrary([{ id: "ex-1", name: "Native", elements: [el("e1", "rectangle", 0, 0, 20, 20)] }]);
    await settle();
    assert.deepEqual(device.items.map((i) => i.id), ["ex-1"]);
    assert.equal(s.toasts.at(-1), NATIVE_ADD_NOTE);
    assert.equal(s.toastActions[0].label, "Move to Arrows");
  } finally {
    offLib();
    offBrowser();
    closeSidePanel();
  }
});

// ---- 6. Built-in libraries registry: register, list, insert, per-item Copy to…, chip Copy all to my library…
test("built-in library registry: register, list, insert, Copy to…, and Copy all to my library…", async () => {
  assert.throws(() => registerBuiltinLibrary({ id: "", name: "Bad", items: [] }));
  const unreg = registerBuiltinLibrary({ id: "starter", name: "Starter", items: TWO_ITEM_FIXTURE });
  try {
    assert.deepEqual(builtinLibraries().map((b) => [b.id, b.name, b.items.length]), [["starter", "Starter", 2]]);

    const s = setup({ seed: false });
    const trigger = makeTrigger(s.doc, s.outer);
    const offBrowser = browser.setup(s.env);
    try {
      fire(trigger.label, "click", {});
      await settle();

      // Built-in chip appears read-only and selected (when no graph library exists).
      const chipList = chips(s.doc);
      assert.deepEqual(chipList.map((c) => c.textContent), ["Starter", "This computer"]);
      assert.equal(activeChip(s.doc).textContent, "Starter");
      assert.equal(activeChip(s.doc).classList.contains("plexus-rb-lib-chip--readonly"), true);
      assert.deepEqual(names(s.doc), ["Process step", "Decision"]);

      // Clicking a built-in item inserts it on the canvas like any other shape.
      fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
      assert.equal(s.inserts.length, 1);
      assert.equal(s.inserts[0].label, "Insert shape");
      assert.equal(s.inserts[0].els[0].type, "rectangle");

      // Per-item menu has "Copy to…" (and no Move/Remove/Rename).
      fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
      await settle();
      assert.deepEqual(s.env.lastPick.items.map((i) => i.label), ["Add to collection…", "Copy to…", "Resource information"]);

      // Choosing "Copy to…" opens the inline flow and copies that single item into a new graph library.
      s.picks.push("copy");
      fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
      await settle();
      assert.equal(inlineBox(s.doc).hidden, false);
      nameInput(s.doc).value = "Copied one";
      fire(createBtn(s.doc), "click", {});
      await until(() => /^Added 1 shape to Copied one/.test(s.toasts.at(-1) ?? ""));
      await settle();
      assert.deepEqual(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Copied one").map((r) => r[1]), ["Process step"]);

      // Chip "Add to my graph" copies the built-in library directly to Plexus/Libraries/<name> and never duplicates on repeat.
      const installBtn = activePane(s.doc).findAll("plexus-rb-lib-copyall")[0];
      assert.equal(installBtn.textContent, "Add to my graph");
      fire(installBtn, "click", {});
      await until(() => /^Added 2 shapes to Starter/.test(s.toasts.at(-1) ?? ""));
      await settle();
      assert.ok(s.g.titles.has("Plexus/Libraries/Starter"));
      assert.deepEqual(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Starter").map((r) => r[1]), ["Process step", "Decision"]);
      assert.equal(activeChip(s.doc).textContent, "Starter");
      assert.equal(activeChip(s.doc).getAttribute("data-lib-kind"), "graph");

      // Running "Add to my graph" a second time skips existing names and creates no duplicates.
      fire(activePane(s.doc).findAll("plexus-rb-lib-copyall")[0], "click", {});
      await until(() => /All shapes are already in Starter/.test(s.toasts.at(-1) ?? ""));
      await settle();
      assert.deepEqual(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Starter").map((r) => r[1]), ["Process step", "Decision"]);
    } finally {
      offBrowser();
      closeSidePanel();
    }
  } finally {
    unreg();
  }
  assert.equal(builtinLibraries().some((b) => b.id === "starter"), false, "unregister cleans up");
});
