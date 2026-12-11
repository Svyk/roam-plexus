import assert from "node:assert/strict";
import test from "node:test";

import { createAgentTools } from "../src/agent-tools.js";
import { libraryPages } from "../src/host/library-pages.js";
import { guideFor } from "../src/model/agent-guide.js";
import { baseElement } from "../src/model/embeds.js";
import {
  IMPORT_PREVIEW_LIMIT, buildImportKeywords, decodeLibraryUrl, formatSourceLine, guessCategoryForLibrary,
  libraryNameFromSource, parseImportedLibrary, parseSourceLine, prepareImportedShapes,
} from "../src/model/library-import.js";
import { LIBRARIES_QUERY, SHAPES_QUERY, isAttributeBlock, mapShapeRows, registerBuiltinLibrary } from "../src/model/library-store.js";
import {
  SHAPE_USAGE_PULL_PATTERN, mapShapeUsagePull, shapeUsageLabel, stampShapeElements, stampedShapeUids, stripShapeStamp,
} from "../src/model/library-usage.js";
import { carrierRefs, drawingCarrierRefs, withRefCarrier } from "../src/model/ref-carrier.js";
import { commonBounds } from "../src/model/scene.js";
import {
  SHAPE_REQUESTS_PAGE, mapShapeRequests, normalizeShapeElements, planRequestCompletion, planShapeRequest,
  prepareLibraryAdd, validateShapeElements,
} from "../src/model/shape-requests.js";
import { C, HAND_FONT } from "../src/model/starter/kit.js";
import * as browser from "../src/packs/browser.js";
import * as library from "../src/packs/library.js";
import { closeLibraryImportDialog, fetchLibraryFromUrl, openLibraryImportDialog } from "../src/view/library-import.js";
import { closeShapeUsagePopover } from "../src/view/shape-usage.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

// ============================================================================
// 1. Import shared libraries
// ============================================================================

test("parseImportedLibrary parses v1 (library) and v2 (libraryItems) formats and skips empty items", () => {
  const v1 = JSON.stringify({
    type: "excalidrawlib",
    version: 1,
    library: [
      [el("a", "rectangle", 0, 0, 80, 40)],
      [],
      [{ type: "rectangle", x: 0, y: 0, width: 50, height: 50, isDeleted: true }],
      [el("b", "ellipse", 10, 20, 60, 60)],
    ],
  });
  const p1 = parseImportedLibrary(v1);
  assert.equal(p1.error, null);
  assert.equal(p1.items.length, 2);
  assert.equal(p1.items[0].elements[0].type, "rectangle");
  assert.equal(p1.items[1].elements[0].type, "ellipse");

  const v2 = JSON.stringify({
    type: "excalidrawlib",
    version: 2,
    libraryItems: [
      { id: "i1", status: "published", name: "Server", created: 123, elements: [el("s1", "rectangle", 0, 0, 100, 60)] },
      { id: "i2", status: "published", name: "Empty", created: 124, elements: [] },
      { id: "i3", status: "unpublished", name: "OnlyImage", created: 125, elements: [el("im", "image", 0, 0, 50, 50)] },
      { id: "i4", status: "published", name: "", created: 126, elements: [el("s2", "diamond", 0, 0, 80, 80)] },
    ],
  });
  const p2 = parseImportedLibrary(v2);
  assert.equal(p2.error, null);
  assert.equal(p2.items.length, 2);
  assert.equal(p2.items[0].name, "Server");
  assert.equal(p2.items[1].name, "");
});

test("decodeLibraryUrl decodes direct URLs and libraries.excalidraw.com Add to Excalidraw links", () => {
  const direct = decodeLibraryUrl("https://libraries.excalidraw.com/libraries/ocapraro/bubbles.excalidrawlib");
  assert.equal(direct.error, null);
  assert.equal(direct.fromAddLink, false);
  assert.equal(direct.url, "https://libraries.excalidraw.com/libraries/ocapraro/bubbles.excalidrawlib");
  assert.equal(direct.suggestedName, "Bubbles");

  const addLink = "https://excalidraw.com/#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fuser%2Faws-architecture-icons.excalidrawlib&token=abc123";
  const decoded = decodeLibraryUrl(addLink);
  assert.equal(decoded.error, null);
  assert.equal(decoded.fromAddLink, true);
  assert.equal(decoded.url, "https://libraries.excalidraw.com/libraries/user/aws-architecture-icons.excalidrawlib");
  assert.equal(decoded.suggestedName, "Aws architecture icons");

  assert.ok(decodeLibraryUrl("").error);
  assert.ok(decodeLibraryUrl("javascript:alert(1)").error);
  assert.ok(decodeLibraryUrl("https://excalidraw.com/#addLibrary=file%3A%2F%2F%2Fetc%2Fpasswd&token=1").error);
});

