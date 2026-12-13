import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { parseRegion } from "../src/model/region.js";
import * as cards from "../src/packs/cards.js";
import * as md from "../src/packs/mdimage.js";
import * as paste from "../src/packs/paste.js";
import {
  clipboardIds, installCanvasLinkPaste, matchingRegion, pasteCanvasMode, regionSpecFor, selectionShape,
} from "../src/view/paste.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 80, 20), text: t, originalText: t, fontSize: 16, containerId: null, ...extra });

// ---- CMD-089 / VIEWB-46: blocks outside Notes

function cardEnv({ elements, form }) {
  const toasts = [];
  const writes = [];
  const created = [];
  const moved = [];
  const tree = new Map([
    ["page00001", { uid: "page00001", string: "My page", children: ["holder001"] }],
    ["holder001", { uid: "holder001", string: "Holder", children: ["drawing01"], parentUid: "page00001" }],
    ["drawing01", { uid: "drawing01", string: "{{[[excalidraw]]}}", children: [], parentUid: "holder001" }],
    ["elsewhr01", { uid: "elsewhr01", string: "Shared back", children: ["kidblk001"], parentUid: "otherpage", pageTitle: "Other page" }],
    ["kidblk001", { uid: "kidblk001", string: "child line", children: [], parentUid: "elsewhr01" }],
  ]);
  let n = 0;
  const host = {
    graphName: () => "g",
    pullBlock: (uid) => { const b = tree.get(uid); return b ? { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: tree.get(c).string })) } : null; },
    blockInfo: (uid) => { const b = tree.get(uid); return b ? { uid, string: b.string, order: 0, parentUid: b.parentUid ?? null, pageTitle: b.pageTitle ?? "My page" } : null; },
    createBlock: async ({ parentUid, string }) => {
      const uid = `blk${String(++n).padStart(6, "0")}`;
      tree.set(uid, { uid, string, children: [], parentUid });
      tree.get(parentUid)?.children.push(uid);
      created.push({ uid, parentUid, string });
      return uid;
    },
    ensurePage: async (title) => { const uid = `pg${title.length}`; if (!tree.has(uid)) tree.set(uid, { uid, string: title, children: [] }); return uid; },
  };
  const api = { data: { block: { move: async (spec) => { moved.push(spec); } } } };
  const ed = { app: {}, drawingUid: "drawing01" };
  const forms = [form];
  const env = {
    host, api,
    plexus: () => null,
    need: () => ed,
    all: () => elements,
    selected: () => elements,
    scripted: () => false,
    toast: (m) => toasts.push(m),
    form: async (spec) => { env.lastForm = spec; return forms.shift() ?? null; },
    pick: async () => null,
    apply: (_ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
    insert: () => true,
    addFiles: () => true,
    newId: (() => { let i = 0; return () => `id${++i}`; })(),
    center: () => ({ x: 0, y: 0 }),
  };
  const rows = Object.fromEntries(cards.commands(env).map((r) => [r.id, r]));
  return { env, rows, toasts, writes, created, moved, tree };
}

test("relinkPatches re-points links, aliases and card embeds, and skips locked shapes", () => {
  const els = [
    rect("a", 0, 0, { link: "((old000001))" }),
    rect("b", 0, 0, { link: "[x](((old000001)))" }),
    rect("c", 0, 0, { link: "((old000001))", customData: { plexus: { embed: "((old000001))" } } }),
    rect("d", 0, 0, { link: "((old000001))", locked: true }),
    rect("e", 0, 0, { link: "((other0001))" }),
  ];
  const out = cards.relinkPatches(els, ["a", "b", "c", "d", "e"], "old000001", "new000001");
  assert.deepEqual([...out.keys()], ["a", "b", "c"]);
  assert.equal(out.get("a").link, "((new000001))");
  assert.equal(out.get("b").link, "[x](((new000001)))");
  assert.equal(out.get("c").customData.plexus.embed, "((new000001))");
  assert.ok(out.get("a").version > els[0].version);
});

test("move note on a block from elsewhere asks, and copies by default with its children", async () => {
  const s = cardEnv({ elements: [rect("a", 0, 0, { link: "((elsewhr01))" })], form: { title: "Ideas", how: "copy" } });
  await s.rows.noteToPage.run({});
  const how = s.env.lastForm.fields.find((f) => f.key === "how");
  assert.equal(how.value, "copy");
  assert.match(how.hint, /Other page/);
  assert.deepEqual(s.moved, []);
  assert.deepEqual(s.created.map((c) => [c.parentUid, c.string]), [["pg5", "Shared back"], ["blk000001", "child line"]]);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].label, "Link shape to the copy");
  assert.equal(s.writes[0].out[0].link, "((blk000001))");
  assert.match(s.toasts.at(-1), /Copied the block to \[\[Ideas\]\] and linked the shape to the copy/);
  assert.equal(s.tree.get("elsewhr01").parentUid, "otherpage", "the original stays");
});

