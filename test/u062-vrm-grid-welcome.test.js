import assert from "node:assert/strict";
import test from "node:test";

import {
  browseInsertWidthOf, compileAssetGroup, filterByAssetGroups, parseAssetGroups, scaleElementsToWidth,
  serializeAssetGroups,
} from "../src/model/browse-groups.js";
import {
  DRAWINGS_COUNT_QUERY, PLEXUS_RANKS, plexusEmblemSvg, plexusRank, shouldShowWelcome, welcomeShortcuts,
} from "../src/model/empty-welcome.js";
import { baseElement } from "../src/model/embeds.js";
import {
  DOCK_LAYOUTS, GRID_SECTIONS, buildQuickGridSections, dockLayoutOf, nextDockLayout,
} from "../src/model/tools-dock-tools.js";
import { commandIcon, iconTransform } from "../src/model/command-icons.js";
import { createStoreBinding, createLoadQueue, createLru } from "../src/model/resource-tools.js";
import * as browser from "../src/packs/browser.js";
import * as flip from "../src/packs/flip.js";
import * as frameworks from "../src/packs/frameworks.js";
import * as toolsdock from "../src/packs/toolsdock.js";
import * as welcome from "../src/packs/welcome.js";
import { createResourceTab } from "../src/view/resource-browser.js";
import { closeSidePanel } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i += 1) await tick(); };
const rect = (id, x = 0, y = 0, w = 60, h = 40) => ({ ...baseElement(id, "rectangle", x, y, w, h) });

// ---- 1. Roam-native asset groups & default insert width -------------------------------------------------------------

test("browse-groups: parse, serialize, compile (#tag, Page/*, Attr::, /regex/), filter, and scaleElementsToWidth", () => {
  const parsed = parseAssetGroups("Icons = Icons/*\nDiagrams = #diagram\nDone = Status:: Done\nStick = /stick.?fig/i\nIcons = duplicate-ignored");
  assert.equal(parsed.length, 4);
  assert.deepEqual(parsed.map((g) => g.name), ["Icons", "Diagrams", "Done", "Stick"]);
  assert.match(serializeAssetGroups(parsed), /Icons = Icons\/\*/);

  const items = [
    { key: "d1", kind: "drawing", name: "Arch overview", page: "Icons/Cloud", note: "Status:: Done" },
    { key: "d2", kind: "drawing", name: "Flow", page: "Work", keywords: ["diagram"] },
    { key: "s1", kind: "library", name: "StickFigure Hero", library: "People" },
    { key: "s2", kind: "library", name: "Plain box", library: "Misc" },
  ];
  assert.equal(compileAssetGroup(parsed[0])(items[0]), true);
  assert.equal(compileAssetGroup(parsed[0])(items[1]), false);
  assert.equal(compileAssetGroup(parsed[1])(items[1]), true);
  assert.equal(compileAssetGroup(parsed[2])(items[0]), true);
  assert.equal(compileAssetGroup(parsed[3])(items[2]), true);

  const filtered = filterByAssetGroups(items, new Set([parsed[0].id, parsed[3].id]), parsed);
  assert.deepEqual(filtered.map((i) => i.key), ["d1", "s1"]);

  // Single-line \n escape survives single-line Settings <input> without losing multiple groups!
  const escaped = serializeAssetGroups(parsed, { singleLine: true });
  assert.equal(escaped.includes("\n"), false);
  assert.deepEqual(parseAssetGroups(escaped).map((g) => g.name), ["Icons", "Diagrams", "Done", "Stick"]);

  // Insert width clamping & proportional scaling (including line points going left of x + strokeWidth).
  assert.equal(browseInsertWidthOf(0), 0);
  assert.equal(browseInsertWidthOf(10), 48);
  assert.equal(browseInsertWidthOf(5000), 1200);
  assert.equal(browseInsertWidthOf(180), 180);

  const group = [
    rect("r1", 0, 0, 100, 50),
    { ...baseElement("t1", "text", 10, 10, 80, 20), fontSize: 16, text: "Hello" },
  ];
  const scaled = scaleElementsToWidth(group, 200);
  assert.equal(Math.round(scaled[0].width), 200);
  assert.equal(Math.round(scaled[0].height), 100);
  assert.equal(scaled[1].fontSize, 32);

  const negLine = { ...baseElement("l1", "line", 100, 50, 50, 0), strokeWidth: 2, points: [[0, 0], [-50, 0]] };
  const scaledLine = scaleElementsToWidth([negLine], 100);
  assert.equal(Math.round(scaledLine[0].points[1][0]), -100);
  assert.equal(scaledLine[0].strokeWidth, 4);
});

