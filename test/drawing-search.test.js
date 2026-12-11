import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  DRAWING_INDEX_PULL, INDEX_BATCH_SIZE, MATCH_TIERS, buildDrawingEntry, createDrawingSearchIndex,
  extractPulledDrawing, extractSnippet, extractStoredDrawingText, indexDrawingsInBatches,
  parseDrawingQuery, resolveMatchElements,
} from "../src/model/drawing-search.js";
import { tagMarker } from "../src/model/marker-tools.js";
import * as browser from "../src/packs/browser.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 8) => { for (let i = 0; i < n; i += 1) await tick(); };

const textOf = (node) => {
  if (!node) return "";
  if (node.children?.length) return node.children.map(textOf).join("");
  return String(node.textContent ?? "");
};

// ---------------------------------------------------------------- 1. Index building from mocked rows

test("extractStoredDrawingText reads Text elements in drawing without parsing scene JSON and handles nested macros", () => {
  const s = "{{[[excalidraw]]}} {{-: Text elements in drawing: Pump station; {{[[TODO]]}} Check [[Valve 12]]; Drain line}} {{-: Refs in drawing: [[HACCP]] ((abc123456))}}";
  assert.deepEqual(extractStoredDrawingText(s), [
    "Pump station",
    "{{[[TODO]]}} Check [[Valve 12]]",
    "Drain line",
  ]);
  assert.deepEqual(extractStoredDrawingText("{{[[excalidraw]]}}"), []);
});

test("buildDrawingEntry indexes title, stored text, frames (including markers), regions, hidden tags/notes, and carrier links", () => {
  const [markerRect, markerTitle] = tagMarker([
    el("m1", "rectangle", 200, 0, 300, 200),
    el("mt1", "text", 200, -24, 120, 20, { text: "Zone 2 Marker", originalText: "Zone 2 Marker" }),
  ]);
  const elements = [
    el("f1", "frame", 0, 0, 400, 300, { name: "Sanitation map" }),
    markerRect,
    markerTitle,
    el("box1", "rectangle", 20, 20, 120, 60, {
      customData: { plexus: { tags: ["#HACCP", "critical"], note: "Inspect gaskets weekly" } },
    }),
    el("t1", "text", 30, 30, 100, 20, {
      containerId: "box1",
      text: "Drain 12 Zone 1",
      originalText: "Drain 12 Zone 1",
      customData: { plexusRawText: "Drain 12 [[Zone 1]]" },
    }),
  ];

  const pulled = {
    ":block/uid": "drw000001",
    ":edit/time": 5000,
    ":block/string": "{{[[excalidraw]]}} {{-: Text elements in drawing: Stored fallback text}} {{-: Refs in drawing: [[Carrier Page]] ((ref000001))}}",
    ":block/page": { ":node/title": "Plant Operations" },
    ":block/refs": [{ ":node/title": "excalidraw" }, { ":node/title": "Linked Ref" }],
    ":block/children": [
      { ":block/uid": "n1", ":block/string": "Name:: Main Floor Diagram", ":block/order": 0 },
      {
        ":block/uid": "rc1",
        ":block/string": "{{[[plexus-regions]]}}",
        ":block/order": 1,
        ":block/children": [
          {
            ":block/uid": "reg000001",
            ":block/string": "{{[[plexus-region]]: k=area d=drw000001 ids=box1 pad=10}} Swab point 4 [[Microbiology]]",
            ":block/order": 0,
            ":block/children": [{ ":block/uid": "regc1", ":block/string": "Extra region note", ":block/order": 0 }],
          },
        ],
      },
    ],
  };

  const raw = extractPulledDrawing(pulled, { elements });
  const entry = buildDrawingEntry(raw);

  assert.equal(entry.uid, "drw000001");
  assert.equal(entry.editTime, 5000);
  assert.equal(entry.title, "Main Floor Diagram");
  assert.ok(entry.tiers.title.items.some((i) => i.text === "Main Floor Diagram"));
  assert.ok(entry.tiers.title.items.some((i) => i.text === "Plant Operations"));

  // Frames + marker frames
  assert.deepEqual(entry.tiers.frame.items.map((i) => [i.text, i.frameId]), [
    ["Sanitation map", "f1"],
    ["Zone 2 Marker", "m1"],
  ]);

  // Text elements use rawText and bind to containerId; marker titles are not duplicated as text
  assert.deepEqual(entry.tiers.text.items.map((i) => [i.text, i.elementId]), [
    ["Drain 12 [[Zone 1]]", "box1"],
  ]);

  // Region captions and region block child text
  assert.ok(entry.tiers.caption.items.some((i) => i.text === "Swab point 4 [[Microbiology]]" && i.regionUid === "reg000001"));
  assert.ok(entry.tiers.caption.items.some((i) => i.text === "Extra region note" && i.regionUid === "reg000001"));

  // Hidden tags and notes
  assert.ok(entry.tiers.tag.items.some((i) => i.kind === "tag" && i.text === "#HACCP" && i.elementId === "box1"));
  assert.ok(entry.tiers.tag.items.some((i) => i.kind === "tag" && i.text === "critical" && i.elementId === "box1"));
  assert.ok(entry.tiers.tag.items.some((i) => i.kind === "note" && i.text === "Inspect gaskets weekly" && i.elementId === "box1"));

  // Linked pages from carrier, :block/refs, text, caption, and hidden #page tags (never system "excalidraw")
  assert.equal(entry.pageRefsLower.has("carrier page"), true);
  assert.equal(entry.pageRefsLower.has("linked ref"), true);
  assert.equal(entry.pageRefsLower.has("zone 1"), true);
  assert.equal(entry.pageRefsLower.has("microbiology"), true);
  assert.equal(entry.pageRefsLower.has("haccp"), true);
  assert.equal(entry.pageRefsLower.has("excalidraw"), false);
});

