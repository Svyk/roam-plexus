import assert from "node:assert/strict";
import test from "node:test";

import { createAgentTools } from "../src/agent-tools.js";
import { checkGraphInput, checkGraphLayout } from "../src/model/agent-graph.js";
import { sceneRevision } from "../src/model/agent-ops.js";
import { baseElement } from "../src/model/embeds.js";

const measure = (t, s) => t.length * s * 0.5;

function setup({ open = "draw00001", elements = [], create = null } = {}) {
  let scene = elements;
  let current = open;
  const writes = [];
  const app = { getSceneElementsIncludingDeleted: () => scene, files: {}, addFiles() {} };
  const scenes = { activeApp: () => (current ? app : null), activeUid: () => current, measure, beforeBulk() {} };
  const guard = { guardedWrite: (a, opts) => { writes.push(opts); scene = opts.next; return true; } };
  const host = { graphName: () => "demo", drawing: () => ({ elements: scene }), blockInfo: () => null, pageUidByTitle: (t) => (t === "Plant map" ? "page00001" : null), pageTitleOf: () => null };
  const made = [];
  const publicApi = {
    apiVersion: 10,
    create: async (a) => { made.push(a); return { uid: "new000001", pageUid: "page00001" }; },
    whenOpen: async (uid) => { current = uid; scene = []; return {}; },
    ...(create ?? {}),
  };
  let n = 0;
  const tools = Object.fromEntries(createAgentTools({ host, publicApi, api: { data: { q: () => [] } }, scenes, guard, native: { selectedElementIds: () => [] }, now: () => ++n, sleep: async () => {}, saveWaitMs: 100, win: {}, version: "9.9.9", extraToolCount: 2 }).map((tool) => [tool.name, tool]));
  return { tools, writes, made, get scene() { return scene; } };
}

const TRIAGE = {
  nodes: [
    { id: "start", label: "Patient arrives" },
    { id: "check", label: "Stable?", shape: "diamond" },
    { id: "treat", label: "Treat", color: "green" },
    { id: "wait", label: "Wait and watch", color: "yellow" },
    { id: "review", label: "Review", shape: "box" },
    { id: "done", label: "Discharge", shape: "ellipse", color: "#abcdef" },
  ],
  edges: [
    { from: "start", to: "check" },
    { from: "check", to: "treat", label: "yes" },
    { from: "check", to: "wait", label: "no", style: "dashed" },
    { from: "wait", to: "review" },
    { from: "treat", to: "done" },
    { from: "review", to: "done" },
    { from: "review", to: "start", label: "relapse", style: "dotted" },
  ],
};
const draw = (s, extra = {}) => s.tools.px_draw_graph.execute({ create: { name: "Triage" }, requestId: `r${Math.random().toString(36).slice(2, 8)}`, ...TRIAGE, ...extra });
const liveOf = (els) => els.filter((e) => !e.isDeleted);

test("px_draw_graph: six nodes with a cycle come out laid out, clean and with every edge bound to both nodes", async () => {
  const s = setup({ open: null });
  const out = await draw(s);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.created, true);
  assert.deepEqual(s.made, [{ title: "Triage" }]);
  assert.equal(out.uid, "new000001");
  assert.deepEqual(Object.keys(out.ids), TRIAGE.nodes.map((n) => n.id));
  assert.equal(out.edgeIds.length, TRIAGE.edges.length);
  const els = liveOf(s.scene);
  const report = checkGraphLayout(els);
  assert.deepEqual(report.findings.filter((f) => f.code !== "ARROW_OVERLAP"), [], JSON.stringify(report.findings));
  assert.equal(out.problems.total, report.findings.length);
  const real = new Set(Object.values(out.ids));
  for (const id of out.edgeIds) {
    const arrow = els.find((e) => e.id === id);
    assert.equal(arrow.type, "arrow");
    assert.ok(real.has(arrow.startBinding?.elementId) && real.has(arrow.endBinding?.elementId), "both ends bound to nodes");
    assert.notEqual(arrow.startBinding.elementId, arrow.endBinding.elementId);
  }
  const arrowOf = (i) => els.find((e) => e.id === out.edgeIds[i]);
  assert.equal(arrowOf(2).strokeStyle, "dashed");
  assert.equal(arrowOf(6).strokeStyle, "dotted");
  assert.equal(arrowOf(6).endBinding.elementId, out.ids.start, "the loop back reaches the first node");
  assert.deepEqual([out.bounds.x, out.bounds.y], [0, 0], "an empty drawing starts at 0, 0");
  assert.ok(els.find((e) => e.id === out.ids.treat).backgroundColor !== "transparent");
  assert.equal(els.find((e) => e.id === out.ids.done).backgroundColor, "#abcdef");
  assert.ok(els.find((e) => e.id === out.ids.start).width >= 120, "min width 120");
  assert.equal(s.writes.length, 1, "one write is one undo step");
});

