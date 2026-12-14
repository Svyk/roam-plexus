import assert from "node:assert/strict";
import test from "node:test";

import { FRAMEWORKS } from "../src/model/framework-catalog.js";
import { baseElement } from "../src/model/embeds.js";
import { editTexPatch, pendingTexRecolor, texImageElement, texOf } from "../src/model/extras-tex.js";
import {
  LIBRARIES_QUERY, SHAPES_QUERY, libraryPageFingerprint, libraryShardTitle, mapLibraryShards,
  parseLibraryPageTitle, planShardWrites,
} from "../src/model/library-store.js";
import { createShapeSearchIndex, countShapeCategories, searchShapes } from "../src/model/shape-search.js";
import {
  DOCK_LAYOUTS, buildRailGroups, dockLayoutOf, nextDockLayout, railPosition,
} from "../src/model/tools-dock-tools.js";
import { MAX_SCROLL_HEIGHT, MAX_WINDOW_TILES, computeGridWindow } from "../src/model/virtual-grid.js";
import { createStoreBinding, createLoadQueue, createLru } from "../src/model/resource-tools.js";
import {
  COLLECTIONS_PAGE, createCollectionsSync, decodeCollectionsBlock, encodeCollectionsBlock, mergeResourceStores,
} from "../src/host/collections-sync.js";
import { libraryPages } from "../src/host/library-pages.js";
import * as browser from "../src/packs/browser.js";
import * as extras from "../src/packs/extras.js";
import * as lines from "../src/packs/lines.js";
import * as toolsdock from "../src/packs/toolsdock.js";
import { plexusCanvasItems } from "../src/view/context-menus.js";
import { createResourceTab } from "../src/view/resource-browser.js";
import { closeSidePanel } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i += 1) await tick(); };
const rect = (id, x = 0, y = 0) => ({ ...baseElement(id, "rectangle", x, y, 60, 40) });

// ---- 1. LaTeX live stroke recolor & selection-bar buttons -----------------------------------------------------------

test("LaTeX: texImageElement & editTexPatch stamp strokeColor and pendingTexRecolor detects stroke changes", () => {
  const el = texImageElement({
    id: "f1", fileId: "file1", center: { x: 100, y: 100 }, size: { width: 80, height: 30 },
    form: { tex: "E=mc^2", display: true, fontSize: 20, color: "#1971c2" }, renderer: "roam",
  });
  assert.equal(el.strokeColor, "#1971c2");
  assert.deepEqual(pendingTexRecolor([el], { f1: true }), []);

  const changed = { ...el, strokeColor: "#e03131" };
  const pending = pendingTexRecolor([changed, { ...baseElement("i2", "image", 0, 0, 10, 10), strokeColor: "#00ff00" }], { f1: true, i2: true });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].nextColor, "#e03131");

  const patch = editTexPatch(changed, {
    fileId: "file2", size: { width: 80, height: 30 },
    form: { tex: "E=mc^2", display: true, fontSize: 20, color: "#e03131" }, renderer: "roam",
  });
  assert.equal(patch.strokeColor, "#e03131");
  assert.equal(patch.customData.plexusTex.color, "#e03131");
});

