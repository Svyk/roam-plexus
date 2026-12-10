import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import * as cards from "../src/packs/cards.js";
import { isBlockCard } from "../src/model/card-tools.js";
import { canCarry } from "../src/model/link-tools.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 80, 20), text: t, originalText: t, fontSize: 16, containerId: null, ...extra });

// A fake env with an in-memory scene and an in-memory block tree.
function setup({ elements = [], selection = null, form = {}, picks = [], noEditor = false, scripted = false, applyOk = true } = {}) {
  const toasts = [];
  const writes = [];
  const created = [];
  const moved = [];
  const opened = [];
  const added = [];
  const tree = new Map([["drawing01", { uid: "drawing01", string: "{{[[excalidraw]]}}", children: [], parentUid: "page00001", order: 3, pageTitle: "My page" }]]);
  let n = 0;
  const host = {
    graphName: () => "g",
    pullBlock: (uid) => { const b = tree.get(uid); return b ? { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: tree.get(c).string })) } : null; },
    blockInfo: (uid) => { const b = tree.get(uid); return b ? { uid, string: b.string, order: b.order ?? 0, parentUid: b.parentUid ?? null, pageTitle: b.pageTitle ?? "My page" } : null; },
    createBlock: async ({ parentUid, string }) => {
      const uid = `blk${String(++n).padStart(6, "0")}`;
      tree.set(uid, { uid, string, children: [], parentUid, order: tree.get(parentUid)?.children.length ?? 0 });
      tree.get(parentUid)?.children.push(uid);
      created.push({ uid, parentUid, string });
      return uid;
    },
    ensurePage: async (title) => { const uid = `pg${title.length}`; if (!tree.has(uid)) tree.set(uid, { uid, string: title, children: [] }); return uid; },
    openBlock: async (uid, opts) => { opened.push([uid, opts]); },
    createDrawing: async (args) => { created.push({ drawing: args }); return { uid: "newdraw01", pageUid: null }; },
  };
  const api = { data: { block: { move: async (spec) => { moved.push(spec); tree.get(spec.block.uid).parentUid = spec.location["parent-uid"]; } } } };
  const app = { files: { f1: { mimeType: "image/png", dataURL: "data:x", created: 1 } } };
  const ed = { app, drawingUid: "drawing01" };
  const current = () => elements;
  const forms = Array.isArray(form) ? [...form] : [form];
  const env = {
    host, api,
    plexus: () => null,
    need: () => (noEditor ? null : ed),
    all: current,
    selected: () => (selection ? elements.filter((el) => selection.includes(el.id)) : elements),
    scripted: () => scripted,
    toast: (m) => toasts.push(m),
    form: async () => (forms.length ? forms.shift() : null),
    pick: async () => picks.shift() ?? null,
    apply: (editor, label, next, opts) => { writes.push({ label, out: next(env.all()), opts }); return applyOk; },
    insert: (editor, label, els) => { writes.push({ label, inserted: els }); return true; },
    addFiles: (editor, files) => { added.push(files); return true; },
    newId: (() => { let i = 0; return () => `id${++i}`; })(),
    center: () => ({ x: 500, y: 300 }),
    onEditorOpen: undefined,
  };
  const rows = Object.fromEntries(cards.commands(env).map((r) => [r.id, r]));
  return { env, rows, toasts, writes, created, moved, opened, added, tree };
}

const hasCommand = (rows, id, when) => {
  assert.ok(rows[id], id);
  assert.ok(rows[id].label.length <= 30, rows[id].label);
  assert.ok(rows[id].hint.length <= 60, rows[id].hint);
  assert.deepEqual(rows[id].when, when);
};

test("every row has a short label, a hint and a when", () => {
  const { rows } = setup();
  hasCommand(rows, "addNote", { min: 1, match: canCarry });
  hasCommand(rows, "openNote", { min: 1 });
  hasCommand(rows, "openNoteMain", { min: 1 });
  hasCommand(rows, "pickNote", { min: 1, match: canCarry });
  hasCommand(rows, "noteToPage", { min: 1 });
  hasCommand(rows, "textToBlock", { min: 1, types: ["text"] });
  hasCommand(rows, "cardToPage", { min: 1, match: isBlockCard });
  hasCommand(rows, "selectionToDrawing", { min: 1 });
  hasCommand(rows, "placeStaged", "any");
  assert.equal(cards.id, "cards");
  assert.equal(cards.group, "Cards");
});