test("fetchLibraryFromUrl calls fetch with credentials: 'omit' and reports network/CORS errors cleanly", async () => {
  const seen = [];
  const sample = JSON.stringify({
    type: "excalidrawlib",
    version: 2,
    libraryItems: [{ id: "1", name: "Node", elements: [el("r", "rectangle", 0, 0, 80, 40)] }],
  });
  const ok = await fetchLibraryFromUrl(
    "https://excalidraw.com/#addLibrary=https%3A%2F%2Fexample.com%2Farrows-pack.excalidrawlib&token=t",
    {
      fetchFn: async (url, opts) => {
        seen.push({ url, opts });
        return { ok: true, status: 200, text: async () => sample };
      },
    },
  );
  assert.equal(ok.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://example.com/arrows-pack.excalidrawlib");
  assert.equal(seen[0].opts.credentials, "omit");
  assert.equal(ok.source, "https://example.com/arrows-pack.excalidrawlib");
  assert.equal(ok.suggestedName, "Arrows pack");
  assert.equal(ok.items.length, 1);

  const cors = await fetchLibraryFromUrl("https://example.com/blocked.excalidrawlib", {
    fetchFn: async () => { throw new TypeError("Failed to fetch"); },
  });
  assert.equal(cors.ok, false);
  assert.equal(cors.networkError, true);
  assert.match(cors.error, /CORS|network/i);
});

test("guessCategoryForLibrary matches taxonomy hints and extra hints accurately", () => {
  assert.equal(guessCategoryForLibrary("Curved Arrows Pack"), "connector");
  assert.equal(guessCategoryForLibrary("AWS Cloud Architecture"), "tech");
  assert.equal(guessCategoryForLibrary("Stick Figures and People"), "people");
  assert.equal(guessCategoryForLibrary("Bar Charts & Gauges"), "chart");
  assert.equal(guessCategoryForLibrary("Chemistry Lab Molecules"), "science");
  assert.equal(guessCategoryForLibrary("Speech Bubbles & Sticky Notes"), "container");
  assert.equal(guessCategoryForLibrary("Venn and Pyramid Diagrams"), "diagram");
  assert.equal(guessCategoryForLibrary("xyzzy-unmatched-name"), null);
});

test("libraryNameFromSource, prepareImportedShapes and buildImportKeywords build clean names and 3..8 keywords", () => {
  assert.equal(libraryNameFromSource("my_cool-arrows.excalidrawlib"), "My cool arrows");
  assert.equal(libraryNameFromSource("AWS_Icons.excalidrawlib"), "AWS Icons");

  const items = [
    { id: "1", name: "Database Cylinder", elements: [el("a", "rectangle", 0, 0, 80, 50)] },
    { id: "2", name: "", elements: [el("b", "ellipse", 0, 0, 60, 60)] },
    { id: "3", name: "   ", elements: [el("c", "diamond", 0, 0, 60, 60)] },
  ];
  const prepared = prepareImportedShapes(items, { libraryName: "Cloud Tech", category: "tech" });
  assert.deepEqual(prepared.map((s) => s.name), ["Database Cylinder", "Cloud Tech 2", "Cloud Tech 3"]);
  for (const s of prepared) {
    assert.equal(s.category, "tech");
    assert.ok(s.keywords.length >= 3 && s.keywords.length <= 8, `keywords=${s.keywords.join(",")}`);
    assert.equal(new Set(s.keywords).size, s.keywords.length);
    for (const kw of s.keywords) assert.equal(kw, kw.toLowerCase());
  }

  const many = buildImportKeywords("Big System Architecture Cloud Network", "Microservice Gateway Load Balancer Cache Queue Worker", { category: "tech" });
  assert.equal(many.length, 8);
  const short = buildImportKeywords("UI", "Box", { category: null });
  assert.equal(short.length, 3);
});

test("re-import skips existing names, stores Source:: as first child, and reader ignores page-level attributes", async () => {
  const g = fakeGraph({ withFromMarkdown: true });
  const env = { host: g.host, api: g.api, newId: () => g.api.util.generateUID(), toast: () => {} };
  const store = libraryPages(env, { fresh: true, sleep: async () => {} });

  const batch1 = prepareImportedShapes([
    { id: "1", name: "Curved arrow", elements: [el("a", "rectangle", 0, 0, 80, 40)] },
    { id: "2", name: "Loop arrow", elements: [el("b", "ellipse", 0, 0, 60, 60)] },
  ], { libraryName: "Shared Arrows", category: "connector" });

  const r1 = await store.installShapes("Shared Arrows", batch1, { source: "https://example.com/shared-arrows.excalidrawlib" });
  assert.equal(r1.added, 2);
  assert.equal(r1.skipped, 0);
  assert.equal(r1.uids.filter(Boolean).length, 2);

  // First child on the library page is Source:: plain-text value
  const pageUid = g.titles.get("Plexus/Libraries/Shared Arrows");
  const page = g.host.pullBlock(pageUid);
  assert.equal(page.children[0].string, "Source:: https://example.com/shared-arrows.excalidrawlib");
  assert.equal(parseSourceLine(page.children[0].string), "https://example.com/shared-arrows.excalidrawlib");
  assert.equal(formatSourceLine("[[bad]] :: #tag\nfile.excalidrawlib"), "Source:: bad file.excalidrawlib");

  // Add another page-level attribute block WITH a child to prove reader ignores it
  const extraAttrUid = await g.host.createBlock({ parentUid: pageUid, string: "Author:: Jane Doe", order: 1 });
  await g.host.createBlock({ parentUid: extraAttrUid, string: "```plexus-shape\nplexus-shape/1 dummy\n```" });

  // Reader ignores page-level attribute blocks in shapes(), shapeCount(), and mapShapeRows()
  assert.equal(isAttributeBlock("Source:: https://example.com/a.excalidrawlib"), true);
  assert.equal(isAttributeBlock("Normal shape"), false);
  const directMapped = mapShapeRows([
    ["attr1", "Source:: https://example.com/a.excalidrawlib", 0, "c1", 10, "shape", ""],
    ["shp1", "Real shape", 1, "c2", 20, "shape", ""],
  ]);
  assert.deepEqual(directMapped.map((s) => s.name), ["Real shape"]);
  assert.equal(store.shapeCount("Shared Arrows"), 2);
  const listed = store.shapes("Shared Arrows");
  assert.deepEqual(listed.map((s) => s.name), ["Curved arrow", "Loop arrow"]);

  // Re-importing the same file + one new shape skips the 2 existing names and writes only the new one
  const batch2 = prepareImportedShapes([
    { id: "1", name: "Curved arrow", elements: [el("a", "rectangle", 0, 0, 80, 40)] },
    { id: "2", name: "Loop arrow", elements: [el("b", "ellipse", 0, 0, 60, 60)] },
    { id: "3", name: "Double arrow", elements: [el("c", "diamond", 0, 0, 60, 60)] },
  ], { libraryName: "Shared Arrows", category: "connector" });
  const r2 = await store.installShapes("Shared Arrows", batch2, { source: "https://example.com/shared-arrows.excalidrawlib" });
  assert.equal(r2.added, 1);
  assert.equal(r2.skipped, 2);
  assert.deepEqual(store.shapes("Shared Arrows").map((s) => s.name), ["Curved arrow", "Loop arrow", "Double arrow"]);
});

test("openLibraryImportDialog previews up to 24 items, handles CORS failure, and imports", async () => {
  const doc = new FakeDoc();
  const manyItems = Array.from({ length: 30 }, (_, i) => ({
    id: `i${i}`,
    name: i < 2 ? `Item ${i + 1}` : "",
    elements: [el(`r${i}`, "rectangle", 0, 0, 80, 40)],
  }));
  let imported = null;
  const dlg = openLibraryImportDialog({
    doc,
    existingLibraries: ["Existing Lib"],
    fetchFn: async () => { throw new Error("CORS blocked"); },
    onImport: async (payload) => { imported = payload; return { added: payload.shapes.length, skipped: 0, error: null }; },
  });
  assert.ok(dlg?.isOpen());

  // Failed URL load shows network/CORS message
  const urlInput = dlg.el.findAll("plexus-lib-import-url")[0];
  urlInput.value = "https://example.com/blocked.excalidrawlib";
  await dlg.loadUrl();
  const errEl = dlg.el.findAll("plexus-lib-import-error")[0];
  assert.match(errEl.textContent, /CORS|network/i);

  // Loading a file populates preview grid capped at IMPORT_PREVIEW_LIMIT (24) and guesses category
  await dlg.loadFile({
    name: "aws-cloud.excalidrawlib",
    size: 1000,
    text: async () => JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: manyItems }),
  });
  const tiles = dlg.el.findAll("plexus-lib-import-tile");
  assert.equal(tiles.length, IMPORT_PREVIEW_LIMIT);
  assert.equal(dlg.el.findAll("plexus-lib-import-category")[0].value, "tech");
  assert.match(tiles[0].findAll("plexus-lib-import-thumb")[0].innerHTML, /<svg /);
  assert.equal(tiles[0].findAll("plexus-lib-import-caption")[0].textContent, "Item 1");
  assert.equal(tiles[2].findAll("plexus-lib-import-caption")[0].textContent, "Aws cloud 3");

  await dlg.submit();
  assert.ok(imported);
  assert.equal(imported.targetName, "Aws cloud");
  assert.equal(imported.category, "tech");
  assert.equal(imported.source, "aws-cloud.excalidrawlib");
  assert.equal(imported.shapes.length, 30);
  assert.equal(dlg.isOpen(), false);
  closeLibraryImportDialog();
});

