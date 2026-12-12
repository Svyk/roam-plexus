import assert from "node:assert/strict";
import test from "node:test";

import { PALETTE_LABEL, REGION_ROWS_QUERY, USES_QUERY } from "../src/model/browse-anywhere.js";
import { baseElement } from "../src/model/embeds.js";
import { uiIconSvg } from "../src/model/ui-icons.js";
import * as browser from "../src/packs/browser.js";
import { registerMindMapDoor } from "../src/view/mindmap.js";
import { closeAllSidePanels, closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { budget } from "./helpers-bench.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const regionString = (fr, caption = "") => `{{[[plexus-region]]: k=frame d=drawUid01 fr=${fr} pad=10}}${caption ? ` ${caption}` : ""}`;

function fakeEnv({ editor = false, drawingRows = [], regionRows = [], usesRows = [], scenes = {}, regions = {}, blocks = {}, focused = null, scripted = false } = {}) {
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
  const log = { queries: [], updates: [], creates: [], focus: [], toasts: [], inserts: [], opened: [], palette: [], uploads: [], thumbs: [] };
  const handlers = { open: new Set(), close: new Set() };
  const state = { editor, focused };
  const app = { state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0 }, getSceneElementsIncludingDeleted: () => [] };
  const ed = { app, el: canvasEl, outer, drawingUid: "openDraw1" };
  const saved = new Map();
  let k = 0;
  const api = {
    data: {
      q: (query, ...args) => {
        log.queries.push({ query, args });
        if (query === USES_QUERY) return usesRows;
        if (query === REGION_ROWS_QUERY) return regionRows;
        return drawingRows;
      },
      pull: (_p, [, uid]) => (blocks[uid] ? { ":block/string": blocks[uid].string } : null),
      block: {
        update: async ({ block }) => { log.updates.push(block); blocks[block.uid] = { ...blocks[block.uid], string: block.string }; },
        create: async (args) => { log.creates.push(args); },
      },
    },
    ui: {
      getFocusedBlock: () => state.focused,
      setBlockFocusAndSelection: async (args) => { log.focus.push(args); },
      commandPalette: {
        addCommand: (c) => { log.palette.push(["add", c.label]); log.paletteCallback = c.callback; },
        removeCommand: (c) => { log.palette.push(["remove", c.label]); },
      },
    },
    file: { upload: async ({ file }) => { log.uploads.push(file); return "![](https://firebasestorage.example/icon.svg)"; } },
  };
  const env = {
    doc,
    win: {
      localStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, v) => saved.set(key, v) },
      URL: { createObjectURL: (b) => `blob:${b.id}`, revokeObjectURL: () => {} },
      File: class { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts?.type; } },
      navigator: { platform: "MacIntel" },
    },
    api,
    editor: () => (state.editor ? ed : null),
    need: () => (state.editor ? ed : (log.toasts.push("need"), null)),
    all: (a) => a.getSceneElementsIncludingDeleted(),
    live: (a) => a.getSceneElementsIncludingDeleted(),
    select: () => true,
    setAppState: () => true,
    insert: (e, label, els) => { log.inserts.push({ label, els }); return true; },
    apply: () => true,
    toast: (m) => log.toasts.push(m),
    scripted: () => scripted,
    form: async () => null,
    pick: async () => null,
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({
      thumbnail: async (uid, opts) => { log.thumbs.push([uid, opts]); return { id: uid }; },
      open: async (uid, opts) => { log.opened.push([uid, opts ?? null]); },
    }),
    host: {
      blockInfo: (uid) => (blocks[uid] ? { uid, string: blocks[uid].string, order: blocks[uid].order ?? 0, parentUid: blocks[uid].parent ?? null, pageUid: blocks[uid].page ?? null } : null),
      drawing: (uid) => (scenes[uid] ? { elements: scenes[uid] } : null),
      regionsOf: (uid) => regions[uid] ?? [],
    },
    settings: () => ({}),
    onEditorOpen: (fn) => { handlers.open.add(fn); return () => handlers.open.delete(fn); },
    onEditorClose: (fn) => { handlers.close.add(fn); return () => handlers.close.delete(fn); },
  };
  const openEditor = () => { state.editor = true; for (const fn of handlers.open) fn(ed); };
  const closeEditor = () => { state.editor = false; for (const fn of handlers.close) fn(); };
  return { env, doc, main, outer, log, state, blocks, openEditor, closeEditor };
}

