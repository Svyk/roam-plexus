import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as cards from "../src/packs/cards.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, containerId, t = "Plan") => ({ ...baseElement(id, "text", 0, 0, 40, 16), text: t, originalText: t, containerId });
const arrow = (id, from, to) => ({ ...baseElement(id, "arrow", 0, 0, 80, 0), points: [[0, 0], [80, 0]], startBinding: from ? { elementId: from, focus: 0, gap: 2 } : null, endBinding: to ? { elementId: to, focus: 0, gap: 2 } : null });

function setup({ elements = [rect("a"), text("t", "a"), rect("b", 200, 0)], selection = ["a", "b"], form = { nest: true, leave: true, keep: true }, writeFails = false, applyOk = true, refs = 0, editorOpen = true } = {}) {
  const log = { toasts: [], applies: [], writes: [], created: [], deleted: [], opts: [] };
  let scene = elements;
  const host = {
    graphName: () => "g",
    blockInfo: () => ({ parentUid: "page00001", order: 3, pageTitle: "My page" }),
    pullBlock: () => null,
    drawing: () => ({ elements: scene, appState: { viewBackgroundColor: "#fafafa" } }),
    createDrawing: async (args) => { log.created.push(args); return { uid: "child0001" }; },
    deleteBlock: async (uid) => { log.deleted.push(uid); },
  };
  const api = { data: { pull: () => ({ ":block/_refs": Array.from({ length: refs }, (_, i) => ({ ":block/uid": `r${i}` })) }) } };
  const app = { files: {} };
  const ed = { app, drawingUid: "drawing01" };
  const writer = { write: async (uid, spec) => { log.writes.push({ uid, spec }); if (writeFails) throw new Error("rejected"); return true; } };
  const env = {
    host, api, plexus: () => null,
    need: () => ed, editor: () => (editorOpen ? ed : null),
    all: () => scene,
    selected: () => scene.filter((e) => selection.includes(e.id)),
    scripted: () => false,
    toast: (m, o) => { log.toasts.push(m); log.opts.push(o); },
    form: async () => form,
    apply: (_ed, label, next, opts) => { if (!applyOk) return false; const out = next(scene); log.applies.push({ label, out, opts }); scene = out; return true; },
    insert: () => true, addFiles: () => true, pick: async () => null,
    newId: (() => { let i = 0; return () => `id${++i}`; })(),
    center: () => ({ x: 0, y: 0 }),
  };
  const row = cards.commands(env, { writer }).find((r) => r.id === "selectionToDrawing");
  return { env, log, row, scene: () => scene, writer };
}

test("Replace with nested drawing: child is written first, then one parent write swaps the shapes for a live card", async () => {
  const { row, log, scene } = setup();
  await row.run({});
  assert.equal(log.created.length, 1);
  assert.equal(log.writes.length, 1);
  assert.equal(log.writes[0].uid, "child0001");
  assert.equal(log.writes[0].spec.parentUid, "drawing01");
  assert.deepEqual(log.writes[0].spec.appState, { viewBackgroundColor: "#fafafa", gridSize: null });
  const moved = log.writes[0].spec.elements;
  assert.deepEqual(moved.map((e) => e.type).sort(), ["rectangle", "rectangle", "text"]);
  assert.equal(Math.min(...moved.map((e) => e.x)), 0, "shapes are moved to the origin of the child");
  assert.equal(log.applies.length, 1, "one undo step");
  assert.equal(log.applies[0].label, "Replace with nested drawing");
  const live = scene().filter((e) => !e.isDeleted);
  const card = live.find((e) => e.customData?.plexus?.embed === "((child0001))");
  assert.ok(card);
  assert.deepEqual([card.x, card.y, card.width, card.height], [0, 0, 300, 50]);
  assert.deepEqual(log.applies[0].opts.select, [card.id]);
  assert.equal(scene().filter((e) => ["a", "b", "t"].includes(e.id) && !e.isDeleted).length, 0);
  assert.deepEqual(log.deleted, []);
  assert.match(log.toasts.at(-1), /Undo brings the shapes back; the new drawing stays/);
  assert.equal(log.opts.at(-1).action.label, "Delete the new drawing");
});

test("a failed child write deletes the new block and leaves the parent untouched", async () => {
  const { row, log, scene } = setup({ writeFails: true });
  const before = JSON.stringify(scene());
  await row.run({});
  assert.equal(log.applies.length, 0);
  assert.equal(JSON.stringify(scene()), before);
  assert.deepEqual(log.deleted, ["child0001"]);
  assert.equal(log.toasts.at(-1), "Could not write the new drawing. Nothing was changed");
});

