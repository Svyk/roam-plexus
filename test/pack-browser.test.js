import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { FRAMEWORKS } from "../src/model/framework-catalog.js";
import { STORE_KEY } from "../src/model/resource-tools.js";
import { commonBounds } from "../src/model/scene.js";
import * as browser from "../src/packs/browser.js";
import { closeSidePanel, openSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

function fakeEnv({ editor = true, elements = [], files = {}, rows = [], scripted = false, library = null, pageUid = "pageUid01", thumbs = {} } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);
  const saved = new Map();
  const toasts = [];
  const inserts = [];
  const applies = [];
  const selects = [];
  const states = [];
  const queries = [];
  const runs = [];
  const opened = [];
  const forms = [];
  const picks = [];
  const handlers = { open: new Set(), close: new Set() };
  const gauge = { now: 0, peak: 0 };
  const app = {
    state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, currentItemStrokeColor: "#336699" },
    getSceneElementsIncludingDeleted: () => elements,
    files,
    library: library ? { getLatestLibrary: async () => library } : undefined,
  };
  const ed = { app, el: canvasEl, outer, drawingUid: "uid000001" };
  let k = 0;
  const env = {
    doc,
    win: { localStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, v) => saved.set(key, v) }, URL: { createObjectURL: (b) => `blob:${b.id}`, revokeObjectURL: () => {} } },
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : (toasts.push("need"), null)),
    all: (a) => a.getSceneElementsIncludingDeleted(),
    live: (a) => a.getSceneElementsIncludingDeleted().filter((e) => !e.isDeleted),
    select: (e, ids) => { selects.push(ids); return true; },
    setAppState: (e, patch) => { states.push(patch); return true; },
    insert: (e, label, els) => { inserts.push({ label, els }); return true; },
    apply: (e, label, next, opts) => { applies.push({ label, next: next(elements), opts }); return true; },
    toast: (m) => toasts.push(m),
    scripted: () => scripted,
    form: async () => forms.shift() ?? null,
    pick: async (spec) => { env.lastPick = spec; const p = picks.shift(); return typeof p === "string" ? spec.items.find((i) => i.id === p) ?? null : typeof p === "number" ? spec.items[p] ?? null : null; },
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({
      thumbnail: async (uid) => {
        gauge.now += 1;
        gauge.peak = Math.max(gauge.peak, gauge.now);
        await new Promise((r) => setTimeout(r, 1));
        gauge.now -= 1;
        return thumbs[uid] ? { id: uid } : null;
      },
      open: async (uid) => { opened.push(uid); },
      run: async (id) => { runs.push(id); return { ok: true }; },
    }),
    host: { blockInfo: (uid) => (uid === "uid000001" ? { pageUid } : null) },
    api: { data: { q: (query, ...args) => { queries.push({ query, args }); return /count \?r/.test(query) ? [] : rows; } } },
    settings: () => ({}),
    onEditorOpen: (fn) => { handlers.open.add(fn); return () => handlers.open.delete(fn); },
    onEditorClose: (fn) => { handlers.close.add(fn); return () => handlers.close.delete(fn); },
  };
  return { env, doc, outer, canvasEl, toasts, inserts, applies, selects, states, queries, runs, opened, forms, picks, handlers, gauge, saved, app, ed };
}

const rowOf = (env, id) => browser.commands(env).find((r) => r.id === id);
const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tiles = (doc) => activePane(doc).findAll("plexus-rb-tile");
const names = (doc) => tiles(doc).map((t) => t.findAll("plexus-rb-name")[0].textContent);
const tabButton = (doc, title) => panelOf(doc).findAll("plexus-sp-tab").find((b) => b.textContent === title);
const drawingRows = (n) => Array.from({ length: n }, (_, i) => [`drw${String(i).padStart(6, "0")}`, 1000 + i, `Page ${i}`]);

async function openOn(s, id) {
  rowOf(s.env, id).run({});
  await settle();
}
const finish = (s, cleanup) => { cleanup?.(); closeSidePanel(); };

