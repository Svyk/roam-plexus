import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as pack from "../src/packs/mindmap.js";
import { registerMindMapDoor } from "../src/view/mindmap.js";

const rect = (id, x, y, w = 100, h = 50) => ({ ...baseElement(id, "rectangle", x, y, w, h) });

function setup({ opts = { mm: { layout: "right" }, flow: false, isRoot: false, el: {} }, form = [], picks = [], noEditor = false, elements = [], selection = [], store = {} } = {}) {
  const toasts = [];
  const calls = [];
  const inserted = [];
  const app = {};
  const door = {
    readOptions: () => (opts === null ? null : opts),
    setLayout: (l) => calls.push(["setLayout", l]),
    foldLevel: (n) => calls.push(["foldLevel", n]),
    zoomCycle: () => calls.push(["zoomCycle"]),
    addNode: (o) => calls.push(["addNode", o]),
    patchOptions: (p, o) => calls.push(["patchOptions", p, o]),
    nodeStyle: (o) => calls.push(["nodeStyle", o]),
    shuffleBranches: () => { calls.push(["shuffle"]); return true; },
    toggleBox: () => calls.push(["toggleBox"]),
    toggleGroup: () => { calls.push(["toggleGroup"]); return "grouped"; },
    toggleSubtreeOutline: () => calls.push(["outline"]),
  };
  registerMindMapDoor(app, door);
  const forms = [...form];
  const pickList = [...picks];
  const localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  let n = 0;
  const env = {
    need: () => (noEditor ? null : { app }),
    all: () => elements,
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    form: async () => (forms.length ? forms.shift() : null),
    pick: async () => pickList.shift() ?? null,
    insert: (editor, label, els) => { inserted.push({ label, els }); return true; },
    newId: () => `id${++n}`,
    win: { localStorage },
  };
  const rows = Object.fromEntries(pack.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, calls, inserted, store, door };
}

test("every row has a label, a hint of at most 60 characters and a when; labels are unique", () => {
  const { rows } = setup();
  const list = Object.values(rows);
  assert.equal(pack.id, "mindmap");
  assert.equal(pack.group, "Mind map");
  assert.ok(list.length >= 24);
  for (const r of list) {
    assert.ok(r.label.trim(), r.id);
    assert.ok(r.hint && r.hint.length <= 60, r.id);
    assert.ok(r.when === "any" || (r.when && Number.isInteger(r.when.min)), r.id);
    assert.equal(typeof r.run, "function", r.id);
  }
  assert.equal(new Set(list.map((r) => r.label.toLowerCase())).size, list.length);
});

test("with no editor every row that needs a map does nothing and does not throw", async () => {
  const { rows, calls, toasts } = setup({ noEditor: true });
  for (const r of Object.values(rows)) await r.run();
  assert.deepEqual(calls, []);
  assert.ok(toasts.every((t) => typeof t === "string"));
});

test("with no mind map selected a row says so and calls nothing", async () => {
  const { rows, calls, toasts } = setup({ opts: null });
  await rows["layout-radial"].run();
  await rows["fold-1"].run();
  await rows["zoom-cycle"].run();
  await rows["spacing"].run();
  assert.deepEqual(calls, []);
  assert.equal(toasts.length, 4);
  assert.ok(toasts.every((t) => /Select a mind map node/.test(t)));
});

test("layout rows set the layout, and say so when it already is that one", async () => {
  const a = setup();
  await a.rows["layout-radial"].run();
  await a.rows["layout-updown"].run();
  await a.rows["layout-left"].run();
  assert.deepEqual(a.calls, [["setLayout", "radial"], ["setLayout", "updown"], ["setLayout", "left"]]);
  const b = setup({ opts: { mm: { layout: "down" }, flow: false, isRoot: false, el: {} } });
  await b.rows["layout-down"].run();
  assert.deepEqual(b.calls, []);
  assert.equal(b.toasts.length, 1);
});

test("fold rows, the zoom cycle and the box, shuffle and outline rows go through the door; flow maps are refused", async () => {
  const a = setup();
  for (const id of ["fold-1", "fold-2", "fold-3", "unfold-all", "zoom-cycle", "box-node", "shuffle-colours", "subtree-outline"]) await a.rows[id].run();
  assert.deepEqual(a.calls, [["foldLevel", 1], ["foldLevel", 2], ["foldLevel", 3], ["foldLevel", 0], ["zoomCycle"], ["toggleBox"], ["shuffle"], ["outline"]]);
  const f = setup({ opts: { mm: { layout: "flow" }, flow: true, isRoot: false, el: {} } });
  await f.rows["fold-1"].run();
  await f.rows["box-node"].run();
  await f.rows["layout-radial"].run();
  assert.deepEqual(f.calls, [["setLayout", "radial"]]);
  assert.equal(f.toasts.length, 2);
});

test("add rows: the central idea has no sibling; others pass their options", async () => {
  const root = setup({ opts: { mm: {}, flow: false, isRoot: true, el: {} } });
  await root.rows["add-above"].run();
  await root.rows["add-sibling-follow"].run();
  await root.rows["add-child-follow"].run();
  assert.deepEqual(root.calls, [["addNode", { kind: "child", follow: true }]]);
  assert.equal(root.toasts.length, 2);
  const n = setup();
  await n.rows["add-above"].run();
  assert.deepEqual(n.calls, [["addNode", { kind: "sibling", before: true }]]);
});