// ---- 2. Unified Filter popover, compact toolbar (multi-select + settings), and 1-click tile collection icon ---------

test("Resource browser: unified Filter popover, multi-select mode, 1-click tile collection, and Browse settings", () => {
  const doc = new FakeDoc();
  const pane = doc.createElement("div");
  doc.body.append(pane);

  const store = createStoreBinding();
  const askedKeys = [];
  let settingsClicks = 0;
  const groups = parseAssetGroups("Cloud = #cloud\nIcons = Icons/*");

  const tab = createResourceTab({
    id: "all",
    title: "All",
    kinds: true,
    hasFramesOption: true,
    assetGroups: () => groups,
    onSettings: () => { settingsClicks += 1; },
    filterExtras: (list, st) => {
      let out = list;
      if (st.hasFrames) out = out.filter((i) => i.kind !== "drawing" || i.hasFrames);
      if (st.groups.size) out = filterByAssetGroups(out, st.groups, groups);
      return out;
    },
    loadParts: () => [
      {
        kind: "drawing",
        load: () => [
          { key: "drawing:d1", id: "d1", kind: "drawing", name: "Cloud Arch", page: "Icons/Cloud", keywords: ["cloud"], hasFrames: true },
          { key: "drawing:d2", id: "d2", kind: "drawing", name: "Scratchpad", page: "Daily", hasFrames: false },
        ],
      },
      {
        kind: "icon",
        load: () => [{ key: "icon:cloud", id: "cloud", kind: "icon", name: "cloud", keywords: ["cloud"] }],
      },
    ],
    compose: (parts, { kinds, filter }) => {
      const merged = [];
      if (kinds.has("drawing")) merged.push(...filter(parts.drawing ?? []));
      if (kinds.has("icon")) merged.push(...filter(parts.icon ?? []));
      return { items: merged };
    },
    thumb: () => null,
    onActivate: () => {},
  }, {
    doc,
    store,
    queue: createLoadQueue(),
    thumbCache: createLru(20),
    askCollection: (keys) => {
      askedKeys.push(keys);
      store.write({ v: 1, favourites: [], collections: [{ name: "Favs", keys }] });
    },
    removeFromCollection: () => {},
    deleteCollection: () => {},
  });

  tab.render(pane);
  const tileKeys = () => pane.findAll("plexus-rb-tile").map((n) => n.attrs["data-key"]);
  assert.equal(tileKeys().length, 3);

  // Open unified Filter popover -> check "Has named frames" -> drops d2, keeps d1 + icon.
  const filterBtn = pane.findAll("plexus-rb-filter-btn")[0];
  assert.ok(filterBtn);
  fire(filterBtn, "click", {});
  const pop = pane.findAll("plexus-rb-filter-pop")[0];
  assert.equal(pop.hidden, false);

  const hasFramesCb = pop.findAll("plexus-rb-fpop-cb").find((c) => c.attrs["data-fpop-opt"] === "has-frames");
  assert.ok(hasFramesCb);
  hasFramesCb.checked = true;
  fire(hasFramesCb, "change", {});
  assert.deepEqual(tileKeys(), ["drawing:d1", "icon:cloud"]);

  // Check Roam asset group "Icons" (`Icons/*`) -> narrows to drawing:d1 only!
  const grpCb = pop.findAll("plexus-rb-fpop-cb").find((c) => c.attrs["data-fpop-group"] === groups[1].id);
  assert.ok(grpCb);
  grpCb.checked = true;
  fire(grpCb, "change", {});
  assert.deepEqual(tileKeys(), ["drawing:d1"]);

  // "Select all" resets all filters cleanly.
  fire(pop.findAll("plexus-rb-fpop-all")[0], "click", {});
  assert.equal(tileKeys().length, 3);
  fire(pop.findAll("plexus-rb-fpop-done")[0], "click", {});
  assert.equal(pop.hidden, true);

  // 1-click Collection icon on tile opens askCollection directly and highlights tile icon.
  const firstTile = pane.findAll("plexus-rb-tile")[0];
  const collBtn = firstTile.findAll("plexus-rb-tile-coll")[0];
  assert.ok(collBtn);
  fire(collBtn, "click", {});
  assert.deepEqual(askedKeys, [["drawing:d1"]]);
  assert.ok(pane.findAll("plexus-rb-tile")[0].findAll("plexus-rb-tile-coll")[0].className.includes("is-collected"));

  // Multi-select toggle lets plain clicks select multiple tiles without Cmd/Shift.
  const multiBtn = pane.findAll("plexus-rb-multi-btn")[0];
  fire(multiBtn, "click", {});
  const allTiles = pane.findAll("plexus-rb-tile");
  fire(allTiles[0], "click", {});
  fire(allTiles[1], "click", {});
  assert.equal(pane.findAll("plexus-rb-batch")[0].hidden, false);

  // Browse settings gear invokes onSettings.
  fire(pane.findAll("plexus-rb-settings-btn")[0], "click", {});
  assert.equal(settingsClicks, 1);

  tab.dispose();
});