const rowOf = (env, id) => browser.commands(env).find((r) => r.id === id);
const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tiles = (doc) => activePane(doc).findAll("plexus-rb-tile");
const names = (doc) => tiles(doc).map((t) => t.findAll("plexus-rb-name")[0].textContent);
const notes = (doc) => tiles(doc).map((t) => t.findAll("plexus-rb-note")[0]?.textContent ?? "");
const tabTitles = (doc) => panelOf(doc).findAll("plexus-sp-tab").map((b) => b.textContent);
const tabButton = (doc, title) => panelOf(doc).findAll("plexus-sp-tab").find((b) => b.textContent === title);
const tileNamed = (doc, name) => tiles(doc).find((t) => t.findAll("plexus-rb-name")[0].textContent === name);
const blockInput = (doc, uid, value, start) => {
  const ta = doc.createElement("textarea");
  ta.className = "rm-block-input";
  ta.id = `block-input-win1-body-outline-${uid}`;
  ta.value = value;
  ta.selectionStart = start;
  ta.selectionEnd = start;
  return ta;
};
const finish = (cleanup) => { cleanup?.(); closeSidePanel(); };

test("outside a drawing, Browse drawings docks the panel to Roam's main window with its own tabs", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]], usesRows: [["drawUid01", 3]] });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  const h = sidePanelHandle();
  assert.equal(h.place(), "main");
  assert.deepEqual(tabTitles(s.doc), ["Drawings", "Frames", "Regions", "Icons", "Pages"]);
  assert.equal(h.activeTab(), "drawings");
  assert.equal(panelOf(s.doc).style.right, "300px");
  assert.equal(panelOf(s.doc).style.top, "45px");
  assert.deepEqual(names(s.doc), ["Plants"]);
  assert.deepEqual(notes(s.doc), ["Used in 3 blocks"]);
  const add = tiles(s.doc)[0].findAll("plexus-rb-insert")[0];
  assert.equal(add.title, "Insert into the block (Enter)");
  finish(cleanup);
});

test("the backlink count is one query per panel open, whatever tabs load", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]], regionRows: [["regA00001", regionString("f1", "Beds"), "drawUid01", "Plants", 5]], usesRows: [["regA00001", 1]] });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  fire(tabButton(s.doc, "Regions"), "click", {});
  await settle();
  assert.deepEqual(names(s.doc), ["Beds"]);
  assert.deepEqual(notes(s.doc), ["Used in 1 block"]);
  fire(tabButton(s.doc, "Frames"), "click", {});
  await settle();
  assert.equal(s.log.queries.filter((q) => q.query === USES_QUERY).length, 1);
  sidePanelHandle().close();
  rowOf(s.env, "drawings").run({});
  await settle();
  assert.equal(s.log.queries.filter((q) => q.query === USES_QUERY).length, 2);
  finish(cleanup);
});

test("Insert puts ((uid)) at the caret of the block that was being edited, in one write, and puts the caret back after it", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]], blocks: { abcdefghi: { string: "see here" } }, focused: { "block-uid": "abcdefghi", "window-id": "win1-body-outline" } });
  const cleanup = browser.setup(s.env);
  const ta = blockInput(s.doc, "abcdefghi", "see here", 4);
  s.main.append(ta);
  ta.focus();
  rowOf(s.env, "drawings").run({});
  await settle();
  fire(tiles(s.doc)[0].findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.deepEqual(s.log.updates, [{ uid: "abcdefghi", string: "see ((drawUid01)) here" }]);
  assert.equal(s.log.creates.length, 0);
  assert.deepEqual(s.log.focus, [{ location: { "block-uid": "abcdefghi", "window-id": "win1-body-outline" }, selection: { start: 17 } }]);
  fire(tiles(s.doc)[0].findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.equal(s.log.updates.at(-1).string, "see ((drawUid01)) ((drawUid01)) here");
  finish(cleanup);
});

