import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import { drawingName } from "../src/model/drawing-name.js";
import { FRAME_GAP, FRAME_PRESETS } from "../src/model/frames.js";
import * as cardsPack from "../src/packs/cards.js";
import { backCardSize, blockUidsOf, nestedContentReason } from "../src/packs/cards.js";
import { plexusCanvasItems } from "../src/view/context-menus.js";

const DRAW = "{{[[excalidraw]]}}";
const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 160, 100), ...extra });
const txt = (id, containerId, t) => ({ ...baseElement(id, "text", 0, 0, 80, 20), text: t, originalText: t, containerId });
const frame = (id, x, order, extra = {}) => ({ ...baseElement(id, "frame", x, 50, 400, 300), name: null, customData: { plexus: { order } }, ...extra });

function makeStore(initial = {}) {
  const map = new Map(Object.entries(initial).map(([uid, b]) => [uid, { uid, string: b.string ?? "", children: [...(b.children ?? [])], parentUid: b.parentUid ?? null, order: b.order ?? 0, pageTitle: b.pageTitle ?? "Page" }]));
  let seq = 0;
  const pullBlock = (uid) => {
    const b = map.get(uid);
    if (!b) return null;
    return { uid: b.uid, string: b.string, children: b.children.map((c) => map.get(c)).filter(Boolean).map((k) => ({ uid: k.uid, string: k.string })) };
  };
  const createBlock = async ({ parentUid, order = "last", string = "" }) => {
    const uid = `new${String(++seq).padStart(6, "0")}`;
    map.set(uid, { uid, string, children: [], parentUid, order: 0, pageTitle: "Page" });
    const parent = map.get(parentUid);
    if (parent) { if (order === 0) parent.children.unshift(uid); else parent.children.push(uid); }
    return uid;
  };
  const moveBlock = async ({ location, block }) => {
    const b = map.get(block.uid);
    if (!b) return;
    const old = map.get(b.parentUid);
    if (old) old.children = old.children.filter((c) => c !== b.uid);
    b.parentUid = location["parent-uid"];
    map.get(b.parentUid)?.children.push(b.uid);
  };
  const blockInfo = (uid) => {
    const b = map.get(uid);
    return b ? { uid: b.uid, string: b.string, order: b.order, parentUid: b.parentUid, pageTitle: b.pageTitle } : null;
  };
  return { map, pullBlock, createBlock, moveBlock, blockInfo };
}

function harness({ store, scene: initial = [], selection = null, forms = [], settings = {}, pullNull = false, refs = 0, createBlock } = {}) {
  const s = store;
  let scene = initial;
  const log = { toasts: [], opts: [], inserted: [], applies: [], deleted: [], files: [] };
  const pullRaw = (uid) => {
    const b = s.map.get(uid);
    if (!b) return null;
    return { ":block/uid": b.uid, ":block/string": b.string, ":block/order": 0, ":block/children": b.children.map((c, i) => ({ ...pullRaw(c), ":block/order": i })) };
  };
  const ed = { app: { files: {} }, drawingUid: "drawing01" };
  const env = {
    host: {
      graphName: () => "g",
      pullBlock: s.pullBlock,
      blockInfo: s.blockInfo,
      createBlock: createBlock ?? s.createBlock,
      createDrawing: async ({ parentUid }) => {
        s.map.set("nested001", { uid: "nested001", string: DRAW, children: [], parentUid, order: 2, pageTitle: "Canvas" });
        return { uid: "nested001" };
      },
      deleteBlock: async (uid) => { log.deleted.push(uid); },
      drawing: () => ({ elements: scene, appState: { viewBackgroundColor: "#ffffff" } }),
    },
    api: {
      data: {
        pull: (pattern, [, uid]) => {
          if (/_refs/.test(String(pattern))) return { ":block/_refs": Array.from({ length: refs }, (_, i) => ({ ":block/uid": `r${i}` })) };
          return pullNull ? null : pullRaw(uid);
        },
        block: { move: s.moveBlock },
      },
    },
    plexus: () => null,
    need: () => ed,
    editor: () => ed,
    all: () => scene,
    selected: () => (selection ? scene.filter((el) => selection.includes(el.id)) : scene),
    scripted: () => false,
    settings: () => settings,
    toast: (m, o) => { log.toasts.push(m); log.opts.push(o); },
    form: async (spec) => { const next = forms.shift(); return typeof next === "function" ? next(spec) : next; },
    apply: (_ed, label, next, opts) => { scene = next(scene); log.applies.push({ label, opts }); return true; },
    insert: (_ed, label, els, opts) => { log.inserted.push({ label, els, opts }); scene = [...scene, ...els]; return true; },
    addFiles: (_ed, files) => { log.files.push(files); return true; },
    newId: (() => { let i = 0; return () => `id${++i}`; })(),
    center: () => ({ x: 500, y: 300 }),
  };
  const rows = Object.fromEntries(cardsPack.commands(env, { writer: { write: async () => true } }).map((r) => [r.id, r]));
  return { env, log, rows, scene: () => scene, setScene: (next) => { scene = next; } };
}