test("LaTeX setup: live strokeColor change re-renders SVG in place and registers Edit LaTeX + Colour selection actions", async () => {
  const listeners = new Set();
  const renderedColors = [];
  let filesAdded = [];
  const origFormula = texImageElement({
    id: "f1", fileId: "file0", center: { x: 100, y: 100 }, size: { width: 60, height: 24 },
    form: { tex: "a^2+b^2=c^2", display: true, fontSize: 20, color: "#1e1e1e" }, renderer: "roam",
  });
  let scene = [origFormula];
  const app = {
    state: { selectedElementIds: { f1: true }, currentItemStrokeColor: "#1e1e1e" },
    onChangeEmitter: { on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } },
  };
  const editor = { app, drawingUid: "d1" };
  const providers = [];
  let openCb = null;
  let idSeq = 0;
  const env = {
    doc: new FakeDoc(),
    win: globalThis,
    editor: () => editor,
    need: () => editor,
    live: () => scene,
    all: () => scene,
    selected: () => scene.filter((e) => app.state.selectedElementIds[e.id]),
    newId: () => `id${++idSeq}`,
    center: () => ({ x: 100, y: 100 }),
    addFiles: (_ed, list) => { filesAdded.push(...list); return true; },
    apply: (_ed, _label, fn) => { scene = fn(scene); return true; },
    toast: () => {},
    scripted: () => false,
    settings: () => ({ texRenderer: "roam" }),
    onEditorOpen: (fn) => { openCb = fn; return () => {}; },
    onEditorClose: () => () => {},
    selectionActions: { add: (fn) => { providers.push(fn); return () => {}; } },
  };
  const fakeRoamTex = {
    id: "roam",
    available: () => true,
    tex2svg: (tex, { color }) => {
      renderedColors.push(color);
      return `<svg width="60" height="24"><text fill="${color}">${tex}</text></svg>`;
    },
  };

  const cleanup = extras.setup(env, { roamTex: fakeRoamTex, recolorDebounceMs: 5 });
  try {
    assert.equal(providers.length, 1);
    const acts = providers[0]({ elements: scene, editor });
    assert.deepEqual(acts.map((a) => a.label), ["Edit LaTeX", "Colour"]);
    assert.equal(providers[0]({ elements: [baseElement("plain", "image", 0, 0, 20, 20)], editor }), null);

    // Simulate Excalidraw/Style changing strokeColor on the selected formula element.
    scene = [{ ...scene[0], strokeColor: "#2f9e44" }];
    for (const fn of listeners) fn();
    await new Promise((r) => setTimeout(r, 30));

    assert.deepEqual(renderedColors, ["#2f9e44"]);
    assert.equal(texOf(scene[0]).color, "#2f9e44");
    assert.equal(scene[0].strokeColor, "#2f9e44");
    assert.equal(filesAdded.length, 1);
    // Firing change again does NOT re-render because tex color now matches strokeColor.
    for (const fn of listeners) fn();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(renderedColors.length, 1);

    // Undo safety: Ctrl+Z reverts to { strokeColor: "#2f9e44", tex.color: "#1e1e1e" } — must NOT trap undo!
    scene = [{ ...origFormula, strokeColor: "#2f9e44" }];
    for (const fn of listeners) fn();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(renderedColors.length, 1, "undo back to already-seen strokeColor does not re-trigger recolor");

    // Failed recolor must NOT retry indefinitely.
    let failCount = 0;
    const origApply = env.apply;
    env.apply = () => { failCount += 1; return false; };
    scene = [{ ...origFormula, strokeColor: "#e03131" }];
    for (const fn of listeners) fn();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(failCount, 1, "failed recolor runs once and does not loop forever");
    env.apply = origApply;
  } finally {
    cleanup();
  }
});

// ---- 2. Compact right-edge vertical rail mode for Tools -------------------------------------------------------------