// ============================================================================
// 2. Shapes that know where they are used
// ============================================================================

test("stamping, stripShapeStamp, and carrier ref add/remove plan", () => {
  const raw = [el("e1", "rectangle", 0, 0, 100, 50, { customData: { keep: 1 } }), el("e2", "ellipse", 20, 20, 40, 40)];
  const stamped = stampShapeElements(raw, "shp000001");
  assert.equal(raw[0].customData.plexusShape, undefined, "input must not be mutated");
  assert.deepEqual(stamped[0].customData, { keep: 1, plexusShape: { uid: "shp000001" } });
  assert.deepEqual(stamped[1].customData, { plexusShape: { uid: "shp000001" } });

  // Stripping stamp when re-saving to a library
  const stripped = stripShapeStamp(stamped);
  assert.deepEqual(stripped[0].customData, { keep: 1 });
  assert.equal("customData" in stripped[1], false);

  // Carrier ref add plan
  assert.deepEqual(stampedShapeUids(stamped), ["shp000001"]);
  const refs = drawingCarrierRefs(stamped);
  assert.deepEqual(refs, ["((shp000001))"]);
  const blockStr = "{{[[excalidraw]]}} {{-: Text elements in drawing: Hello}}";
  const withRef = withRefCarrier(blockStr, refs);
  assert.equal(withRef, "{{[[excalidraw]]}} {{-: Text elements in drawing: Hello}} {{-: Refs in drawing: ((shp000001))}}");
  assert.deepEqual(carrierRefs(withRef), ["((shp000001))"]);

  // Deleting one of the two stamped elements keeps the ref
  const partialDelete = [{ ...stamped[0], isDeleted: true }, stamped[1]];
  assert.deepEqual(drawingCarrierRefs(partialDelete), ["((shp000001))"]);

  // Deleting EVERY stamped element removes the ref on next carrier sync
  const allDeleted = stamped.map((e) => ({ ...e, isDeleted: true }));
  assert.deepEqual(drawingCarrierRefs(allDeleted), []);
  const afterRemove = withRefCarrier(withRef, drawingCarrierRefs(allDeleted));
  assert.equal(afterRemove, blockStr);
  assert.deepEqual(carrierRefs(afterRemove), []);
});