test("Browse pack: Browse settings saves Roam asset groups and scales inserted shapes to default insert width", async () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const g = fakeGraph({ outer });
  let inserted = [];
  let savedSettings = {};
  let k = 0;

  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [], live: () => [], selected: () => [],
    select: () => true, setAppState: () => true, apply: () => true,
    insert: (_ed, _label, els) => { inserted = els; return true; },
    toast: () => {},
    scripted: () => false,
    form: async () => ({ groups: "Cloud = #cloud", insertWidth: 240 }),
    pick: async () => null,
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async () => {} }),
    host: { ...g.host, blockInfo: () => null, regionsOf: () => [] },
    api: g.api,
    settings: () => ({
      browseAssetGroups: savedSettings.browseAssetGroups ?? "",
      browseInsertWidth: Number(savedSettings.browseInsertWidth ?? 0),
    }),
    setSetting: async (key, val) => { savedSettings[key] = val; return true; },
    onSettingChange: () => () => {},
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };

  const cleanup = browser.setup(env);
  try {
    browser.commands(env).find((c) => c.id === "icons").run({});
    await settle();
    const panel = doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
    const pane = panel.findAll("plexus-sp-pane").find((p) => !p.hidden);
    const settingsBtn = pane.findAll("plexus-rb-settings-btn")[0];
    assert.ok(settingsBtn);
    fire(settingsBtn, "click", {});
    await settle();
    assert.equal(savedSettings.browseAssetGroups, "Cloud = #cloud");
    assert.equal(savedSettings.browseInsertWidth, "240");

    // Clicking an icon tile inserts it at default 96px viewBox vs 240px viewBox (2.5x wider!).
    const spanOf = (els) => {
      let minX = Infinity, maxX = -Infinity;
      for (const el of els) {
        minX = Math.min(minX, el.x, el.x + (el.width || 0));
        maxX = Math.max(maxX, el.x, el.x + (el.width || 0));
      }
      return maxX - minX;
    };
    const tile = pane.findAll("plexus-rb-tile")[0];
    assert.ok(tile);
    fire(tile, "click", {});
    await settle();
    const scaledWidth = spanOf(inserted);
    assert.ok(scaledWidth >= 120 && scaledWidth <= 250, `inserted icon width ${scaledWidth.toFixed(1)} scaled proportionally for 240px setting`);
  } finally {
    cleanup();
    closeSidePanel();
  }
});

// ---- 3. Compact 5-column Utility / Export / Insert quick-grid Tools layout ------------------------------------------

