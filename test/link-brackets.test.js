import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { RAW_KEY } from "../src/model/raw-text.js";
import { BRACKETS_LABEL, EDITOR_SELECTOR, bracketMode, fillEditor, installLinkBrackets, syncBrackets } from "../src/view/link-brackets.js";

const measure = (s, f) => String(s).length * f * 0.5;
const text = (id, body, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 100, 25), text: body, originalText: body, fontSize: 20, ...extra });

function fakeBox(value) {
  const box = {
    value,
    events: [],
    caret: null,
    setSelectionRange(a, b) { box.caret = [a, b]; },
    dispatchEvent(e) { box.events.push([e.type, e.bubbles]); return true; },
  };
  return box;
}

function world({ elements = [], settings = {} } = {}) {
  const frames = [];
  const win = {
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: (n) => { frames[n - 1] = null; },
  };
  const handlers = { change: [], open: [], close: [], setting: [] };
  let nonce = 1;
  const box = { current: null };
  const editorEl = { querySelector: (sel) => (sel === EDITOR_SELECTOR ? box.current : null) };
  const app = {
    state: {},
    list: elements,
    scene: { getSceneNonce: () => nonce },
    getSceneElementsIncludingDeleted: () => app.list,
    onChangeEmitter: { on: (fn) => { handlers.change.push(fn); return () => { handlers.change.splice(handlers.change.indexOf(fn), 1); }; } },
  };
  const cfg = { ...settings };
  const writes = [];
  const w = {
    app, win, handlers, cfg, writes, box,
    flush() { for (let i = 0; i < 5 && frames.length; i++) { const due = frames.splice(0); for (const f of due) f?.(); } },
    change() { for (const h of [...handlers.change]) h(); w.flush(); },
    edit(list) { app.list = list; nonce += 1; w.change(); },
    open() { for (const h of [...handlers.open]) h({ app, drawingUid: "u1", el: editorEl }); w.flush(); },
    close() { for (const h of [...handlers.close]) h({ drawingUid: "u1" }); },
    setSetting(key, value) { cfg[key] = value; for (const h of [...handlers.setting]) h(key, value); w.flush(); },
    find: (id) => app.list.find((e) => e.id === id),
  };
  w.env = {
    win, doc: {},
    settings: () => cfg,
    all: (a) => a.getSceneElementsIncludingDeleted(),
    apply: (ed, label, next, opts = {}) => {
      writes.push({ label, undo: opts.undo });
      app.list = typeof next === "function" ? next(app.list) : next;
      nonce += 1;
      for (const h of [...handlers.change]) h();
      return true;
    },
    onEditorOpen: (fn) => { handlers.open.push(fn); return () => { handlers.open.splice(handlers.open.indexOf(fn), 1); }; },
    onEditorClose: (fn) => { handlers.close.push(fn); return () => { handlers.close.splice(handlers.close.indexOf(fn), 1); }; },
    onSettingChange: (fn) => { handlers.setting.push(fn); return () => { handlers.setting.splice(handlers.setting.indexOf(fn), 1); }; },
  };
  return w;
}

test("bracketMode reads the setting and treats anything but hide as show", () => {
  assert.equal(bracketMode({ settings: () => ({ linkBrackets: "hide" }) }), "hide");
  assert.equal(bracketMode({ settings: () => ({ linkBrackets: "show" }) }), "show");
  assert.equal(bracketMode({ settings: () => ({}) }), "show");
  assert.equal(bracketMode({ settings: () => { throw new Error("x"); } }), "show");
  assert.equal(bracketMode({}), "show");
});

test("fillEditor puts the raw words in the text box, the caret at the end, and tells Excalidraw", () => {
  const box = fakeBox("see A");
  assert.equal(fillEditor(box, "see [[A]]"), true);
  assert.equal(box.value, "see [[A]]");
  assert.deepEqual(box.caret, [9, 9]);
  assert.deepEqual(box.events, [["input", true]]);
  assert.equal(fillEditor(box, "see [[A]]"), true);
  assert.equal(box.events.length, 1, "no event when the text is already there");
  assert.equal(fillEditor(null, "x"), false);
  assert.equal(fillEditor(fakeBox(""), null), false);
});

