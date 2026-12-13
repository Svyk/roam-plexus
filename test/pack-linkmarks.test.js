import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as pack from "../src/packs/linkmarks.js";
import { FakeEl, click } from "./sbar-world.js";

const shape = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const text = (id, x, y, body) => ({ ...baseElement(id, "text", x, y, 100, 20), text: body, originalText: body });

function world({ elements = [], settings = {}, state = {} } = {}) {
  const body = new FakeEl("body");
  const doc = { body, createElement: (tag) => new FakeEl(tag) };
  const frames = [];
  const win = {
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: (n) => { frames[n - 1] = null; },
    open: (...args) => opened.push(["win", ...args]),
  };
  const opened = [];
  const toasts = [];
  const handlers = { change: [], scroll: [], open: [], close: [], setting: [] };
  const sub = (list) => ({ on: (fn) => { list.push(fn); return () => { list.splice(list.indexOf(fn), 1); }; } });
  let nonce = 1;
  const app = {
    state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 40, offsetTop: 30, ...state },
    scene: { getSceneNonce: () => nonce },
    onChangeEmitter: sub(handlers.change),
    onScrollChangeEmitter: sub(handlers.scroll),
  };
  const cfg = { ...settings };
  const w = {
    doc, win, body, app, toasts, opened, handlers, cfg,
    list: elements,
    flush() { const due = frames.splice(0); for (const f of due) f?.(); },
    marks: () => body.children.filter((c) => c.classes.has("plexus-linkmarks")),
    nodes: () => w.marks().flatMap((m) => m.children),
    edit(list) { w.list = list; nonce += 1; for (const h of [...handlers.change]) h(); w.flush(); },
    pan(patch) { app.state = { ...app.state, ...patch }; for (const h of [...handlers.scroll]) h(); w.flush(); },
    open() { for (const h of [...handlers.open]) h({ app, drawingUid: "u1", el: new FakeEl("div") }); w.flush(); },
    close() { for (const h of [...handlers.close]) h({ drawingUid: "u1" }); },
    setSetting(key, value) { cfg[key] = value; for (const h of [...handlers.setting]) h(key, value); w.flush(); },
  };
  w.env = {
    doc, win,
    onEditorOpen: (fn) => { handlers.open.push(fn); return () => { handlers.open.splice(handlers.open.indexOf(fn), 1); }; },
    onEditorClose: (fn) => { handlers.close.push(fn); return () => { handlers.close.splice(handlers.close.indexOf(fn), 1); }; },
    onSettingChange: (fn) => { handlers.setting.push(fn); return () => { handlers.setting.splice(handlers.setting.indexOf(fn), 1); }; },
    settings: () => cfg,
    all: () => w.list,
    scripted: () => false,
    toast: (m) => toasts.push(m),
    host: { pageUidByTitle: (t) => (t === "Plan" ? "pageuid01" : null) },
    api: {
      ui: {
        mainWindow: { openPage: (a) => opened.push(["page", a.page.title ?? a.page.uid]), openBlock: (a) => opened.push(["block", a.block.uid]) },
        rightSidebar: { addWindow: (a) => opened.push(["side", a.window.type, a.window["block-uid"]]) },
      },
      data: { pull: (_p, [, title]) => (title === "Plan" ? { ":block/uid": "pageuid01" } : null) },
    },
    editor: () => w.editorEl ? { app, drawingUid: "u1", el: w.editorEl } : null,
  };
  return w;
}
const LINKED = () => [shape("a", 100, 200, 50, 40, { link: "[[Plan]]" }), shape("b", 10, 10, 5, 5), text("t", 300, 120, "see ((abcdefghi))")];

test("pack shape: id, group and one toggle command", () => {
  const w = world();
  assert.equal(pack.id, "linkmarks");
  assert.equal(pack.group, "Links");
  const rows = pack.commands(w.env);
  assert.deepEqual(rows.map((r) => r.id), ["toggle", "attachLocalFile"]);
  assert.equal(rows[0].label, "Toggle link marks");
  assert.equal(rows[0].when, "any");
  assert.ok(rows[0].hint.length <= 60);
  assert.doesNotThrow(() => pack.commands({}));
  assert.equal(typeof pack.setup, "function");
});