test("buildDrawingEntry uses stored drawing text when scene JSON is not loaded", () => {
  const entry = buildDrawingEntry({
    uid: "drwStored1",
    editTime: 100,
    pageTitle: "Cold Storage",
    string: "{{[[excalidraw]]}} {{-: Text elements in drawing: Evaporator coil; Glycol loop}} {{-: Refs in drawing: [[Utilities]]}}",
  });
  assert.deepEqual(entry.tiers.text.items.map((i) => i.text), ["Evaporator coil", "Glycol loop"]);
  assert.equal(entry.tiers.text.items[0].elementId, null);
  assert.equal(entry.pageRefsLower.has("utilities"), true);
});

// ---------------------------------------------------------------- 2. Phrase and filter parsing

test("parseDrawingQuery parses words, quoted phrases, #tags, and [[Page]] filters", () => {
  const parsed = parseDrawingQuery('  "sanitation map"  #haccp [[Zone 1]] #[[Cold Room]] drain   valve  ');
  assert.deepEqual(parsed.phrases, ["sanitation map"]);
  assert.deepEqual(parsed.pageFilters, ["Zone 1", "Cold Room", "haccp"]);
  assert.deepEqual(parsed.pageFiltersLower, ["zone 1", "cold room", "haccp"]);
  assert.deepEqual(parsed.words, ["drain", "valve"]);
  assert.equal(parsed.isEmpty, false);

  // Unclosed quote falls through to normal words while typing
  const typing = parseDrawingQuery('"sanitation ma');
  assert.deepEqual(typing.phrases, []);
  assert.deepEqual(typing.words, ["sanitation", "ma"]);

  assert.equal(parseDrawingQuery("   ").isEmpty, true);
});