test("mapShapeUsagePull counts distinct drawing pages and ignores non-drawing refs", () => {
  const pulled = [
    {
      ":block/uid": "shp000001",
      ":block/_refs": [
        { ":block/uid": "drw000001", ":block/string": "{{[[excalidraw]]}} {{-: Refs in drawing: ((shp000001))}}", ":block/page": { ":block/uid": "pgA", ":node/title": "Page Alpha" } },
        // Second drawing on the SAME page -> still 1 distinct drawing page, both drawings listed
        { ":block/uid": "drw000002", ":block/string": "{{[[excalidraw]]}}", ":block/page": { ":block/uid": "pgA", ":node/title": "Page Alpha" } },
        // Drawing on a second page -> count becomes 2
        { ":block/uid": "drw000003", ":block/string": "{{excalidraw}}", ":block/page": { ":block/uid": "pgB", ":node/title": "Page Beta" } },
        // Plain text block referencing the shape -> NOT a drawing block, ignored
        { ":block/uid": "blk000001", ":block/string": "See ((shp000001))", ":block/page": { ":block/uid": "pgC", ":node/title": "Notes" } },
      ],
    },
    { ":block/uid": "shp000002", ":block/_refs": [] },
  ];

  const map = mapShapeUsagePull(pulled);
  assert.equal(map.get("shp000001").count, 2);
  assert.deepEqual(map.get("shp000001").drawings.map((d) => d.drawingUid), ["drw000001", "drw000002", "drw000003"]);
  assert.equal(map.get("shp000002").count, 0);
  assert.equal(shapeUsageLabel(2), "Used in 2");
  assert.equal(shapeUsageLabel(0), "");
});

