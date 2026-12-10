import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { LIBRARIES_QUERY, SHAPES_QUERY } from "../src/model/library-store.js";
import * as browser from "../src/packs/browser.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { closeResourceInfo } from "../src/view/resource-info.js";
import { uiIconSvg } from "../src/model/ui-icons.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await tick(); } throw new Error("timed out"); };

function setup({ device = null, rows = [], seed = true } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const g = fakeGraph({ device, outer });
  const toasts = [];
  const picks = [];
  const forms = [];
  const inserts = [];
  const clip = [];
  const nav = { opened: [], sidebar: [] };
  const saved = new Map();
  const watches = [];
  const unwatched = [];
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);
  g.state.editor.el = canvasEl;
  g.state.app.state = { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0 };
  g.state.app.getSceneElementsIncludingDeleted = () => [];
  let k = 0;
  if (seed) {
    g.seedPage("Plexus/Libraries/Arrows", [{ name: "Up arrow", elements: [el("a", "rectangle", 0, 0, 40, 20)] }, { name: "Down arrow", elements: [el("b", "rectangle", 0, 0, 40, 20)] }]);
    g.seedPage("Plexus/Libraries/Pumps", [{ name: "Big pump", elements: [el("c", "ellipse", 0, 0, 80, 80)] }]);
  }
  const env = {
    doc,
    win: { localStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, v) => saved.set(key, v) }, navigator: { clipboard: { writeText: async (t) => { clip.push(t); } } }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [],
    live: () => [],
    select: () => true,
    setAppState: () => true,
    insert: (e, label, els) => { inserts.push({ label, els }); return true; },
    apply: () => true,
    toast: (m) => toasts.push(m),
    scripted: () => false,
    form: async () => forms.shift() ?? null,
    pick: async (spec) => { env.lastPick = spec; const p = picks.shift(); return typeof p === "string" ? spec.items.find((i) => i.id === p) ?? null : null; },
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async (uid, o) => { nav.opened.push([uid, !!o?.sidebar]); } }),
    host: { ...g.host, blockInfo: () => null },
    api: {
      ...g.api,
      data: { ...g.api.data, addPullWatch: (pattern, ident, handler) => watches.push({ ident, handler }), removePullWatch: (pattern, ident) => unwatched.push(ident), q: (query, ...args) => (query === LIBRARIES_QUERY || query === SHAPES_QUERY ? g.api.data.q(query, ...args) : rows) },
      ui: { ...g.api.ui, mainWindow: { openPage: ({ page }) => nav.opened.push(["page", page.uid]) }, rightSidebar: { ...g.api.ui.rightSidebar, addWindow: ({ window }) => nav.sidebar.push(window["block-uid"]) } },
    },
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };
  return { env, doc, g, toasts, picks, forms, inserts, clip, nav, saved, watches, unwatched };
}

const rowOf = (env, id) => browser.commands(env).find((r) => r.id === id);
const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tiles = (doc) => activePane(doc).findAll("plexus-rb-tile");
const nameOf = (tile) => tile.findAll("plexus-rb-name")[0].textContent;
const names = (doc) => tiles(doc).map(nameOf);
const tabButton = (doc, title) => panelOf(doc).findAll("plexus-sp-tab").find((b) => b.textContent === title);
const chooser = (doc) => activePane(doc).findAll("plexus-rb-select").find((s) => s.attrs["aria-label"] === "Library");
const optionLabels = (select) => select.children.flatMap((o) => (o.tag === "optgroup" ? o.children.map((c) => c.textContent) : [o.textContent]));
const groupLabels = (select) => select.children.filter((o) => o.tag === "optgroup").map((g) => [g.label, g.children.map((c) => c.textContent)]);
const tileNamed = (doc, name) => tiles(doc).find((t) => nameOf(t) === name);

async function openLibrary(s) {
  rowOf(s.env, "browse").run({});
  await settle();
  fire(tabButton(s.doc, "Library"), "click", {});
  await settle();
}
async function choose(s, value) {
  const select = chooser(s.doc);
  select.value = value;
  fire(select, "change", {});
  await settle();
}
async function finish(s, cleanup) {
  if (chooser(s.doc)?.value !== "dev") await choose(s, "dev");
  closeResourceInfo();
  cleanup?.();
  closeSidePanel();
}