test("Tools rail model: dockLayoutOf, nextDockLayout, railPosition and buildRailGroups", () => {
  assert.deepEqual(DOCK_LAYOUTS, ["island", "rail", "grid"]);
  assert.equal(dockLayoutOf("rail"), "rail");
  assert.equal(dockLayoutOf("grid"), "grid");
  assert.equal(dockLayoutOf("nope"), "island");
  assert.equal(nextDockLayout("island"), "rail");
  assert.equal(nextDockLayout("rail"), "grid");
  assert.equal(nextDockLayout("grid"), "island");

  assert.deepEqual(railPosition({ width: 36, height: 300 }, { width: 1200, height: 800 }, null), { x: 1164, y: 250 });
  assert.deepEqual(railPosition({ width: 36, height: 300 }, { width: 1200, height: 800 }, 860), { x: 824, y: 250 });

  const cmds = [
    { id: "pack.browser.browse", label: "Browse…", group: "Browse", when: "any" },
    { id: "stickyNote", label: "Sticky note", group: "Insert", when: "any" },
    { id: "note", label: "Note card", group: "Cards", when: "any" },
    { id: "pack.align.left", label: "Align left", group: "Arrange", when: { min: 2 } },
  ];
  const groups = buildRailGroups({
    pins: ["pack.align.left"],
    commands: cmds,
    selection: { open: true, count: 0, byType: {} },
    iconOf: () => "square",
  });
  assert.equal(groups[0].id, "browse");
  assert.equal(groups[1].id, "pinned");
  assert.equal(groups[1].buttons[0].id, "pack.align.left");
  assert.equal(groups[1].buttons[0].dim, true);
  assert.equal(groups[2].id, "quick");
  assert.ok(groups[2].buttons.some((b) => b.id === "stickyNote"));
});

test("Tools pack: compact rail mode renders vertical rail docked to right edge and toggles cleanly", async () => {
  const doc = new FakeDoc();
  const store = new Map();
  let settings = { toolsDock: "always", toolsDockLayout: "island", toolbarPins: "[]" };
  const settingListeners = new Set();
  const changeListeners = new Set();
  const app = {
    state: { selectedElementIds: {}, activeTool: { type: "selection" } },
    onChangeEmitter: { on: (fn) => { changeListeners.add(fn); return () => changeListeners.delete(fn); } },
    onScrollChangeEmitter: { on: () => () => {} },
  };
  let openCb = null;
  const cmds = [
    { id: "pack.browser.browse", label: "Browse…", group: "Browse", when: "any", run: () => {} },
    { id: "stickyNote", label: "Sticky note", group: "Insert", when: "any", run: () => {} },
  ];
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
    assert.ok(dock);
    assert.equal(dock.attrs["data-layout"], "island");

    // Run compact rail toggle command.
    const railCmd = toolsdock.commands(env).find((c) => c.id === "rail");
    await railCmd.run({});
    await tick();
    assert.equal(settings.toolsDockLayout, "rail");
    assert.equal(dock.attrs["data-layout"], "rail");
    assert.ok(dock.className.includes("plexus-dock-rail"));
    assert.ok(dock.findAll("plexus-dock-rail-col").length >= 2);
    assert.ok(dock.findAll("plexus-dock-pen").length > 0);
  } finally {
    cleanup();
  }
});

// ---- 3. One-click Convert to pie slice ------------------------------------------------------------------------------