test("px_draw_graph: direction changes the layout (down stacks layers vertically, right horizontally)", async () => {
  const pos = async (direction) => {
    const s = setup({ open: null });
    const out = await draw(s, { layout: { kind: "layered", direction } });
    assert.equal(out.ok, true, JSON.stringify(out));
    const el = (k) => s.scene.find((e) => e.id === out.ids[k]);
    return { a: el("start"), b: el("check") };
  };
  const down = await pos("down");
  const right = await pos("right");
  assert.ok(down.b.y > down.a.y + down.a.height - 1, "down: the next layer is below");
  assert.ok(right.b.x > right.a.x + right.a.width - 1, "right: the next layer is to the right");
  assert.notDeepEqual([down.b.x - down.a.x, down.b.y - down.a.y], [right.b.x - right.a.x, right.b.y - right.a.y]);
});

test("px_draw_graph: tree, radial and grid layouts all draw without findings", async () => {
  for (const kind of ["tree", "radial", "grid"]) {
    const s = setup({ open: null });
    const out = await draw(s, { layout: { kind } });
    assert.equal(out.ok, true, `${kind} ${JSON.stringify(out)}`);
    assert.deepEqual(checkGraphLayout(liveOf(s.scene)).findings, [], kind);
  }
});

test("px_draw_graph: a bad edge id, a duplicate node id and bad counts answer BAD_INPUT with a recover line and write nothing", async () => {
  const s = setup({ open: null });
  const bad = await draw(s, { edges: [{ from: "start", to: "nowhere" }] });
  assert.deepEqual([bad.ok, bad.code], [false, "BAD_INPUT"]);
  assert.match(bad.recover, /edge/);
  assert.match(JSON.stringify(bad.errors), /nowhere/);
  const dup = await draw(s, { nodes: [{ id: "a", label: "A" }, { id: "a", label: "B" }], edges: [] });
  assert.equal(dup.code, "BAD_INPUT");
  const none = await draw(s, { nodes: [] });
  assert.equal(none.code, "BAD_INPUT");
  const both = await s.tools.px_draw_graph.execute({ uid: "draw00001", create: { name: "x" }, expectedRevision: "r", requestId: "r1", nodes: [{ id: "a", label: "A" }] });
  assert.equal(both.code, "BAD_INPUT");
  const noRev = await s.tools.px_draw_graph.execute({ uid: "draw00001", requestId: "r2", nodes: [{ id: "a", label: "A" }] });
  assert.equal(noRev.code, "BAD_INPUT");
  assert.match(noRev.errorDetail.message, /expectedRevision/);
  assert.equal(s.writes.length, 0);
  assert.equal(s.made.length, 0);
});

test("px_draw_graph: a self edge is dropped with a warning", async () => {
  const s = setup({ open: null });
  const out = await draw(s, { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "a" }, { from: "a", to: "b" }] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.edgeIds[0], null);
  assert.ok(out.edgeIds[1]);
  assert.match(out.warnings.join(" "), /itself/);
  assert.equal(checkGraphInput({ nodes: [{ id: "a b", label: "x" }] }).errors.length, 1);
});

test("px_draw_graph: into an open drawing it checks the revision, lands right of the existing content and replays by requestId", async () => {
  const s = setup({ elements: [{ ...baseElement("old", "rectangle", 100, 50, 200, 80) }] });
  const stale = await s.tools.px_draw_graph.execute({ uid: "draw00001", expectedRevision: "00000000", requestId: "g1", ...TRIAGE });
  assert.deepEqual([stale.ok, stale.code], [false, "STALE_REVISION"]);
  assert.equal(s.writes.length, 0);
  const rev = sceneRevision(s.scene);
  const ok = await s.tools.px_draw_graph.execute({ uid: "draw00001", expectedRevision: rev, requestId: "g2", ...TRIAGE, frame: "Triage" });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.created, false);
  assert.equal(ok.bounds.x >= 100 + 200 + 160 - 50 - 1, true, "right of the old content");
  assert.equal(ok.bounds.y <= 50, true, "top-aligned (the frame sits above)");
  const live = liveOf(s.scene);
  const frame = live.find((e) => e.type === "frame");
  assert.equal(frame.name, "Triage");
  assert.ok(live.filter((e) => e.id !== "old" && e.type !== "frame").every((e) => e.frameId === frame.id));
  assert.equal(ok.saved, "saved");
  const again = await s.tools.px_draw_graph.execute({ uid: "draw00001", expectedRevision: rev, requestId: "g2", ...TRIAGE, frame: "Triage" });
  assert.equal(again.replayed, true);
  assert.equal(s.writes.length, 1);
  const other = await s.tools.px_draw_graph.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "g2", ...TRIAGE });
  assert.equal(other.code, "BAD_INPUT");
  const at = await s.tools.px_draw_graph.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "g3", at: { x: 2000, y: 1000 }, nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] });
  assert.equal(at.ok, true);
  assert.deepEqual([at.bounds.x, at.bounds.y], [2000, 1000]);
});