test("Tools quick-grid layout: builds Utility / Export / Insert sections and toggles cleanly", async () => {
  assert.deepEqual(DOCK_LAYOUTS, ["island", "rail", "grid"]);
  assert.equal(dockLayoutOf("grid"), "grid");
  assert.equal(nextDockLayout("rail"), "grid");
  assert.equal(nextDockLayout("grid"), "island");
  assert.deepEqual(GRID_SECTIONS.map((s) => s.id), ["utility", "export", "insert"]);

  const cmds = [
    { id: "pack.browser.browse", label: "Browse…", when: "any", run: () => {} },
    { id: "exportDrawing", label: "Export PNG", when: "any", run: () => {} },
    { id: "stickyNote", label: "Sticky note", when: "any", run: () => {} },
    { id: "pack.extras.latex", label: "LaTeX formula…", when: "any", run: () => {} },
  ];
  const built = buildQuickGridSections({
    pins: [], commands: cmds, selection: { open: true, count: 0, byType: {} },
    iconOf: commandIcon, transformOf: iconTransform,
  });
  assert.deepEqual(built.map((s) => s.id), ["utility", "export", "insert"]);
  assert.equal(built[2].buttons.length, 2);

  const doc = new FakeDoc();
  const store = new Map();
  let settings = { toolsDock: "always", toolsDockLayout: "island", toolbarPins: "[]" };
  const settingListeners = new Set();
  let openCb = null;
  const app = {
    state: { selectedElementIds: {}, viewModeEnabled: false, zenModeEnabled: false },
    onChangeEmitter: { on: () => () => {} },
  };
  const env = {
    doc,
    win: {
      innerWidth: 1200, innerHeight: 800,
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
      CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
      addEventListener: () => {}, removeEventListener: () => {},
    },
    editor: () => ({ app, el: doc.createElement("div") }),
    live: () => [],
    commands: () => cmds,
    settings: () => settings,
    setSetting: async (k, v) => {
      settings = { ...settings, [k]: v };
      for (const fn of settingListeners) fn(k);
      return true;
    },
    onSettingChange: (fn) => { settingListeners.add(fn); return () => settingListeners.delete(fn); },
    onEditorOpen: (fn) => { openCb = fn; return () => {}; },
    onEditorClose: () => () => {},
    listen: () => () => {},
    toast: () => {},
  };

  const cleanup = toolsdock.setup(env);
  try {
    openCb({ app, el: doc.createElement("div") });
    const dock = doc.body.children.find((c) => c.className.includes("plexus-dock-island"));
    const gridCmd = toolsdock.commands(env).find((c) => c.id === "grid");
    assert.ok(gridCmd);
    await gridCmd.run({});
    await tick();
    assert.equal(settings.toolsDockLayout, "grid");
    assert.equal(dock.attrs["data-layout"], "grid");
    assert.ok(dock.className.includes("plexus-dock-quickgrid"));

    // Toggle again returns to floating island.
    await gridCmd.run({});
    await tick();
    assert.equal(settings.toolsDockLayout, "island");
    assert.equal(dock.className.includes("plexus-dock-quickgrid"), false);
  } finally {
    cleanup();
  }
});

// ---- 4. Unique Plexus Empty-Drawing Welcome Screen ------------------------------------------------------------------

test("Empty welcome model: Plexus ranks, original SVG emblem (no support/social copy), and visibility predicate", () => {
  assert.equal(PLEXUS_RANKS.length, 6);
  assert.equal(plexusRank(0).title, "Spark of Thought");
  assert.equal(plexusRank(4).subtitle, "Ember · 1 more drawing until Thread Weaver");
  assert.equal(plexusRank(12).title, "Thread Weaver");
  assert.equal(plexusRank(12).subtitle, "Copper · 8 more drawings until Constellation Maker");
  assert.equal(plexusRank(425).title, "Grand Cartographer");
  assert.match(plexusRank(425).subtitle, /425 drawings across your graph/);

  const svg = plexusEmblemSvg();
  assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
  assert.ok(!/twitter|patreon|sponsor|support|youtube|ko-fi|donate/i.test(svg));

  const hints = welcomeShortcuts({ mac: true });
  assert.equal(hints.length, 4);
  assert.ok(hints.every((h) => !/twitter|support|donate|youtube/i.test(h.label)));
  assert.ok(hints[0].key.includes("Shift+Option+B"));

  // Every welcome action commandId must exist in the real registered pack command lists.
  const realPackIds = new Set([
    ...browser.commands({}).map((c) => `pack.${browser.id}.${c.id}`),
    ...frameworks.commands({}).map((c) => `pack.${frameworks.id}.${c.id}`),
    ...flip.commands({}).map((c) => `pack.${flip.id}.${c.id}`),
    ...toolsdock.commands({}).map((c) => `pack.${toolsdock.id}.${c.id}`),
  ]);
  for (const h of hints) assert.ok(realPackIds.has(h.commandId), `welcome commandId ${h.commandId} exists in real packs`);

  assert.equal(shouldShowWelcome({ enabled: true, dismissed: false, liveCount: 0, state: {} }), true);
  assert.equal(shouldShowWelcome({ enabled: false, dismissed: false, liveCount: 0, state: {} }), false);
  assert.equal(shouldShowWelcome({ enabled: true, dismissed: false, liveCount: 1, state: {} }), false);
  assert.equal(shouldShowWelcome({ enabled: true, dismissed: false, liveCount: 0, state: { viewModeEnabled: true } }), false);
});