test("opening a drawing in hide mode hides the brackets once, outside undo", () => {
  const w = world({ elements: [text("t", "see [[Plan]]"), text("p", "plain")], settings: { linkBrackets: "hide" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.deepEqual(w.writes, [{ label: BRACKETS_LABEL, undo: false }]);
  assert.equal(w.find("t").text, "see Plan");
  assert.equal(w.find("t").customData[RAW_KEY], "see [[Plan]]");
  assert.equal(w.find("p").text, "plain");
  w.change();
  w.edit([...w.app.list]);
  assert.equal(w.writes.length, 1, "nothing more to write");
  off();
});

test("a drawing without bracketed links costs a scan and no write; show mode on a plain drawing writes nothing", () => {
  const w = world({ elements: [text("p", "plain"), text("b", "((abcdefghi))")], settings: { linkBrackets: "hide" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.writes.length, 0);
  off();
  const s = world({ elements: [text("t", "see [[Plan]]")] });
  const off2 = installLinkBrackets(s.env, { measure });
  s.open();
  assert.equal(s.writes.length, 0);
  assert.equal(s.find("t").text, "see [[Plan]]");
  off2();
});

test("opening a hidden drawing in show mode puts the brackets back", () => {
  const w = world({ elements: [text("t", "see [[Plan]]")], settings: { linkBrackets: "hide" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  w.close();
  w.cfg.linkBrackets = "show";
  w.open();
  assert.equal(w.find("t").text, "see [[Plan]]");
  assert.equal(Object.hasOwn(w.find("t").customData ?? {}, RAW_KEY), false);
  assert.deepEqual(w.writes.map((x) => x.undo), [false, false]);
  off();
});

test("a setting change while a drawing is open switches the mode both ways", () => {
  const w = world({ elements: [text("t", "see [[Plan]]")] });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.writes.length, 0);
  w.setSetting("linkBrackets", "hide");
  assert.equal(w.find("t").text, "see Plan");
  w.setSetting("linkBrackets", "show");
  assert.equal(w.find("t").text, "see [[Plan]]");
  w.setSetting("linkGlyphs", false);
  assert.equal(w.writes.length, 2);
  off();
});

test("a setting changed outside Plexus is picked up on the next editor change", () => {
  const w = world({ elements: [text("t", "see [[Plan]]")] });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  w.cfg.linkBrackets = "hide";
  w.change();
  assert.equal(w.find("t").text, "see Plan");
  off();
});

test("editing a hidden text shows the raw words; ending the edit hides them again without an undo step", () => {
  const w = world({ elements: [text("t", "see [[Plan]]")], settings: { linkBrackets: "hide" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.writes.length, 1);
  w.box.current = fakeBox("see Plan");
  w.app.state = { editingTextElement: { id: "t" } };
  w.change();
  assert.equal(w.box.current.value, "see [[Plan]]");
  assert.deepEqual(w.box.current.caret, [12, 12]);
  assert.deepEqual(w.box.current.events, [["input", true]]);
  w.edit(w.app.list.map((e) => (e.id === "t" ? { ...e, text: "see [[Plan]] and [[Other]]", originalText: "see [[Plan]] and [[Other]]", version: e.version + 1 } : e)));
  assert.equal(w.writes.length, 1, "no write while the text is open");
  w.app.state = { editingTextElement: null };
  w.change();
  assert.equal(w.find("t").text, "see Plan and Other");
  assert.equal(w.find("t").customData[RAW_KEY], "see [[Plan]] and [[Other]]");
  assert.deepEqual(w.writes.map((x) => x.undo), [false, false]);
  off();
});

test("the text box is looked for over a few frames, and a new or plain text is left alone", () => {
  const w = world({ elements: [text("t", "see [[Plan]]"), text("p", "plain")], settings: { linkBrackets: "hide" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  w.app.state = { editingTextElement: { id: "t" } };
  for (const h of [...w.handlers.change]) h();
  w.box.current = fakeBox("see Plan");
  w.flush();
  assert.equal(w.box.current.value, "see [[Plan]]");
  w.app.state = { editingTextElement: { id: "p" } };
  w.box.current = fakeBox("plain");
  w.change();
  assert.equal(w.box.current.events.length, 0);
  off();
});

test("show mode never touches the text box", () => {
  const w = world({ elements: [text("t", "see [[Plan]]")] });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  w.box.current = fakeBox("see [[Plan]]");
  w.app.state = { editingTextElement: { id: "t" } };
  w.change();
  assert.equal(w.box.current.events.length, 0);
  off();
});

test("closing and cleanup remove every listener", () => {
  const w = world({ elements: [text("t", "see [[Plan]]")], settings: { linkBrackets: "hide" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.handlers.change.length, 1);
  w.close();
  assert.equal(w.handlers.change.length, 0);
  w.open();
  off();
  assert.equal(w.handlers.change.length, 0);
  assert.equal(w.handlers.open.length, 0);
  assert.equal(w.handlers.close.length, 0);
  assert.equal(w.handlers.setting.length, 0);
  assert.equal(typeof installLinkBrackets({}), "function");
});

test("syncBrackets reports whether it wrote", () => {
  const w = world({ elements: [text("t", "[[A]]")] });
  const ed = { app: w.app, drawingUid: "u1" };
  assert.equal(syncBrackets(w.env, ed, { measure, mode: "show" }), false);
  assert.equal(syncBrackets(w.env, ed, { measure, mode: "hide" }), true);
  assert.equal(syncBrackets(w.env, null, { measure, mode: "hide" }), false);
});
