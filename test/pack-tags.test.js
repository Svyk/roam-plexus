import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { setCustom } from "../src/model/layer-tools.js";
import { tagsOf, noteOf } from "../src/model/tag-tools.js";
import * as tags from "../src/packs/tags.js";
import { FakeDoc, countListeners } from "./helpers-fake-dom.js";

const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 10, 10, 100, 50), ...extra });

function rig({ elements, selection = [], answers = null, picked = null, blocks = { uid000001: "{{[[excalidraw]]}}" } } = {}) {
  const s = { toasts: [], writes: [], selects: [], created: [], opened: [] };
  const app = { id: "app", state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 800, height: 600 }, onChangeEmitter: { on: () => () => {} } };
  const ed = { app, drawingUid: "uid000001", el: { focus() {} } };
  s.elements = elements;
  const api = {
    graph: { name: "g" },
    data: {
      pull: (_sel, [, uid]) => (blocks[uid] ? { ":block/uid": uid, ":block/string": blocks[uid] } : null),
      block: {
        create: async ({ block }) => { s.created.push(block); blocks[block.uid] = block.string; },
        update: async ({ block }) => { blocks[block.uid] = block.string; },
        delete: async ({ block }) => { delete blocks[block.uid]; },
      },
    },
  };
  const doc = new FakeDoc();
  const env = {
    need: () => ed,
    all: () => s.elements,
    live: () => s.elements,
    needSelection: (_ed, opts) => {
      const els = s.elements.filter((e) => selection.includes(e.id));
      if (!els.length) { s.toasts.push(opts?.message); return null; }
      return els;
    },
    toast: (m) => s.toasts.push(m),
    form: async () => answers,
    pick: async () => picked,
    select: (_ed, ids) => s.selects.push(ids),
    setAppState: () => {},
    apply: (_ed, label, next) => { const out = next(s.elements); s.writes.push(label); s.elements = out; return true; },
    scripted: () => false,
    api, doc,
    listen: (t, ev, fn, o) => { t.addEventListener(ev, fn, o); return () => t.removeEventListener(ev, fn, o); },
  };
  return { env, s, doc, ed, blocks };
}

test("the pack exposes three commands with when, hint and keywords", () => {
  const { env } = rig({ elements: [] });
  const rows = tags.commands(env);
  assert.deepEqual(rows.map((r) => r.id), ["tag-shapes", "select-by-tag", "refresh-tag-links"]);
  assert.deepEqual(rows.map((r) => r.label), ["Tag shapes…", "Select by tag…", "Refresh tag page links"]);
  assert.deepEqual(rows[0].when, { min: 1 });
  for (const r of rows) { assert.ok(r.hint && r.hint.length <= 60); assert.ok(r.keywords.length); }
  assert.equal(tags.id, "tags");
});

test("Tag shapes stores tags and a note in one undo step and links the named pages", async () => {
  const r = rig({ elements: [rect("a"), rect("b")], selection: ["a", "b"], answers: { tags: "#Pump, seal", note: "check it", clear: false } });
  assert.equal(await tags.tagShapes(r.env), true);
  assert.deepEqual(r.s.writes, ["Tag shapes"]);
  for (const e of r.s.elements) { assert.deepEqual(tagsOf(e), ["#Pump", "seal"]); assert.equal(noteOf(e), "check it"); }
  assert.equal(r.s.created.length, 1);
  assert.equal(r.s.created[0].string, "Plexus tags:: [[Pump]]");
});

test("Tag shapes with no page tag writes no graph block; cancel and no selection change nothing", async () => {
  const plain = rig({ elements: [rect("a")], selection: ["a"], answers: { tags: "seal", note: "", clear: false } });
  await tags.tagShapes(plain.env);
  assert.equal(plain.s.created.length, 0);
  const cancelled = rig({ elements: [rect("a")], selection: ["a"], answers: null });
  assert.equal(await tags.tagShapes(cancelled.env), false);
  assert.deepEqual(cancelled.s.writes, []);
  const none = rig({ elements: [rect("a")], selection: [], answers: { tags: "x", note: "", clear: false } });
  assert.equal(await tags.tagShapes(none.env), false);
  assert.deepEqual(none.s.writes, []);
});