test("marks appear when an editor opens, at the right screen spots, one per linked shape", () => {
  const w = world({ elements: LINKED() });
  const off = pack.setup(w.env);
  assert.equal(w.marks().length, 0);
  w.open();
  const [layer] = w.marks();
  assert.ok(layer);
  assert.deepEqual([layer.style.left, layer.style.top], ["40px", "30px"]);
  assert.deepEqual(w.nodes().map((n) => n.style.transform), ["translate(84px, 184px)", "translate(284px, 104px)"]);
  assert.deepEqual(w.nodes().map((n) => n.className), ["plexus-linkmark plexus-linkmark--page", "plexus-linkmark plexus-linkmark--block"]);
  off();
  assert.equal(w.marks().length, 0);
});

test("marks follow pan and zoom without a rescan and move with a scene change", () => {
  const w = world({ elements: LINKED() });
  const off = pack.setup(w.env);
  w.open();
  w.pan({ scrollX: -50, scrollY: 20, zoom: { value: 2 } });
  assert.deepEqual(w.nodes().map((n) => n.style.transform), ["translate(84px, 424px)", "translate(484px, 264px)"]);
  w.edit([shape("a", 100, 200, 50, 40, { link: "[[Plan]]" })]);
  assert.equal(w.nodes().length, 1);
  w.edit([shape("b", 10, 10, 5, 5)]);
  assert.equal(w.marks().length, 0);
  off();
});

test("a scene with no links puts nothing on the page and a burst of changes costs one frame", () => {
  const w = world({ elements: [shape("b", 10, 10, 5, 5), text("t", 0, 0, "words")] });
  const off = pack.setup(w.env);
  w.open();
  assert.equal(w.marks().length, 0);
  for (let i = 0; i < 20; i++) for (const h of [...w.handlers.change]) h();
  assert.equal(w.marks().length, 0);
  off();
});

test("scene changes in one frame schedule one pass", () => {
  const w = world({ elements: LINKED() });
  let frames = 0;
  const real = w.win.requestAnimationFrame;
  w.win.requestAnimationFrame = (fn) => { frames += 1; return real(fn); };
  const off = pack.setup(w.env);
  w.open();
  frames = 0;
  for (let i = 0; i < 10; i++) for (const h of [...w.handlers.change]) h();
  for (const h of [...w.handlers.scroll]) h();
  assert.equal(frames, 2, "one frame for the marks, one for link brackets");
  off();
});

test("the toggle command hides and shows the marks for the session and does not write settings", () => {
  const w = world({ elements: LINKED() });
  const off = pack.setup(w.env);
  const [toggle] = pack.commands(w.env);
  w.open();
  assert.equal(w.nodes().length, 2);
  toggle.run();
  w.flush();
  assert.equal(w.marks().length, 0);
  assert.deepEqual(w.toasts, ["Link marks off"]);
  toggle.run();
  w.flush();
  assert.equal(w.nodes().length, 2);
  assert.deepEqual(w.toasts, ["Link marks off", "Link marks on"]);
  assert.equal(w.cfg.linkGlyphs, undefined);
  off();
});

test("the linkGlyphs setting turns marks off, and a change to it clears the session choice", () => {
  const w = world({ elements: LINKED(), settings: { linkGlyphs: false } });
  const off = pack.setup(w.env);
  const [toggle] = pack.commands(w.env);
  w.open();
  assert.equal(w.marks().length, 0);
  toggle.run();
  w.flush();
  assert.equal(w.nodes().length, 2);
  w.setSetting("linkGlyphs", true);
  assert.equal(w.nodes().length, 2);
  toggle.run();
  w.flush();
  assert.equal(w.marks().length, 0);
  w.setSetting("linkGlyphs", true);
  assert.equal(w.nodes().length, 2);
  w.setSetting("linkBrackets", "hide");
  assert.equal(w.nodes().length, 2);
  off();
});

test("marks hide while a dialog or menu is open or in zen mode", () => {
  const w = world({ elements: LINKED() });
  const off = pack.setup(w.env);
  w.open();
  const [layer] = w.marks();
  assert.equal(layer.style.display, "");
  w.app.state = { ...w.app.state, contextMenu: { items: [] } };
  w.edit(LINKED());
  assert.equal(w.marks()[0].style.display, "none");
  w.app.state = { ...w.app.state, contextMenu: null, zenModeEnabled: true };
  w.edit(LINKED());
  assert.equal(w.marks()[0].style.display, "none");
  w.app.state = { ...w.app.state, zenModeEnabled: false };
  w.edit(LINKED());
  assert.equal(w.marks()[0].style.display, "");
  off();
});