test("a refused parent write deletes the new block too", async () => {
  const { row, log } = setup({ applyOk: false });
  await row.run({});
  assert.deepEqual(log.deleted, ["child0001"]);
  assert.equal(log.toasts.at(-1), "Could not change this drawing. Nothing was changed");
});

test("outside arrows tied to a replaced shape are tied to the card", async () => {
  const x = rect("x", -300, 0);
  const { row, scene } = setup({ elements: [rect("a"), x, arrow("out", "x", "a")], selection: ["a"] });
  await row.run({});
  const card = scene().find((e) => e.customData?.plexus?.embed === "((child0001))");
  const out = scene().find((e) => e.id === "out");
  assert.equal(out.endBinding.elementId, card.id);
  assert.equal(out.startBinding.elementId, "x");
});

test("locked shapes stay out of the nested drawing; all locked refuses", async () => {
  const mixed = setup({ elements: [rect("a"), rect("l", 0, 0, { locked: true })], selection: ["a", "l"] });
  await mixed.row.run({});
  assert.deepEqual(mixed.log.writes[0].spec.elements.map((e) => e.type), ["rectangle"]);
  assert.equal(mixed.scene().find((e) => e.id === "l").isDeleted, false);
  const allLocked = setup({ elements: [rect("l", 0, 0, { locked: true })], selection: ["l"] });
  await allLocked.row.run({});
  assert.equal(allLocked.log.created.length, 0);
  assert.equal(allLocked.log.toasts.at(-1), "Those shapes are locked");
});

test("images with no upload refuse before anything is created", async () => {
  const img = { ...baseElement("i", "image", 0, 0, 10, 10), fileId: "f" };
  const { row, log } = setup({ elements: [img], selection: ["i"] });
  await row.run({});
  assert.equal(log.created.length, 0);
  assert.equal(log.toasts.at(-1), "Upload the pictures first, or turn off Replace with nested drawing");
});

test("the form offers Replace with nested drawing, on by default and remembered", async () => {
  const specs = [];
  const { env } = setup();
  env.form = async (spec) => { specs.push(spec); return null; };
  const row = cards.commands(env, { writer: { write: async () => true } }).find((r) => r.id === "selectionToDrawing");
  await row.run({});
  const field = specs[0].fields.find((f) => f.key === "nest");
  assert.equal(field.label, "Replace with nested drawing");
  assert.equal(field.value, true);
});

test("nest off keeps the staging path: no child write, a link card, the originals kept", async () => {
  const { row, log, scene } = setup({ form: { nest: false, leave: true, keep: true } });
  await row.run({});
  assert.equal(log.writes.length, 0);
  assert.equal(log.created.length, 1);
  assert.equal(scene().filter((e) => e.isDeleted).length, 0);
  assert.match(log.toasts.at(-1), /Open it to copy 3 shapes there/);
});

test("Delete the new drawing works only while nothing refers to it", async () => {
  const used = setup();
  await used.row.run({});
  const run = used.log.opts.at(-1).action.run;
  run();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(used.log.deleted, []);
  assert.match(used.log.toasts.at(-1), /A card still shows it\. Delete the drawing from the outline once nothing uses it/);

  const freed = setup();
  await freed.row.run({});
  freed.scene().forEach((e, i, all) => { if (e.customData?.plexus?.embed) all[i] = { ...e, isDeleted: true }; });
  freed.log.opts.at(-1).action.run();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(freed.log.deleted, ["child0001"]);
  assert.equal(freed.log.toasts.at(-1), "Deleted the new drawing");

  const referenced = setup({ refs: 2 });
  await referenced.row.run({});
  referenced.scene().forEach((e, i, all) => { if (e.customData?.plexus?.embed) all[i] = { ...e, isDeleted: true }; });
  referenced.log.opts.at(-1).action.run();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(referenced.log.deleted, []);
  assert.match(referenced.log.toasts.at(-1), /Another block refers to it/);
});

test("cancelled form and empty selection write nothing", async () => {
  const cancelled = setup({ form: null });
  await cancelled.row.run({});
  assert.equal(cancelled.log.created.length + cancelled.log.writes.length + cancelled.log.applies.length, 0);
  const none = setup({ selection: [] });
  await none.row.run({});
  assert.equal(none.log.toasts.at(-1), "Select shapes first");
  assert.equal(none.log.created.length, 0);
});