test("the caret follows a block left for the panel (focusout), and the listener goes when the panel closes", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]], blocks: { abcdefghi: { string: "one" }, bcdefghij: { string: "twotwo" } } });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  const before = countListeners(s.doc);
  s.state.focused = { "block-uid": "bcdefghij", "window-id": "win1-body-outline" };
  const ta = blockInput(s.doc, "bcdefghij", "twotwo", 3);
  s.main.append(ta);
  fire(ta, "focusout", {});
  const link = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  link.focus();
  fire(link, "keydown", { key: "Enter" });
  await settle();
  assert.deepEqual(s.log.updates, [{ uid: "bcdefghij", string: "two ((drawUid01)) two" }]);
  sidePanelHandle().close();
  assert.ok(countListeners(s.doc) < before);
  finish(cleanup);
});

test("with no block in edit, Insert adds a child block under the last focused block", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]], blocks: { abcdefghi: { string: "parent" } }, focused: { "block-uid": "abcdefghi", "window-id": "w" } });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  fire(tiles(s.doc)[0].findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.equal(s.log.updates.length, 0);
  assert.deepEqual(s.log.creates, [{ location: { "parent-uid": "abcdefghi", order: "last" }, block: { string: "((drawUid01))" } }]);
  finish(cleanup);
});

test("with no block at all, Insert asks for one and writes nothing", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]] });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  fire(tiles(s.doc)[0].findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.equal(s.log.updates.length + s.log.creates.length, 0);
  assert.ok(s.log.toasts.includes("Click into a block first, then insert"));
  finish(cleanup);
});

test("an icon goes in as an image block of its own after the edited block, uploaded once", async () => {
  const s = fakeEnv({ blocks: { abcdefghi: { string: "text", parent: "parentuid", order: 2 } }, focused: { "block-uid": "abcdefghi", "window-id": "w" } });
  const cleanup = browser.setup(s.env);
  const ta = blockInput(s.doc, "abcdefghi", "text", 4);
  s.main.append(ta);
  ta.focus();
  rowOf(s.env, "icons").run({});
  await settle();
  const tile = tiles(s.doc)[0];
  fire(tile.findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.equal(s.log.uploads.length, 1);
  assert.equal(s.log.uploads[0].type, "image/svg+xml");
  assert.equal(s.log.creates.length, 1);
  assert.deepEqual(s.log.creates[0].location, { "parent-uid": "parentuid", order: 3 });
  assert.match(s.log.creates[0].block.string, /^!\[[^\]]*\]\(https:\/\/firebasestorage\.example\/icon\.svg\)$/);
  assert.equal(s.log.updates.length, 0);
  finish(cleanup);
});

test("dragging a tile by the main window carries its block ref as plain text and installs no canvas listeners", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]] });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  const before = countListeners(s.doc);
  const data = {};
  const main = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  assert.equal(main.draggable, true);
  fire(main, "dragstart", { dataTransfer: { setData: (t, v) => { data[t] = v; } } });
  assert.equal(data["text/plain"], "((drawUid01))");
  assert.equal(countListeners(s.doc), before);
  finish(cleanup);
});