test("px_draw_graph: dryRun plans without writing or creating; a drawing that is not open is refused", async () => {
  const s = setup({ open: null });
  const dry = await draw(s, { dryRun: true });
  assert.deepEqual([dry.ok, dry.dryRun, dry.applied], [true, true, false]);
  assert.equal(Object.keys(dry.ids).length, 6);
  assert.equal(s.made.length, 0);
  assert.equal(s.writes.length, 0);
  const closed = await s.tools.px_draw_graph.execute({ uid: "draw00001", expectedRevision: "x", requestId: "c1", ...TRIAGE });
  assert.equal(closed.code, "NOT_OPEN");
  const busy = setup();
  const refused = await draw(busy);
  assert.equal(refused.code, "BUSY");
});

test("px_draw_graph: 150 nodes in a tree stay clean", async () => {
  const nodes = [];
  const edges = [];
  for (let i = 0; i < 150; i++) {
    nodes.push({ id: `n${i}`, label: `Node ${i}` });
    if (i) edges.push({ from: `n${Math.floor((i - 1) / 3)}`, to: `n${i}` });
  }
  const s = setup({ open: null });
  const out = await s.tools.px_draw_graph.execute({ create: { name: "Big" }, requestId: "big1", nodes, edges, layout: { kind: "tree" } });
  assert.equal(out.ok, true, JSON.stringify(out).slice(0, 300));
  assert.equal(out.problems.total, 0);
});

test("a two-way pair (A to B and B to A) never draws both arrows on one path", async () => {
  const { planGraph } = await import("../src/model/agent-graph.js");
  const path = (el) => el.points.map(([x, y]) => `${Math.round(el.x + x)},${Math.round(el.y + y)}`);
  for (const kind of ["layered", "tree", "radial"]) {
    for (const edgeKind of [undefined, "straight"]) {
      let n = 0;
      const k = edgeKind ? { kind: edgeKind } : {};
      const input = checkGraphInput({
        nodes: [{ id: "s", label: "New report" }, { id: "r", label: "Can we reproduce it?", shape: "diamond" }, { id: "a", label: "Ask reporter" }, { id: "v", label: "Severe?", shape: "diamond" }],
        edges: [{ from: "s", to: "r" }, { from: "r", to: "a", label: "No", ...k }, { from: "a", to: "r", style: "dashed", ...k }, { from: "r", to: "v", label: "Yes", ...k }],
        layout: { kind, direction: "down" },
      });
      const p = planGraph(input, { newId: () => `id${++n}`, measure });
      assert.ok(p.ok, `${kind} ${JSON.stringify(p.errors)}`);
      const there = p.elements.find((x) => x.id === p.edgeIds[1]);
      const back = p.elements.find((x) => x.id === p.edgeIds[2]);
      const a = new Set(path(there));
      const shared = path(back).slice(1, -1).filter((pt) => a.has(pt));
      assert.notDeepEqual(path(back).slice().reverse(), path(there), `${kind}/${edgeKind}`);
      assert.deepEqual(shared, [], `${kind}/${edgeKind}`);
      assert.deepEqual(checkGraphLayout(p.elements.filter((x) => !x.isDeleted)).findings.filter((f) => f.code !== "ARROW_LABEL_LONG"), [], `${kind}/${edgeKind}`);
    }
  }
});

test("straight edges between wide shapes still plan (no 'too close' before layout)", async () => {
  const { planGraph } = await import("../src/model/agent-graph.js");
  let n = 0;
  const input = checkGraphInput({
    nodes: [{ id: "a", label: "A rather long first label here" }, { id: "b", label: "Can we reproduce the bug report?", shape: "diamond" }, { id: "c", label: "Another long step label" }],
    edges: [{ from: "a", to: "b", kind: "straight" }, { from: "b", to: "c", kind: "straight" }],
    layout: { kind: "layered", direction: "right" },
  });
  const p = planGraph(input, { newId: () => `id${++n}`, measure });
  assert.ok(p.ok, JSON.stringify(p.errors));
});