test("closing the editor removes the marks and the emitter listeners", () => {
  const w = world({ elements: LINKED() });
  const off = pack.setup(w.env);
  w.open();
  assert.equal(w.handlers.change.length, 2, "one for the marks, one for link brackets");
  assert.equal(w.handlers.scroll.length, 1);
  w.close();
  assert.equal(w.marks().length, 0);
  assert.equal(w.handlers.change.length, 0);
  assert.equal(w.handlers.scroll.length, 0);
  w.open();
  assert.equal(w.handlers.change.length, 2);
  off();
  assert.equal(w.handlers.change.length, 0);
  assert.equal(w.handlers.change.length, 0);
  assert.equal(w.handlers.scroll.length, 0);
  assert.equal(w.handlers.open.length + w.handlers.close.length + w.handlers.setting.length, 0);
});

test("setup does nothing without a document or the editor hooks", () => {
  assert.equal(typeof pack.setup({}), "function");
  assert.equal(typeof pack.setup({ doc: { createElement() {}, body: {} } }), "function");
});

test("a click on a mark opens the page, the block or the address; Shift opens the sidebar", () => {
  const list = [shape("a", 100, 200, 50, 40, { link: "[[Plan]]" }), text("t", 300, 120, "see ((abcdefghi))"), shape("u", 500, 500, 10, 10, { link: "https://example.com/x" })];
  const w = world({ elements: list });
  const off = pack.setup(w.env);
  w.open();
  const [page, block, url] = w.nodes();
  click(page);
  click(block);
  click(url);
  click(page, { shiftKey: true });
  click(block, { shiftKey: true });
  click(url, { shiftKey: true });
  assert.deepEqual(w.opened, [
    ["page", "pageuid01"], ["block", "abcdefghi"], ["win", "https://example.com/x", "_blank", "noopener"],
    ["side", "outline", "pageuid01"], ["side", "block", "abcdefghi"], ["win", "https://example.com/x", "_blank", "noopener"],
  ]);
  off();
});

test("a plain click minimises the full-screen editor first, like an ordinary link click; Shift does not", () => {
  const w = world({ elements: [shape("a", 100, 200, 50, 40, { link: "[[Plan]]" })] });
  const steps = [];
  const minimize = { click: () => steps.push("minimize") };
  const outer = { querySelector: (sel) => (sel === ".bp3-icon-minimize" ? minimize : null) };
  w.editorEl = { closest: (sel) => (sel === ".excalidraw-outer-container" ? outer : null), ownerDocument: { querySelectorAll: () => [] } };
  w.env.api.ui.mainWindow.openPage = (a) => steps.push(["page", a.page.uid]);
  const off = pack.setup(w.env);
  w.open();
  click(w.nodes()[0]);
  assert.deepEqual(steps, ["minimize", ["page", "pageuid01"]]);
  click(w.nodes()[0], { shiftKey: true });
  assert.deepEqual(steps, ["minimize", ["page", "pageuid01"]]);
  assert.deepEqual(w.opened, [["side", "outline", "pageuid01"]]);
  off();
});

test("Shift-click on a page that is not in the graph says so", () => {
  const w = world({ elements: [shape("a", 100, 200, 50, 40, { link: "[[Missing]]" })] });
  const off = pack.setup(w.env);
  w.open();
  click(w.nodes()[0], { shiftKey: true });
  assert.deepEqual(w.toasts, ["That page was not found"]);
  assert.deepEqual(w.opened, []);
  off();
});

test("openMark does nothing in a scripted run and survives an API that throws", () => {
  const w = world();
  assert.equal(pack.openMark({ ...w.env, scripted: () => true }, { kind: "page", title: "Plan" }), false);
  assert.equal(pack.openMark(w.env, null), false);
  const broken = { ...w.env, api: { ui: { mainWindow: { openPage: () => { throw new Error("x"); } } } } };
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(pack.openMark(broken, { kind: "page", title: "Plan" }), false); } finally { console.warn = warn; }
  assert.deepEqual(w.toasts, ["Could not open that link"]);
});