test("the chevron opens a drawing's frames and regions with their own crops; the breadcrumb and Backspace come back", async () => {
  const s = fakeEnv({
    drawingRows: [["drawUid01", 5, "Plants"]],
    scenes: { drawUid01: [el("fA", "frame", 0, 0, 200, 100, { name: "Beds" }), el("r1", "rectangle", 10, 10, 20, 20, { frameId: "fA" })] },
    regions: { drawUid01: [{ uid: "regA00001", string: regionString("fA", "Saved beds") }] },
    usesRows: [["regA00001", 2]],
  });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  const chevron = tiles(s.doc)[0].findAll("plexus-rb-drill")[0];
  assert.ok(chevron);
  assert.equal(chevron.innerHTML, uiIconSvg("chevron-right", { size: 14 }), "the drill button is the Lucide chevron, not a text glyph");
  fire(chevron, "click", {});
  await settle();
  assert.deepEqual(names(s.doc), ["Beds", "Saved beds"]);
  const crumb = activePane(s.doc).findAll("plexus-rb-crumb")[0];
  assert.equal(crumb.hidden, false);
  assert.equal(crumb.findAll("plexus-rb-crumb-name")[0].textContent, "Plants");
  assert.equal(notes(s.doc)[1], "Used in 2 blocks");
  assert.equal(tileNamed(s.doc, "Beds").findAll("plexus-rb-svg").length, 1);
  assert.ok(s.log.thumbs.some(([uid, o]) => uid === "regA00001" && o.render === true));
  const frameTile = tileNamed(s.doc, "Beds").findAll("plexus-rb-main")[0];
  frameTile.focus();
  fire(frameTile, "keydown", { key: "Backspace" });
  await settle();
  assert.deepEqual(names(s.doc), ["Plants"]);
  assert.equal(crumb.hidden, true);
  finish(cleanup);
});

test("a drilled frame goes into a block of its own after the edited one; a drilled region as its block ref; a click opens them", async () => {
  const s = fakeEnv({
    drawingRows: [["drawUid01", 5, "Plants"]],
    scenes: { drawUid01: [el("fA", "frame", 0, 0, 200, 100, { name: "Beds" })] },
    regions: { drawUid01: [{ uid: "regA00001", string: regionString("fA", "Saved beds") }] },
    blocks: { abcdefghi: { string: "", parent: "parentUid", order: 2 } },
    focused: { "block-uid": "abcdefghi", "window-id": "w" },
  });
  const cleanup = browser.setup(s.env);
  const ta = blockInput(s.doc, "abcdefghi", "", 0);
  s.main.append(ta);
  ta.focus();
  rowOf(s.env, "drawings").run({});
  await settle();
  fire(tiles(s.doc)[0].findAll("plexus-rb-drill")[0], "click", {});
  await settle();
  fire(tileNamed(s.doc, "Beds").findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  // A region block renders only as the whole block, so the frame link never goes into the edited text.
  assert.equal(s.log.updates.length, 0);
  assert.notEqual(tileNamed(s.doc, "Beds").findAll("plexus-rb-main")[0].draggable, true);
  assert.deepEqual(s.log.creates.at(-1), { location: { "parent-uid": "parentUid", order: 3 }, block: { string: "{{[[plexus-region]]: k=frame d=drawUid01 fr=fA pad=10}} Beds" } });
  fire(tileNamed(s.doc, "Saved beds").findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.match(s.log.updates.at(-1).string, /\(\(regA00001\)\)$/);
  fire(tileNamed(s.doc, "Beds").findAll("plexus-rb-main")[0], "click", {});
  fire(tileNamed(s.doc, "Saved beds").findAll("plexus-rb-main")[0], "click", {});
  await settle();
  assert.deepEqual(s.log.opened, [["drawUid01", { frame: "fA" }], ["regA00001", { region: true }]]);
  finish(cleanup);
});

test("in a list, Right arrow on a drawing tile opens it and Left comes back", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]], scenes: { drawUid01: [el("fA", "frame", 0, 0, 200, 100, { name: "Beds" })] } });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  fire(activePane(s.doc).findAll("plexus-rb-view")[0], "click", {});
  const main = tiles(s.doc)[0].findAll("plexus-rb-main")[0];
  main.focus();
  fire(main, "keydown", { key: "ArrowRight" });
  await settle();
  assert.deepEqual(names(s.doc), ["Beds"]);
  assert.equal(s.doc.activeElement, tiles(s.doc)[0].findAll("plexus-rb-main")[0]);
  fire(s.doc.activeElement, "keydown", { key: "ArrowLeft" });
  await settle();
  assert.deepEqual(names(s.doc), ["Plants"]);
  fire(activePane(s.doc).findAll("plexus-rb-view")[0], "click", {});
  finish(cleanup);
});