const kidsOf = (s, uid) => s.pullBlock(uid).children.map((c) => c.uid);

test("blockUidsOf reads plain and alias links, embed cards, markdown images and bound text, never bound text alone", () => {
  const [card, cardText] = makeEmbedAnchor({ ref: "((embedNote))", label: "E", x: 0, y: 0 });
  const md = { ...baseElement("md", "image", 0, 0, 100, 100), link: "((mdNote001))", customData: { plexusMd: { uid: "mdNote001" } } };
  const mdNoLink = { ...baseElement("md2", "image", 0, 0, 100, 100), customData: { plexusMd: { uid: "mdNote002" } } };
  const alias = rect("al", 0, 0, { link: "[the back](((aliasNote)))" });
  const holder = rect("ho");
  const bound = txt("bt", "ho", "((boundNote))");
  const url = rect("ur", 0, 0, { link: "https://example.com" });
  const all = [card, cardText, md, mdNoLink, alias, holder, bound, url];
  assert.deepEqual([...blockUidsOf(all, card)], ["embedNote"]);
  assert.deepEqual([...blockUidsOf(all, md)], ["mdNote001"]);
  assert.deepEqual([...blockUidsOf(all, mdNoLink)], ["mdNote002"]);
  assert.deepEqual([...blockUidsOf(all, alias)], ["aliasNote"]);
  assert.deepEqual([...blockUidsOf(all, holder)], ["boundNote"]);
  assert.deepEqual([...blockUidsOf(all, bound)], []);
  assert.deepEqual([...blockUidsOf(all, cardText)], []);
  assert.deepEqual([...blockUidsOf(all, url)], []);
  assert.deepEqual([...blockUidsOf(all, null)], []);
});

test("nestedContentReason keeps a drawing with notes or user blocks and lets an empty one go", () => {
  const kids = { emptyNts: [], fullNts: [{ uid: "x", string: "" }] };
  const childrenOf = (uid) => kids[uid] ?? [];
  assert.equal(nestedContentReason([], childrenOf), null);
  assert.equal(nestedContentReason([
    { uid: "n1", string: "Name:: Card" },
    { uid: "m1", string: "roam/meta::" },
    { uid: "r1", string: "{{[[plexus-regions]]}}" },
    { uid: "emptyNts", string: "Notes" },
  ], childrenOf), null);
  assert.match(nestedContentReason([{ uid: "fullNts", string: "Notes" }], childrenOf), /has notes under it/);
  assert.match(nestedContentReason([{ uid: "u1", string: "my own thought" }], childrenOf), /has blocks under it/);
});

test("Deconstruct: Undo then Delete the new drawing never deletes the moved notes", async () => {
  const s = makeStore({
    drawing01: { string: DRAW, children: ["notes0001"], parentUid: "page00001", order: 1, pageTitle: "Canvas" },
    notes0001: { string: "Notes", children: ["shNote001"], parentUid: "drawing01" },
    shNote001: { string: "Shape back", parentUid: "notes0001" },
  });
  const original = [rect("a", 0, 0, { link: "((shNote001))" }), txt("t", "a", "Concept")];
  const h = harness({ store: s, scene: original, forms: [{ name: "Concept", nest: true, moveNotes: true, leave: true, keep: true }] });
  await h.rows.selectionToDrawing.run();
  assert.deepEqual(kidsOf(s, "notes0001"), []);
  const nestedNotes = s.pullBlock("nested001").children.find((c) => c.string === "Notes");
  assert.deepEqual(kidsOf(s, nestedNotes.uid), ["shNote001"]);
  assert.match(h.log.toasts.at(-1), /moved 1 note/);
  const action = h.log.opts.at(-1).action;
  assert.equal(action.label, "Delete the new drawing");

  // Undo on the parent: the original shapes are back and the nested card is gone.
  h.setScene(original);
  action.run();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.log.deleted, []);
  assert.match(h.log.toasts.at(-1), /has notes under it/);
  assert.equal(s.blockInfo("shNote001").parentUid, nestedNotes.uid);
});

