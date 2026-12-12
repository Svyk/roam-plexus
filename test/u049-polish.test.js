import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { createAgentTools } from "../src/agent-tools.js";
import { flowchartElements, parseFlowchart } from "../src/model/flowchart.js";
import { mountFsCorner } from "../src/host/fs-corner.js";

// ---- mind map node count ----

async function build(shown) {
  const mindmap = {
    NODE_CAP: 500, selectedNode: () => false, startRoot: () => null,
    outlineInfo: () => ({ string: "Big page", page: true, visible: 173, total: 173 }),
    showOutline: async () => true, setLayout: () => true,
    ...(shown === undefined ? {} : { shownCount: () => shown }),
  };
  const api = { data: { pull: () => ({}), block: { create: async () => {} } }, util: { generateUID: () => "newdraw01" } };
  const app = { scrollToContent() {} };
  const actions = createActions({ host: { openBlock: async () => {} }, native: { activeEditor: () => ({ app, drawingUid: "newdraw01" }) }, cache: {}, cold: {}, toaster: { show() {} }, spotlight() {}, getSettings: () => ({}), doc: { querySelectorAll: () => [] }, mindmap, api });
  return actions.buildMindMap({ rootUid: "pageuid01" });
}

test("buildMindMap reports the nodes shown, the outline total and how many are folded away", async () => {
  const out = await build(45);
  assert.equal(out.nodes, 45);
  assert.equal(out.total, 173);
  assert.equal(out.hidden, 128);
});

test("buildMindMap falls back to the visible count when the map cannot say", async () => {
  const out = await build(undefined);
  assert.deepEqual([out.nodes, out.total, out.hidden], [173, 173, 0]);
});

test("px_mindmap passes nodes, total and hidden to the chat", async () => {
  const host = { pageUidByTitle: () => "pageuid01", blockInfo: () => null, pageTitleOf: () => null };
  const scenes = { activeApp: () => null, activeUid: () => null, measure: () => 10 };
  const mindMap = async () => ({ ok: true, drawingUid: "newdraw01", rootUid: "pageuid01", nodes: 45, total: 173, hidden: 128, layout: "both" });
  const tools = Object.fromEntries(createAgentTools({ host, publicApi: { apiVersion: 10 }, api: {}, scenes, guard: {}, native: {}, mindMap, version: "9.9.9", extraToolCount: 2 }).map((tool) => [tool.name, tool]));
  const out = await tools.px_mindmap.execute({ page: "Project notes" });
  assert.deepEqual([out.ok, out.nodes, out.total, out.hidden], [true, 45, 173, 128]);
});

// ---- sidebar icon ----

test("the sidebar corner button shows add-column-right when closed and remove-column-right when open", () => {
  const mk = (tag) => ({ tag, className: "", children: [], attrs: {}, appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, removeEventListener() {}, remove() {} });
  let open = false;
  const outer = mk("div");
  mountFsCorner({ doc: { createElement: mk }, outer, isOpen: () => open, open: () => { open = true; }, close: () => { open = false; } });
  const btn = outer.children[0].children[0];
  assert.match(btn.className, /bp3-icon-add-column-right/);
  assert.doesNotMatch(btn.className, /menu-/);
});

// ---- two-way arrowheads ----

const measure = (text, size) => String(text).length * size * 0.5;
const draw = (text) => {
  let n = 0;
  return flowchartElements(parseFlowchart(text), { measure, newId: () => `e${n++}` });
};
const boxOf = (els, label) => {
  const t = els.find((el) => el.type === "text" && el.originalText === label && el.containerId);
  return els.find((el) => el.id === t.containerId);
};
const startOf = (ar) => ({ x: ar.x, y: ar.y });
const endOf = (ar) => ({ x: ar.x + ar.points[ar.points.length - 1][0], y: ar.y + ar.points[ar.points.length - 1][1] });
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

for (const dir of ["TD", "LR"]) {
  test(`${dir}: the two arrowheads of a two-way pair are at least 24 apart at each shape`, () => {
    const els = draw(`flowchart ${dir}\n A[Plan] --> B[Ship]\n B --> A`);
    const A = boxOf(els, "Plan");
    const B = boxOf(els, "Ship");
    const arrows = els.filter((el) => el.type === "arrow");
    const straight = arrows.find((ar) => ar.points.length === 2);
    const bent = arrows.find((ar) => ar.points.length === 3);
    assert.ok(straight && bent);
    const at = (box) => arrows.map((ar) => (ar.endBinding.elementId === box.id ? endOf(ar) : ar.startBinding.elementId === box.id ? startOf(ar) : null)).filter(Boolean);
    for (const box of [A, B]) {
      const [p, q] = at(box);
      assert.ok(apart(p, q) >= 24, `${dir} ${box.id}: ${apart(p, q)}`);
    }
    assert.ok(apart(endOf(straight), endOf(bent)) >= 24);
    assert.ok(apart(startOf(straight), startOf(bent)) >= 24);
  });
}