test("Library tab stamps graph-library shapes on insert, batches pull_many per visible window, and opens drawings on click / Shift+click", async () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);

  const g = fakeGraph({ outer });
  const pageUid = g.seedPage("Plexus/Libraries/Arrows", [
    { name: "Up arrow", elements: [el("a", "rectangle", 0, 0, 40, 20)] },
    { name: "Down arrow", elements: [el("b", "rectangle", 0, 0, 40, 20)] },
  ]);
  const shapeUids = g.host.pullBlock(pageUid).children.map((c) => c.uid);

  const inserts = [];
  const opened = [];
  const pullManyCalls = [];
  let k = 0;

  g.state.editor.el = canvasEl;
  g.state.app.state = { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, theme: "light" };
  g.state.app.getSceneElementsIncludingDeleted = () => [];

  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [],
    live: () => [],
    selected: () => [],
    select: () => true,
    setAppState: () => true,
    insert: (_e, label, els) => { inserts.push({ label, els }); return true; },
    apply: () => true,
    toast: () => {},
    scripted: () => false,
    form: async () => null,
    pick: async () => null,
    newId: () => `id${++k}`,
    center: () => ({ x: 200, y: 200 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({
      ...g.plexus,
      thumbnail: async () => null,
      open: async (uid, opts) => { opened.push({ uid, sidebar: !!opts?.sidebar }); },
    }),
    host: { ...g.host, blockInfo: () => null },
    api: {
      ...g.api,
      data: {
        ...g.api.data,
        addPullWatch: () => {},
        removePullWatch: () => {},
        q: (query, ...args) => (query === LIBRARIES_QUERY || query === SHAPES_QUERY ? g.api.data.q(query, ...args) : []),
        pull_many: (pattern, eids) => {
          pullManyCalls.push({ pattern, eids });
          return eids.map(([, uid]) => ({
            ":block/uid": uid,
            ":block/_refs": uid === shapeUids[0]
              ? [
                { ":block/uid": "drw000011", ":block/string": "{{[[excalidraw]]}}", ":block/page": { ":block/uid": "pg1", ":node/title": "Architecture" } },
                { ":block/uid": "drw000022", ":block/string": "{{[[excalidraw]]}}", ":block/page": { ":block/uid": "pg2", ":node/title": "Roadmap" } },
              ]
              : [],
          }));
        },
      },
    },
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };

  const unregBuiltin = registerBuiltinLibrary({
    id: "test-builtin",
    name: "Test built-in",
    items: [{ id: "bi1", name: "Built-in box", elements: [el("x", "rectangle", 0, 0, 80, 40)] }],
  });

  const cleanup = browser.setup(env);
  try {
    // Open Library tab
    const cmd = browser.commands(env).find((c) => c.id === "browse");
    cmd.run();
    sidePanelHandle().show("library");
    await settle();

    // Verify ONE batched pull_many for the visible window
    assert.equal(pullManyCalls.length, 1);
    assert.equal(pullManyCalls[0].pattern, SHAPE_USAGE_PULL_PATTERN);
    assert.deepEqual(pullManyCalls[0].eids.map((e) => e[1]), shapeUids);

    // Tile 0 has "Used in 2", tile 1 has no usage button
    const panel = doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
    const pane = panel.findAll("plexus-sp-pane").find((p) => !p.hidden);
    const tiles = pane.findAll("plexus-rb-tile");
    assert.equal(tiles.length, 2);
    const usage0 = tiles[0].findAll("plexus-rb-usage");
    const usage1 = tiles[1].findAll("plexus-rb-usage");
    assert.equal(usage0.length, 1);
    assert.equal(usage0[0].textContent, "Used in 2");
    assert.equal(usage1.length, 0);

    // Clicking "Used in 2" opens the popover without inserting a shape
    fire(usage0[0], "click");
    assert.equal(inserts.length, 0);
    const popover = doc.body.children.find((c) => c.className.split(" ").includes("plexus-shape-usage"));
    assert.ok(popover);
    const rows = popover.findAll("plexus-shape-usage-row");
    assert.deepEqual(rows.map((r) => r.textContent), ["Architecture", "Roadmap"]);

    // Plain click opens drawing in main window
    fire(rows[0], "click");
    assert.deepEqual(opened, [{ uid: "drw000011", sidebar: false }]);

    // Re-open popover and Shift+click opens in sidebar
    fire(usage0[0], "click");
    const popover2 = doc.body.children.find((c) => c.className.split(" ").includes("plexus-shape-usage"));
    fire(popover2.findAll("plexus-shape-usage-row")[1], "click", { shiftKey: true });
    assert.deepEqual(opened[1], { uid: "drw000022", sidebar: true });

    // Tile click inserts shape WITH customData.plexusShape = { uid }
    fire(tiles[0], "click");
    assert.equal(inserts.length, 1);
    assert.deepEqual(inserts[0].els[0].customData.plexusShape, { uid: shapeUids[0] });

    // Multi-select "Insert in a row" stamps every inserted graph shape with its own uid (tile 0 is already selected)
    fire(tiles[1], "click", { shiftKey: true });
    const rowBtn = pane.findAll("plexus-rb-batch")[0].children.find((c) => c.textContent === "Insert in a row");
    fire(rowBtn, "click");
    assert.equal(inserts.length, 2);
    const stampedIds = inserts[1].els.map((e) => e.customData?.plexusShape?.uid);
    assert.deepEqual(stampedIds, shapeUids);

    // Built-in library shapes get NO usage badge and NO stamp on insert
    const biChip = pane.findAll("plexus-rb-lib-chip").find((c) => c.attrs["data-lib-kind"] === "builtin");
    fire(biChip, "click");
    await settle();
    const biTiles = pane.findAll("plexus-rb-tile");
    assert.equal(biTiles.length, 1);
    assert.equal(biTiles[0].findAll("plexus-rb-usage").length, 0);
    fire(biTiles[0], "click");
    assert.equal(inserts.at(-1).els[0].customData?.plexusShape, undefined);

    // Library tab has Import… button and accepts dropped .excalidrawlib files
    const importBtn = pane.findAll("plexus-rb-lib-import")[0];
    assert.ok(importBtn);
    fire(importBtn, "click");
    const openDlg = doc.body.children.find((c) => c.className.split(" ").includes("plexus-lib-import"));
    assert.ok(openDlg, "Import… button opens import dialog");
    closeLibraryImportDialog();

    const droppedFile = {
      name: "dropped-shapes.excalidrawlib",
      size: 200,
      text: async () => JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [{ id: "d1", name: "Dropped box", elements: [el("dr", "rectangle", 0, 0, 90, 50)] }] }),
    };
    fire(pane, "drop", { dataTransfer: { files: [droppedFile] } });
    await settle();
    const dropDlg = doc.body.children.find((c) => c.className.split(" ").includes("plexus-lib-import"));
    assert.ok(dropDlg, "Dropping a .excalidrawlib file opens the import dialog pre-loaded");
    assert.equal(dropDlg.findAll("plexus-lib-import-tile").length, 1);
    closeLibraryImportDialog();
  } finally {
    closeShapeUsagePopover();
    closeSidePanel();
    cleanup();
    unregBuiltin();
  }
});