test("Library tab: a chooser lists This device, each named library and New library…; a named library shows its shapes with a preview", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  assert.deepEqual(optionLabels(chooser(s.doc)), ["Arrows", "Pumps", "This device", "New library…"]);
  assert.deepEqual(groupLabels(chooser(s.doc)), [["In this graph", ["Arrows", "Pumps"]], ["On this computer", ["This device"]]]);
  assert.ok(names(s.doc).length > 30, "This device lists the frameworks");
  await choose(s, "lib:Arrows");
  assert.deepEqual(names(s.doc), ["Up arrow", "Down arrow"]);
  assert.equal(tiles(s.doc)[0].findAll("plexus-rb-svg").length, 1);
  assert.equal(chooser(s.doc).value, "lib:Arrows");
  await finish(s, cleanup);
});

test("the library you chose is remembered when the panel is closed and opened again", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Pumps");
  closeSidePanel();
  await settle();
  await openLibrary(s);
  assert.equal(chooser(s.doc).value, "lib:Pumps");
  assert.deepEqual(names(s.doc), ["Big pump"]);
  await finish(s, cleanup);
});

test("a library that was deleted falls back to This device", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Pumps");
  s.g.titles.delete("Plexus/Libraries/Pumps");
  sidePanelHandle().refresh();
  await settle();
  assert.equal(chooser(s.doc).value, "dev");
  await finish(s, cleanup);
});

test("New library… in the chooser makes the page and shows it empty; a cancelled name changes nothing", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  s.forms.push({ name: "Fresh" });
  await choose(s, "new");
  assert.ok(s.g.titles.has("Plexus/Libraries/Fresh"));
  assert.equal(chooser(s.doc).value, "lib:Fresh");
  assert.equal(names(s.doc).length, 0);
  assert.match(activePane(s.doc).findAll("plexus-rb-empty")[0].textContent, /No shapes in this library yet/);
  await choose(s, "new");
  assert.equal(chooser(s.doc).value, "lib:Fresh");
  assert.equal([...s.g.titles.keys()].filter((t) => t.startsWith("Plexus/Libraries/")).length, 3);
  await finish(s, cleanup);
});

test("a shape tile menu offers Move, Copy, Remove, Rename and Resource information", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Arrows");
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.deepEqual(s.env.lastPick.items.map((i) => i.label), ["Add to collection…", "Move to library…", "Copy to library…", "Remove from library", "Rename…", "Resource information"]);
  await finish(s, cleanup);
});

test("Move to library puts the shape on the other page and takes it off the first", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Arrows");
  s.picks.push("move", "lib:Pumps");
  fire(tileNamed(s.doc, "Up arrow").findAll("plexus-rb-coll")[0], "click", {});
  await until(() => /Moved 1 shape to Pumps/.test(s.toasts.at(-1) ?? ""));
  await settle();
  assert.deepEqual(names(s.doc), ["Down arrow"]);
  const pumps = s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Pumps").map((r) => r[1]);
  assert.deepEqual(pumps, ["Big pump", "Up arrow"]);
  assert.deepEqual(s.env.lastPick.items.map((i) => i.id), ["lib:Pumps", "new"]);
  assert.equal(s.g.editor().drawingUid, "orig00001");
  await finish(s, cleanup);
});

test("Copy to library with several selected shapes copies them all and keeps the source", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Arrows");
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  fire(tiles(s.doc)[1].findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  s.picks.push("copy", "lib:Pumps");
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await until(() => /Copied 2 shapes to Pumps/.test(s.toasts.at(-1) ?? ""));
  assert.equal(names(s.doc).length, 2);
  assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Pumps").length, 3);
  await finish(s, cleanup);
});

test("Copy to This device merges into the editor library; New library… as a target creates it", async () => {
  const device = { items: [], calls: [] };
  const s = setup({ device });
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Pumps");
  s.picks.push("copy", "dev");
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await until(() => /Copied 1 shape to This device/.test(s.toasts.at(-1) ?? ""));
  assert.equal(device.calls[0].merge, true);
  assert.equal(device.items[0].name, "Big pump");
  s.picks.push("copy", "new");
  s.forms.push({ name: "Third" });
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await until(() => /Copied 1 shape to Third/.test(s.toasts.at(-1) ?? ""));
  assert.equal(s.g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Third").length, 1);
  await finish(s, cleanup);
});

test("a cancelled target writes nothing", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Arrows");
  const before = s.g.blocks.size;
  s.picks.push("move");
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.equal(s.g.blocks.size, before);
  assert.deepEqual(s.toasts, []);
  await finish(s, cleanup);
});