test("quoted phrases match exact contiguous text only; #tag and [[Page]] filter strictly by page references", () => {
  const idx = createDrawingSearchIndex();
  idx.upsert({
    uid: "d1", editTime: 10, pageTitle: "Alpha",
    texts: ["Check sanitation map before shift"],
    links: ["HACCP", "Zone 1"],
  });
  idx.upsert({
    uid: "d2", editTime: 20, pageTitle: "Beta",
    texts: ["Check sanitation and map before shift", "haccp mentioned in plain text only"],
  });

  // Quoted phrase matches d1 only, not d2 where words are separated
  assert.deepEqual(idx.search('"sanitation map"').map((r) => r.uid), ["d1"]);
  // Unquoted ANDed words match both
  assert.deepEqual(idx.search("sanitation map").map((r) => r.uid), ["d2", "d1"]);
  // #tag and [[Page]] filter strictly to drawings referencing that page
  assert.deepEqual(idx.search("#haccp").map((r) => r.uid), ["d1"]);
  assert.deepEqual(idx.search("[[Zone 1]]").map((r) => r.uid), ["d1"]);
  assert.deepEqual(idx.search("#haccp [[Zone 1]] shift").map((r) => r.uid), ["d1"]);
  assert.deepEqual(idx.search("#nonexistent").map((r) => r.uid), []);
});

// ---------------------------------------------------------------- 3. Ranking

test("ranking orders title > frame > text > caption > tag, word-start > substring, with recent edits breaking ties", () => {
  const idx = createDrawingSearchIndex();
  idx.upsert({ uid: "d-tag", editTime: 900, pageTitle: "P1", tags: ["pump"] });
  idx.upsert({ uid: "d-cap", editTime: 800, pageTitle: "P2", regions: [{ uid: "r1", caption: "pump outlet" }] });
  idx.upsert({ uid: "d-txt-old", editTime: 100, pageTitle: "P3", texts: ["pump station"] });
  idx.upsert({ uid: "d-txt-new", editTime: 500, pageTitle: "P4", texts: ["pump intake"] });
  idx.upsert({ uid: "d-frm", editTime: 200, pageTitle: "P5", frames: [{ id: "f1", name: "Pump room" }] });
  idx.upsert({ uid: "d-ttl", editTime: 50, pageTitle: "Pump overview" });
  idx.upsert({ uid: "d-sub-ttl", editTime: 999, pageTitle: "SumpPump" }); // mid-word substring in title
  idx.upsert({ uid: "d-sub-txt", editTime: 999, pageTitle: "P6", texts: ["re-subpump"] }); // mid-word substring in text

  const hits = idx.search("pump");
  assert.deepEqual(hits.map((h) => h.uid), [
    "d-ttl",
    "d-frm",
    "d-txt-new",
    "d-txt-old",
    "d-cap",
    "d-tag",
    "d-sub-ttl",
    "d-sub-txt",
  ]);
  assert.equal(hits[0].rank, MATCH_TIERS.title);
  assert.equal(hits[1].rank, MATCH_TIERS.frame);
  assert.equal(hits[2].rank, MATCH_TIERS.text);
  assert.equal(hits[4].rank, MATCH_TIERS.caption);
  assert.equal(hits[5].rank, MATCH_TIERS.tag);
  assert.ok(hits[6].rank > MATCH_TIERS.tag);
});

// ---------------------------------------------------------------- 4. Snippet extraction and highlighting

test("extractSnippet highlights matched words, merges overlapping ranges, and windows long text", () => {
  const short = extractSnippet("Sanitation map overview", ["sanit", "sanitation"]);
  assert.equal(short.text, "Sanitation map overview");
  assert.deepEqual(short.segments, [
    { text: "Sanitation", hit: true },
    { text: " map overview", hit: false },
  ]);

  const longText = "This is a long introductory paragraph describing floor equipment before we finally reach the critical sanitation drain valve in room 4B and some trailing inspection notes afterwards.";
  const windowed = extractSnippet(longText, ["sanitation", "valve"], { maxLen: 60 });
  assert.ok(windowed.text.startsWith("…"));
  assert.ok(windowed.text.endsWith("…"));
  assert.ok(windowed.text.length <= 64);
  const hitTexts = windowed.segments.filter((s) => s.hit).map((s) => s.text.toLowerCase());
  assert.ok(hitTexts.includes("sanitation"));
  assert.ok(hitTexts.includes("valve"));
  assert.equal(windowed.segments.map((s) => s.text).join(""), windowed.text);
});