test("move note can move a block from elsewhere when asked", async () => {
  const s = cardEnv({ elements: [rect("a", 0, 0, { link: "((elsewhr01))" })], form: { title: "Ideas", how: "move" } });
  await s.rows.noteToPage.run({});
  assert.deepEqual(s.moved, [{ location: { "parent-uid": "pg5", order: "last" }, block: { uid: "elsewhr01" } }]);
  assert.deepEqual(s.created, []);
  assert.deepEqual(s.writes, []);
  assert.deepEqual(s.toasts, ["Moved the note to [[Ideas]]"]);
});

test("move note refuses to move a block that holds the drawing", async () => {
  const s = cardEnv({ elements: [rect("a", 0, 0, { link: "((holder001))" })], form: { title: "Ideas", how: "move" } });
  await s.rows.noteToPage.run({});
  assert.deepEqual(s.moved, []);
  assert.deepEqual(s.toasts, ["That block holds this drawing. Copy it instead"]);
});

// ---- VIEWB-3 / VIEW-19: markdown images from blocks and from text

test("blockSourceOf finds the block a shape stands for", () => {
  assert.deepEqual(md.blockSourceOf([], text("t", "((blk000001))")), { uid: "blk000001", whole: true });
  assert.deepEqual(md.blockSourceOf([], text("t", "[Say](((blk000001)))")), { uid: "blk000001", whole: true });
  assert.deepEqual(md.blockSourceOf([], text("t", "see ((blk000001)) here")), { uid: "blk000001", whole: false });
  const r = rect("r", 0, 0, { link: "((blk000001))" });
  assert.deepEqual(md.blockSourceOf([r], r), { uid: "blk000001", whole: false });
  assert.equal(md.blockSourceOf([], text("t", "no refs")), null);
  assert.equal(md.blockSourceOf([], null), null);
});

function mdEnv({ blocks, live = [], forms = [], scripted = true }) {
  const toasts = [];
  const writes = [];
  const files = [];
  const created = [];
  const build = (uid) => {
    const b = blocks[uid];
    if (!b) return null;
    const out = { ":block/uid": uid, ":block/string": b.string };
    if (b.children?.length) out[":block/children"] = b.children.map((c, k) => ({ ...build(c), ":block/order": k }));
    return out;
  };
  let k = 0;
  let made = 0;
  const ed = { app: { state: { theme: "light" } }, drawingUid: "drawing01", el: { focus: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800 }) } };
  const env = {
    doc: {}, win: null,
    api: { data: { pull: (_p, [attr, uid]) => (attr === ":node/title" ? null : build(uid)), block: { update: async () => {} } } },
    host: {
      graphName: () => "g",
      pullBlock: (uid) => (blocks[uid] ? { uid, string: blocks[uid].string, children: (blocks[uid].children ?? []).map((c) => ({ uid: c, string: blocks[c].string })) } : null),
      createBlock: async ({ parentUid, string }) => {
        const uid = `new${String(++made).padStart(6, "0")}`;
        blocks[uid] = { string, children: [] };
        (blocks[parentUid].children ??= []).push(uid);
        created.push({ parentUid, string, uid });
        return uid;
      },
    },
    need: () => ed,
    editor: () => ed,
    all: () => live,
    selected: () => live.filter((el) => !el.isDeleted),
    toast: (m) => toasts.push(m),
    apply: (_ed, label, next, opts) => { writes.push({ label, next: next(live), opts }); return true; },
    insert: (_ed, label, elements) => { writes.push({ label, elements }); return true; },
    form: async () => forms.shift() ?? null,
    addFiles: (_ed, list) => { files.push(...list); return true; },
    newId: () => `n${++k}`,
    center: () => ({ x: 400, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.5,
    scripted: () => scripted,
  };
  const row = (id) => md.commands(env).find((r) => r.id === id);
  return { env, row, toasts, writes, files, created };
}

test("Render block as image replaces a text that is only the reference", async () => {
  const t = text("t", "((blk000001))", { x: 30, y: 40 });
  const f = mdEnv({ blocks: { blk000001: { string: "Hello **world**" } }, live: [t] });
  await f.row("renderBlock").run({});
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].label, "Render block as image");
  const out = f.writes[0].next;
  assert.equal(out.find((el) => el.id === "t").isDeleted, true);
  const img = out.find((el) => el.type === "image");
  assert.equal(img.link, "((blk000001))");
  assert.deepEqual([img.x, img.y], [30, 40]);
  assert.equal(f.files.length, 1);
});