// ============================================================================
// 3. Make a shape from words
// ============================================================================

test("planShapeRequest, mapShapeRequests, and planRequestCompletion handle full request lifecycle", () => {
  let seq = 0;
  const plan = planShapeRequest({
    description: "Lab flask with bubbles",
    category: "science",
    library: "Visual notes",
    newUid: () => `rq${String(++seq).padStart(7, "0")}`,
  });
  assert.equal(plan.error, null);
  assert.equal(plan.page, SHAPE_REQUESTS_PAGE);
  assert.equal(plan.block.string, "{{[[TODO]]}} Shape request: Lab flask with bubbles");
  assert.deepEqual(plan.children.map((c) => c.string), [
    "Category:: [[Shapes/Science and health]]",
    "Library:: [[Plexus/Libraries/Visual notes]]",
  ]);

  const mapped = mapShapeRequests([
    {
      uid: "req000001",
      string: "{{[[TODO]]}} Shape request: Lab flask with bubbles",
      order: 0,
      children: [
        { string: "Category:: [[Shapes/Science and health]]" },
        { string: "Library:: [[Plexus/Libraries/Visual notes]]" },
      ],
    },
    {
      uid: "req000002",
      string: "{{[[DONE]]}} Shape request: Already drawn",
      order: 1,
      children: [{ string: "Shape:: ((shp999999))" }],
    },
  ]);
  assert.deepEqual(mapped, [{
    uid: "req000001",
    description: "Lab flask with bubbles",
    category: "science",
    categoryName: "Science and health",
    library: "Visual notes",
  }]);

  const done = planRequestCompletion("{{[[TODO]]}} Shape request: Lab flask with bubbles", "shp000007");
  assert.equal(done.error, null);
  assert.equal(done.string, "{{[[DONE]]}} Shape request: Lab flask with bubbles");
  assert.equal(done.childString, "Shape:: ((shp000007))");
});

test("Ask for a new shape… command writes request block on Plexus/Shape requests", async () => {
  const g = fakeGraph();
  const toasts = [];
  g.seedPage("Plexus/Libraries/Visual notes");
  const env = {
    doc: {},
    host: g.host,
    api: g.api,
    toast: (m) => toasts.push(m),
    form: async () => ({ description: "Coffee mug", category: "objects", library: "Visual notes" }),
    newId: () => g.api.util.generateUID(),
  };
  const cmd = library.commands(env).find((c) => c.id === "askShape");
  assert.equal(cmd.label, "Ask for a new shape…");
  await cmd.run({});

  const reqPageUid = g.titles.get(SHAPE_REQUESTS_PAGE);
  assert.ok(reqPageUid);
  const children = g.host.pullBlock(reqPageUid).children;
  assert.equal(children.length, 1);
  assert.equal(children[0].string, "{{[[TODO]]}} Shape request: Coffee mug");
  const grandkids = g.host.pullBlock(children[0].uid).children.map((c) => c.string);
  assert.deepEqual(grandkids, [
    "Category:: [[Shapes/Objects and tools]]",
    "Library:: [[Plexus/Libraries/Visual notes]]",
  ]);
  assert.match(toasts[0], /Plexus\/Shape requests/);
});