test("Convert to pie slice replaces a single ellipse with an interactive 270-degree wedge without any dialog", () => {
  const circle = { ...baseElement("c1", "ellipse", 50, 60, 120, 120), backgroundColor: "#ffd43b", fillStyle: "solid" };
  let scene = [circle];
  let formsOpened = 0;
  let lastSelect = null;
  let seq = 0;
  const env = {
    need: () => ({ app: {} }),
    selected: () => [circle],
    all: () => scene,
    live: () => scene,
    apply: (_ed, _label, fn, opts) => { scene = fn(scene); lastSelect = opts?.select ?? null; return true; },
    form: async () => { formsOpened += 1; return null; },
    toast: () => {},
    newId: () => `w${++seq}`,
  };
  const cmd = lines.commands(env).find((c) => c.id === "pie-slice");
  assert.ok(cmd);
  cmd.run({});
  assert.equal(formsOpened, 0, "zero dialogs opened");
  const liveAfter = scene.filter((e) => !e.isDeleted);
  assert.equal(liveAfter.length, 1);
  assert.equal(liveAfter[0].type, "line");
  assert.equal(liveAfter[0].customData?.plexusArc?.kind, "pie");
  assert.equal(liveAfter[0].customData?.plexusArc?.sweepDeg, 270);
  assert.deepEqual(lastSelect, [liveAfter[0].id]);

  // Canvas context menu exposes Convert to pie slice only for a single unlocked ellipse.
  const menuForCircle = plexusCanvasItems({
    app: { state: { selectedElementIds: { c1: true } }, getSceneElements: () => [circle] },
    native: { selectedElementIds: () => ["c1"] },
    actions: {},
    tools: { pieSlice: () => {} },
    drawingUid: "d1",
    guard: { hasSnapshot: () => false },
    openSettings: () => {},
  });
  const pieItem = menuForCircle.find((i) => i.id === "pie-slice");
  assert.equal(pieItem?.enabled, true);

  const box = rect("r1");
  const menuForBox = plexusCanvasItems({
    app: { state: { selectedElementIds: { r1: true } }, getSceneElements: () => [box] },
    native: { selectedElementIds: () => ["r1"] },
    actions: {},
    tools: { pieSlice: () => {} },
    drawingUid: "d1",
    guard: { hasSnapshot: () => false },
    openSettings: () => {},
  });
  assert.equal(menuForBox.find((i) => i.id === "pie-slice")?.enabled, false);

  // Ellipse WITH bound text label also converts cleanly in one click.
  const labeledCircle = { ...baseElement("c2", "ellipse", 0, 0, 120, 120), boundElements: [{ id: "t2", type: "text" }] };
  const labelText = { ...baseElement("t2", "text", 20, 50, 80, 20), containerId: "c2", text: "Hi" };
  let scene2 = [labeledCircle, labelText];
  const env2 = {
    need: () => ({ app: {} }),
    selected: () => [labeledCircle, labelText],
    all: () => scene2,
    live: () => scene2,
    apply: (_ed, _label, fn) => { scene2 = fn(scene2); return true; },
    form: async () => null,
    toast: () => {},
    newId: () => `w${++seq}`,
  };
  lines.commands(env2).find((c) => c.id === "pie-slice").run({});
  const live2 = scene2.filter((e) => !e.isDeleted);
  assert.ok(live2.some((e) => e.type === "line" && e.customData?.plexusArc?.kind === "pie"), "labeled ellipse converts to pie slice");
});

// ---- 4. 100,000-item synced visual library + Browse VRM upgrades ----------------------------------------------------