test("search results include whereLabel ('frame', 'text', 'caption', 'tag', 'link') and click targets", () => {
  const idx = createDrawingSearchIndex();
  idx.upsert({
    uid: "d1", editTime: 10, pageTitle: "Plant",
    frames: [{ id: "fr1", name: "Sanitation map" }],
    regions: [{ uid: "reg1", caption: "Drain valve 12" }],
    tags: [{ text: "urgent", elementId: "el9" }],
    links: ["Safety"],
  });

  const frameHit = idx.search("sanitation")[0];
  assert.equal(frameHit.match.whereLabel, "frame");
  assert.equal(frameHit.match.text, "Sanitation map");
  assert.equal(frameHit.match.target.frameId, "fr1");

  const capHit = idx.search("drain")[0];
  assert.equal(capHit.match.whereLabel, "caption");
  assert.equal(capHit.match.target.regionUid, "reg1");

  const tagHit = idx.search("urgent")[0];
  assert.equal(tagHit.match.whereLabel, "tag");
  assert.equal(tagHit.match.target.elementId, "el9");

  const linkHit = idx.search("[[Safety]]")[0];
  assert.equal(linkHit.match.whereLabel, "link");
  assert.equal(linkHit.match.text, "[[Safety]]");
});

// ---------------------------------------------------------------- 5. Cache invalidation by editTime & batching

test("cache invalidates by uid + editTime and indexDrawingsInBatches fetches only stale rows in yielding batches of 50", async () => {
  const idx = createDrawingSearchIndex();
  const rows = Array.from({ length: 120 }, (_, i) => ({
    uid: `drw${String(i).padStart(6, "0")}`,
    editTime: 1000 + i,
    pageTitle: `Page ${i}`,
  }));

  const batches = [];
  let yields = 0;
  const fetchBatch = async (chunk) => {
    batches.push(chunk.length);
    return chunk.map((r) => ({
      uid: r.uid,
      editTime: r.editTime,
      pageTitle: r.pageTitle,
      texts: [`Content for ${r.uid}`],
    }));
  };

  const first = await indexDrawingsInBatches(idx, rows, {
    batchSize: INDEX_BATCH_SIZE,
    fetchBatch,
    yieldFn: async () => { yields += 1; },
  });
  assert.deepEqual(batches, [50, 50, 20]);
  assert.equal(yields, 2);
  assert.equal(first.indexed, 120);
  assert.equal(idx.has("drw000005", 1005), true);
  assert.equal(idx.has("drw000005", 9999), false);

  // Second run with no changes fetches 0 batches
  batches.length = 0;
  const second = await indexDrawingsInBatches(idx, rows, { batchSize: INDEX_BATCH_SIZE, fetchBatch });
  assert.deepEqual(batches, []);
  assert.equal(second.indexed, 0);

  // Edit 2 drawings and remove 1 drawing -> only the 2 edited drawings re-index, deleted drawing is pruned
  const updated = rows.slice(1).map((r) => (r.uid === "drw000010" || r.uid === "drw000099"
    ? { ...r, editTime: r.editTime + 500 }
    : r));
  const third = await indexDrawingsInBatches(idx, updated, { batchSize: INDEX_BATCH_SIZE, fetchBatch, prune: true });
  assert.deepEqual(batches, [2]);
  assert.equal(third.indexed, 2);
  assert.equal(idx.get("drw000000"), null);
  assert.equal(idx.has("drw000010", 1510), true);
});