test("Remove every tag clears the shapes and removes the link block", async () => {
  const a = setCustom(rect("a"), { tags: ["#Pump"], note: "n" });
  const r = rig({ elements: [a], selection: ["a"], answers: { tags: "", note: "", clear: true } });
  await tags.commands(r.env)[2].run();
  assert.equal(r.s.created.length, 1);
  assert.equal(await tags.tagShapes(r.env), true);
  assert.deepEqual(tagsOf(r.s.elements[0]), []);
  assert.equal(r.blocks[r.s.created[0].uid], undefined);
});

test("Select by tag picks every tagged shape or one tag, and toasts when none exist", async () => {
  const a = setCustom(rect("a"), { tags: ["pump"] });
  const b = setCustom(rect("b"), { tags: ["seal"] });
  const c = rect("c");
  const r = rig({ elements: [a, b, c], picked: { id: "\u0000any" } });
  assert.equal(await tags.selectByTag(r.env), true);
  assert.deepEqual(r.s.selects[0].sort(), ["a", "b"]);
  assert.equal(await tags.selectByTag(r.env, "seal"), true);
  assert.deepEqual(r.s.selects[1], ["b"]);
  assert.equal(await tags.selectByTag(r.env, "nope"), false);
  const empty = rig({ elements: [c] });
  assert.equal(await tags.selectByTag(empty.env), false);
  assert.equal(empty.s.toasts.at(-1), "No shape has a tag yet");
});

test("Refresh tag page links toasts the outcome and leaves a hand-edited block alone", async () => {
  const a = setCustom(rect("a"), { tags: ["[[Pump]]"] });
  const r = rig({ elements: [a] });
  const row = tags.commands(r.env)[2];
  await row.run();
  assert.equal(r.s.created.length, 1);
  await row.run();
  assert.equal(r.s.toasts.at(-1), "Tag page links are up to date");
  r.blocks[r.s.created[0].uid] = "rewritten by hand";
  await row.run();
  assert.equal(r.s.toasts.at(-1), "The tag link block was changed by hand and is left alone");
});

test("openTagFindFor opens the box in a real run and refuses a scripted one", () => {
  const a = setCustom(rect("a"), { tags: ["pump"] });
  const r = rig({ elements: [a] });
  assert.equal(tags.openTagFindFor(r.env, r.ed), true);
  assert.equal(tags.hasAnyTags(r.s.elements), true);
  r.env.scripted = () => true;
  assert.equal(tags.openTagFindFor(r.env, r.ed), false);
});

test("the hover dot keeps no listener while nothing is tagged and one while something is", () => {
  const r = rig({ elements: [rect("a")] });
  let open = null;
  let close = null;
  r.env.onEditorOpen = (fn) => { open = fn; return () => { open = null; }; };
  r.env.onEditorClose = (fn) => { close = fn; return () => { close = null; }; };
  r.env.win = { requestAnimationFrame: (f) => { f(); return 1; }, cancelAnimationFrame() {} };
  const cleanup = tags.setup(r.env);
  open(r.ed);
  assert.equal(countListeners(r.doc, "pointermove"), 0);
  r.s.elements = [setCustom(rect("a"), { tags: ["x"] })];
  r.ed.app.scene = { getSceneNonce: () => 2 };
  open(r.ed);
  assert.equal(countListeners(r.doc, "pointermove"), 1);
  close();
  assert.equal(countListeners(r.doc, "pointermove"), 0);
  open(r.ed);
  assert.equal(countListeners(r.doc, "pointermove"), 1);
  cleanup();
  assert.equal(countListeners(r.doc, "pointermove"), 0);
  assert.equal(r.doc.body.children.length, 0);
});

test("setup without an editor hook is a no-op", () => {
  const cleanup = tags.setup({ doc: new FakeDoc() });
  assert.equal(typeof cleanup, "function");
  cleanup();
});