test("spacing form: stores only what differs, refuses non-numbers, and a cancel changes nothing", async () => {
  const ok = setup({ form: [{ sib: 30, level: 70, pad: 10, curve: "elbow" }] });
  await ok.rows.spacing.run();
  assert.deepEqual(ok.calls, [["patchOptions", { spacing: { sib: 30, curve: "elbow" } }, { animate: true }]]);
  const bad = setup({ form: [{ sib: "abc", level: 70, pad: 10, curve: "straight" }] });
  await bad.rows.spacing.run();
  assert.deepEqual(bad.calls, []);
  assert.equal(bad.toasts.length, 1);
  const cancel = setup({ form: [null] });
  await cancel.rows.spacing.run();
  assert.deepEqual(cancel.calls, []);
});

test("looks: save keeps the map's look under a name, apply uses built-ins and saved ones, remove deletes", async () => {
  const opts = { mm: { layout: "radial", spacing: { sib: 40 } }, flow: false, isRoot: false, el: {} };
  const s = setup({ opts, form: [{ name: "Wide" }] });
  await s.rows["look-save"].run();
  const saved = JSON.parse(s.store["plexus-mindmap-looks"]);
  assert.equal(saved[0].name, "Wide");
  assert.equal(saved[0].look.layout, "radial");
  const blank = setup({ opts, form: [{ name: "  " }] });
  await blank.rows["look-save"].run();
  assert.deepEqual(blank.store, {});
  assert.equal(blank.toasts.length, 1);
  const cancel = setup({ opts, form: [null] });
  await cancel.rows["look-save"].run();
  assert.deepEqual(cancel.store, {});

  const a = setup({ picks: [{ id: "built:org" }] });
  await a.rows["look-apply"].run();
  assert.equal(a.calls[0][0], "patchOptions");
  assert.equal(a.calls[0][1].layout, "org");
  const b = setup({ store: { "plexus-mindmap-looks": s.store["plexus-mindmap-looks"] }, picks: [{ id: "saved:Wide" }] });
  await b.rows["look-apply"].run();
  assert.equal(b.calls[0][1].layout, "radial");
  assert.deepEqual(b.calls[0][1].spacing, { sib: 40 });
  const none = setup({ picks: [null] });
  await none.rows["look-apply"].run();
  assert.deepEqual(none.calls, []);

  const r = setup({ store: { "plexus-mindmap-looks": s.store["plexus-mindmap-looks"] }, picks: [{ id: "Wide" }] });
  await r.rows["look-remove"].run();
  assert.deepEqual(JSON.parse(r.store["plexus-mindmap-looks"]), []);
  const empty = setup();
  await empty.rows["look-remove"].run();
  assert.equal(empty.toasts.length, 1);
});

test("node colours form: hex only, reset clears, border keep leaves it, subtree flag passes", async () => {
  const a = setup({ form: [{ textColor: "#AA0000", resetText: false, border: "thick", subtree: true }] });
  await a.rows["node-style"].run();
  assert.deepEqual(a.calls, [["nodeStyle", { textColor: "#AA0000", border: "thick", subtree: true }]]);
  const b = setup({ form: [{ textColor: "#aa0000", resetText: true, border: "keep", subtree: false }] });
  await b.rows["node-style"].run();
  assert.deepEqual(b.calls, [["nodeStyle", { textColor: "", border: undefined, subtree: false }]]);
  const c = setup({ form: [{ textColor: "red", resetText: false, border: "keep" }] });
  await c.rows["node-style"].run();
  assert.deepEqual(c.calls, []);
  assert.equal(c.toasts.length, 1);
});

test("palette form: parsed colours become a custom palette, empty goes back to built-in, nonsense is refused", async () => {
  const a = setup({ form: [{ colours: "#111111, #222222" }] });
  await a.rows["palette-colours"].run();
  assert.deepEqual(a.calls, [["patchOptions", { palette: "custom:#111111,#222222" }, undefined]]);
  const b = setup({ form: [{ colours: "" }] });
  await b.rows["palette-colours"].run();
  assert.deepEqual(b.calls, [["patchOptions", { palette: undefined }, undefined]]);
  const c = setup({ form: [{ colours: "blue-ish" }] });
  await c.rows["palette-colours"].run();
  assert.deepEqual(c.calls, []);
  assert.equal(c.toasts.length, 1);
});

test("group row reports what happened and works without the door's map", async () => {
  const a = setup();
  await a.rows["group-branch"].run();
  assert.deepEqual(a.toasts, ["Branch grouped"]);
  const b = setup();
  b.door.toggleGroup = () => null;
  await b.rows["group-branch"].run();
  assert.equal(b.toasts.length, 1);
});

test("tree stub rows draw plain lines from the first shape to the others and need two shapes", async () => {
  const els = [rect("p", 0, 40), rect("k1", 200, 0, 80, 40), rect("k2", 200, 100, 80, 40)];
  const ok = setup({ elements: els, selection: ["p", "k1", "k2"] });
  await ok.rows["tree-right"].run();
  assert.equal(ok.inserted.length, 1);
  assert.equal(ok.inserted[0].els.length, 2);
  assert.ok(ok.inserted[0].els.every((e) => e.type === "line"));
  const one = setup({ elements: els, selection: ["p"] });
  await one.rows["tree-down"].run();
  assert.deepEqual(one.inserted, []);
  assert.equal(one.toasts.length, 1);
  const wrong = setup({ elements: els, selection: ["k1", "k2"] });
  await wrong.rows["tree-right"].run();
  assert.deepEqual(wrong.inserted, []);
  assert.equal(wrong.toasts.length, 1);
  const none = setup({ noEditor: true, elements: els, selection: ["p", "k1"] });
  await none.rows["tree-right"].run();
  assert.deepEqual(none.inserted, []);
});