test("Deconstruct without notes still deletes cleanly, and a Name:: is read back by drawingName", async () => {
  const s = makeStore({ drawing01: { string: DRAW, children: [], parentUid: "page00001", order: 1, pageTitle: "Canvas" } });
  const original = [rect("a"), txt("t", "a", "Idea")];
  const h = harness({ store: s, scene: original, forms: [(spec) => {
    assert.equal(spec.fields.some((f) => f.key === "moveNotes"), false);
    return { name: "  [[Big]] #Idea  ", nest: true, leave: true, keep: true };
  }] });
  await h.rows.selectionToDrawing.run();
  const kids = s.pullBlock("nested001").children;
  assert.deepEqual(drawingName(kids), { uid: kids[0].uid, value: "Big Idea" });
  h.setScene(original);
  h.log.opts.at(-1).action.run();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.log.deleted, ["nested001"]);
  assert.equal(h.log.toasts.at(-1), "Deleted the new drawing");
});

test("Deconstruct finds notes behind embed cards, markdown images, alias links and bound text; leaves locked and unselected ones", async () => {
  const notes = ["nEmbed001", "nImage001", "nAlias001", "nBound001", "nLocked01", "nOther001", "nElse0001"];
  const s = makeStore({
    drawing01: { string: DRAW, children: ["notes0001"], parentUid: "page00001", order: 1, pageTitle: "Canvas" },
    notes0001: { string: "Notes", children: notes, parentUid: "drawing01" },
    ...Object.fromEntries(notes.map((uid) => [uid, { string: uid, parentUid: "notes0001" }])),
  });
  const [card, cardText] = makeEmbedAnchor({ ref: "((nEmbed001))", label: "Embed", x: 0, y: 0 });
  const image = { ...baseElement("img", "image", 300, 0, 100, 100), link: "((nImage001))", customData: { plexusMd: { uid: "nImage001" }, firebaseUrl: "https://x" } };
  const alias = rect("al", 0, 200, { link: "[back](((nAlias001)))" });
  const holder = rect("ho", 200, 200);
  const bound = txt("bt", "ho", "((nBound001))");
  const locked = rect("lk", 400, 200, { link: "((nLocked01))", locked: true });
  const other = rect("ot", 600, 200, { link: "((nOther001))" });
  const scene = [card, cardText, image, alias, holder, bound, locked, other];
  const h = harness({
    store: s, scene, selection: [card.id, "img", "al", "ho", "lk"],
    forms: [(spec) => {
      const field = spec.fields.find((f) => f.key === "moveNotes");
      assert.equal(field.label, "Move 4 linked notes to the new card");
      return { name: "", nest: true, moveNotes: true, leave: true, keep: true };
    }],
  });
  await h.rows.selectionToDrawing.run();
  const nestedNotes = s.pullBlock("nested001").children.find((c) => c.string === "Notes");
  assert.deepEqual(kidsOf(s, nestedNotes.uid), ["nEmbed001", "nImage001", "nAlias001", "nBound001"]);
  assert.deepEqual(kidsOf(s, "notes0001"), ["nLocked01", "nOther001", "nElse0001"]);
});