test("with no editor no command writes or toasts again", async () => {
  const s = setup({ noEditor: true, elements: [rect("a")] });
  for (const row of Object.values(s.rows)) await row.run({});
  assert.deepEqual(s.writes, []);
  assert.deepEqual(s.created, []);
  assert.deepEqual(s.toasts, []);
});

test("nothing suitable selected: a hint and no write", async () => {
  const s = setup({ elements: [{ ...baseElement("ar", "arrow", 0, 0, 5, 5), points: [[0, 0], [5, 5]] }] });
  await s.rows.addNote.run({});
  await s.rows.openNote.run({});
  await s.rows.pickNote.run({});
  await s.rows.noteToPage.run({});
  await s.rows.textToBlock.run({});
  await s.rows.cardToPage.run({});
  assert.deepEqual(s.toasts, ["Select a shape first", "Select a shape first", "Select a shape first", "Select a shape first", "Select a text element first", "Select a block card first"]);
  assert.deepEqual(s.writes, []);
  assert.deepEqual(s.created, []);
  const empty = setup({ elements: [] });
  await empty.rows.selectionToDrawing.run({});
  assert.deepEqual(empty.toasts, ["Select shapes first"]);
});

test("add note behind shape: creates Notes once, a child block, and links the shape", async () => {
  const s = setup({ elements: [rect("a")], form: [{ text: "Remember this" }, { text: "Second" }] });
  await s.rows.addNote.run({});
  assert.deepEqual(s.created.map((c) => [c.parentUid, c.string]), [["drawing01", "Notes"], ["blk000001", "Remember this"]]);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].out[0].link, "((blk000002))");
  assert.deepEqual(s.writes[0].opts.select, ["a"]);
  assert.deepEqual(s.toasts, ["Note added under Notes on My page"]);
  assert.deepEqual(s.opened, []);
});

test("add note: the second note reuses Notes", async () => {
  const s = setup({ elements: [rect("a"), rect("b")], selection: ["a"], form: [{ text: "One" }, { text: "Two" }] });
  await s.rows.addNote.run({});
  s.env.selected = () => [rect("b")];
  s.env.all = () => [rect("b")];
  await s.rows.addNote.run({});
  assert.equal(s.created.filter((c) => c.string === "Notes").length, 1);
  assert.deepEqual(s.created.map((c) => c.string), ["Notes", "One", "Two"]);
});

test("add note with empty text opens the new block in the sidebar; scripted runs do not", async () => {
  const s = setup({ elements: [rect("a")], form: { text: "" } });
  await s.rows.addNote.run({});
  assert.deepEqual(s.opened, [["blk000002", { sidebar: true }]]);
  const q = setup({ elements: [rect("a")], form: { text: "" }, scripted: true });
  await q.rows.addNote.run({});
  assert.deepEqual(q.opened, []);
  assert.equal(q.writes.length, 1);
});

test("add note on a shape that already links a block opens it instead", async () => {
  const s = setup({ elements: [rect("a", 0, 0, { link: "((existing1))" })] });
  await s.rows.addNote.run({});
  assert.deepEqual(s.opened, [["existing1", { sidebar: true }]]);
  assert.deepEqual(s.created, []);
  assert.deepEqual(s.writes, []);
});

test("cancelled form writes nothing", async () => {
  const s = setup({ elements: [rect("a")], form: null });
  await s.rows.addNote.run({});
  assert.deepEqual(s.created, []);
  assert.deepEqual(s.writes, []);
  const t = setup({ elements: [text("t", "hi")], form: null });
  await t.rows.textToBlock.run({});
  assert.deepEqual(t.created, []);
  const d = setup({ elements: [rect("a")], form: null });
  await d.rows.selectionToDrawing.run({});
  assert.deepEqual(d.created, []);
});