test("validateShapeElements and normalizeShapeElements enforce starter rules and house style (or keepStyle)", () => {
  // Reject non-native types and malformed elements
  assert.equal(validateShapeElements([]).ok, false);
  assert.equal(validateShapeElements([{ type: "image", x: 0, y: 0, width: 100, height: 100 }]).ok, false);
  assert.equal(validateShapeElements([{ type: "frame", x: 0, y: 0, width: 100, height: 100 }]).ok, false);
  assert.equal(validateShapeElements([{ type: "rectangle", x: 0, y: 0, width: 100, height: 50, isDeleted: true }]).ok, false);
  assert.equal(validateShapeElements([{ type: "rectangle", x: 0, y: 0, width: 100, height: 50, locked: true }]).ok, false);
  assert.equal(validateShapeElements([{ type: "text", x: 0, y: 0, text: "   " }]).ok, false);
  assert.equal(validateShapeElements([{ type: "line", x: 0, y: 0, points: [[10, 10], [50, 50]] }]).ok, false);
  assert.equal(validateShapeElements([
    { id: "dup", type: "rectangle", x: 0, y: 0, width: 40, height: 40 },
    { id: "dup", type: "ellipse", x: 10, y: 10, width: 40, height: 40 },
  ]).ok, false);

  // Normalise tiny off-palette ungrouped shape into house style (longest side 60..400, roughness 1, Excalifont 5, palette colours, 1 groupId)
  const raw = [
    { type: "rectangle", x: 500, y: 300, width: 20, height: 10, strokeColor: "#ff0000", backgroundColor: "#ffffaa", roughness: 0, groupIds: [] },
    { type: "text", x: 502, y: 301, text: "Idea", fontFamily: 2, fontSize: 12, strokeColor: "#000000", groupIds: ["old-a", "old-b"] },
  ];
  const norm = normalizeShapeElements(raw, { keepStyle: false, now: 100 });
  const b = commonBounds(norm);
  const longest = Math.max(b[2] - b[0], b[3] - b[1]);
  assert.ok(longest >= 60 && longest <= 400, `longest side=${longest}`);
  assert.equal(norm[0].x, 0);
  assert.equal(norm[0].y, 0);
  assert.equal(norm[0].roughness, 1);
  assert.equal(norm[0].strokeColor, C.redInk);
  assert.equal(norm[0].backgroundColor, C.yellow);
  assert.equal(norm[1].fontFamily, HAND_FONT);
  assert.equal(norm[1].strokeColor, C.ink);
  assert.equal(norm[0].groupIds.length, 1);
  assert.deepEqual(norm[1].groupIds, norm[0].groupIds);

  // Huge shape shrinks to longest side 400
  const huge = normalizeShapeElements([{ type: "rectangle", x: 0, y: 0, width: 1000, height: 500 }], { keepStyle: false });
  const hb = commonBounds(huge);
  assert.equal(Math.round(hb[2] - hb[0]), 400);
  assert.equal(Math.round(hb[3] - hb[1]), 200);

  // keepStyle preserves original roughness, fontFamily, colours, and dimensions
  const kept = normalizeShapeElements(raw, { keepStyle: true, now: 100 });
  assert.equal(kept[0].roughness, 0);
  assert.equal(kept[0].strokeColor, "#ff0000");
  assert.equal(kept[0].width, 20);
  assert.equal(kept[1].fontFamily, 2);

  // prepareLibraryAdd rejects unknown category and reserved library name
  assert.equal(prepareLibraryAdd({ library: "This device", name: "X", elements: [{ type: "rectangle", x: 0, y: 0, width: 80, height: 80 }] }).ok, false);
  assert.equal(prepareLibraryAdd({ library: "My lib", name: "X", category: "nonexistent", elements: [{ type: "rectangle", x: 0, y: 0, width: 80, height: 80 }] }).ok, false);
});