test("Render block as image puts the image beside a linked shape and refuses a shape with no block", async () => {
  const r = rect("r", 10, 20, { link: "((blk000001))" });
  const f = mdEnv({ blocks: { blk000001: { string: "Hi" } }, live: [r] });
  await f.row("renderBlock").run({});
  assert.equal(f.writes.length, 1);
  const [img] = f.writes[0].elements;
  assert.deepEqual([img.x, img.y], [10 + 100 + 40, 20]);
  const none = mdEnv({ blocks: {}, live: [rect("q")] });
  await none.row("renderBlock").run({});
  assert.deepEqual(none.toasts, ["That shape has no block to draw"]);
  const gone = mdEnv({ blocks: {}, live: [r] });
  await gone.row("renderBlock").run({});
  assert.deepEqual(gone.toasts, ["That block was not found"]);
});

test("Paste text as Markdown image writes one note under Notes and draws it", async () => {
  const blocks = { drawing01: { string: "{{[[excalidraw]]}}", children: [] } };
  const f = mdEnv({ blocks, forms: [{ text: "# Title\nbody", width: 400, style: "plain" }] });
  await f.row("pasteAsImage").run({});
  assert.deepEqual(f.created.map((c) => [c.parentUid, c.string]), [["drawing01", "Notes"], ["new000001", "# Title\nbody"]]);
  assert.equal(f.writes.length, 1);
  const [img] = f.writes[0].elements;
  assert.equal(img.link, "((new000002))");
  assert.equal(img.width, 400);
  const again = mdEnv({ blocks, forms: [{ text: "second", width: 400, style: "plain" }] });
  await again.row("pasteAsImage").run({});
  assert.deepEqual(again.created.map((c) => c.string), ["second"], "Notes is reused");
});

test("Paste text as Markdown image writes nothing for empty text, a bad width or a cancel", async () => {
  for (const form of [{ text: "   ", width: 400, style: "plain" }, { text: "x", width: 5, style: "plain" }, null]) {
    const f = mdEnv({ blocks: { drawing01: { string: "x", children: [] } }, forms: [form] });
    await f.row("pasteAsImage").run({});
    assert.deepEqual(f.created, []);
    assert.deepEqual(f.writes, []);
  }
});

// ---- VIEWB-29: Excalidraw clipboard into a Roam block as a link

test("pasteCanvasMode reads either setting name and defaults to text", () => {
  assert.equal(pasteCanvasMode({}), "text");
  assert.equal(pasteCanvasMode(null), "text");
  assert.equal(pasteCanvasMode({ pasteCanvasAs: "link" }), "link");
  assert.equal(pasteCanvasMode({ "paste-canvas-as": "link" }), "link");
  assert.equal(pasteCanvasMode({ pasteCanvasAs: "odd" }), "text");
});

test("selectionShape folds a frame, an outer group and bound text", () => {
  const els = [
    { ...rect("fr"), type: "frame" },
    rect("in1", 0, 0, { frameId: "fr" }),
    rect("g1", 0, 0, { groupIds: ["inner", "outer"] }),
    rect("g2", 0, 0, { groupIds: ["outer"] }),
    rect("box"),
    text("lbl", "x", { containerId: "box" }),
  ];
  assert.deepEqual(selectionShape(els, ["fr", "in1"]), { kind: "frame", frameId: "fr" });
  assert.deepEqual(selectionShape(els, ["g1", "g2"]), { kind: "group", groupId: "outer" });
  assert.deepEqual(selectionShape(els, ["g1"]), { kind: "area", ids: ["g1"] });
  assert.deepEqual(selectionShape(els, ["box", "lbl"]), { kind: "area", ids: ["box"] });
  assert.equal(selectionShape(els, ["missing"]), null);
});

test("matchingRegion reuses a region with the same shapes, and regionSpecFor builds a new one", () => {
  const regions = [
    { uid: "reg000001", region: { supported: true, kind: "area", ids: ["b", "a"] } },
    { uid: "reg000002", region: { supported: true, kind: "frame", frameId: "fr" } },
    { uid: "reg000003", region: { supported: true, kind: "group", groupId: "g" } },
  ];
  assert.equal(matchingRegion(regions, { kind: "area", ids: ["a", "b"] }), "reg000001");
  assert.equal(matchingRegion(regions, { kind: "area", ids: ["a"] }), null);
  assert.equal(matchingRegion(regions, { kind: "frame", frameId: "fr" }), "reg000002");
  assert.equal(matchingRegion(regions, { kind: "group", groupId: "g" }), "reg000003");
  assert.deepEqual(regionSpecFor("drawing01", { kind: "area", ids: ["a"] }), { kind: "area", drawingUid: "drawing01", ids: ["a"], pad: 10 });
  assert.equal(regionSpecFor(null, { kind: "area", ids: ["a"] }), null);
});

