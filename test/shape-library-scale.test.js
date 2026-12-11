import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { libraryPages } from "../src/host/library-pages.js";
import {
  THUMB_DB_NAME, THUMB_MAX_AGE_MS, THUMB_STORE_NAME, builtinThumbKey, createShapeThumbCache, pageThumbKey,
} from "../src/host/thumb-cache.js";
import {
  LIBRARIES_QUERY, SHAPES_QUERY, builtinLibraries, mapShapeRows, registerBuiltinLibrary,
} from "../src/model/library-store.js";
import { encodeShapePayload, formatShapeCodeBlock } from "../src/model/shape-payload.js";
import { adaptStarterModule } from "../src/model/starter-adapter.js";
import * as browser from "../src/packs/browser.js";
import * as library from "../src/packs/library.js";
import { closeSidePanel } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await tick(); } throw new Error("timed out"); };

// ---- 1. Index mapping: new format, old format, mixed pages
test("mapShapeRows maps new format, legacy drawing format, and mixed pages without payload strings", () => {
  const rows = [
    // New format shape with Category:: and Keywords::
    ["b1", "Lightbulb", 0, "c1_cat", 10, "category", "Category:: [[Shapes/Ideas and thinking]]"],
    ["b1", "Lightbulb", 0, "c1_kw", 11, "keywords", "Keywords:: idea, insight, aha"],
    ["b1", "Lightbulb", 0, "c1_data", 100, "shape", ""],
    // Legacy drawing format (7-column)
    ["b2", "Old valve", 1, "c2_draw", 200, "drawing", ""],
    // Legacy drawing format (5-column mocked row)
    ["b3", "Legacy 5-col", 2, "c3_draw", 300],
    // Mixed shape (both drawing and new shape child -> new shape wins)
    ["b4", "Upgrading", 3, "c4_draw", 400, "drawing", ""],
    ["b4", "Upgrading", 3, "c4_data", 450, "shape", ""],
    // Metadata-only block with no data child -> ignored
    ["b5", "Orphan meta", 4, "c5_cat", 500, "category", "Category:: [[Shapes/Arrows]]"],
  ];

  const mapped = mapShapeRows(rows);
  assert.equal(mapped.length, 4);
  assert.deepEqual(mapped[0], {
    uid: "b1", blockUid: "b1", name: "Lightbulb", order: 0,
    category: "thinking", keywords: ["idea", "insight", "aha"],
    dataUid: "c1_data", drawingUid: null, editTime: 100, format: "shape",
  });
  assert.deepEqual(mapped[1], {
    uid: "b2", blockUid: "b2", name: "Old valve", order: 1,
    category: null, keywords: [],
    dataUid: "c2_draw", drawingUid: "c2_draw", editTime: 200, format: "drawing",
  });
  assert.equal(mapped[2].format, "drawing");
  assert.equal(mapped[2].dataUid, "c3_draw");
  assert.equal(mapped[3].format, "shape");
  assert.equal(mapped[3].dataUid, "c4_data");
});

// ---- 2. Lazy built-in registration and starter adapter
test("registerBuiltinLibrary builds nothing at registration; index() runs on list, items() runs only on element access", () => {
  let indexCalls = 0;
  let itemCalls = 0;
  const unreg = registerBuiltinLibrary({
    id: "lazy-test",
    name: "Lazy Pack",
    version: "0.43.0",
    index: () => {
      indexCalls += 1;
      return [{ id: "s1", name: "Star", category: "symbols", keywords: ["favorite"] }];
    },
    items: () => {
      itemCalls += 1;
      return [{ id: "s1", name: "Star", category: "symbols", keywords: ["favorite"], elements: [el("e1", "rectangle", 0, 0, 40, 40)] }];
    },
  });
  try {
    assert.equal(indexCalls, 0, "index() not called at registration");
    assert.equal(itemCalls, 0, "items() not called at registration");

    const lib = builtinLibraries().find((b) => b.id === "lazy-test");
    const idx = lib.getIndex();
    assert.equal(indexCalls, 1);
    assert.equal(itemCalls, 0, "items() still not called when reading index");
    assert.equal(idx[0].category, "symbols");
    assert.deepEqual(idx[0].keywords, ["favorite"]);

    const els = lib.elementsOf("s1");
    assert.equal(itemCalls, 1, "items() called lazily when elements are needed");
    assert.equal(els.length, 1);
  } finally {
    unreg();
  }
});