test("Deconstruct skips a note that left Notes while the form was open, and moveNotes off moves nothing", async () => {
  const s = makeStore({
    drawing01: { string: DRAW, children: ["notes0001"], parentUid: "page00001", order: 1, pageTitle: "Canvas" },
    notes0001: { string: "Notes", children: ["keepMe001", "goneAway1"], parentUid: "drawing01" },
    keepMe001: { string: "a", parentUid: "notes0001" },
    goneAway1: { string: "b", parentUid: "notes0001" },
    elsewhere: { string: "Other page", children: [], parentUid: null },
  });
  const scene = [rect("a", 0, 0, { link: "((keepMe001))" }), rect("b", 200, 0, { link: "((goneAway1))" })];
  const h = harness({
    store: s, scene,
    forms: [async () => {
      await s.moveBlock({ location: { "parent-uid": "elsewhere" }, block: { uid: "goneAway1" } });
      return { nest: true, moveNotes: true, leave: true, keep: true };
    }],
  });
  await h.rows.selectionToDrawing.run();
  const nestedNotes = s.pullBlock("nested001").children.find((c) => c.string === "Notes");
  assert.deepEqual(kidsOf(s, nestedNotes.uid), ["keepMe001"]);
  assert.deepEqual(kidsOf(s, "elsewhere"), ["goneAway1"]);

  const s2 = makeStore({
    drawing01: { string: DRAW, children: ["notes0001"], parentUid: "page00001", order: 1, pageTitle: "Canvas" },
    notes0001: { string: "Notes", children: ["keepMe001"], parentUid: "drawing01" },
    keepMe001: { string: "a", parentUid: "notes0001" },
  });
  const h2 = harness({ store: s2, scene: [rect("a", 0, 0, { link: "((keepMe001))" })], forms: [{ nest: true, moveNotes: false, leave: true, keep: true }] });
  await h2.rows.selectionToDrawing.run();
  assert.deepEqual(kidsOf(s2, "notes0001"), ["keepMe001"]);
  assert.equal(s2.pullBlock("nested001").children.some((c) => c.string === "Notes"), false);
});

test("backCardSize starts at 360×200, grows with the note and stops at its cap", () => {
  assert.deepEqual(backCardSize("Note", []), { width: 360, height: 200 });
  const many = Array.from({ length: 12 }, (_, i) => ({ text: `line ${i}`, depth: 0 }));
  assert.ok(backCardSize("Note", many).height > 200);
  const huge = Array.from({ length: 80 }, () => ({ text: "x".repeat(300), depth: 0 }));
  assert.deepEqual(backCardSize("x".repeat(500), huge), { width: 560, height: 600 });
});

test("Add back-of-note card: embed card is centred and selected; a failed placement says the note stays under Notes", async () => {
  const s = makeStore({ drawing01: { string: DRAW, children: [], parentUid: "page00001", order: 1, pageTitle: "Canvas" } });
  const body = Array.from({ length: 10 }, (_, i) => `point ${i}`).join("\n");
  const h = harness({ store: s, forms: [{ title: "Heading\nsecond line", body, as: "embed" }] });
  await h.rows.backCard.run();
  const placed = h.log.inserted.at(-1);
  const [cardRect, cardText] = placed.els;
  assert.equal(cardText.containerId, cardRect.id);
  assert.notEqual(placed.opts?.select, false);
  assert.equal(cardRect.width, 360);
  assert.ok(cardRect.height > 200);
  assert.equal(Math.round(cardRect.x + cardRect.width / 2), 500);
  assert.equal(Math.round(cardRect.y + cardRect.height / 2), 300);
  const uid = cardRect.customData.plexus.embed.slice(2, -2);
  assert.equal(s.pullBlock(uid).string, "Heading");
  assert.equal(s.pullBlock(uid).children.length, 10);
  assert.match(h.log.toasts.at(-1), /^Added card under Notes on Canvas/);

  // Markdown image whose block cannot be read back: one toast, and it names where the note is.
  const s2 = makeStore({ drawing01: { string: DRAW, children: [], parentUid: "page00001", order: 1, pageTitle: "Canvas" } });
  const h2 = harness({ store: s2, pullNull: true, forms: [{ title: "Img", body: "", as: "mdimage" }] });
  await h2.rows.backCard.run();
  assert.equal(h2.log.inserted.length, 0);
  assert.deepEqual(h2.log.toasts, ["Could not place the markdown image. The note stays under Notes on Canvas"]);
  const notes = s2.pullBlock("drawing01").children.find((c) => c.string === "Notes");
  assert.equal(s2.pullBlock(notes.uid).children[0].string, "Img");

  // createBlock that returns nothing: no card pointing at a missing block.
  const s3 = makeStore({ drawing01: { string: DRAW, children: ["notes0001"], parentUid: "page00001", order: 1 }, notes0001: { string: "Notes", parentUid: "drawing01" } });
  const h3 = harness({ store: s3, createBlock: async () => null, forms: [{ title: "X", as: "embed" }] });
  await h3.rows.backCard.run();
  assert.equal(h3.log.inserted.length, 0);
  assert.equal(h3.log.toasts.at(-1), "Could not write the note");
});

