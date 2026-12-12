import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as browser from "../src/packs/browser.js";
import { closeSidePanel } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

function fakeEnv({ elements = [], rows = [], library = null, regions = null } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);
  const inserts = [];
  const applies = [];
  const toasts = [];
  const app = {
    state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, currentItemStrokeColor: "#336699" },
    getSceneElementsIncludingDeleted: () => elements,
    files: {},
    library: library ? { getLatestLibrary: async () => library } : undefined,
  };
  const ed = { app, el: canvasEl, outer, drawingUid: "uid000001" };
  let k = 0;
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: (b) => `blob:${b.id}`, revokeObjectURL: () => {} } },
    editor: () => ed,
    need: () => ed,
    all: (a) => a.getSceneElementsIncludingDeleted(),
    live: (a) => a.getSceneElementsIncludingDeleted().filter((e) => !e.isDeleted),
    select: () => true,
    setAppState: () => true,
    insert: (e, label, els) => { inserts.push({ label, els }); return true; },
    apply: (e, label, next, opts) => { applies.push({ label, next: next(elements), opts }); return true; },
    toast: (m) => toasts.push(m),
    scripted: () => false,
    form: async () => null,
    pick: async () => null,
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ thumbnail: async () => null, open: async () => {}, run: async () => ({ ok: true }) }),
    host: { blockInfo: () => ({ pageUid: "pageUid01" }) },
    api: { data: { q: (query) => (/count \?r/.test(query) ? [] : rows) } },
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };
  return { env, doc, outer, canvasEl, inserts, applies, toasts, app };
}

const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tiles = (doc) => activePane(doc).findAll("plexus-rb-tile");
const nameOf = (t) => t.findAll("plexus-rb-name")[0].textContent;
const tileNamed = (doc, name) => tiles(doc).find((t) => nameOf(t) === name);
const mainOf = (t) => t.findAll("plexus-rb-main")[0];
const finish = (cleanup) => { cleanup?.(); closeSidePanel(); };

async function openAll(s) {
  browser.commands(s.env).find((r) => r.id === "browse").run({});
  await settle();
}

// ctrl-click selects a tile without activating it
const select = (t) => fire(mainOf(t), "click", { ctrlKey: true, metaKey: true });

const mixedEnv = () => fakeEnv({ rows: [["abcdefghi", 8, "Other"]], library: [{ id: "p1", name: "Pump", created: 1, elements: [el("a", "rectangle", 0, 0, 10, 10)] }] });

test("mixed drop: a drawing, a shape and an icon land as one row and one insert", async () => {
  const s = mixedEnv();
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const drawing = tileNamed(s.doc, "Other");
  const shape = tileNamed(s.doc, "Pump");
  const icon = tiles(s.doc).find((t) => t.findAll("plexus-rb-badge")[0]?.title === "Icons");
  assert.ok(drawing && shape && icon);
  select(drawing); select(shape); select(icon);
  fire(mainOf(drawing), "dragstart", { dataTransfer: {} });
  fire(s.canvasEl, "drop", { clientX: 600, clientY: 300 });
  assert.equal(s.inserts.length, 1);
  assert.equal(s.applies.length, 0);
  assert.equal(s.inserts[0].label, "Insert 3 items");
  const xs = s.inserts[0].els.map((e) => e.x);
  const right = Math.max(...s.inserts[0].els.map((e) => e.x + e.width));
  assert.ok(Math.min(...xs) < 600 && right > 600);
  finish(cleanup);
});

test("mixed insert from the + button is one insert too", async () => {
  const s = mixedEnv();
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const drawing = tileNamed(s.doc, "Other");
  select(drawing); select(tileNamed(s.doc, "Pump"));
  fire(drawing.findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert 2 items");
  finish(cleanup);
});

test("several selected tiles of one kind drag together; an unselected tile drags alone", async () => {
  const s = fakeEnv({ rows: [["abcdefghi", 8, "Other"], ["bcdefghij", 9, "Another"]] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const a = tileNamed(s.doc, "Other");
  const b = tileNamed(s.doc, "Another");
  select(a); select(b);
  fire(mainOf(a), "dragstart", { dataTransfer: {} });
  fire(s.canvasEl, "drop", { clientX: 600, clientY: 300 });
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert drawings");
  assert.equal(s.inserts[0].els.length, 4);
  const icon = tiles(s.doc).find((t) => t.findAll("plexus-rb-badge")[0]?.title === "Icons");
  fire(mainOf(icon), "dragstart", { dataTransfer: {} });
  fire(s.canvasEl, "drop", { clientX: 200, clientY: 200 });
  assert.equal(s.inserts.length, 2);
  assert.equal(s.inserts[1].label, "Insert icon");
  finish(cleanup);
});

test("a mixed selection drags together from any selected tile", async () => {
  const s = mixedEnv();
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const drawing = tileNamed(s.doc, "Other");
  const shape = tileNamed(s.doc, "Pump");
  select(drawing); select(shape);
  fire(mainOf(shape), "dragstart", { dataTransfer: {} });
  fire(s.canvasEl, "drop", { clientX: 600, clientY: 300 });
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert 2 items");
  finish(cleanup);
});

test("frames can be dragged now (obsoleted by u057 drag2: frames and images have a canvas insert)", async () => {
  const s = fakeEnv({ elements: [el("f1", "frame", 0, 0, 100, 100, { name: "Garden" })] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  assert.equal(mainOf(tileNamed(s.doc, "Garden")).attrs.draggable, "true");
  finish(cleanup);
});

test("a drag of several items sets a small chip as the drag image and removes it", async () => {
  const s = fakeEnv({ rows: [["abcdefghi", 8, "Other"], ["bcdefghij", 9, "Another"]] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const a = tileNamed(s.doc, "Other");
  const b = tileNamed(s.doc, "Another");
  select(a); select(b);
  const calls = [];
  fire(mainOf(a), "dragstart", { dataTransfer: { setDragImage: (node, x, y) => calls.push(node) } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].className, "plexus-rb-dragchip");
  assert.equal(calls[0].textContent, "2 items");
  assert.ok(s.doc.body.children.includes(calls[0]));
  await tick(); await tick();
  assert.equal(s.doc.body.children.includes(calls[0]), false);
  const lone = [];
  const icon = tiles(s.doc).find((t) => t.findAll("plexus-rb-badge")[0]?.title === "Icons");
  fire(mainOf(icon), "dragstart", { dataTransfer: { setDragImage: (node) => lone.push(node) } });
  assert.equal(lone.length, 0);
  finish(cleanup);
});

test("a drop on the panel itself does nothing even when the panel is inside the editor", async () => {
  const s = fakeEnv({ rows: [["abcdefghi", 8, "Other"]] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const panel = panelOf(s.doc);
  const drawing = tileNamed(s.doc, "Other");
  s.outer.append(panel);
  fire(mainOf(drawing), "dragstart", { dataTransfer: {} });
  const over = fire(panel, "dragover", { clientX: 10, clientY: 10, dataTransfer: {} });
  assert.equal(over.defaultPrevented, false);
  fire(panel, "drop", { clientX: 10, clientY: 10 });
  assert.equal(s.inserts.length, 0);
  fire(s.canvasEl, "drop", { clientX: 300, clientY: 200 });
  assert.equal(s.inserts.length, 1);
  finish(cleanup);
});