test("open note: sidebar and main window; a shape without a note toasts", async () => {
  const s = setup({ elements: [rect("a", 0, 0, { link: "((existing1))" })] });
  await s.rows.openNote.run({});
  await s.rows.openNoteMain.run({});
  assert.deepEqual(s.opened, [["existing1", { sidebar: true }], ["existing1", { sidebar: false }]]);
  const none = setup({ elements: [rect("a")] });
  await none.rows.openNote.run({});
  assert.deepEqual(none.toasts, ["This shape has no note yet"]);
  const q = setup({ elements: [rect("a", 0, 0, { link: "((existing1))" })], scripted: true });
  await q.rows.openNote.run({});
  assert.deepEqual(q.opened, []);
});

function withNotes(extra = {}) {
  const s = setup(extra);
  s.tree.set("notes0001", { uid: "notes0001", string: "Notes", children: ["nn1", "nn2"] });
  s.tree.set("nn1", { uid: "nn1", string: "First", children: [] });
  s.tree.set("nn2", { uid: "nn2", string: "Second", children: [] });
  s.tree.get("drawing01").children.push("notes0001");
  return s;
}

test("pick note links the shape to the chosen note", async () => {
  const t = withNotes({ elements: [rect("a")], picks: [{ id: "nn2", label: "Second" }] });
  await t.rows.pickNote.run({});
  assert.equal(t.writes[0].out[0].link, "((nn2))");
  assert.deepEqual(t.toasts, ["Linked to \u201cSecond\u201d"]);
  const empty = setup({ elements: [rect("a")] });
  await empty.rows.pickNote.run({});
  assert.deepEqual(empty.toasts, ["No notes yet. Use Add note behind shape first"]);
  const cancelled = withNotes({ elements: [rect("a")], picks: [null] });
  await cancelled.rows.pickNote.run({});
  assert.deepEqual(cancelled.writes, []);
});

function withNote(extra = {}) {
  const s = setup({ elements: [rect("a", 0, 0, { link: "((nn1xxxxxx))" })], ...extra });
  s.tree.set("notes0001", { uid: "notes0001", string: "Notes", children: ["nn1xxxxxx"] });
  s.tree.set("nn1xxxxxx", { uid: "nn1xxxxxx", string: "My first note\nmore", children: [], parentUid: "notes0001" });
  s.tree.get("drawing01").children.push("notes0001");
  return s;
}

test("move note to its own page moves the block, keeps the link", async () => {
  const s = withNote({ form: { title: "Ideas page" } });
  await s.rows.noteToPage.run({});
  assert.deepEqual(s.moved, [{ location: { "parent-uid": "pg10", order: "last" }, block: { uid: "nn1xxxxxx" } }]);
  assert.deepEqual(s.writes, []);
  assert.deepEqual(s.toasts, ["Moved the note to [[Ideas page]]"]);
});

test("move note refuses a block that is not a note of this drawing and a blank title", async () => {
  const s = setup({ elements: [rect("a", 0, 0, { link: "((elsewhere1))" })] });
  s.tree.set("elsewhere1", { uid: "elsewhere1", string: "x", children: [], parentUid: "other" });
  await s.rows.noteToPage.run({});
  assert.deepEqual(s.moved, []);
  assert.match(s.toasts[0], /Only blocks under Notes/);
  const blank = withNote({ form: { title: "[[]]" } });
  await blank.rows.noteToPage.run({});
  assert.deepEqual(blank.moved, []);
  assert.deepEqual(blank.toasts, ["Enter a page title"]);
  const cancel = withNote({ form: null });
  await cancel.rows.noteToPage.run({});
  assert.deepEqual(cancel.moved, []);
});

test("card to its own page moves the block and re-points the card", async () => {
  const [card, label] = makeEmbedAnchor({ ref: "((nn1xxxxxx))", label: "My first note" });
  const s = withNote({ form: { title: "Card page" } });
  s.env.all = () => [card, label];
  s.env.selected = () => [card, label];
  await s.rows.cardToPage.run({});
  assert.equal(s.moved.length, 1);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].out[0].link, "[[Card page]]");
  assert.equal(s.writes[0].out[0].customData.plexus.embed, "[[Card page]]");
});