test("Frames by the main window lists only drawings that have frames, with the count", async () => {
  const s = fakeEnv({
    drawingRows: [["drawUid01", 5, "Plants"], ["drawUid02", 4, "Empty"]],
    scenes: { drawUid01: [el("fA", "frame", 0, 0, 1, 1), el("fB", "frame", 5, 0, 1, 1)], drawUid02: [el("r", "rectangle", 0, 0, 1, 1)] },
    usesRows: [["drawUid01", 1]],
  });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "frames").run({});
  await settle();
  assert.deepEqual(names(s.doc), ["Plants"]);
  assert.deepEqual(notes(s.doc), ["2 frames · Used in 1 block"]);
  assert.ok(tiles(s.doc)[0].findAll("plexus-rb-drill")[0]);
  finish(cleanup);
});

test("a drawing opening takes the panel along with every tab; closing it docks the panel back by the main window", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]] });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  s.openEditor();
  const h = sidePanelHandle();
  assert.equal(h.place(), "editor");
  assert.ok(tabTitles(s.doc).includes("Library"));
  assert.ok(!tabTitles(s.doc).includes("Regions"));
  assert.equal(tiles(s.doc)[0].findAll("plexus-rb-insert")[0].title, "Insert on this canvas (Enter)");
  s.closeEditor();
  closeAllSidePanels(s.doc);
  assert.ok(h.isOpen());
  assert.equal(h.place(), "main");
  assert.deepEqual(tabTitles(s.doc), ["Drawings", "Frames", "Regions", "Icons", "Pages"]);
  finish(cleanup);
});

test("a panel opened in a drawing still closes with it, as before", async () => {
  const s = fakeEnv({ editor: true, drawingRows: [["drawUid01", 5, "Plants"]] });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  const h = sidePanelHandle();
  assert.equal(h.place(), "editor");
  s.closeEditor();
  closeAllSidePanels(s.doc);
  assert.equal(h.isOpen(), false);
  finish(cleanup);
});

test("inside a drawing, a drawing tile drills too and a drilled frame offers Insert (obsoleted by u057 drag2) and a saved region goes on the canvas as an embed card", async () => {
  const s = fakeEnv({
    editor: true,
    drawingRows: [["drawUid01", 5, "Plants"]],
    scenes: { drawUid01: [el("fA", "frame", 0, 0, 200, 100, { name: "Beds" })] },
    regions: { drawUid01: [{ uid: "regA00001", string: regionString("fA", "Saved beds") }] },
  });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  fire(tiles(s.doc)[0].findAll("plexus-rb-drill")[0], "click", {});
  await settle();
  assert.equal(tileNamed(s.doc, "Beds").findAll("plexus-rb-insert").length, 1);
  fire(tileNamed(s.doc, "Saved beds").findAll("plexus-rb-insert")[0], "click", {});
  assert.equal(s.log.inserts.length, 1);
  assert.equal(s.log.inserts[0].label, "Insert region");
  assert.ok(s.log.inserts[0].els.some((e) => e.link === "((regA00001))"));
  assert.equal(s.log.updates.length + s.log.creates.length, 0);
  finish(cleanup);
});