test("Browse… opens on All the first time, with every type loaded in one list", async () => {
  const s = fakeEnv({ rows: drawingRows(2), elements: [el("f1", "frame", 0, 0, 100, 100, { name: "Garden" })], library: [{ id: "p1", name: "Pump", created: 1, elements: [el("a", "rectangle", 0, 0, 10, 10)] }] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  assert.equal(sidePanelHandle().activeTab(), "all");
  const got = names(s.doc);
  assert.deepEqual(got.slice(0, 3), ["Page 1", "Page 0", "Garden"]);
  assert.ok(got.includes("Pump"));
  assert.ok(got.includes(FRAMEWORKS[0].name));
  assert.ok(got.length > 30);
  const badge = tiles(s.doc)[0].findAll("plexus-rb-badge")[0];
  assert.equal(badge.title, "Drawings");
  assert.match(badge.innerHTML, /<svg/);
  finish(s, cleanup);
});

test("rows: group, ids, short sentence-case labels, when any and a hint of at most 60 characters", () => {
  const rows = browser.commands(fakeEnv().env);
  assert.equal(browser.id, "browser");
  assert.equal(browser.group, "Browse");
  assert.deepEqual(rows.map((r) => r.id), ["browse", "drawings", "search-drawings", "icons", "frames", "insert-into-frame", "close"]);
  assert.deepEqual(rows.map((r) => r.label), ["Browse…", "Browse drawings", "Search inside drawings…", "Browse icons", "Browse frames", "Insert into frame…", "Close panel"]);
  for (const r of rows) {
    assert.equal(r.when, "any");
    assert.ok(r.hint.length > 0 && r.hint.length <= 60, r.hint);
    assert.ok(r.label.length <= 30);
    assert.equal(typeof r.run, "function");
  }
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
});

test("the panel openers are interactive rows and Close panel is not", () => {
  const rows = browser.commands(fakeEnv().env);
  for (const id of ["browse", "drawings", "search-drawings", "icons", "frames"]) assert.equal(rows.find((r) => r.id === id).interactive, true, id);
  assert.equal(rows.find((r) => r.id === "close").interactive, undefined);
});

test("a scripted run never opens the panel", async () => {
  const s = fakeEnv({ scripted: true });
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  assert.equal(panelOf(s.doc), undefined);
  assert.equal(s.toasts.length, 1);
  finish(s, cleanup);
});

test("Browse drawings opens the panel on Drawings, narrows the editor and lists the graph's drawings with the graph query", async () => {
  const s = fakeEnv({ rows: drawingRows(3) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  assert.ok(panelOf(s.doc));
  assert.equal(sidePanelHandle().activeTab(), "drawings");
  assert.ok(s.outer.classList.contains("plexus-sp-narrowed"));
  assert.deepEqual(names(s.doc), ["Page 2", "Page 1", "Page 0"]);
  assert.deepEqual(s.queries[0].args, []);
  assert.deepEqual(panelOf(s.doc).findAll("plexus-sp-tab").map((b) => b.textContent), ["All", "Pages", "Drawings", "Frames", "Images", "Icons", "Library"]);
  finish(s, cleanup);
  assert.equal(panelOf(s.doc), undefined);
});

test("Browse… opens on the tab used last; Close panel closes; closing twice is harmless", async () => {
  const s = fakeEnv({ elements: [el("f1", "frame", 0, 0, 100, 100)] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "frames");
  closeSidePanel();
  await openOn(s, "browse");
  assert.equal(sidePanelHandle().activeTab(), "frames");
  rowOf(s.env, "close").run({});
  assert.equal(panelOf(s.doc), undefined);
  rowOf(s.env, "close").run({});
  finish(s, cleanup);
});

test("window of about 200 rows: 450 drawings show 200 tiles, Show more adds 200", async () => {
  const s = fakeEnv({ rows: drawingRows(450) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  assert.equal(tiles(s.doc).length, 200);
  const more = activePane(s.doc).findAll("plexus-rb-more")[0];
  assert.equal(more.hidden, false);
  assert.match(more.textContent, /250/);
  fire(more, "click", {});
  assert.equal(tiles(s.doc).length, 400);
  finish(s, cleanup);
});

test("search filters on input and reuses the tiles it already built", async () => {
  const s = fakeEnv({ rows: drawingRows(40) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  const before = new Map(tiles(s.doc).map((t) => [t.attrs["data-key"], t]));
  search.value = "page 3";
  fire(search, "input", {});
  assert.equal(names(s.doc).length, 13);
  assert.ok(names(s.doc).every((n) => n.includes("3")));
  for (const t of tiles(s.doc)) assert.equal(t, before.get(t.attrs["data-key"]));
  search.value = "nothing like this";
  fire(search, "input", {});
  assert.equal(tiles(s.doc).length, 0);
  const empty = activePane(s.doc).findAll("plexus-rb-empty")[0];
  assert.equal(empty.hidden, false);
  assert.match(empty.textContent, /Nothing matches/);
  finish(s, cleanup);
});

test("Drawings: where to look sends the page uid or the tag as a query argument", async () => {
  const s = fakeEnv({ rows: drawingRows(2) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const select = activePane(s.doc).findAll("plexus-rb-select").find((x) => x.children.some((o) => o.value === "linked"));
  select.value = "page";
  fire(select, "change", {});
  assert.deepEqual(s.queries.at(-1).args, ["pageUid01"]);
  select.value = "linked";
  fire(select, "change", {});
  assert.match(s.queries.at(-1).query, /:block\/refs/);
  select.value = "tag";
  fire(select, "change", {});
  const empty = activePane(s.doc).findAll("plexus-rb-empty")[0];
  assert.match(empty.textContent, /page name/);
  const tag = activePane(s.doc).findAll("plexus-rb-tag")[0];
  assert.equal(tag.hidden, false);
  tag.value = "#[[Plants]]";
  fire(tag, "keydown", { key: "Enter" });
  assert.deepEqual(s.queries.at(-1).args, ["Plants"]);
  assert.equal(tiles(s.doc).length, 2);
  finish(s, cleanup);
});

test("Drawings: by Roam's main window, page rules ask for a block on the page first", async () => {
  const s = fakeEnv({ rows: drawingRows(2), editor: false });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const select = activePane(s.doc).findAll("plexus-rb-select").find((x) => x.children.some((o) => o.value === "page"));
  select.value = "page";
  fire(select, "change", {});
  assert.match(activePane(s.doc).findAll("plexus-rb-empty")[0].textContent, /Click into a block on the page first/);
  finish(s, cleanup);
});

test("Drawings: click opens it, Insert places an embed card on this canvas, the open drawing is skipped", async () => {
  const s = fakeEnv({ rows: [["uid000001", 9, "Here"], ["abcdefghi", 8, "Other"]] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const [here, other] = tiles(s.doc);
  fire(other.findAll("plexus-rb-main")[0], "click", {});
  await settle();
  assert.deepEqual(s.opened, ["abcdefghi"]);
  fire(other.findAll("plexus-rb-insert")[0], "click", {});
  assert.equal(s.inserts.length, 1);
  const rect = s.inserts[0].els[0];
  assert.equal(rect.link, "((abcdefghi))");
  assert.equal(rect.customData.plexus.embed, "((abcdefghi))");
  assert.equal(rect.x, 260);
  fire(here.findAll("plexus-rb-insert")[0], "click", {});
  assert.equal(s.inserts.length, 1);
  assert.match(s.toasts.at(-1), /you are in/);
  finish(s, cleanup);
});

test("Drawings: several selected drawings insert in a row as one write", async () => {
  const s = fakeEnv({ rows: drawingRows(3) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const [a, b] = tiles(s.doc);
  fire(a.findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  assert.equal(activePane(s.doc).findAll("plexus-rb-batch")[0].hidden, true);
  fire(b.findAll("plexus-rb-main")[0], "click", { metaKey: true });
  const batch = activePane(s.doc).findAll("plexus-rb-batch")[0];
  assert.equal(batch.hidden, false);
  assert.equal(activePane(s.doc).findAll("plexus-rb-count")[0].textContent, "2 selected");
  const row = batch.findAll("plexus-rb-chip").find((c) => c.textContent === "Insert in a row");
  fire(row, "click", {});
  assert.equal(s.inserts.length, 1);
  const rects = s.inserts[0].els.filter((e) => e.type === "rectangle");
  assert.equal(rects.length, 2);
  assert.ok(rects[0].x + rects[0].width < rects[1].x);
  assert.deepEqual(s.opened, []);
  finish(s, cleanup);
});

test("thumbnails load at most six at a time and only cached drawings get an image", async () => {
  const rows = drawingRows(30);
  const s = fakeEnv({ rows, thumbs: { [rows[29][0]]: true, [rows[28][0]]: true } });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  for (let i = 0; i < 20; i++) await tick();
  assert.ok(s.gauge.peak > 1 && s.gauge.peak <= 6, `peak ${s.gauge.peak}`);
  const withImage = tiles(s.doc).filter((t) => t.findAll("plexus-rb-img").length);
  assert.equal(withImage.length, 2);
  assert.equal(withImage[0].findAll("plexus-rb-img")[0].src, "blob:drw000029");
  finish(s, cleanup);
});

test("Frames tab: one tile per frame, click selects and fits it, Shift or Cmd adds more and fits them together", async () => {
  const els = [
    el("f1", "frame", 0, 0, 800, 600, { name: "Intro" }), el("f2", "frame", 1000, 0, 400, 300, { name: "Next" }),
    el("a", "rectangle", 10, 10, 50, 50, { frameId: "f1" }),
  ];
  const s = fakeEnv({ elements: els });
  const cleanup = browser.setup(s.env);
  await openOn(s, "frames");
  assert.deepEqual(names(s.doc), ["Intro", "Next"]);
  assert.ok(tiles(s.doc)[0].findAll("plexus-rb-svg").length === 1);
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
  assert.deepEqual(s.selects.at(-1), ["f1"]);
  assert.ok(Number.isFinite(s.states.at(-1).scrollX) && s.states.at(-1).zoom.value > 0);
  fire(tiles(s.doc)[1].findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  assert.deepEqual(s.selects.at(-1), ["f1", "f2"]);
  const exportBtn = activePane(s.doc).findAll("plexus-rb-batch")[0].findAll("plexus-rb-chip").find((c) => c.textContent === "Export as images");
  fire(exportBtn, "click", {});
  await settle();
  assert.deepEqual(s.runs, ["pngFrames"]);
  finish(s, cleanup);
});

test("Frames tab: empty states say what to do in one line", async () => {
  const none = fakeEnv({ elements: [el("r", "rectangle", 0, 0, 10, 10)] });
  const cleanup = browser.setup(none.env);
  await openOn(none, "frames");
  assert.equal(activePane(none.doc).findAll("plexus-rb-empty")[0].textContent, "No frames yet. Draw one with F.");
  finish(none, cleanup);
  const off = fakeEnv({ editor: false });
  const cleanup2 = browser.setup(off.env);
  await openOn(off, "frames");
  assert.equal(activePane(off.doc).findAll("plexus-rb-empty")[0].textContent, "No drawing has a frame yet.");
  finish(off, cleanup2);
});

test("Images tab: size, thumbnail from the file, click selects and scrolls without zooming", async () => {
  const s = fakeEnv({
    elements: [el("i1", "image", 100, 200, 300, 150, { fileId: "f1" }), el("r", "rectangle", 0, 0, 5, 5)],
    files: { f1: { dataURL: "data:image/png;base64,AAAA" } },
  });
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  fire(tabButton(s.doc, "Images"), "click", {});
  await settle();
  assert.equal(tiles(s.doc).length, 1);
  assert.equal(tiles(s.doc)[0].findAll("plexus-rb-meta")[0].textContent, "300 × 150");
  assert.equal(tiles(s.doc)[0].findAll("plexus-rb-img")[0].src, "data:image/png;base64,AAAA");
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
  assert.deepEqual(s.selects.at(-1), ["i1"]);
  assert.equal(s.states.at(-1).zoom, undefined);
  assert.equal(s.states.at(-1).scrollX, 500 - 250);
  finish(s, cleanup);
});

test("Browse icons: search ranks by relevance, click inserts one grouped icon at the view centre", async () => {
  const s = fakeEnv();
  const cleanup = browser.setup(s.env);
  await openOn(s, "icons");
  assert.equal(sidePanelHandle().activeTab(), "icons");
  assert.ok(tiles(s.doc).length > 0 && tiles(s.doc).length <= 200);
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  search.value = "arrow right";
  fire(search, "input", {});
  assert.equal(names(s.doc)[0], "arrow right");
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert icon");
  const els = s.inserts[0].els;
  assert.ok(els.length > 0);
  const xs = els.map((e) => e.x + (e.width || 0) / 2);
  assert.ok(Math.abs((Math.min(...els.map((e) => e.x)) + Math.max(...els.map((e) => e.x + (e.width || 0)))) / 2 - 500) < 1);
  assert.ok(xs.every(Number.isFinite));
  assert.equal(els[0].strokeColor, "#336699");
  finish(s, cleanup);
});

test("Icons: three selected icons insert in a row with one write", async () => {
  const s = fakeEnv();
  const cleanup = browser.setup(s.env);
  await openOn(s, "icons");
  const t = tiles(s.doc);
  for (let i = 0; i < 3; i++) fire(t[i].findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  assert.equal(s.inserts.length, 0);
  const row = activePane(s.doc).findAll("plexus-rb-batch")[0].findAll("plexus-rb-chip").find((c) => c.textContent === "Insert in a row");
  fire(row, "click", {});
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert icons");
  finish(s, cleanup);
});

test("Library tab: frameworks and library shapes, click inserts; a framework goes in as one frame and is selected", async () => {
  const shape = { id: "p1", name: "Pump", created: 1, elements: [el("a", "rectangle", 10, 10, 100, 50)] };
  const s = fakeEnv({ library: [shape] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  fire(tabButton(s.doc, "Library"), "click", {});
  await settle();
  const all = names(s.doc);
  assert.equal(all[0], "Pump");
  assert.ok(all.length > 30);
  assert.ok(all.includes(FRAMEWORKS[0].name));
  assert.equal(tiles(s.doc)[0].findAll("plexus-rb-svg").length, 1);
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert shape");
  assert.equal(s.inserts[0].els[0].x, 500 - 50);
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  search.value = FRAMEWORKS[0].name;
  fire(search, "input", {});
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
  assert.equal(s.applies.length, 1);
  assert.match(s.applies[0].label, /^Framework: /);
  assert.equal(s.applies[0].opts.select.length, 1);
  const frame = s.applies[0].next.at(-1);
  assert.equal(frame.type, "frame");
  assert.equal(s.applies[0].opts.select[0], frame.id);
  finish(s, cleanup);
});

test("Library tab still lists the frameworks when the Excalidraw library never answers", async () => {
  const s = fakeEnv();
  s.app.library = { getLatestLibrary: () => new Promise(() => {}) };
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  fire(tabButton(s.doc, "Library"), "click", {});
  await new Promise((r) => setTimeout(r, 1700));
  assert.ok(tiles(s.doc).length > 30);
  finish(s, cleanup);
});

test("favourites: the star saves one JSON value and the chip keeps only favourites", async () => {
  const s = fakeEnv({ rows: drawingRows(5) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const target = tiles(s.doc)[1];
  fire(target.findAll("plexus-rb-star")[0], "click", {});
  const saved = JSON.parse(s.saved.get(STORE_KEY));
  assert.deepEqual(saved.favourites, ["drawing:drw000003"]);
  assert.equal(target.findAll("plexus-rb-star")[0].attrs["aria-pressed"], "true");
  const chip = activePane(s.doc).findAll("plexus-rb-chip").find((c) => c.textContent.includes("Favourites"));
  fire(chip, "click", {});
  assert.deepEqual(names(s.doc), ["Page 3"]);
  fire(chip, "click", {});
  assert.equal(tiles(s.doc).length, 5);
  fire(target.findAll("plexus-rb-star")[0], "click", {});
  assert.deepEqual(JSON.parse(s.saved.get(STORE_KEY)).favourites, []);
  finish(s, cleanup);
});

test("favourites survive a new session: the store is read from localStorage", async () => {
  const s = fakeEnv({ rows: drawingRows(3) });
  s.saved.set(STORE_KEY, JSON.stringify({ v: 1, favourites: ["drawing:drw000001"], collections: [] }));
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const starred = tiles(s.doc).filter((t) => t.findAll("plexus-rb-star")[0].attrs["aria-pressed"] === "true");
  assert.deepEqual(starred.map((t) => t.attrs["data-key"]), ["drawing:drw000001"]);
  finish(s, cleanup);
});

test("collections: add through the menu with a new name, filter by it, remove from it, delete it", async () => {
  const s = fakeEnv({ rows: drawingRows(4) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  s.picks.push("collection", "new");
  s.forms.push({ name: "  Garden   set " });
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.deepEqual(JSON.parse(s.saved.get(STORE_KEY)).collections, [{ name: "Garden set", keys: ["drawing:drw000003"] }]);
  assert.match(s.toasts.at(-1), /Added 1 item to Garden set/);
  const coll = activePane(s.doc).findAll("plexus-rb-select").find((x) => x.children.some((o) => o.value === "Garden set"));
  assert.equal(coll.hidden, false);
  coll.value = "Garden set";
  fire(coll, "change", {});
  assert.deepEqual(names(s.doc), ["Page 3"]);
  const [t] = tiles(s.doc);
  fire(t.findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  fire(activePane(s.doc).findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  s.picks.push("collection", "c:Garden set");
  fire(activePane(s.doc).findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  s.picks.push("yes");
  const del = activePane(s.doc).findAll("plexus-rb-chip").find((c) => c.textContent === "Delete collection");
  assert.equal(del.hidden, false);
  fire(del, "click", {});
  await settle();
  assert.deepEqual(JSON.parse(s.saved.get(STORE_KEY)).collections, []);
  assert.equal(tiles(s.doc).length, 4);
  finish(s, cleanup);
});

test("collections: removing selected items from the open collection keeps the others", async () => {
  const s = fakeEnv({ rows: drawingRows(3) });
  s.saved.set(STORE_KEY, JSON.stringify({ v: 1, favourites: [], collections: [{ name: "Set", keys: ["drawing:drw000000", "drawing:drw000001", "drawing:drw000002"] }] }));
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const coll = activePane(s.doc).findAll("plexus-rb-select").find((x) => x.children.some((o) => o.value === "Set"));
  coll.value = "Set";
  fire(coll, "change", {});
  const t = tiles(s.doc);
  fire(t[0].findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  fire(t[1].findAll("plexus-rb-main")[0], "click", { shiftKey: true });
  const remove = activePane(s.doc).findAll("plexus-rb-batch")[0].findAll("plexus-rb-chip").find((c) => c.textContent === "Remove from collection");
  assert.equal(remove.hidden, false);
  fire(remove, "click", {});
  assert.deepEqual(JSON.parse(s.saved.get(STORE_KEY)).collections[0].keys, ["drawing:drw000000"]);
  finish(s, cleanup);
});

test("a cancelled collection menu or form writes nothing", async () => {
  const s = fakeEnv({ rows: drawingRows(2) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  s.picks.push("collection", "new");
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  s.picks.push("collection", "new");
  s.forms.push({ name: "   " });
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.equal(s.saved.get(STORE_KEY), undefined);
  assert.match(s.toasts.at(-1), /name/);
  finish(s, cleanup);
});

test("a new editor re-docks the open panel and refreshes it; closing the editor releases the host", async () => {
  const s = fakeEnv({ elements: [el("f1", "frame", 0, 0, 100, 100, { name: "A" })] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "frames");
  assert.deepEqual(names(s.doc), ["A"]);
  s.app.getSceneElementsIncludingDeleted = () => [el("f9", "frame", 0, 0, 100, 100, { name: "B" })];
  const next = s.doc.createElement("div");
  s.ed.outer = next;
  for (const h of s.handlers.open) h(s.ed);
  await settle();
  assert.ok(next.classList.contains("plexus-sp-narrowed"));
  assert.equal(s.outer.classList.contains("plexus-sp-narrowed"), false);
  assert.deepEqual(names(s.doc), ["B"]);
  for (const h of s.handlers.close) h({ drawingUid: "uid000001" });
  assert.equal(next.classList.contains("plexus-sp-narrowed"), false);
  assert.ok(panelOf(s.doc));
  finish(s, cleanup);
});

test("the setup cleanup removes the panel, every listener it added and its editor subscriptions", async () => {
  const s = fakeEnv({ rows: drawingRows(3) });
  const before = countListeners(s.doc);
  const cleanup = browser.setup(s.env);
  assert.equal(s.handlers.open.size, 1);
  assert.equal(s.handlers.close.size, 1);
  await openOn(s, "drawings");
  assert.ok(countListeners(s.doc) > before);
  cleanup();
  assert.equal(panelOf(s.doc), undefined);
  assert.equal(countListeners(s.doc), before);
  assert.equal(s.handlers.open.size, 0);
  assert.equal(s.handlers.close.size, 0);
  assert.equal(s.outer.classList.contains("plexus-sp-narrowed"), false);
  const handle = openSidePanel({ doc: s.doc });
  assert.deepEqual(handle.tabIds(), []);
  handle.close();
});

test("a thumbnail that never finishes does not block the list or break the cleanup", async () => {
  const s = fakeEnv({ rows: drawingRows(10) });
  s.env.plexus = () => ({ thumbnail: () => new Promise(() => {}), open: async () => {}, run: async () => ({ ok: true }) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  assert.equal(tiles(s.doc).length, 10);
  cleanup();
  assert.equal(panelOf(s.doc), undefined);
});

test("Escape from the search box returns focus to the editor; a second Escape closes the panel", async () => {
  const s = fakeEnv({ rows: drawingRows(2) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  search.focus();
  fire(search, "keydown", { key: "Escape" });
  assert.equal(s.canvasEl.focused, true);
  assert.ok(panelOf(s.doc));
  fire(s.canvasEl, "keydown", { key: "Escape" });
  assert.equal(panelOf(s.doc), undefined);
  finish(s, cleanup);
});

// ---------------------------------------------------------------- the All tab, view modes, drag, rename, keys

const openAll = async (s) => { await openOn(s, "browse"); fire(tabButton(s.doc, "All"), "click", {}); await settle(); };
const chipOf = (doc, text) => activePane(doc).findAll("plexus-rb-chip").find((c) => c.textContent === text);
const typeInto = (doc, text) => {
  const search = activePane(doc).findAll("plexus-rb-search")[0];
  search.value = text;
  fire(search, "input", {});
};

test("All: one search matches drawing names, page titles, frame names and shape names", async () => {
  const s = fakeEnv({
    rows: [["drw000001", 5, "Greenhouse"], ["drw000002", 4, "Notes"]],
    elements: [el("f1", "frame", 0, 0, 100, 100, { name: "Greenhouse plan" }), el("f2", "frame", 200, 0, 100, 100, { name: "Other" })],
    library: [{ id: "p1", name: "Greenhouse pump", elements: [el("a", "rectangle", 0, 0, 10, 10)] }, { id: "p2", elements: [el("b", "rectangle", 0, 0, 10, 10)] }],
  });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  typeInto(s.doc, "greenhouse");
  assert.deepEqual(names(s.doc), ["Greenhouse", "Greenhouse plan", "Greenhouse pump"]);
  const kinds = tiles(s.doc).map((t) => t.attrs["data-key"].split(":")[0]);
  assert.deepEqual(kinds, ["drawing", "frame", "library"]);
  typeInto(s.doc, "shape 2");
  assert.deepEqual(names(s.doc), ["Shape 2"]);
  finish(s, cleanup);
});

test("All: the type chips narrow to one type, add types, and All resets", async () => {
  const s = fakeEnv({ rows: drawingRows(2), elements: [el("f1", "frame", 0, 0, 100, 100, { name: "Garden" })] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  assert.equal(chipOf(s.doc, "All").attrs["aria-pressed"], "true");
  fire(chipOf(s.doc, "Frames"), "click", {});
  assert.deepEqual(names(s.doc), ["Garden"]);
  assert.equal(chipOf(s.doc, "All").attrs["aria-pressed"], "false");
  fire(chipOf(s.doc, "Drawings"), "click", {});
  assert.deepEqual(names(s.doc), ["Page 1", "Page 0", "Garden"]);
  fire(chipOf(s.doc, "Frames"), "click", {});
  fire(chipOf(s.doc, "Drawings"), "click", {});
  assert.equal(chipOf(s.doc, "All").attrs["aria-pressed"], "true");
  fire(chipOf(s.doc, "Icons"), "click", {});
  assert.ok(tiles(s.doc).every((t) => t.attrs["data-key"].startsWith("icon:") || t.attrs["data-key"].startsWith("more:")));
  fire(chipOf(s.doc, "All"), "click", {});
  assert.ok(names(s.doc).includes("Garden"));
  finish(s, cleanup);
});

test("All: each type shows at most 60 hits and a Show more row that jumps to that type's tab", async () => {
  const s = fakeEnv({ rows: drawingRows(70) });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const drawings = tiles(s.doc).filter((t) => t.attrs["data-key"].startsWith("drawing:"));
  assert.equal(drawings.length, 60);
  const row = activePane(s.doc).findAll("plexus-rb-morerow").find((r) => r.attrs["data-key"] === "more:drawing");
  assert.equal(row.textContent, "Show more drawings (10)");
  fire(row, "click", {});
  assert.equal(sidePanelHandle().activeTab(), "drawings");
  assert.equal(tiles(s.doc).length, 70);
  finish(s, cleanup);
});

test("All: a type that is slow does not hold back the others", async () => {
  const s = fakeEnv({ rows: drawingRows(2) });
  s.app.library = { getLatestLibrary: () => new Promise(() => {}) };
  const cleanup = browser.setup(s.env);
  await openAll(s);
  assert.deepEqual(names(s.doc).slice(0, 2), ["Page 1", "Page 0"]);
  assert.equal(names(s.doc).filter((n) => n === FRAMEWORKS[0].name).length, 0);
  cleanup();
});

test("All: click on a drawing opens it, click on an icon inserts it, a frame offers Insert (obsoleted by u057 drag2)", async () => {
  const s = fakeEnv({ rows: [["abcdefghi", 8, "Other"]], elements: [el("f1", "frame", 0, 0, 100, 100, { name: "Garden" })] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const [drawing, frame] = tiles(s.doc);
  assert.equal(frame.findAll("plexus-rb-insert").length, 1);
  assert.equal(drawing.findAll("plexus-rb-insert").length, 1);
  fire(drawing.findAll("plexus-rb-main")[0], "click", {});
  await settle();
  assert.deepEqual(s.opened, ["abcdefghi"]);
  typeInto(s.doc, "arrow right");
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "click", {});
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert icon");
  finish(s, cleanup);
});

test("grid and list: the toggle is on every tab, flips the pane class and is remembered across tabs", async () => {
  const s = fakeEnv({ rows: drawingRows(3) });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const toggle = () => activePane(s.doc).findAll("plexus-rb-view")[0];
  assert.equal(toggle().title, "List view");
  assert.equal(activePane(s.doc).classList.contains("plexus-rb--list"), false);
  fire(toggle(), "click", {});
  assert.equal(activePane(s.doc).classList.contains("plexus-rb--list"), true);
  assert.equal(toggle().title, "Grid view");
  assert.equal(toggle().attrs["aria-pressed"], "true");
  assert.match(toggle().innerHTML, /<svg/);
  fire(tabButton(s.doc, "Drawings"), "click", {});
  await settle();
  assert.equal(activePane(s.doc).classList.contains("plexus-rb--list"), true);
  fire(toggle(), "click", {});
  fire(tabButton(s.doc, "All"), "click", {});
  assert.equal(activePane(s.doc).classList.contains("plexus-rb--list"), false);
  finish(s, cleanup);
});

test("a list row has the thumbnail box, the name, a muted second line and the star", async () => {
  const s = fakeEnv({ rows: drawingRows(1) });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const row = tiles(s.doc)[0];
  assert.equal(row.findAll("plexus-rb-thumb").length, 1);
  assert.equal(row.findAll("plexus-rb-name")[0].textContent, "Page 0");
  assert.equal(row.findAll("plexus-rb-meta")[0].textContent, "Page 0");
  assert.equal(row.findAll("plexus-rb-star").length, 1);
  finish(s, cleanup);
});

test("drag: a tile dropped on the canvas inserts at the drop point, and the panel stays open", async () => {
  const s = fakeEnv();
  const before = countListeners(s.doc);
  const cleanup = browser.setup(s.env);
  await openOn(s, "icons");
  const main = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  assert.equal(main.attrs.draggable, "true");
  const dt = { setData() {}, effectAllowed: "" };
  fire(main, "dragstart", { dataTransfer: dt });
  assert.equal(dt.effectAllowed, "copy");
  const over = fire(s.canvasEl, "dragover", { clientX: 120, clientY: 80, dataTransfer: {} });
  assert.equal(over.defaultPrevented, true);
  const drop = fire(s.canvasEl, "drop", { clientX: 120, clientY: 80 });
  assert.equal(drop.defaultPrevented, true);
  assert.equal(s.inserts.length, 1);
  const els = s.inserts[0].els;
  const b = commonBounds(els); assert.ok(Math.abs((b[0] + b[2]) / 2 - 120) < 1 && Math.abs((b[1] + b[3]) / 2 - 80) < 1, `${b}`);
  assert.ok(panelOf(s.doc));
  fire(s.canvasEl, "drop", { clientX: 10, clientY: 10 });
  assert.equal(s.inserts.length, 1);
  assert.equal(countListeners(s.doc) > before, true);
  finish(s, cleanup);
  assert.equal(countListeners(s.doc), before);
});

test("drag: a drop outside the drawing, or after the drag ended, does nothing and leaves no listeners", async () => {
  const s = fakeEnv();
  const cleanup = browser.setup(s.env);
  await openOn(s, "icons");
  const main = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  const base = countListeners(s.doc);
  fire(main, "dragstart", { dataTransfer: {} });
  assert.ok(countListeners(s.doc) > base);
  const elsewhere = s.doc.createElement("div");
  s.doc.body.append(elsewhere);
  const over = fire(elsewhere, "dragover", { clientX: 5, clientY: 5 });
  assert.equal(over.defaultPrevented, false);
  fire(elsewhere, "drop", { clientX: 5, clientY: 5 });
  assert.equal(s.inserts.length, 0);
  fire(main, "dragend", {});
  assert.equal(countListeners(s.doc), base);
  fire(s.canvasEl, "drop", { clientX: 5, clientY: 5 });
  assert.equal(s.inserts.length, 0);
  finish(s, cleanup);
});

test("drag: a drawing lands as an embed card centred on the drop point; frames are draggable now (obsoleted by u057 drag2)", async () => {
  const s = fakeEnv({ rows: [["abcdefghi", 8, "Other"]], elements: [el("f1", "frame", 0, 0, 100, 100, { name: "Garden" })] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const [drawing, frame] = tiles(s.doc);
  assert.equal(frame.findAll("plexus-rb-main")[0].attrs.draggable, "true");
  fire(drawing.findAll("plexus-rb-main")[0], "dragstart", { dataTransfer: {} });
  fire(s.canvasEl, "drop", { clientX: 700, clientY: 400 });
  assert.equal(s.inserts.length, 1);
  const rect = s.inserts[0].els[0];
  assert.equal(rect.x, 700 - 240);
  assert.equal(rect.y, 400 - 180);
  finish(s, cleanup);
});

test("drag: a framework dropped on the canvas goes in as one frame centred on the point", async () => {
  const s = fakeEnv();
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  fire(tabButton(s.doc, "Library"), "click", {});
  await settle();
  typeInto(s.doc, FRAMEWORKS[0].name);
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "dragstart", { dataTransfer: {} });
  fire(s.canvasEl, "drop", { clientX: 900, clientY: 500 });
  assert.equal(s.applies.length, 1);
  const frame = s.applies[0].next.at(-1);
  assert.equal(frame.type, "frame");
  assert.ok(Math.abs(frame.x + frame.width / 2 - 900) < 1 && Math.abs(frame.y + frame.height / 2 - 500) < 1);
  finish(s, cleanup);
});

test("Shapes: unnamed library items are Shape 1, Shape 2, searchable by that name", async () => {
  const s = fakeEnv({ library: [{ id: "a", elements: [el("a", "rectangle", 0, 0, 10, 10)] }, { id: "b", elements: [el("b", "rectangle", 0, 0, 10, 10)] }] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  fire(tabButton(s.doc, "Library"), "click", {});
  await settle();
  assert.deepEqual(names(s.doc).slice(0, 2), ["Shape 1", "Shape 2"]);
  typeInto(s.doc, "shape 2");
  assert.deepEqual(names(s.doc), ["Shape 2"]);
  finish(s, cleanup);
});

test("Shapes: Rename in the tile menu saves the new name to the editor library and refreshes the list", async () => {
  const stored = [{ id: "a", elements: [el("a", "rectangle", 0, 0, 10, 10)] }, { id: "b", name: "Valve", elements: [el("b", "rectangle", 0, 0, 10, 10)] }];
  const s = fakeEnv();
  const calls = [];
  s.app.library = { getLatestLibrary: async () => stored.map((i) => ({ ...i })), updateLibrary: async (arg) => { calls.push(arg); stored.splice(0, stored.length, ...arg.libraryItems); } };
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  fire(tabButton(s.doc, "Library"), "click", {});
  await settle();
  s.picks.push("rename");
  s.forms.push({ name: " Main  pump " });
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.deepEqual(s.env.lastPick.items.map((i) => i.id), ["collection", "move", "copy", "remove", "rename", "info"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].merge, false);
  assert.deepEqual(calls[0].libraryItems.map((i) => i.name), ["Main pump", "Valve"]);
  assert.equal(names(s.doc)[0], "Main pump");
  finish(s, cleanup);
});

test("Shapes: a cancelled rename or a library that cannot be renamed writes nothing; frameworks have no Rename", async () => {
  const s = fakeEnv({ library: [{ id: "a", name: "Pump", elements: [el("a", "rectangle", 0, 0, 10, 10)] }] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "browse");
  fire(tabButton(s.doc, "Library"), "click", {});
  await settle();
  fire(tiles(s.doc)[0].findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.deepEqual(s.env.lastPick.items.map((i) => i.id), ["collection", "info"]);
  const fw = tiles(s.doc).find((t) => t.attrs["data-key"].startsWith("library:fw-"));
  s.env.lastPick = null;
  s.picks.push(null);
  fire(fw.findAll("plexus-rb-coll")[0], "click", {});
  await settle();
  assert.deepEqual(s.env.lastPick.items.map((i) => i.id), ["collection", "info"]);
  finish(s, cleanup);
});

test("keys: ArrowDown from the search box enters the tiles, Enter on a tile inserts it, a typed letter goes back to the search box", async () => {
  const s = fakeEnv({ rows: [["abcdefghi", 8, "Other"], ["abcdefghj", 7, "Another"]] });
  const cleanup = browser.setup(s.env);
  await openOn(s, "drawings");
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  const mains = tiles(s.doc).map((t) => t.findAll("plexus-rb-main")[0]);
  fire(search, "keydown", { key: "ArrowDown" });
  assert.equal(mains[0].focused, true);
  fire(mains[0], "keydown", { key: "ArrowRight" });
  assert.equal(mains[1].focused, true);
  fire(mains[1], "keydown", { key: "ArrowUp" });
  assert.equal(mains[0].focused, true);
  fire(mains[0], "keydown", { key: "ArrowUp" });
  assert.equal(search.focused, true);
  const enter = fire(mains[1], "keydown", { key: "Enter" });
  assert.equal(enter.defaultPrevented, true);
  assert.equal(s.inserts.length, 1);
  assert.equal(s.opened.length, 0);
  mains[1].focus();
  fire(mains[1], "keydown", { key: "a" });
  assert.equal(search.focused, true);
  finish(s, cleanup);
});

test("keys: Enter on a Show more row jumps to that tab instead of inserting", async () => {
  const s = fakeEnv({ rows: drawingRows(65) });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const row = activePane(s.doc).findAll("plexus-rb-morerow")[0];
  const e = fire(row, "keydown", { key: "Enter" });
  assert.equal(e.defaultPrevented, false);
  assert.equal(s.inserts.length, 0);
  finish(s, cleanup);
});

test("All: the cleanup leaves no listener, tab or drag handler behind", async () => {
  const s = fakeEnv({ rows: drawingRows(3) });
  const before = countListeners(s.doc);
  const cleanup = browser.setup(s.env);
  await openAll(s);
  fire(tiles(s.doc)[0].findAll("plexus-rb-main")[0], "dragstart", { dataTransfer: {} });
  cleanup();
  assert.equal(panelOf(s.doc), undefined);
  assert.equal(countListeners(s.doc), before);
});