test("text to block under Notes: one block per text, cards replace the text", async () => {
  const s = setup({ elements: [text("t1", "Alpha\nbeta"), text("t2", "Gamma"), rect("r")], form: { dest: "notes", page: "", split: false } });
  await s.rows.textToBlock.run({});
  assert.deepEqual(s.created.map((c) => c.string), ["Notes", "Alpha\nbeta", "Gamma"]);
  const out = s.writes[0].out;
  assert.equal(out.filter((el) => !el.isDeleted && el.type === "text" && !el.containerId).length, 0);
  assert.equal(s.writes[0].opts.select.length, 2);
  assert.deepEqual(s.toasts, ["Created 2 blocks in Notes on My page"]);
});

test("text to block with split lines makes child blocks, on a chosen page", async () => {
  const s = setup({ elements: [text("t1", "Title\none\ntwo")], form: { dest: "page", page: "Target", split: true } });
  await s.rows.textToBlock.run({});
  assert.deepEqual(s.created.map((c) => [c.parentUid, c.string]), [["pg6", "Title"], ["blk000001", "one"], ["blk000001", "two"]]);
  assert.deepEqual(s.toasts, ["Created 1 block in [[Target]]"]);
  const blank = setup({ elements: [text("t1", "x")], form: { dest: "page", page: "  ", split: false } });
  await blank.rows.textToBlock.run({});
  assert.deepEqual(blank.created, []);
  assert.deepEqual(blank.toasts, ["Enter a page title"]);
});

test("text to block reports a drawing that could not change", async () => {
  const s = setup({ elements: [text("t1", "x")], form: { dest: "notes", page: "", split: false }, applyOk: false });
  await s.rows.textToBlock.run({});
  assert.match(s.toasts[0], /drawing was not changed/);
});

test("selection to new drawing: creates the drawing below, leaves a link card, stages the shapes", async () => {
  const els = [rect("a", 100, 100), rect("b", 300, 100)];
  const s = setup({ elements: els, form: { leave: true, keep: true } });
  await s.rows.selectionToDrawing.run({});
  assert.deepEqual(s.created, [{ drawing: { parentUid: "page00001", order: 4 } }]);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].out.length, 4);
  assert.equal(s.writes[0].out[2].link, "((newdraw01))");
  assert.match(s.toasts[0], /Place staged selection/);
});

test("selection to new drawing without a card and keeping originals writes nothing to the scene; move deletes them", async () => {
  const s = setup({ elements: [rect("a")], form: { leave: false, keep: true } });
  await s.rows.selectionToDrawing.run({});
  assert.deepEqual(s.writes, []);
  const m = setup({ elements: [rect("a")], form: { leave: false, keep: false } });
  await m.rows.selectionToDrawing.run({});
  assert.equal(m.writes[0].out.find((e) => e.id === "a").isDeleted, true);
});

test("place staged selection puts the staged shapes at the view centre, with their files", async () => {
  const img = { ...baseElement("im", "image", 100, 100, 40, 40), fileId: "f1" };
  const s = setup({ elements: [rect("a", 100, 100), img], form: { leave: false, keep: true } });
  await s.rows.selectionToDrawing.run({});
  await s.rows.placeStaged.run({});
  assert.equal(s.added.length, 1);
  assert.equal(s.added[0][0].id, "f1");
  const inserted = s.writes[0].inserted;
  assert.equal(inserted.length, 2);
  assert.ok(inserted.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y)));
  cards.setup({ toast() {} })();
  const none = setup({ elements: [rect("a")] });
  await none.rows.placeStaged.run({});
  assert.deepEqual(none.toasts, ["Nothing staged. Run Selection to new drawing first"]);
});

test("setup hints when the new drawing opens and cleans up", () => {
  let handler;
  let removed = 0;
  const toasts = [];
  const env = { onEditorOpen: (fn) => { handler = fn; return () => { removed++; }; }, toast: (m) => toasts.push(m) };
  const off = cards.setup(env);
  handler({ drawingUid: "nothing" });
  assert.deepEqual(toasts, []);
  off();
  assert.equal(removed, 1);
  assert.doesNotThrow(() => cards.setup({ toast() {} })());
});