test("adaptStarterModule uses starterLibraryIndex when present and falls back to starterLibraryItems otherwise", () => {
  let itemsCalled = 0;
  const withIndex = adaptStarterModule({
    STARTER_LIBRARY_ID: "st",
    STARTER_LIBRARY_NAME: "Visual notes (starter)",
    starterLibraryIndex: () => [{ id: "a", name: "Bulb", category: "thinking", keywords: ["idea"] }],
    starterLibraryItems: () => { itemsCalled += 1; return []; },
  });
  const idx1 = withIndex.index();
  assert.equal(itemsCalled, 0, "did not build elements when starterLibraryIndex exists");
  assert.deepEqual(idx1, [{ id: "a", name: "Bulb", category: "thinking", keywords: ["idea"] }]);

  const fallback = adaptStarterModule({
    STARTER_LIBRARY_ID: "st2",
    STARTER_LIBRARY_NAME: "Visual notes (starter)",
    starterLibraryItems: () => [{ id: "b", name: "Box", elements: [el("e1", "rectangle", 0, 0, 20, 20)] }],
  });
  const idx2 = fallback.index();
  assert.deepEqual(idx2, [{ id: "b", name: "Box", category: null, keywords: [] }]);
});

// ---- 3. IndexedDB thumbnail cache: keys, persistence, 60-day eviction, fallback
function fakeIndexedDb(initial = []) {
  const rows = new Map(initial.map((r) => [r.key, { ...r }]));
  let openedName = null;
  let storeName = null;
  const makeReq = (fn) => {
    const req = {};
    queueMicrotask(() => {
      try { req.result = fn(); req.onsuccess?.(); }
      catch (err) { req.error = err; req.onerror?.(); }
    });
    return req;
  };
  const db = {
    objectStoreNames: { contains: (n) => n === storeName },
    createObjectStore(name) {
      storeName = name;
      return { createIndex() {} };
    },
    transaction(_store) {
      const tx = {};
      const finish = () => queueMicrotask(() => tx.oncomplete?.());
      const cursorOn = (entries) => {
        let i = 0;
        const req = {};
        const step = () => {
          queueMicrotask(() => {
            if (i >= entries.length) { req.result = null; req.onsuccess?.(); finish(); return; }
            const entry = entries[i++];
            req.result = {
              value: entry,
              delete: () => rows.delete(entry.key),
              continue: step,
            };
            req.onsuccess?.();
          });
        };
        step();
        return req;
      };
      tx.objectStore = () => ({
        get: (key) => makeReq(() => { finish(); return rows.get(key); }),
        put: (val) => { rows.set(val.key, { ...val }); finish(); return {}; },
        index: () => ({ openCursor: () => cursorOn([...rows.values()]) }),
        openCursor: () => cursorOn([...rows.values()]),
      });
      return tx;
    },
    close() {},
  };
  const idb = {
    open(name) {
      openedName = name;
      const req = {};
      queueMicrotask(() => {
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  return { idb, rows, meta: () => ({ openedName, storeName }) };
}

test("thumb-cache persists SVG in plexus-thumbs/svg, evicts entries older than 60 days, and falls back to memory", async () => {
  assert.equal(pageThumbKey("u1", 99), "u1@99");
  assert.equal(builtinThumbKey("starter", "bulb", "0.43"), "builtin:starter:bulb:0.43");

  const now = 1_700_000_000_000;
  const staleTs = now - THUMB_MAX_AGE_MS - 1000;
  const freshTs = now - 1000;
  const mock = fakeIndexedDb([
    { key: "old@1", svg: "<svg>old</svg>", ts: staleTs },
    { key: "fresh@2", svg: "<svg>fresh</svg>", ts: freshTs },
  ]);

  const cache = createShapeThumbCache({ idb: mock.idb, now: () => now });
  assert.equal(await cache.get("fresh@2"), "<svg>fresh</svg>");
  assert.equal(cache.peek("fresh@2"), "<svg>fresh</svg>", "populated memory LRU on IDB hit");
  await settle();
  assert.equal(mock.meta().openedName, THUMB_DB_NAME);
  assert.equal(mock.meta().storeName, THUMB_STORE_NAME);
  assert.equal(mock.rows.has("old@1"), false, "entry older than 60 days evicted on open");
  assert.equal(mock.rows.has("fresh@2"), true);

  await cache.set("new@3", "<svg>new</svg>");
  assert.equal(mock.rows.get("new@3")?.svg, "<svg>new</svg>");
  cache.dispose();

  // Memory-only fallback when IndexedDB is missing or throws.
  const warn = console.warn;
  console.warn = () => {};
  try {
    const broken = createShapeThumbCache({ idb: { open() { throw new Error("blocked"); } } });
    await broken.set("k1", "<svg>mem</svg>");
    assert.equal(await broken.get("k1"), "<svg>mem</svg>");
    broken.dispose();
  } finally {
    console.warn = warn;
  }
});

test("chunked writes yield every 25 shapes and report progress; async index keeps last good while reloading", async () => {
  const g = fakeGraph();
  let yields = 0;
  let k = 0;
  const pages = libraryPages(
    { host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` },
    { fresh: true, sleep: async () => { yields += 1; } },
  );
  await pages.create("Big");
  const progress = [];
  const batch = Array.from({ length: 60 }, (_, i) => ({ name: `Shape ${i + 1}`, elements: [el(`e${i}`, "rectangle", 0, 0, 20, 20)] }));
  const res = await pages.addShapes("Big", batch, { onProgress: (p) => progress.push(p.message) });
  assert.equal(res.added, 60);
  assert.equal(yields, 2, "yielded after 25 and 50 shapes");
  assert.deepEqual(progress, ["Adding 25 of 60…", "Adding 50 of 60…"]);

  // Prime cache, then trigger an async reload via data.async.q and verify shapes() returns last good while loading.
  const first = pages.shapes("Big");
  assert.equal(first.length, 60);
  let resolveAsync;
  g.api.data.async = {
    q: () => new Promise((r) => { resolveAsync = r; }),
  };
  pages.invalidate("Big");
  const reloading = pages.loadShapes("Big", { force: true });
  assert.equal(pages.shapes("Big").length, 60, "last good index served while async reload is running");
  resolveAsync([]);
  const after = await reloading;
  assert.equal(after.length, 0);
});

// ---- 4. Upgrade command: happy path + read-back mismatch keeps old drawing child
test("upgradeLibrary converts drawing shapes in place preserving shape block uids, and keeps old child on read-back mismatch", async () => {
  const g = fakeGraph();
  const pageUid = g.seedPage("Plexus/Libraries/Legacy", [
    { name: "Valve", elements: [el("e1", "rectangle", 0, 0, 40, 20), el("e2", "ellipse", 10, 10, 20, 20)] },
    { name: "Pump", elements: [el("e3", "diamond", 0, 0, 30, 30)] },
  ]);
  const originalBlocks = g.host.pullBlock(pageUid).children.map((c) => c.uid);
  const originalDrawings = originalBlocks.map((u) => g.host.pullBlock(u).children[0].uid);

  let k = 0;
  const pages = libraryPages({ host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` }, { fresh: true, sleep: () => Promise.resolve() });

  // Case A: read-back returns a payload with a mismatched element count for the first shape -> keep old drawing child!
  const origPull = g.api.data.pull;
  const badPayload = formatShapeCodeBlock(await encodeShapePayload([el("only1", "rectangle", 0, 0, 10, 10)]));
  let mismatchInjected = false;
  g.api.data.pull = (pattern, lookup) => {
    const res = origPull(pattern, lookup);
    if (!mismatchInjected && res && String(res[":block/string"]).startsWith("```plexus-shape")) {
      mismatchInjected = true;
      return { ...res, ":block/string": badPayload };
    }
    return res;
  };
  const warn = console.warn;
  console.warn = () => {};
  let res;
  try {
    res = await pages.upgradeLibrary("Legacy");
  } finally {
    console.warn = warn;
    g.api.data.pull = origPull;
  }

  assert.equal(res.failed, 1, "first shape failed read-back check");
  assert.equal(res.upgraded, 1, "second shape upgraded cleanly");

  // Shape block uids are preserved!
  const afterBlocks = g.host.pullBlock(pageUid).children.map((c) => c.uid);
  assert.deepEqual(afterBlocks, originalBlocks, "shape block uids kept intact");

  // First shape kept its old drawing child untouched and cleaned up the bad new child.
  const firstKids = g.host.pullBlock(originalBlocks[0]).children;
  assert.equal(firstKids.length, 1);
  assert.equal(firstKids[0].uid, originalDrawings[0]);
  assert.equal(firstKids[0].string, "{{[[excalidraw]]}}");

  // Second shape now has the compact ```plexus-shape child and its old drawing child is gone.
  const secondKids = g.host.pullBlock(originalBlocks[1]).children;
  assert.equal(secondKids.length, 1);
  assert.ok(secondKids[0].string.startsWith("```plexus-shape\nplexus-shape/1 "));
  assert.equal(g.blocks.has(originalDrawings[1]), false, "old drawing child deleted after verified read-back");
  assert.equal(g.host.pullBlock(originalBlocks[1]).open, false, "upgraded shape block collapsed");

  // Running upgrade again upgrades the remaining shape cleanly.
  const secondRun = await pages.upgradeLibrary("Legacy");
  assert.equal(secondRun.upgraded, 1);
  assert.equal(secondRun.failed, 0);
  const thirdRun = await pages.upgradeLibrary("Legacy");
  assert.equal(thirdRun.alreadyUpgraded, true);
});

test("Upgrade library storage command runs through pack command and toasts the result", async () => {
  const g = fakeGraph();
  g.seedPage("Plexus/Libraries/OldLib", [{ name: "Box", elements: [el("b1", "rectangle", 0, 0, 50, 50)] }]);
  const toasts = [];
  let k = 0;
  const env = {
    doc: {}, win: null, host: g.host, api: g.api, editor: g.editor,
    toast: (m) => toasts.push(m),
    scripted: () => false,
    newId: () => `n${++k}`,
    pick: async (spec) => spec.items.find((i) => i.id === "OldLib") ?? null,
  };
  const cmd = library.commands(env).find((c) => c.id === "upgradeLibrary");
  assert.ok(cmd);
  await cmd.run({});
  assert.match(toasts.at(-1), /Upgraded 1 shape in OldLib/);
});

// ---- 5. Panel UI: category chips with counts, #category placeholder, cross-source search when no source chip selected
test("Library tab: category chips show counts, click filters and second click clears; All searches across sources", async () => {
  const unreg = registerBuiltinLibrary({
    id: "visual-notes-test",
    name: "Visual notes (starter)",
    index: () => [
      { id: "vn1", name: "Lightbulb", category: "thinking", keywords: ["idea", "aha"] },
      { id: "vn2", name: "Curved arrow", category: "connector", keywords: ["flow"] },
    ],
    items: () => [
      { id: "vn1", name: "Lightbulb", category: "thinking", keywords: ["idea", "aha"], elements: [el("e1", "ellipse", 0, 0, 40, 40)] },
      { id: "vn2", name: "Curved arrow", category: "connector", keywords: ["flow"], elements: [el("e2", "arrow", 0, 0, 60, 0, { points: [[0, 0], [60, 0]] })] },
    ],
  });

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
  const payload = formatShapeCodeBlock(await encodeShapePayload([el("g1", "rectangle", 0, 0, 50, 30)]));
  g.seedPage("Plexus/Libraries/Custom", [{
    name: "Graph arrow",
    categoryLine: "Category:: [[Shapes/Arrows]]",
    keywordsLine: "Keywords:: pointer",
    payloadBlock: payload,
  }]);

  const toasts = [];
  let k = 0;
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [], live: () => [], selected: () => [],
    select: () => true, setAppState: () => true, insert: () => true, apply: () => true,
    toast: (m) => toasts.push(m),
    scripted: () => false, form: async () => null, pick: async () => null,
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
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };

  const cleanup = browser.setup(env);
  try {
    browser.commands(env).find((c) => c.id === "browse").run({});
    await settle();
    const panel = doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
    fire(panel.findAll("plexus-sp-tab").find((b) => b.textContent === "Library"), "click", {});
    await settle();

    const pane = panel.findAll("plexus-sp-pane").find((p) => !p.hidden);
    const search = pane.findAll("plexus-rb-search")[0];
    assert.match(search.placeholder, /#category/, "placeholder mentions #category");

    // Click "All" so no individual source chip is selected -> results come from all sources!
    const allBtn = pane.findAll("plexus-rb-lib-all")[0];
    fire(allBtn, "click", {});
    await settle();
    assert.equal(pane.findAll("plexus-rb-lib-chip").every((c) => c.attrs["aria-pressed"] === "false"), true);

    const catChips = pane.findAll("plexus-rb-cat-chip");
    assert.deepEqual(catChips.map((c) => c.textContent), ["Arrows (2)", "Ideas and thinking (1)"]);

    // Click "Arrows (2)" category chip -> filters across BOTH Custom graph library and Visual notes built-in!
    fire(catChips[0], "click", {});
    const tileNames = () => pane.findAll("plexus-rb-tile").map((t) => t.findAll("plexus-rb-name")[0].textContent);
    assert.deepEqual(tileNames(), ["Graph arrow", "Curved arrow"]);

    // Second click clears the category filter.
    fire(catChips[0], "click", {});
    assert.ok(tileNames().includes("Lightbulb"));
    assert.ok(tileNames().includes("Graph arrow"));

    // Typing #arrows in search filters across all sources.
    search.value = "#arrows";
    fire(search, "input", {});
    assert.deepEqual(tileNames(), ["Graph arrow", "Curved arrow"]);
    search.value = "";
    fire(search, "input", {});

    // Clicking "Add to my graph" on Visual notes (starter) installs to Plexus/Libraries/Visual notes.
    const installBtn = pane.findAll("plexus-rb-lib-copyall")[0];
    assert.equal(installBtn.textContent, "Add to my graph");
    fire(installBtn, "click", {});
    await until(() => /^Added 2 shapes to Visual notes/.test(toasts.at(-1) ?? ""));
    await settle();
    assert.ok(g.titles.has("Plexus/Libraries/Visual notes"));
  } finally {
    cleanup();
    closeSidePanel();
    unreg();
  }
});