test("clipboardIds reads only an Excalidraw clipboard payload", () => {
  const json = JSON.stringify({ type: "excalidraw/clipboard", elements: [{ id: "a" }, { id: "b", isDeleted: true }, { id: "c" }] });
  assert.deepEqual(clipboardIds(json), ["a", "c"]);
  assert.equal(clipboardIds("plain words"), null);
  assert.equal(clipboardIds('{"type":"excalidraw/clipboard",broken'), null);
});

function fakeWin() {
  const listeners = new Map();
  return {
    listeners,
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); },
  };
}
const blockTa = () => ({ tagName: "TEXTAREA", className: "rm-block-input", id: "block-input-x" });
const pasteEvent = (data, target = blockTa()) => {
  const e = { target, defaultPrevented: false, prevented: false, stopped: false, clipboardData: { types: ["text/plain"], getData: () => data } };
  e.preventDefault = () => { e.prevented = true; };
  e.stopImmediatePropagation = () => { e.stopped = true; };
  return e;
};
const CLIP = JSON.stringify({ type: "excalidraw/clipboard", elements: [{ id: "a" }] });

test("canvas link paste stays out of the way in text mode and takes over in link mode", async () => {
  const win = fakeWin();
  const inserted = [];
  let mode = "text";
  let t = 1000;
  const stop = installCanvasLinkPaste({ win, getSettings: () => ({ pasteCanvasAs: mode }), linkFor: async (ids) => `((reg${ids.join("")}00000))`, insertText: (ta, s) => inserted.push(s), now: () => t });
  const plain = pasteEvent(CLIP);
  win.listeners.get("paste")(plain);
  assert.equal(plain.prevented, false);
  mode = "link";
  const linked = pasteEvent(CLIP);
  win.listeners.get("paste")(linked);
  assert.equal(linked.prevented, true);
  assert.equal(linked.stopped, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(inserted, ["((rega00000))"]);
  const words = pasteEvent("hello");
  win.listeners.get("paste")(words);
  assert.equal(words.prevented, false);
  const elsewhere = pasteEvent(CLIP, { tagName: "INPUT" });
  win.listeners.get("paste")(elsewhere);
  assert.equal(elsewhere.prevented, false);
  stop();
  assert.equal(win.listeners.size, 0);
});

test("Ctrl+Shift+V asks for a link once, for 400 ms", async () => {
  const win = fakeWin();
  const inserted = [];
  let t = 0;
  installCanvasLinkPaste({ win, getSettings: () => ({}), linkFor: async () => "((reg000001))", insertText: (ta, s) => inserted.push(s), now: () => t });
  win.listeners.get("keydown")({ ctrlKey: true, shiftKey: true, key: "V", code: "KeyV" });
  t = 300;
  const soon = pasteEvent(CLIP);
  win.listeners.get("paste")(soon);
  assert.equal(soon.prevented, true);
  t = 900;
  const late = pasteEvent(CLIP);
  win.listeners.get("paste")(late);
  assert.equal(late.prevented, false);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(inserted, ["((reg000001))"]);
});

test("canvas link paste without its callbacks installs nothing", () => {
  const win = fakeWin();
  const stop = installCanvasLinkPaste({ win, getSettings: () => ({}) });
  assert.equal(win.listeners.size, 0);
  stop();
});

test("Copy selection as Roam link reuses a region or makes one, then copies ((uid))", async () => {
  const els = [rect("a"), rect("b")];
  const made = [];
  const copied = [];
  const toasts = [];
  let regions = [];
  const env = {
    host: { regionsOf: () => regions, createRegion: async (uid, s) => { made.push([uid, s]); return "reg000009"; } },
    need: () => ({ app: {}, drawingUid: "drawing01" }),
    all: () => els,
    selected: () => els,
    toast: (m) => toasts.push(m),
    scripted: () => true,
    form: async () => null,
    insert: () => true,
  };
  const row = paste.commands(env, { writeClipboard: async (s) => { copied.push(s); return true; }, readClipboard: async () => "" }).find((r) => r.id === "copy-roam-link");
  assert.ok(row.label.length <= 30 && row.hint.length <= 60);
  await row.run({});
  assert.equal(made.length, 1);
  assert.equal(made[0][0], "drawing01");
  const region = parseRegion(made[0][1]);
  assert.equal(region.kind, "area");
  assert.deepEqual([...region.ids].sort(), ["a", "b"]);
  assert.deepEqual(copied, ["((reg000009))"]);
  regions = [{ uid: "reg000001", region: { supported: true, kind: "area", ids: ["a", "b"] } }];
  await row.run({});
  assert.equal(made.length, 1, "no second region");
  assert.deepEqual(copied, ["((reg000009))", "((reg000001))"]);
});
