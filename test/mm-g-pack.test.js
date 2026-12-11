import assert from "node:assert/strict";
import test from "node:test";

import * as pack from "../src/packs/mindmap.js";
import { registerMindMapDoor } from "../src/view/mindmap.js";

const NEW = ["link-nodes", "task-meta", "decorate", "embed-flip", "auto-layout", "rearrange", "input-box", "input-box-float", "copy-branch", "cut-branch", "paste-branch"];

function setup({ opts = { mm: { layout: "right" }, flow: false, isRoot: false, el: {} }, picks = [], nodes = [], targets = [], forms = [], pickList = [], noEditor = false } = {}) {
  const toasts = [];
  const calls = [];
  const app = {};
  const door = {
    readOptions: () => opts,
    selectedNodes: () => nodes,
    linkTargets: () => targets,
    linkNodes: (o) => calls.push(["linkNodes", o]),
    taskDialog: async (o) => { calls.push(["taskDialog", typeof o.form]); },
    setDecoration: (d) => { calls.push(["setDecoration", d]); return true; },
    toggleEmbed: () => calls.push(["toggleEmbed"]),
    setAutoLayout: (on) => { calls.push(["setAutoLayout", on]); return true; },
    rearrange: () => calls.push(["rearrange"]),
    openDock: (o) => calls.push(["openDock", o]),
    copyBranch: () => calls.push(["copyBranch"]),
    cutBranch: () => calls.push(["cutBranch"]),
    pasteBranch: async () => { calls.push(["pasteBranch"]); },
  };
  registerMindMapDoor(app, door);
  const formQ = [...forms];
  const pickQ = [...pickList];
  const env = {
    need: () => (noEditor ? null : { app }),
    all: () => [],
    selectedIds: () => [],
    toast: (m) => toasts.push(m),
    form: async () => (formQ.length ? formQ.shift() : null),
    pick: async () => pickQ.shift() ?? null,
    insert: () => true,
    newId: () => "id",
    win: { localStorage: { getItem: () => null, setItem() {} } },
  };
  const rows = Object.fromEntries(pack.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, calls };
}

test("the new rows have a when, a hint of 1 to 60 characters that differs from the label, and UI rows are interactive", () => {
  const { rows } = setup();
  for (const id of NEW) {
    const r = rows[id];
    assert.ok(r, id);
    assert.ok(r.when === "any" || Number.isInteger(r.when.min), id);
    assert.ok(r.hint.length >= 1 && r.hint.length <= 60, id);
    assert.notEqual(r.hint.toLowerCase(), r.label.toLowerCase(), id);
    if (r.hotkey) assert.ok(r.hotkey.length <= 24, id);
  }
  for (const id of ["link-nodes", "task-meta", "decorate", "input-box", "input-box-float"]) assert.equal(rows[id].interactive, true, id);
});

test("with no editor or no mind map the new rows do nothing and say so", async () => {
  const none = setup({ noEditor: true });
  for (const id of NEW) await none.rows[id].run();
  assert.deepEqual(none.calls, []);
  const nomap = setup({ opts: null });
  for (const id of NEW.filter((i) => i !== "link-nodes")) await nomap.rows[id].run();
  assert.deepEqual(nomap.calls, []);
  assert.ok(nomap.toasts.length >= NEW.length - 1);
});

test("link rows: two picks ask for a label and link; one pick asks for a target first; cancel writes nothing", async () => {
  const two = setup({ nodes: [{ uid: "a" }, { uid: "b" }], forms: [{ label: " why " }] });
  await two.rows["link-nodes"].run();
  assert.deepEqual(two.calls, [["linkNodes", { to: null, label: "why" }]]);
  const one = setup({ nodes: [{ uid: "a" }], targets: [{ uid: "b", label: "Beta" }], pickList: [{ id: "b" }], forms: [{ label: "" }] });
  await one.rows["link-nodes"].run();
  assert.deepEqual(one.calls, [["linkNodes", { to: "b", label: "" }]]);
  const cancel = setup({ nodes: [{ uid: "a" }, { uid: "b" }] });
  await cancel.rows["link-nodes"].run();
  assert.deepEqual(cancel.calls, []);
  const zero = setup({ nodes: [] });
  await zero.rows["link-nodes"].run();
  assert.match(zero.toasts[0], /two/i);
  const three = setup({ nodes: [{}, {}, {}] });
  await three.rows["link-nodes"].run();
  assert.deepEqual(three.calls, []);
});

test("task, embed, rearrange, input box and branch rows call the door", async () => {
  const s = setup();
  await s.rows["task-meta"].run();
  s.rows["embed-flip"].run();
  s.rows.rearrange.run();
  s.rows["input-box"].run();
  s.rows["input-box-float"].run();
  s.rows["copy-branch"].run();
  s.rows["cut-branch"].run();
  await s.rows["paste-branch"].run();
  assert.deepEqual(s.calls, [["taskDialog", "function"], ["toggleEmbed"], ["rearrange"], ["openDock", { floating: false }], ["openDock", { floating: true }], ["copyBranch"], ["cutBranch"], ["pasteBranch"]]);
});

test("the root cannot be cut, and flow maps refuse the rows that do not apply", async () => {
  const root = setup({ opts: { mm: { layout: "right" }, flow: false, isRoot: true, el: {} } });
  root.rows["cut-branch"].run();
  assert.deepEqual(root.calls, []);
  assert.match(root.toasts[0], /root/i);
  const flow = setup({ opts: { mm: { layout: "flow" }, flow: true, isRoot: false, el: {} } });
  for (const id of ["task-meta", "decorate", "embed-flip", "auto-layout", "rearrange", "copy-branch", "cut-branch", "paste-branch"]) await flow.rows[id].run();
  assert.deepEqual(flow.calls, []);
});

test("decorate: emoji, icon, remove and cancel", async () => {
  const emoji = setup({ forms: [{ kind: "emoji", emoji: " \u{1F600} " }] });
  await emoji.rows.decorate.run();
  assert.deepEqual(emoji.calls, [["setDecoration", { k: "emoji", v: "\u{1F600}" }]]);
  const blank = setup({ forms: [{ kind: "emoji", emoji: " " }] });
  await blank.rows.decorate.run();
  assert.deepEqual(blank.calls, []);
  assert.match(blank.toasts[0], /emoji/i);
  const icon = setup({ forms: [{ kind: "icon" }], pickList: [{ id: "star" }] });
  await icon.rows.decorate.run();
  assert.deepEqual(icon.calls, [["setDecoration", { k: "icon", v: "star" }]]);
  const none = setup({ forms: [{ kind: "none" }] });
  await none.rows.decorate.run();
  assert.deepEqual(none.calls, [["setDecoration", null]]);
  const cancel = setup();
  await cancel.rows.decorate.run();
  assert.deepEqual(cancel.calls, []);
});

test("auto layout flips on the stored setting", () => {
  const off = setup({ opts: { mm: { layout: "right", auto: false }, flow: false, isRoot: false, el: {} } });
  off.rows["auto-layout"].run();
  assert.deepEqual(off.calls, [["setAutoLayout", true]]);
  const on = setup();
  on.rows["auto-layout"].run();
  assert.deepEqual(on.calls, [["setAutoLayout", false]]);
});