test("Sharded synced libraries: transparent overflow across pages, seamless read, rename, and delete", async () => {
  assert.deepEqual(parseLibraryPageTitle("Plexus/Libraries/Icons"), { name: "Icons", shard: 1 });
  assert.deepEqual(parseLibraryPageTitle("Plexus/Libraries/Icons/__shard_2"), { name: "Icons", shard: 2 });
  assert.equal(parseLibraryPageTitle("Plexus/Libraries/Icons/2"), null, "user numeric subpage is ignored");
  assert.equal(parseLibraryPageTitle("Plexus/Libraries/Icons/Notes"), null);
  assert.equal(libraryShardTitle("Icons", 1), "Plexus/Libraries/Icons");
  assert.equal(libraryShardTitle("Icons", 3), "Plexus/Libraries/Icons/__shard_3");

  const mapped = mapLibraryShards([
    ["Plexus/Libraries/Icons/__shard_3", "u3"],
    ["Plexus/Libraries/Icons", "u1"],
    ["Plexus/Libraries/Icons/__shard_2", "u2"],
  ]);
  assert.equal(mapped.length, 1);
  assert.deepEqual(mapped[0].shards.map((s) => s.shard), [1, 2, 3]);

  const plan = planShardWrites("Icons", [{ shard: 1, title: "Plexus/Libraries/Icons", uid: "u1" }], new Map([["u1", 2]]), 5, { shardTarget: 3 });
  assert.deepEqual(plan.map((p) => ({ shard: p.shard, count: p.count, create: p.create })), [
    { shard: 1, count: 1, create: false },
    { shard: 2, count: 3, create: true },
    { shard: 3, count: 1, create: true },
  ]);

  // End-to-end sharded write, read, rename, and delete with fakeGraph.
  const g = fakeGraph();
  let k = 0;
  const pages = libraryPages(
    { host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` },
    { fresh: true, shardTarget: 3, sleep: () => Promise.resolve() },
  );
  await pages.create("Mega");
  const batch = Array.from({ length: 7 }, (_, i) => ({ name: `Item ${i + 1}`, elements: [rect(`e${i}`)] }));
  const added = await pages.addShapes("Mega", batch);
  assert.equal(added.added, 7);
  assert.ok(g.titles.has("Plexus/Libraries/Mega"));
  assert.ok(g.titles.has("Plexus/Libraries/Mega/__shard_2"));
  assert.ok(g.titles.has("Plexus/Libraries/Mega/__shard_3"));
  assert.equal(pages.list().length, 1, "merged as one library in UI");
  assert.equal(pages.shapeCount("Mega"), 7);
  const all = await pages.loadShapes("Mega", { force: true });
  assert.equal(all.length, 7);

  // Rename renames all 3 shard pages together.
  const ren = await pages.rename("Mega", "Ultra");
  assert.equal(ren.name, "Ultra");
  assert.ok(g.titles.has("Plexus/Libraries/Ultra"));
  assert.ok(g.titles.has("Plexus/Libraries/Ultra/__shard_2"));
  assert.ok(g.titles.has("Plexus/Libraries/Ultra/__shard_3"));
  assert.equal(g.titles.has("Plexus/Libraries/Mega/__shard_2"), false);

  // Remove deletes all 3 shard pages cleanly.
  await pages.remove("Ultra");
  assert.equal(g.titles.has("Plexus/Libraries/Ultra"), false);
  assert.equal(g.titles.has("Plexus/Libraries/Ultra/__shard_2"), false);
  assert.equal(g.titles.has("Plexus/Libraries/Ultra/__shard_3"), false);
});

test("libraryPageFingerprint detects child and grandchild changes in O(N) without JSON.stringify on large pages", () => {
  const kids = Array.from({ length: 2000 }, (_, i) => ({
    ":block/uid": `u${i}`,
    ":edit/time": 1000 + i,
    ":block/children": [{ ":block/uid": `d${i}`, ":edit/time": 2000 + i }],
  }));
  const a = { ":block/uid": "p1", ":edit/time": 5000, ":block/children": kids };
  const b = { ":block/uid": "p1", ":edit/time": 5000, ":block/children": [...kids] };
  assert.equal(libraryPageFingerprint(a), libraryPageFingerprint(b));
  const c = { ":block/uid": "p1", ":edit/time": 5001, ":block/children": [...kids, { ":block/uid": "u2000", ":edit/time": 5001 }] };
  assert.notEqual(libraryPageFingerprint(a), libraryPageFingerprint(c));
  // Grandchild edit (e.g. Category:: / data block edit) also flips fingerprint!
  const kidsEdited = [...kids];
  kidsEdited[500] = { ":block/uid": "u500", ":edit/time": 1500, ":block/children": [{ ":block/uid": "d500", ":edit/time": 999999 }] };
  const d = { ":block/uid": "p1", ":edit/time": 5000, ":block/children": kidsEdited };
  assert.notEqual(libraryPageFingerprint(a), libraryPageFingerprint(d));
});

test("100,000 shapes scale: inverted prefix search < 50ms, virtual scroll <= 150 tiles & zero search on scroll", () => {
  const N = 100_000;
  const cats = ["connector", "thinking", "people", "technology", "charts", "symbols"];
  const adjectives = ["blue", "red", "clean", "rough", "double", "curved", "dashed", "bold", "thin", "solid"];
  const nouns = ["arrow", "box", "person", "server", "bulb", "shield", "chart", "cloud", "gear", "note"];
  const items = new Array(N);
  for (let i = 0; i < N; i += 1) {
    const adj = adjectives[i % adjectives.length];
    const noun = nouns[(i * 7) % nouns.length];
    const name = i === 42424 ? "Quantum Lightbulb Special" : `${adj} ${noun} ${i}`;
    items[i] = {
      key: `library:pg-${i}`,
      id: `pg-${i}`,
      kind: "library",
      name,
      category: cats[i % cats.length],
      keywords: i === 42424 ? ["aha", "eureka"] : [adj, noun],
      library: `Lib ${i % 10}`,
    };
  }

  // Prime index once (realistic: index is cached per array identity).
  const idx = createShapeSearchIndex(items);
  assert.equal(idx.size, N);

  const t0 = performance.now();
  const exact = idx.search("quantum lightbulb");
  const t1 = performance.now();
  assert.equal(exact[0]?.id, "pg-42424");
  assert.ok(t1 - t0 < 50, `multi-word 100k search took ${(t1 - t0).toFixed(1)}ms`);

  // Mid-word substring ("bulb" -> "Lightbulb") works even when 10,000 shapes start with "bulb"!
  const t2 = performance.now();
  const sub = idx.search("bulb special");
  const t3 = performance.now();
  assert.ok(sub.some((it) => it.id === "pg-42424"), "exact trigram index finds mid-word matches at 100k");
  assert.ok(t3 - t2 < 50, `mid-word substring at 100k took ${(t3 - t2).toFixed(1)}ms`);

  // Zero-match query at 100k returns instantly (no linear scan).
  const t4 = performance.now();
  const miss = idx.search("zzzznonexistent");
  const t5 = performance.now();
  assert.equal(miss.length, 0);
  assert.ok(t5 - t4 < 10, `zero-match 100k search took ${(t5 - t4).toFixed(1)}ms`);

  const catHits = idx.search("#arrows");
  assert.ok(catHits.length > 15_000);

  // Virtual grid window stays <= 150 tiles at 100k AND compresses safely at 500k list rows.
  const win100k = computeGridWindow({ total: 100_000, scrollTop: 500_000, viewportHeight: 700, containerWidth: 340 });
  assert.ok(win100k.rendered <= MAX_WINDOW_TILES);
  const win500k = computeGridWindow({ total: 500_000, scrollTop: 5_000_000, viewportHeight: 700, containerWidth: 340, listMode: true });
  assert.ok(win500k.totalHeight <= MAX_SCROLL_HEIGHT);
  assert.ok(win500k.rendered <= MAX_WINDOW_TILES);
  assert.ok(win500k.startIndex > 200_000, "compressed scroll maps smoothly to the middle of 500k items");

  // Scrolling a virtual createResourceTab does NOT re-run spec.search!
  const doc = new FakeDoc();
  const pane = doc.createElement("div");
  pane.clientHeight = 600;
  pane.clientWidth = 340;
  doc.body.append(pane);
  let searchCalls = 0;
  const tab = createResourceTab({
    id: "lib", title: "Library", virtual: true,
    load: () => items.slice(0, 1000),
    search: (list, q) => { searchCalls += 1; return searchShapes(list, q); },
    thumb: () => null,
    onActivate: () => {},
  }, {
    doc,
    store: createStoreBinding(),
    queue: createLoadQueue(),
    thumbCache: createLru(50),
  });
  tab.render(pane);
  const beforeScroll = searchCalls;
  pane.scrollTop = 2000;
  fire(pane, "scroll", {});
  assert.equal(searchCalls, beforeScroll, "scroll does not re-run search/filter");
  tab.dispose();
});

test("Synced collections: encode/decode, union merge, and Plexus/Collections graph sync", async () => {
  const sample = {
    v: 1,
    favourites: ["icon:star", "library:pg-1"],
    collections: [{ name: "Hats", keys: ["icon:hat", "library:pg-2", "drawing:d1"] }],
  };
  const encoded = encodeCollectionsBlock(sample);
  assert.deepEqual(decodeCollectionsBlock(encoded), sample);

  const merged = mergeResourceStores(
    { v: 1, favourites: ["icon:a"], collections: [{ name: "Hats", keys: ["icon:a"] }] },
    { v: 1, favourites: ["icon:b"], collections: [{ name: "hats", keys: ["library:pg-9"] }, { name: "Flow", keys: ["drawing:d2"] }] },
  );
  assert.deepEqual(merged.favourites, ["icon:a", "icon:b"]);
  assert.equal(merged.collections.length, 2);
  assert.deepEqual(merged.collections[0].keys, ["icon:a", "library:pg-9"]);

  const g = fakeGraph();
  const store = createStoreBinding();
  const sync = createCollectionsSync({ host: g.host, api: g.api }, store, { debounceMs: 5 });
  try {
    assert.equal(g.titles.has(COLLECTIONS_PAGE), false, "zero writes on init");
    store.write(sample);
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(g.titles.has(COLLECTIONS_PAGE), "writes Plexus/Collections on explicit user mutation");

    // Second device pulls & merges cleanly without writing.
    const store2 = createStoreBinding();
    let clock = 10_000;
    const sync2 = createCollectionsSync({ host: g.host, api: g.api }, store2, { debounceMs: 5, now: () => (clock += 10) });
    assert.equal(sync2.pullNow(), true);
    assert.deepEqual(store2.read(), sample);

    // Tombstones: Device A unstars "icon:star" and deletes collection "Hats" -> Device B pulls -> deletions STICK!
    store.write({ v: 1, favourites: ["library:pg-1"], collections: [] });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sync2.pullNow(), true);
    assert.deepEqual(store2.read(), { v: 1, favourites: ["library:pg-1"], collections: [] }, "offline deletions stick and do not resurrect");
    sync2.dispose();
  } finally {
    sync.dispose();
  }
});

test("Browse Drawings: Has frames filter and inline split bottom frame drawer", async () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);

  const g = fakeGraph({ outer });
  g.state.editor.el = canvasEl;
  g.state.app.state = { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0 };
  g.state.app.getSceneElementsIncludingDeleted = () => [];
  g.drawings.set("dFramed", [
    { ...baseElement("fr1", "frame", 0, 0, 400, 300), name: "Intro slide" },
    { ...baseElement("fr2", "frame", 500, 0, 400, 300), name: "Architecture" },
  ]);
  g.drawings.set("dPlain", [rect("r1")]);

  const drawingRows = [
    ["dFramed", 200, "Slides"],
    ["dPlain", 100, "Scratch"],
  ];
  let k = 0;
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [], live: () => [], selected: () => [],
    select: () => true, setAppState: () => true, insert: () => true, apply: () => true,
    toast: () => {},
    scripted: () => false, form: async () => null, pick: async () => null,
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async () => {} }),
    host: { ...g.host, blockInfo: () => null, regionsOf: () => [], drawing: (uid) => ({ elements: g.drawings.get(uid) ?? [] }) },
    api: {
      ...g.api,
      data: {
        ...g.api.data,
        addPullWatch: () => {},
        removePullWatch: () => {},
        q: (query, ...args) => {
          if (query === LIBRARIES_QUERY || query === SHAPES_QUERY) return g.api.data.q(query, ...args);
          if (String(query).includes("{{[[excalidraw]]}}")) return drawingRows;
          return [];
        },
      },
    },
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };

  const cleanup = browser.setup(env);
  try {
    browser.commands(env).find((c) => c.id === "drawings").run({});
    await settle();
    const panel = doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
    const pane = panel.findAll("plexus-sp-pane").find((p) => !p.hidden);
    const tileNames = () => pane.findAll("plexus-rb-tile").map((t) => t.findAll("plexus-rb-name")[0].textContent);
    assert.equal(tileNames().length, 2);

    // Toggle "Has frames" -> filters to only dFramed.
    const hasFrames = pane.findAll("plexus-rb-has-frames")[0];
    assert.ok(hasFrames);
    fire(hasFrames, "click", {});
    await settle();
    assert.equal(tileNames().length, 1);

    // Click the split-drawer frame preview button -> bottom drawer opens while grid stays visible!
    const splitBtn = pane.findAll("plexus-rb-split-btn")[0];
    assert.ok(splitBtn);
    fire(splitBtn, "click", {});
    await settle();
    const drawerEl = pane.findAll("plexus-rb-drawer")[0];
    assert.equal(drawerEl.hidden, false);
    const frameNames = drawerEl.findAll("plexus-rb-drawer-name").map((n) => n.textContent);
    assert.deepEqual(frameNames.sort(), ["Architecture", "Intro slide"]);
    assert.equal(tileNames().length, 1, "top drawings grid stays visible alongside bottom frame drawer");

    // Close drawer cleanly.
    fire(drawerEl.findAll("plexus-rb-drawer-close")[0], "click", {});
    assert.equal(drawerEl.hidden, true);
  } finally {
    cleanup();
    closeSidePanel();
  }
});

test("Browse Library: live shape count pill and compact select switcher when > 6 graph libraries", async () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const g = fakeGraph({ outer });
  const libs = libraryPages({ host: g.host, api: g.api });
  for (let i = 1; i <= 7; i++) {
    await libs.installShapes(`Pack ${i}`, [
      { id: `p${i}-a`, status: "unpublished", name: `Pack ${i} Alpha`, elements: [rect(`r${i}a`)] },
      { id: `p${i}-b`, status: "unpublished", name: `Pack ${i} Beta`, elements: [rect(`r${i}b`)] },
    ]);
  }
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [], live: () => [], selected: () => [],
    select: () => true, setAppState: () => true, insert: () => true, apply: () => true,
    toast: () => {},
    scripted: () => false, form: async () => null, pick: async () => null,
    newId: () => "n1",
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async () => {} }),
    host: { ...g.host, blockInfo: () => null, regionsOf: () => [] },
    api: g.api,
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };

  const cleanup = browser.setup(env);
  try {
    browser.commands(env).find((c) => c.id === "browse").run({});
    await settle();
    const panel = doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
    const libTabBtn = panel.findAll("plexus-sp-tab").find((b) => b.textContent === "Library");
    assert.ok(libTabBtn, "Library tab button exists");
    fire(libTabBtn, "click", {});
    await settle();
    const pane = panel.findAll("plexus-sp-pane").find((p) => !p.hidden);

    // Compact <select> appears when > 6 graph libraries exist.
    const sel = pane.findAll("plexus-rb-lib-select")[0];
    assert.ok(sel, "compact library switcher select rendered for 7 graph libraries");
    const countEl = pane.findAll("plexus-rb-lib-count")[0];
    assert.ok(countEl, "live shape count pill rendered");
    assert.equal(countEl.textContent, "2 shapes");

    // Switch to another graph library via <select>.
    sel.value = "Pack 3";
    fire(sel, "change", {});
    await settle();
    assert.equal(countEl.textContent, "2 shapes");

    // Click the "All" chip -> live count updates to all graph shapes + thinking frameworks + built-in shapes.
    const allChip = pane.findAll("plexus-rb-lib-all")[0];
    assert.ok(allChip, "All chip rendered alongside compact select");
    fire(allChip, "click", {});
    await settle();
    const builtinCount = browser.builtinLibraries().reduce((n, b) => n + (b.getItems?.() ?? b.items ?? []).length, 0);
    assert.equal(countEl.textContent, `${14 + FRAMEWORKS.length + builtinCount} shapes`);
  } finally {
    cleanup();
    closeSidePanel();
  }
});