test("agent tools px_shape_requests, px_library_add (dryRun, requestId, requestUid) and px_guide shapes", async () => {
  const g = fakeGraph({ withFromMarkdown: true });
  const reqPage = g.seedPage(SHAPE_REQUESTS_PAGE);
  const reqUid = await g.host.createBlock({ parentUid: reqPage, string: "{{[[TODO]]}} Shape request: Flask icon" });
  await g.host.createBlock({ parentUid: reqUid, string: "Category:: [[Shapes/Science and health]]" });
  await g.host.createBlock({ parentUid: reqUid, string: "Library:: [[Plexus/Libraries/Visual notes]]" });
  const doneUid = await g.host.createBlock({ parentUid: reqPage, string: "{{[[DONE]]}} Shape request: Old item" });
  await g.host.createBlock({ parentUid: doneUid, string: "Shape:: ((u00000099))" });

  const tools = Object.fromEntries(
    createAgentTools({ host: g.host, api: g.api, publicApi: { apiVersion: 10 }, sleep: async () => {} })
      .map((t) => [t.name, t]),
  );

  // px_guide shapes documents exact Visual notes palette & style rules
  const guide = tools.px_guide.execute({ topic: "shapes" });
  assert.equal(guide.ok, true);
  for (const hex of [C.ink, C.teal, C.blueInk, C.redInk, C.amberInk, C.yellow, C.blue, C.green, C.coral, C.sand, C.paper]) {
    assert.ok(guide.text.includes(hex), `guide missing palette colour ${hex}`);
  }
  assert.match(guide.text, /roughness.*1/i);
  assert.match(guide.text, /Excalifont.*5/i);
  assert.match(guide.text, /60 to 400/);
  assert.match(guide.text, /groupId/);
  assert.match(guide.text, /placeholder/i);
  assert.match(guide.text, /original drawings only/i);
  assert.equal(guideFor("shapes").ok, true);

  // px_shape_requests lists open TODO request only
  const reqs = tools.px_shape_requests.execute({});
  assert.equal(reqs.ok, true);
  assert.equal(reqs.count, 1);
  assert.deepEqual(reqs.requests[0], {
    uid: reqUid,
    description: "Flask icon",
    category: "science",
    categoryName: "Science and health",
    library: "Visual notes",
  });

  const shapeEls = [
    { type: "ellipse", x: 10, y: 10, width: 80, height: 80, backgroundColor: C.green, strokeColor: C.ink },
    { type: "line", x: 30, y: 0, points: [[0, 0], [40, 0]], strokeColor: C.ink },
  ];

  // dryRun validates & normalises without writing
  const dry = await tools.px_library_add.execute({
    library: "Visual notes",
    name: "Lab flask",
    category: "science",
    keywords: ["flask", "lab", "science"],
    elements: shapeEls,
    requestUid: reqUid,
    requestId: "req-flask-1",
    dryRun: true,
  });
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.applied, false);
  assert.equal(dry.requestPlan.string, "{{[[DONE]]}} Shape request: Flask icon");
  assert.equal(g.titles.has("Plexus/Libraries/Visual notes"), false);

  // Missing requestUid fails with NOT_FOUND and writes nothing
  const missingReq = await tools.px_library_add.execute({
    library: "Visual notes",
    name: "Lab flask",
    category: "science",
    keywords: ["flask", "lab", "science"],
    elements: shapeEls,
    requestUid: "noSuchUid",
  });
  assert.equal(missingReq.ok, false);
  assert.equal(missingReq.code, "NOT_FOUND");
  assert.equal(g.titles.has("Plexus/Libraries/Visual notes"), false);

  // Live write through bulk writer + marks request DONE + adds Shape:: ((uid)) child
  const res = await tools.px_library_add.execute({
    library: "Visual notes",
    name: "Lab flask",
    category: "science",
    keywords: ["flask", "lab", "science"],
    elements: shapeEls,
    requestUid: reqUid,
    requestId: "req-flask-1",
  });
  assert.equal(res.ok, true);
  assert.equal(res.applied, true);
  assert.equal(res.requestDone, true);
  assert.ok(res.uid);
  assert.ok(g.log.fromMarkdown.length >= 1, "should write through bulk fromMarkdown writer");

  // Request is now DONE and links the new shape block
  const reqAfter = g.host.pullBlock(reqUid);
  assert.equal(reqAfter.string, "{{[[DONE]]}} Shape request: Flask icon");
  assert.ok(reqAfter.children.some((c) => c.string === `Shape:: ((${res.uid}))`));

  // px_shape_requests now returns 0 open requests
  assert.equal(tools.px_shape_requests.execute({}).count, 0);

  // Replaying identical requestId returns cached receipt without writing again
  const writesBeforeReplay = g.log.writeCalls;
  const replay = await tools.px_library_add.execute({
    library: "Visual notes",
    name: "Lab flask",
    category: "science",
    keywords: ["flask", "lab", "science"],
    elements: shapeEls,
    requestUid: reqUid,
    requestId: "req-flask-1",
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.equal(replay.uid, res.uid);
  assert.equal(g.log.writeCalls, writesBeforeReplay);
});
