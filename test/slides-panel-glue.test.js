import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { orderFrames } from "../src/model/slides.js";
import { createPanelDeps } from "../src/view/slides-panel-glue.js";

const frame = (id, x, order, extra = {}) => ({ ...baseElement(id, "frame", x, 0, 160, 120), name: id, customData: { plexus: { order } }, ...extra });

function setup({ elements, tree } = {}) {
  const state = { elements: elements ?? [frame("a", 0, 1), frame("b", 200, 2), frame("c", 400, 3)], writes: [], toasts: [], created: [], updated: [], deleted: [] };
  const blocks = new Map(Object.entries(tree ?? { d0: { children: [] } }));
  let n = 0;
  const host = {
    pullBlock: (uid) => blocks.get(uid) ?? { children: [] },
    createBlock: async ({ parentUid, string }) => {
      const uid = `n${++n}`;
      state.created.push({ parentUid, string, uid });
      blocks.set(uid, { children: [] });
      const parent = blocks.get(parentUid) ?? { children: [] };
      blocks.set(parentUid, { children: [...parent.children, { uid, string }] });
      return uid;
    },
    deleteBlock: async (uid) => { state.deleted.push(uid); },
    regionsOf: () => [],
  };
  const ed = { app: {}, drawingUid: "d0" };
  const env = {
    host, api: { data: { block: { update: async ({ block }) => { state.updated.push(block); } } } },
    doc: {}, win: { Blob: class { constructor(parts) { this.parts = parts; } } },
    editor: () => ed, all: () => state.elements, live: () => state.elements.filter((e) => !e.isDeleted),
    toast: (m) => state.toasts.push(m),
    apply: (_ed, label, next, opts) => { state.writes.push({ label, opts }); state.elements = next(state.elements); return true; },
    select() {}, form: async () => ({ name: "Typed" }),
  };
  const deps = createPanelDeps(env, { present: () => {} });
  return { deps, state, blocks };
}

test("reordering all slides is one write that renumbers the slide order", () => {
  const t = setup();
  assert.equal(t.deps.move("", "c", 0), true);
  assert.equal(t.state.writes.length, 1);
  assert.equal(t.state.writes[0].label, "Reorder slides");
  assert.deepEqual(orderFrames(t.state.elements).map((f) => f.id), ["c", "a", "b"]);
  assert.equal(t.deps.move("", "c", 0), false, "already first");
});

test("fitting a frame to the screen shape is one undo step", () => {
  const t = setup();
  assert.equal(t.deps.fit("a", 16 / 9), true);
  assert.equal(t.state.writes.at(-1).label, "Fit frame to screen");
  const a = t.state.elements.find((e) => e.id === "a");
  assert.ok(Math.abs(a.width / a.height - 16 / 9) < 0.02);
  assert.equal(t.deps.fit("a", 16 / 9), false);
  assert.equal(t.deps.fit("zz", 16 / 9), false);
});

test("a new deck is written under the roam/meta block and read back", async () => {
  const t = setup();
  assert.equal(await t.deps.saveDeck({ name: "Short", aspect: "4:3", ids: ["a", "c"] }, "Short"), true);
  assert.deepEqual(t.state.created.map((c) => c.string), ["roam/meta::", "Slide deck:: Short | 4:3 | a c"]);
  assert.deepEqual(t.deps.decks().map((d) => [d.name, d.aspect, d.ids]), [["Short", "4:3", ["a", "c"]]]);
});

test("a deck write while another is on its way keeps both, in order", async () => {
  const t = setup();
  const first = t.deps.saveDeck({ name: "One", aspect: "16:9", ids: ["a"] }, "One");
  assert.deepEqual(t.deps.decks().map((d) => d.name), ["One"], "shown at once");
  const second = t.deps.saveDeck({ name: "Two", aspect: "16:9", ids: ["b"] }, "Two");
  assert.deepEqual(t.deps.decks().map((d) => d.name), ["One", "Two"]);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.deepEqual(t.deps.decks().map((d) => d.name), ["One", "Two"]);
});

test("a duplicate name and an unusable name are refused with a message", async () => {
  const t = setup({ tree: { d0: { children: [{ uid: "m", string: "roam/meta::" }] }, m: { children: [{ uid: "u1", string: "Slide deck:: One | 16:9 | a" }] } } });
  assert.equal(await t.deps.saveDeck({ name: "one", aspect: "16:9", ids: [] }, "New"), false);
  assert.match(t.state.toasts.at(-1), /exists/);
  assert.equal(await t.deps.saveDeck({ name: "!!!", aspect: "16:9", ids: [] }, "New"), false);
  assert.match(t.state.toasts.at(-1), /name/);
});

test("deleting the last deck removes the roam/meta block it lived in", async () => {
  const t = setup({ tree: { d0: { children: [{ uid: "m", string: "roam/meta::" }] }, m: { children: [{ uid: "u1", string: "Slide deck:: One | 16:9 | a" }] } } });
  assert.equal(await t.deps.saveDeck(null, "One"), true);
  assert.deepEqual(t.state.deleted, ["u1", "m"]);
});

test("moving a slide inside a deck rewrites only that deck's id list", async () => {
  const t = setup({ tree: { d0: { children: [{ uid: "m", string: "roam/meta::" }] }, m: { children: [{ uid: "u1", string: "Slide deck:: One | 16:9 | a b c" }] } } });
  assert.equal(t.deps.move("One", "c", 0), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(t.state.updated, [{ uid: "u1", string: "Slide deck:: One | 16:9 | c a b" }]);
  assert.equal(t.state.writes.length, 0, "the drawing itself is untouched");
  assert.equal(t.deps.move("One", "zz", 0), false);
});

test("speaker notes are read from and written to the frame's region block", async () => {
  const t = setup();
  assert.deepEqual(t.deps.notes.read("a"), { children: [] });
  assert.equal(await t.deps.notes.write("a", "one"), false, "no region host in this fake");
  assert.match(t.state.toasts.at(-1), /Could not save/);
});

test("the name prompt returns the typed text or null", async () => {
  const t = setup();
  assert.equal(await t.deps.ask("New deck", "Deck name", ""), "Typed");
});