test("resolveMatchElements locates frames, elements, and stored-text matches in a loaded scene", () => {
  const elements = [
    el("f1", "frame", 0, 0, 400, 300, { name: "Sanitation map" }),
    el("rect1", "rectangle", 500, 100, 140, 60, {
      customData: { plexus: { tags: ["qa-check"], note: "Verify pressure" } },
    }),
    el("txt1", "text", 510, 115, 120, 20, { containerId: "rect1", text: "Glycol loop", originalText: "Glycol loop" }),
  ];

  assert.deepEqual(resolveMatchElements(elements, { kind: "frame", frameId: "f1" }).map((e) => e.id), ["f1"]);
  // Stored-text match (elementId: null) resolves to the bound container in the live scene
  assert.deepEqual(
    resolveMatchElements(elements, { kind: "text", elementId: null, matchText: "Glycol loop", terms: ["glycol"] }).map((e) => e.id),
    ["rect1"],
  );
  // Tag fallback resolves to tagged shape
  assert.deepEqual(
    resolveMatchElements(elements, { kind: "tag", elementId: null, matchText: "qa-check", terms: ["qa"] }).map((e) => e.id),
    ["rect1"],
  );
});

// ---------------------------------------------------------------- 6. UI & wiring integration tests

function makeBrowserEnv({
  editor = false,
  drawingRows = [],
  pulledBlocks = {},
  scenes = {},
  regions = {},
} = {}) {
  const doc = new FakeDoc();
  doc.defaultView = { innerWidth: 1200, innerHeight: 800 };
  const main = doc.createElement("div");
  main.className = "roam-main";
  main.getBoundingClientRect = () => ({ left: 240, top: 45, right: 900, bottom: 800, width: 660 });
  doc.body.append(main);
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);

  const log = { pullMany: [], opened: [], whenOpen: [], updates: [], toasts: [] };
  const state = { activeUid: editor ? "open00001" : null };
  const app = {
    state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 },
    getSceneElements: () => scenes[state.activeUid] ?? [],
    getSceneElementsIncludingDeleted: () => scenes[state.activeUid] ?? [],
    updateScene: (patch) => {
      log.updates.push(patch);
      if (patch?.appState) Object.assign(app.state, patch.appState);
    },
  };

  const api = {
    data: {
      q: (query) => (/count \?r/.test(query) ? [] : drawingRows),
      async: {
        pull_many: async (pattern, idents) => {
          log.pullMany.push({ pattern, count: idents.length });
          return idents.map(([, uid]) => pulledBlocks[uid]).filter(Boolean);
        },
      },
    },
    ui: { getFocusedBlock: () => null },
  };

  const env = {
    doc,
    win: {
      localStorage: { getItem: () => null, setItem: () => {} },
      URL: { createObjectURL: (b) => `blob:${b.id}`, revokeObjectURL: () => {} },
      navigator: { platform: "MacIntel" },
    },
    api,
    editor: () => (state.activeUid ? { app, el: canvasEl, outer, drawingUid: state.activeUid } : null),
    need: () => (state.activeUid ? { app, el: canvasEl, outer, drawingUid: state.activeUid } : null),
    all: (a) => a.getSceneElementsIncludingDeleted(),
    live: (a) => a.getSceneElementsIncludingDeleted().filter((e) => !e.isDeleted),
    select: () => true,
    setAppState: () => true,
    insert: () => true,
    apply: () => true,
    toast: (m) => log.toasts.push(m),
    scripted: () => false,
    form: async () => null,
    pick: async () => null,
    newId: () => "n1",
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({
      thumbnail: async () => null,
      open: async (uid, opts) => { log.opened.push({ uid, opts: opts ?? null }); },
      whenOpen: async (uid, opts) => {
        log.whenOpen.push({ uid, opts: opts ?? null });
        state.activeUid = uid;
        return { uid };
      },
    }),
    host: {
      blockInfo: () => null,
      drawing: (uid) => (scenes[uid] ? { elements: scenes[uid] } : null),
      regionsOf: (uid) => regions[uid] ?? [],
    },
    settings: () => ({ animation: "off", zoomCap: 1 }),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };

  return { env, doc, log, state, app };
}

const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tilesOf = (doc) => activePane(doc).findAll("plexus-rb-tile");