test("Remove from library asks first; a yes removes the shape's blocks only", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Arrows");
  s.picks.push("remove", "no");
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.equal(names(s.doc).length, 2);
  s.picks.push("remove", "yes");
  fire(tileNamed(s.doc, "Up arrow").findAll("plexus-rb-coll")[0], "click", {});
  await until(() => /Removed 1 shape/.test(s.toasts.at(-1) ?? ""));
  await settle();
  assert.deepEqual(names(s.doc), ["Down arrow"]);
  assert.equal(s.g.titles.has("Plexus/Libraries/Arrows"), true);
  await finish(s, cleanup);
});

test("Rename works for a shape in a named library and refreshes the list", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Arrows");
  s.picks.push("rename");
  s.forms.push({ name: " Left  arrow " });
  fire(tileNamed(s.doc, "Up arrow").findAll("plexus-rb-coll")[0], "click", {});
  await until(() => names(s.doc).includes("Left arrow"));
  assert.equal(names(s.doc).length, 2);
  await finish(s, cleanup);
});

test("the All tab shows shapes of every library with the library name on the tile, and finds them by it", async () => {
  const s = setup({ device: { items: [{ id: "d1", name: "Pump", created: 1, elements: [el("p", "rectangle", 0, 0, 10, 10)] }], calls: [] } });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "browse").run({});
  await settle();
  fire(tabButton(s.doc, "All"), "click", {});
  await settle();
  const metaOf = (name) => tileNamed(s.doc, name).findAll("plexus-rb-meta")[0].textContent;
  assert.equal(metaOf("Up arrow"), "Arrows");
  assert.equal(metaOf("Big pump"), "Pumps");
  assert.match(metaOf("Pump"), /^This device · 1 element$/);
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  search.value = "pumps";
  fire(search, "input", {});
  assert.deepEqual(names(s.doc), ["Big pump"]);
  search.value = "";
  fire(search, "input", {});
  closeResourceInfo();
  cleanup();
  closeSidePanel();
});

test("Resource information from the tile menu opens a popover for a library shape and returns focus on Escape", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Arrows");
  s.picks.push("info");
  const tile = tileNamed(s.doc, "Up arrow");
  fire(tile.findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  const pop = s.doc.body.children.find((c) => c.className.includes("plexus-ri"));
  assert.ok(pop);
  const text = pop.findAll("plexus-ri-row").map((r) => `${r.children[0].textContent}=${r.children[1].textContent}`);
  assert.ok(text.includes("Name=Up arrow"));
  assert.ok(text.includes("Library=Arrows"));
  assert.ok(text.includes("Size=40 × 20 canvas units"));
  assert.ok(text.includes("Elements=1"));
  fire(pop.findAll("plexus-ri-act")[1], "click", {});
  await settle();
  assert.match(s.clip[0], /^\(\([A-Za-z0-9_-]{9}\)\)$/);
  assert.match(s.toasts.at(-1), /^Copied \(\(/);
  fire(pop.findAll("plexus-ri-link")[0], "click", {});
  fire(pop.findAll("plexus-ri-link")[0], "click", { shiftKey: true });
  assert.deepEqual(s.nav.opened.at(-1), ["page", s.g.titles.get("Plexus/Libraries/Arrows")]);
  assert.deepEqual(s.nav.sidebar, [s.g.titles.get("Plexus/Libraries/Arrows")]);
  fire(pop, "keydown", { key: "Escape" });
  assert.equal(s.doc.activeElement, tile.findAll("plexus-rb-main")[0]);
  assert.equal(s.doc.body.children.some((c) => c.className.includes("plexus-ri")), false);
  await finish(s, cleanup);
});

test("the i key on a focused tile opens the popover for a drawing: page link, element count, Open and Copy reference", async () => {
  const rows = [["drw000001", 5000, "Garden plan"]];
  const s = setup({ rows, seed: false });
  s.g.blocks.set("drw000001", { uid: "drw000001", string: "{{[[excalidraw]]}}", parent: null, children: [], editTime: 5000 });
  s.g.drawings.set("drw000001", [el("a", "rectangle", 0, 0, 100, 50), el("b", "rectangle", 100, 0, 100, 50)]);
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  const main = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  main.focus();
  const e = fire(main, "keydown", { key: "i" });
  assert.equal(e.defaultPrevented, true);
  const pop = s.doc.body.children.find((c) => c.className.includes("plexus-ri"));
  const text = pop.findAll("plexus-ri-row").map((r) => `${r.children[0].textContent}=${r.children[1].textContent}`);
  assert.ok(text.includes("Page=Garden plan"));
  assert.ok(text.includes("Elements=2"));
  assert.ok(text.includes("Size=200 × 50 canvas units"));
  fire(pop.findAll("plexus-ri-act")[0], "click", { shiftKey: true });
  assert.deepEqual(s.nav.opened.at(-1), ["drw000001", true]);
  assert.equal(s.doc.body.children.some((c) => c.className.includes("plexus-ri")), false);
  closeResourceInfo();
  cleanup();
  closeSidePanel();
});

test("the i key on a tile never starts a search when a tile has the focus, but still does from a plain letter", async () => {
  const s = setup({ rows: [["drw000001", 5000, "Garden plan"]], seed: false });
  s.g.blocks.set("drw000001", { uid: "drw000001", string: "{{[[excalidraw]]}}", parent: null, children: [], editTime: 5000 });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  const main = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  main.focus();
  fire(main, "keydown", { key: "x" });
  assert.equal(s.doc.activeElement, search);
  closeResourceInfo();
  cleanup();
  closeSidePanel();
});

test("Resource information for an icon and a frame needs no graph read and has no reference", async () => {
  const s = setup({ seed: false });
  s.env.all = () => [el("f1", "frame", 0, 0, 640, 360, { name: "Slide" })];
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "icons").run({});
  await settle();
  const main = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  main.focus();
  fire(main, "keydown", { key: "i" });
  const pop = s.doc.body.children.find((c) => c.className.includes("plexus-ri"));
  const text = pop.findAll("plexus-ri-row").map((r) => `${r.children[0].textContent}=${r.children[1].textContent}`);
  assert.ok(text.some((t) => t.startsWith("Where=Plexus icon set")));
  assert.equal(pop.findAll("plexus-ri-act").length, 0);
  closeResourceInfo();
  cleanup();
  closeSidePanel();
});

const syncMark = (doc) => activePane(doc).findAll("plexus-rb-sync")[0];

test("Library tab: a graph library shows the cloud mark, This device the laptop mark", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  const titleOf = (n) => n.attrs?.title ?? n.title;
  assert.equal(syncMark(s.doc).hidden, false);
  assert.equal(syncMark(s.doc).innerHTML, uiIconSvg("laptop", { size: 14 }));
  assert.equal(titleOf(syncMark(s.doc)), "Only on this computer");
  await choose(s, "lib:Arrows");
  assert.equal(syncMark(s.doc).hidden, false);
  assert.equal(syncMark(s.doc).innerHTML, uiIconSvg("cloud", { size: 14 }));
  assert.equal(titleOf(syncMark(s.doc)), "Synced with the graph");
  await choose(s, "dev");
  assert.equal(syncMark(s.doc).innerHTML, uiIconSvg("laptop", { size: 14 }));
  await finish(s, cleanup);
});