test("Add card frame: no Place field without frames; 'Beside existing frames' stamps a row with sequential orders", async () => {
  const s = makeStore({ drawing01: { string: DRAW, children: [], parentUid: "page00001", order: 1 } });
  const h = harness({ store: s, forms: [
    (spec) => { assert.equal(spec.fields.some((f) => f.key === "place"), false); return { preset: "Card 1×1", name: "One" }; },
    (spec) => { assert.equal(spec.fields.find((f) => f.key === "place").value, "next"); return { preset: "Card 2×1", name: "Two", place: "next" }; },
    { preset: "Card 1×2", name: "", place: "next" },
    { preset: "Card 1×1", place: "center" },
  ] });
  await h.rows.cardFrame.run();
  const f1 = h.log.inserted.at(-1).els[0];
  assert.deepEqual([f1.x, f1.y, f1.width, f1.height, f1.customData.plexus.order], [300, 150, 400, 300, 1]);
  await h.rows.cardFrame.run();
  const f2 = h.log.inserted.at(-1).els[0];
  assert.deepEqual([f2.x, f2.y, f2.width, f2.customData.plexus.order, f2.name], [300 + 400 + FRAME_GAP, 150, 800, 2, "Two"]);
  await h.rows.cardFrame.run();
  const f3 = h.log.inserted.at(-1).els[0];
  assert.deepEqual([f3.x, f3.customData.plexus.order, f3.name], [f2.x + 800 + FRAME_GAP, 3, null]);
  await h.rows.cardFrame.run();
  const f4 = h.log.inserted.at(-1).els[0];
  assert.deepEqual([f4.x, f4.y, f4.customData.plexus.order], [300, 150, 4]);
  assert.equal(Object.keys(FRAME_PRESETS).length, 6);
});

test("Add card frame numbers unordered frames first, in one write that selects the new card", async () => {
  const s = makeStore({ drawing01: { string: DRAW, children: [], parentUid: "page00001", order: 1 } });
  const h = harness({ store: s, scene: [frame("fA", 0, null), frame("fB", 500, null)], forms: [{ preset: "Card 1×1", place: "next" }] });
  await h.rows.cardFrame.run();
  assert.equal(h.log.inserted.length, 0);
  assert.equal(h.log.applies.length, 1);
  const scene = h.scene();
  const added = scene.at(-1);
  assert.equal(added.type, "frame");
  assert.deepEqual(h.log.applies[0].opts.select, [added.id]);
  assert.equal(added.x, 500 + 400 + FRAME_GAP);
  assert.equal(added.customData.plexus.order, 3);
  assert.deepEqual(scene.slice(0, 2).map((f) => f.customData.plexus.order).sort(), [1, 2]);
  assert.equal(added.customData.plexus.cardPreset, "Card 1×1");
});

test("card commands do nothing without an open editor", async () => {
  const s = makeStore();
  const h = harness({ store: s });
  h.env.need = () => null;
  await h.rows.backCard.run();
  await h.rows.cardFrame.run();
  assert.equal(h.log.toasts.length + h.log.inserted.length + h.log.applies.length, 0);
  assert.equal(s.map.size, 0);
});

test("canvas menu: Flip shape goes through the hotkey path, falls back to flipSelection, and stays safe with partial actions", () => {
  const items = (actions, ids, drawingUid = "drawing01") => plexusCanvasItems({ app: {}, native: { selectedElementIds: () => ids }, actions, openSettings() {}, drawingUid, mac: true, noteAt() {}, snip() {} });
  const calls = [];
  const full = { flip: () => calls.push("flip"), flipSelection: () => calls.push("sel"), flipDrawing: () => calls.push("drawing") };
  items(full, ["a"]).find((i) => i.id === "flip-shape").run();
  assert.deepEqual(calls, ["flip"]);
  items({ flipSelection: () => calls.push("sel") }, ["a"]).find((i) => i.id === "flip-shape").run();
  assert.deepEqual(calls, ["flip", "sel"]);
  items(full, []).find((i) => i.id === "flip-drawing").run();
  assert.deepEqual(calls, ["flip", "sel", "drawing"]);

  const bare = items({}, ["a"]);
  assert.equal(bare.find((i) => i.id === "flip-shape").enabled, false);
  assert.equal(bare.find((i) => i.id === "flip-drawing").enabled, false);
  assert.equal(items(full, [], null).find((i) => i.id === "flip-drawing").enabled, false);
  const ids = bare.map((i) => i.id);
  assert.equal(ids[ids.indexOf("note") + 1], "snip");
});