test("Shift+Alt+B opens the panel on any page, and closes it again from inside", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]] });
  const cleanup = browser.setup(s.env);
  const e = fire(s.main, "keydown", { code: "KeyB", key: "ı", altKey: true, shiftKey: true });
  await settle();
  assert.equal(e.defaultPrevented, true);
  const h = sidePanelHandle();
  assert.equal(h.place(), "main");
  assert.equal(h.activeTab(), "drawings");
  fire(h.el.findAll("plexus-sp-tab")[0], "keydown", { code: "KeyB", key: "ı", altKey: true, shiftKey: true });
  assert.equal(h.isOpen(), false);
  fire(s.main, "keydown", { code: "KeyB", key: "b", altKey: false, shiftKey: true });
  assert.equal(sidePanelHandle(), null);
  finish(cleanup);
});

test("Shift+Alt+B is left to the mind map while a mind map node is selected", async () => {
  const s = fakeEnv({ editor: true, drawingRows: [["drawUid01", 5, "Plants"]] });
  const cleanup = browser.setup(s.env);
  const app = s.env.editor().app;
  const off = registerMindMapDoor(app, { selectedNode: () => ({ root: "r", uid: "n" }) });
  const e = fire(s.main, "keydown", { code: "KeyB", key: "ı", altKey: true, shiftKey: true });
  await settle();
  assert.equal(e.defaultPrevented, false);
  assert.equal(sidePanelHandle()?.isOpen?.() ?? false, false);
  off();
  finish(cleanup);
});

test("the pack adds no Roam palette entry of its own (src/extension.js holds Plexus: Browse drawings)", async () => {
  const s = fakeEnv({ drawingRows: [["drawUid01", 5, "Plants"]] });
  const cleanup = browser.setup(s.env);
  fire(s.main, "keydown", { key: "p", metaKey: true });
  fire(s.main, "keyup", { key: "p" });
  await settle();
  assert.deepEqual(s.log.palette, []);
  assert.equal(PALETTE_LABEL, "Plexus: Browse drawings");
  finish(cleanup);
});

test("setup's cleanup removes the key listeners", async () => {
  const s = fakeEnv();
  const before = countListeners(s.doc);
  const cleanup = browser.setup(s.env);
  assert.ok(countListeners(s.doc) > before);
  cleanup();
  assert.equal(countListeners(s.doc), before);
  closeSidePanel();
});

test("a scripted run never opens the panel by the main window", async () => {
  const s = fakeEnv({ scripted: true });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  assert.equal(panelOf(s.doc), undefined);
  finish(cleanup);
});

test("the panel never writes to the graph on its own: opening, tabs and drill-down only read", async () => {
  const s = fakeEnv({
    drawingRows: [["drawUid01", 5, "Plants"]], scenes: { drawUid01: [el("fA", "frame", 0, 0, 1, 1)] },
    regionRows: [["regA00001", regionString("fA"), "drawUid01", "Plants", 5]],
    blocks: { abcdefghi: { string: "x" } }, focused: { "block-uid": "abcdefghi", "window-id": "w" },
  });
  const cleanup = browser.setup(s.env);
  rowOf(s.env, "drawings").run({});
  await settle();
  for (const title of ["Frames", "Regions", "Icons", "Pages", "Drawings"]) { fire(tabButton(s.doc, title), "click", {}); await settle(); }
  fire(tiles(s.doc)[0].findAll("plexus-rb-drill")[0], "click", {});
  await settle();
  assert.equal(s.log.updates.length + s.log.creates.length + s.log.uploads.length, 0);
  finish(cleanup);
});

test("opening the panel by the main window with 200 drawings takes well under 150 ms", async () => {
  const rows = Array.from({ length: 200 }, (_, i) => [`drw${String(i).padStart(6, "0")}`, 1000 + i, `Page ${i}`]);
  const usesRows = rows.map((r, i) => [r[0], i % 4]);
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const s = fakeEnv({ drawingRows: rows, usesRows });
    const cleanup = browser.setup(s.env);
    const t0 = performance.now();
    rowOf(s.env, "drawings").run({});
    best = Math.min(best, performance.now() - t0);
    assert.equal(tiles(s.doc).length, 200);
    finish(cleanup);
    await settle();
  }
  assert.ok(best < budget(150), `${best} ms`);
});