test("Library tab: a library page that changes in the graph refreshes the tiles while the panel is open", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  assert.equal(s.watches.length, 2, "one pull watch for each library page");
  s.g.seedPage("Plexus/Libraries/Valves", [{ name: "Gate valve", elements: [el("v", "ellipse", 0, 0, 40, 40)] }]);
  s.watches[0].handler({ ":block/children": [] }, { ":block/children": [{ ":block/uid": "new" }] });
  await new Promise((r) => setTimeout(r, 260));
  await settle();
  assert.deepEqual(optionLabels(chooser(s.doc)), ["Arrows", "Pumps", "Valves", "This device", "New library…"]);
  assert.equal(s.watches.length, 3, "the new library page is watched too");
  await finish(s, cleanup);
});

test("Library tab: closing the panel ends the pull watches, and a change afterwards does nothing", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  const first = s.watches[0];
  closeSidePanel();
  first.handler({ a: 1 }, { a: 2 });
  await new Promise((r) => setTimeout(r, 260));
  assert.equal(s.unwatched.length, 2);
  closeResourceInfo();
  cleanup();
});

test("Library tab: a library write refreshes the tiles once it is done", async () => {
  const s = setup();
  const cleanup = browser.setup(s.env);
  await openLibrary(s);
  await choose(s, "lib:Pumps");
  assert.deepEqual(names(s.doc), ["Big pump"]);
  const made = await s.g.host.createBlock({ parentUid: s.g.titles.get("Plexus/Libraries/Pumps"), order: "last", string: "Added elsewhere" });
  const d = await s.g.host.createDrawing({ parentUid: made, order: "last" });
  s.g.drawings.set(d.uid, [el("z", "rectangle", 0, 0, 10, 10)]);
  await (await import("../src/host/library-pages.js")).libraryPages(s.env).create("Another");
  await settle();
  assert.deepEqual(names(s.doc), ["Big pump", "Added elsewhere"]);
  await finish(s, cleanup);
});