test("Empty welcome pack: mounts on blank drawing, runs actions, follows theme, vanishes on first element, zero writes", () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  let liveElements = [];
  const listeners = new Set();
  const app = {
    state: { theme: "light", viewModeEnabled: false, zenModeEnabled: false },
    onChangeEmitter: { on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } },
  };
  const editor = { app, outer, el: outer };
  const ran = [];
  let openCb = null;
  let closeCb = null;

  const env = {
    doc,
    win: { navigator: { platform: "MacIntel" } },
    api: { data: { q: (query) => (query === DRAWINGS_COUNT_QUERY ? 27 : []) } },
    editor: () => editor,
    live: () => liveElements,
    settings: () => ({ emptyWelcome: true }),
    commands: () => [
      { id: "pack.browser.browse", run: () => ran.push("browse") },
      { id: "pack.frameworks.framework", run: () => ran.push("framework") },
      { id: "pack.flip.flip-drawing", run: () => ran.push("flip") },
    ],
    listen: (node, type, fn) => {
      node.addEventListener(type, fn);
      return () => node.removeEventListener?.(type, fn);
    },
    onEditorOpen: (fn) => { openCb = fn; return () => {}; },
    onEditorClose: (fn) => { closeCb = fn; return () => {}; },
    onSettingChange: () => () => {},
  };

  const cleanup = welcome.setup(env);
  try {
    assert.ok(outer.className.includes("plexus-welcome-active"));
    const overlay = outer.findAll("plexus-welcome")[0];
    assert.ok(overlay);
    assert.equal(overlay.findAll("plexus-welcome-title")[0].textContent, "Constellation Maker");
    assert.equal(overlay.findAll("plexus-welcome-sub")[0].textContent, "Silver · 23 more drawings until Atlas Builder");

    // Clicking a hint runs its Plexus command.
    const browseHint = overlay.findAll("plexus-welcome-hint")[0];
    fire(browseHint, "click", {});
    assert.deepEqual(ran, ["browse"]);

    // Dark canvas theme updates overlay class.
    app.state.theme = "dark";
    for (const fn of listeners) fn();
    assert.ok(overlay.className.includes("plexus-welcome--dark"));

    // Adding the first element immediately removes the welcome overlay and clears .plexus-welcome-active.
    liveElements = [rect("r1")];
    for (const fn of listeners) fn();
    assert.equal(outer.findAll("plexus-welcome").length, 0);
    assert.equal(outer.className.includes("plexus-welcome-active"), false);

    // Reopening a blank drawing shows it again; dismiss (×) hides it for the session.
    liveElements = [];
    openCb(editor);
    const overlay2 = outer.findAll("plexus-welcome")[0];
    assert.ok(overlay2);
    fire(overlay2.findAll("plexus-welcome-close")[0], "click", {});
    assert.equal(outer.findAll("plexus-welcome").length, 0);
    openCb(editor);
    assert.equal(outer.findAll("plexus-welcome").length, 0, "stays dismissed for the session");
    closeCb?.();
  } finally {
    cleanup();
  }
});

test("Empty welcome pack: mounts automatically once Excalidraw finishes initial isLoading or becomes empty", async () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.clientHeight = 700;
  doc.body.append(outer);
  let liveElements = [];
  const listeners = new Set();
  const app = {
    state: { theme: "dark", isLoading: true, viewModeEnabled: false, zenModeEnabled: false },
    onChangeEmitter: { on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } },
  };
  const editor = { app, outer, el: outer };
  const env = {
    doc,
    win: globalThis,
    api: { data: { async: { q: async () => 55 } } },
    editor: () => editor,
    live: () => liveElements,
    settings: () => ({ emptyWelcome: true }),
    commands: () => [],
    listen: () => () => {},
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
    onSettingChange: () => () => {},
  };

  const cleanup = welcome.setup(env);
  try {
    // Hidden while isLoading = true
    assert.equal(outer.findAll("plexus-welcome").length, 0);
    // Flip isLoading -> false without firing onChangeEmitter (simulates Excalidraw mount completion in Roam)
    app.state.isLoading = false;
    await new Promise((r) => setTimeout(r, 80));
    const overlay = outer.findAll("plexus-welcome")[0];
    assert.ok(overlay, "welcome mounts automatically after isLoading clears");
    assert.ok(overlay.className.includes("plexus-welcome--dark"));
    assert.equal(overlay.findAll("plexus-welcome-title")[0].textContent, "Atlas Builder");

    // Adding an element hides it; deleting the element back to empty restores it.
    liveElements = [rect("r1")];
    for (const fn of listeners) fn();
    assert.equal(outer.findAll("plexus-welcome").length, 0);
    liveElements = [];
    for (const fn of listeners) fn();
    assert.equal(outer.findAll("plexus-welcome").length, 1);
  } finally {
    cleanup();
  }
});