test("Search inside drawings… opens Browse focused on Drawings from anywhere, shows snippets, toggles via menu, and glides/pulses on click", async () => {
  const s = makeBrowserEnv({
    editor: false,
    drawingRows: [
      ["drwA00001", 200, "Plant Overview"],
      ["drwB00002", 100, "Packaging"],
    ],
    pulledBlocks: {
      drwA00001: {
        ":block/uid": "drwA00001",
        ":edit/time": 200,
        ":block/string": "{{[[excalidraw]]}} {{-: Text elements in drawing: Check glycol valve}} {{-: Refs in drawing: [[Utilities]]}}",
        ":block/page": { ":node/title": "Plant Overview" },
        ":block/children": [],
      },
      drwB00002: {
        ":block/uid": "drwB00002",
        ":edit/time": 100,
        ":block/string": "{{[[excalidraw]]}} {{-: Text elements in drawing: Filler line}}",
        ":block/page": { ":node/title": "Packaging" },
        ":block/children": [
          {
            ":block/uid": "rcB",
            ":block/string": "{{[[plexus-regions]]}}",
            ":block/order": 0,
            ":block/children": [
              { ":block/uid": "regB00001", ":block/string": "{{[[plexus-region]]: k=area d=drwB00002 ids=boxB pad=10}} Drain cap inspection", ":block/order": 0 },
            ],
          },
        ],
      },
    },
    scenes: {
      drwA00001: [
        el("frSan1", "frame", 600, 400, 320, 200, { name: "Sanitation map" }),
        el("txtGly", "text", 100, 100, 160, 24, { text: "Check glycol valve", originalText: "Check glycol valve" }),
      ],
      drwB00002: [
        el("boxB", "rectangle", 50, 50, 100, 60, { customData: { plexus: { tags: ["#audit"], note: "Quarterly check" } } }),
      ],
    },
  });

  const cleanup = browser.setup(s.env);
  const cmd = browser.commands(s.env).find((r) => r.id === "search-drawings");
  assert.equal(cmd.label, "Search inside drawings…");
  cmd.run({});
  await settle();

  // Opened on Drawings by main window, search input focused, pull_many never reads :block/props
  assert.equal(sidePanelHandle().place(), "main");
  assert.equal(sidePanelHandle().activeTab(), "drawings");
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  assert.equal(s.doc.activeElement, search);
  assert.equal(s.log.pullMany.length, 1);
  assert.equal(s.log.pullMany[0].pattern, DRAWING_INDEX_PULL);
  assert.equal(s.log.pullMany[0].pattern.includes(":block/props"), false);

  // Search for a frame name -> shows "frame: Sanitation map" with highlighted <mark>
  search.value = "sanitation";
  fire(search, "input", {});
  assert.equal(tilesOf(s.doc).length, 1);
  const snip = tilesOf(s.doc)[0].findAll("plexus-rb-snippet")[0];
  assert.equal(snip.hidden, false);
  assert.equal(textOf(snip), "frame: Sanitation map");
  assert.deepEqual(snip.findAll("plexus-rb-mark").map((m) => m.textContent), ["Sanitation"]);

  // Shift+click opens in the sidebar and glides+pulses to the frame
  fire(tilesOf(s.doc)[0].findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  await settle();
  assert.deepEqual(s.log.whenOpen.at(-1), { uid: "drwA00001", opts: { sidebar: true } });
  assert.ok(s.log.updates.length > 0, "camera moved to matching frame");
  assert.ok(s.doc.body.findAll("plexus-pg-pulse").length >= 1, "pulse ring rendered");

  // Search for a region caption -> click opens region directly (glide + pulse)
  search.value = "drain cap";
  fire(search, "input", {});
  assert.equal(tilesOf(s.doc).length, 1);
  assert.equal(textOf(tilesOf(s.doc)[0].findAll("plexus-rb-snippet")[0]), "caption: Drain cap inspection");
  fire(tilesOf(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
  await settle();
  assert.deepEqual(s.log.opened.at(-1), { uid: "regB00001", opts: { region: true } });

  // Search box menu toggle: "Search inside drawings" starts ON, toggling OFF restricts to title/page only
  const menuBtn = activePane(s.doc).findAll("plexus-rb-search-menu")[0];
  fire(menuBtn, "click", {});
  const toggleItem = activePane(s.doc).findAll("plexus-rb-smenu-item")[0];
  assert.equal(toggleItem.getAttribute("aria-checked"), "true");
  assert.equal(toggleItem.findAll("plexus-rb-smenu-label")[0].textContent, "Search inside drawings");
  fire(toggleItem, "click", {});
  // Now "drain cap" no longer matches Packaging (title-only mode)
  assert.equal(tilesOf(s.doc).length, 0);

  // Cleanup leaves no panel and no leaked listeners on doc
  const beforeClose = countListeners(s.doc);
  cleanup();
  closeSidePanel();
  assert.equal(panelOf(s.doc), undefined);
  assert.ok(countListeners(s.doc) <= beforeClose);
});

// ---------------------------------------------------------------- 7. 500-drawing benchmark

test("benchmark: building index for 500 synthetic drawings (< 1.5 s) and querying (< 50 ms per query)", async () => {
  const words = [
    "sanitation", "drain", "valve", "pasteurizer", "filler", "blend", "zone", "swab",
    "haccp", "allergen", "glycol", "steam", "tank", "pump", "sensor", "airflow",
    "packaging", "pallet", "audit", "capa",
  ];
  const rows = Array.from({ length: 500 }, (_, i) => ({
    uid: `drw${String(i).padStart(6, "0")}`,
    editTime: 1_700_000_000_000 + i * 1000,
    pageTitle: `Facility ${words[i % words.length]} ${i}`,
  }));

  const idx = createDrawingSearchIndex();
  const buildStart = performance.now();
  await indexDrawingsInBatches(idx, rows, {
    batchSize: INDEX_BATCH_SIZE,
    fetchBatch: async (chunk) => chunk.map((r, j) => {
      const n = Number(r.uid.slice(3)) + j * 0;
      const w1 = words[(n * 3) % words.length];
      const w2 = words[(n * 7) % words.length];
      const w3 = words[(n * 11) % words.length];
      return {
        uid: r.uid,
        editTime: r.editTime,
        pageTitle: r.pageTitle,
        string: `{{[[excalidraw]]}} {{-: Text elements in drawing: Check ${w1} ${w2} line ${n}; Inspect ${w3} station}} {{-: Refs in drawing: [[${words[n % 10]}]]}}`,
        frames: [
          { id: `fr-${n}-1`, name: `${w2} map ${n}` },
          { id: `fr-${n}-2`, name: `Overview ${w3}` },
        ],
        regions: [
          { uid: `reg${String(n).padStart(6, "0")}`, caption: `Site ${n} ${w1} swab` },
        ],
        tags: [{ text: `#${words[(n + 2) % 10]}`, elementId: `el-${n}` }],
        notes: [{ text: `Calibration note for ${w2} sensor ${n}`, elementId: `el-${n}` }],
      };
    }),
  });
  const buildMs = performance.now() - buildStart;
  assert.equal(idx.size(), 500);
  assert.ok(buildMs < 1500, `building 500-drawing index took ${buildMs.toFixed(1)} ms (budget < 1500 ms)`);

  // Warm up JIT
  idx.search("sanitation");

  const queries = [
    "sanitation",
    "drain valve",
    '"glycol station"',
    "#haccp pump",
    "[[zone]] calibration",
    "teurizer", // mid-word substring fallback
    "overview sensor",
  ];

  let worstMs = 0;
  for (const q of queries) {
    let best = Infinity;
    for (let run = 0; run < 5; run += 1) {
      const t0 = performance.now();
      const hits = idx.search(q);
      const dt = performance.now() - t0;
      if (dt < best) best = dt;
      assert.ok(Array.isArray(hits));
    }
    if (best > worstMs) worstMs = best;
  }
  assert.ok(worstMs < 50, `querying 500 drawings took ${worstMs.toFixed(2)} ms (budget < 50 ms)`);
});
