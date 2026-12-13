import assert from "node:assert/strict";
import test from "node:test";

import {
  BETWEENNESS_CAP, ISOLATED_COLOUR, buildCanvasGraph, connectedComponents, findCycles, hubMetrics, reachability, resolveNodeIds, shortestPath,
} from "../src/model/graph-analysis.js";
import { createGraphAnalysisLayer } from "../src/view/graph-analysis-layer.js";
import * as pack from "../src/packs/graphanalysis.js";
import { packCommands, packSetups } from "../src/packs/registry.js";

// ---- scene builders ----
const box = (id, x = 0, y = 0, extra = {}) => ({ id, type: "rectangle", x, y, width: 100, height: 50, angle: 0, version: 1, ...extra });
const label = (id, containerId, text) => ({ id, type: "text", x: 0, y: 0, width: 10, height: 10, text, containerId, version: 1 });
const arrow = (id, from, to, { start = null, end = "arrow", ...extra } = {}) => ({
  id, type: "arrow", x: 0, y: 0, width: 10, height: 10, version: 1, points: [[0, 0], [10, 10]],
  startBinding: from ? { elementId: from } : null, endBinding: to ? { elementId: to } : null,
  startArrowhead: start, endArrowhead: end, ...extra,
});
const sorted = (xs) => [...xs].sort();

// ---- pure model ----

test("nodes skip arrows, lines, frames, markers and bound text; labels come from bound text", () => {
  const g = buildCanvasGraph([
    box("A"), label("tA", "A", "Alpha  node"), box("B"), arrow("ab", "A", "B"),
    { id: "L", type: "line", points: [[0, 0], [1, 1]] }, { id: "F", type: "frame", x: 0, y: 0, width: 5, height: 5 },
    box("M", 0, 0, { customData: { plexus: { marker: true } } }), box("gone", 0, 0, { isDeleted: true }),
    { id: "free", type: "text", text: "Loose", x: 0, y: 0, width: 5, height: 5 },
  ]);
  assert.deepEqual(sorted(g.nodes.keys()), ["A", "B", "free"]);
  assert.equal(g.nodes.get("A").label, "Alpha node");
  assert.equal(g.nodes.get("free").label, "Loose");
  assert.equal(g.nodes.get("B").label, "rectangle");
  assert.deepEqual(g.nodes.get("A").bbox, [0, 0, 100, 50]);
});

test("an arrow bound to a label resolves to the label's container; selecting a label resolves to its shape", () => {
  const g = buildCanvasGraph([box("A"), label("tA", "A", "A"), box("B"), arrow("ab", "tA", "B")]);
  assert.equal(g.edges.length, 1);
  assert.equal(g.edges[0].from, "A");
  assert.deepEqual(resolveNodeIds(g, ["tA", "ab", "B", "A"]), ["A", "B"]);
});

test("arrowheads decide direction: end-only forward, start-only reversed, both or none two-way", () => {
  const g = buildCanvasGraph([
    box("A"), box("B"), box("C"), box("D"),
    arrow("ab", "A", "B"), arrow("cb", "B", "C", { start: "arrow", end: null }),
    arrow("cd", "C", "D", { start: "arrow", end: "arrow" }), arrow("da", "D", "A", { start: null, end: null }),
  ]);
  const e = Object.fromEntries(g.edges.map((x) => [x.id, x]));
  assert.deepEqual([e.ab.from, e.ab.to, e.ab.bidirectional], ["A", "B", false]);
  assert.deepEqual([e.cb.from, e.cb.to, e.cb.bidirectional], ["C", "B", false]);
  assert.equal(e.cd.bidirectional, true);
  assert.equal(e.da.bidirectional, true);
  assert.deepEqual(g.out.get("C").map((s) => s.to).sort(), ["B", "D"]);
  assert.deepEqual(g.out.get("D").map((s) => s.to).sort(), ["A", "C"]);
});

test("unbound and half-bound arrows are not edges; self-loops are recorded but stay out of adjacency", () => {
  const g = buildCanvasGraph([box("A"), box("B"), arrow("x", "A", null), arrow("y", null, null), arrow("self", "A", "A")]);
  assert.deepEqual(g.edges.map((e) => e.id), ["self"]);
  assert.equal(g.edges[0].selfLoop, true);
  assert.equal(g.out.get("A").length, 0);
  assert.equal(g.undirected.get("A").length, 0);
});

const chain = () => [box("A"), box("B"), box("C"), box("D"), arrow("ab", "A", "B"), arrow("bc", "B", "C"), arrow("cd", "C", "D")];

test("directed shortest path returns nodes, edges, length and labels", () => {
  const g = buildCanvasGraph([...chain(), arrow("ad", "A", "C")]);
  const p = shortestPath(g, "A", "D");
  assert.equal(p.found, true);
  assert.equal(p.directed, true);
  assert.deepEqual(p.nodeIds, ["A", "C", "D"]);
  assert.deepEqual(p.edgeIds, ["ad", "cd"]);
  assert.equal(p.length, 2);
  assert.equal(p.labels.length, 3);
  const self = shortestPath(g, "B", "B");
  assert.equal(self.found, true);
  assert.equal(self.length, 0);
});

test("against the arrows: undirected fallback, or not found when the fallback is off", () => {
  const g = buildCanvasGraph(chain());
  const back = shortestPath(g, "D", "A");
  assert.equal(back.found, true);
  assert.equal(back.directed, false);
  assert.equal(back.length, 3);
  assert.deepEqual(back.nodeIds, ["D", "C", "B", "A"]);
  const strict = shortestPath(g, "D", "A", { fallbackUndirected: false });
  assert.equal(strict.found, false);
  assert.equal(strict.reason, "no-path");
});

test("unreachable and unknown nodes are not found", () => {
  const g = buildCanvasGraph([...chain(), box("Z")]);
  const p = shortestPath(g, "A", "Z");
  assert.equal(p.found, false);
  assert.deepEqual(p.nodeIds, []);
  assert.equal(shortestPath(g, "A", "nope").reason, "not-a-node");
});

test("reachability downstream, upstream and both on a cyclic graph, with depth limits", () => {
  const g = buildCanvasGraph([...chain(), arrow("da", "D", "B"), box("U"), arrow("ua", "U", "A")]);
  const down = reachability(g, ["B"], { direction: "downstream" });
  assert.deepEqual(Object.fromEntries(down.distances), { B: 0, C: 1, D: 2 });
  assert.equal(down.maxHop, 2);
  assert.deepEqual(sorted(down.edgeIds), ["bc", "cd", "da"]);
  const up = reachability(g, ["A"], { direction: "upstream" });
  assert.deepEqual(Object.fromEntries(up.distances), { A: 0, U: 1 });
  const both = reachability(g, ["A"], { direction: "both" });
  assert.deepEqual(Object.fromEntries(both.distances), { A: 0, B: 1, C: 2, D: 3, U: 1 });
  assert.equal(both.sides.get("U"), "up");
  assert.equal(both.sides.get("C"), "down");
  assert.equal(both.sides.get("A"), "start");
  const short = reachability(g, ["A"], { direction: "downstream", maxDepth: 1 });
  assert.deepEqual(sorted(short.nodeIds), ["A", "B"]);
  assert.deepEqual(short.edgeIds, ["ab"]);
});

test("Brandes betweenness is exact on a small graph and drives hub, source, sink and orphan roles", () => {
  // A -> B -> C, A -> B, D -> B, B -> E: B is the bridge.
  const g = buildCanvasGraph([box("A"), box("B"), box("C"), box("D"), box("E"), box("O"),
    arrow("ab", "A", "B"), arrow("bc", "B", "C"), arrow("db", "D", "B"), arrow("be", "B", "E")]);
  const h = hubMetrics(g);
  const m = (id) => h.metrics.get(id);
  // Pairs through B: (A,C), (A,E), (D,C), (D,E) = 4.
  assert.equal(m("B").betweenness, 4);
  assert.equal(m("A").betweenness, 0);
  assert.deepEqual([m("B").inDegree, m("B").outDegree, m("B").degree], [2, 2, 4]);
  assert.equal(m("B").role, "hub");
  assert.equal(m("A").role, "source");
  assert.equal(m("D").role, "source");
  assert.equal(m("C").role, "sink");
  assert.equal(m("O").role, "orphan");
  assert.equal(h.ranked[0].id, "B");
  assert.deepEqual(h.counts, { hubs: 1, sources: 2, sinks: 2, nodes: 0, orphans: 1, total: 6 });
  assert.equal(h.betweennessComputed, true);
});

test("betweenness on a directed path counts only the middle nodes; two-way edges count both ways", () => {
  const g = buildCanvasGraph(chain());
  const h = hubMetrics(g);
  assert.equal(h.metrics.get("B").betweenness, 2);
  assert.equal(h.metrics.get("C").betweenness, 2);
  assert.equal(h.metrics.get("A").betweenness, 0);
  const two = buildCanvasGraph([box("A"), box("B"), box("C"), arrow("ab", "A", "B", { end: null }), arrow("bc", "B", "C", { end: null })]);
  assert.equal(hubMetrics(two).metrics.get("B").betweenness, 2);
});

test("above the cap betweenness is skipped and still classifies quickly", () => {
  const els = [];
  for (let i = 0; i < BETWEENNESS_CAP + 1; i++) {
    els.push(box(`n${i}`));
    if (i) els.push(arrow(`e${i}`, "n0", `n${i}`));
  }
  const g = buildCanvasGraph(els);
  const t0 = performance.now();
  const h = hubMetrics(g);
  const ms = performance.now() - t0;
  assert.equal(h.betweennessComputed, false);
  assert.equal(h.metrics.get("n0").betweenness, null);
  assert.equal(h.metrics.get("n0").role, "hub");
  assert.equal(h.metrics.get("n5").role, "sink");
  assert.ok(ms < 50, `took ${ms} ms`);
});

test("connected components come largest first with palette colours; singletons group as Isolated", () => {
  const g = buildCanvasGraph([
    box("x1"), box("x2"), arrow("x", "x1", "x2"),
    box("A"), box("B"), box("C"), arrow("ab", "A", "B"), arrow("cb", "C", "B"),
    box("lone"), box("selfy"), arrow("s", "selfy", "selfy"),
  ]);
  const cc = connectedComponents(g);
  assert.equal(cc.components.length, 2);
  assert.equal(cc.components[0].size, 3);
  assert.deepEqual(sorted(cc.components[0].nodeIds), ["A", "B", "C"]);
  assert.deepEqual(sorted(cc.components[0].edgeIds), ["ab", "cb"]);
  assert.equal(cc.components[1].size, 2);
  assert.notEqual(cc.components[0].colour, cc.components[1].colour);
  assert.deepEqual(sorted(cc.isolatedIds), ["lone", "selfy"]);
  assert.equal(cc.isolated.colour, ISOLATED_COLOUR);
  assert.equal(cc.isolated.label, "Isolated");
  assert.deepEqual(cc.isolated.edgeIds, ["s"]);
  assert.equal(cc.totalComponents, 4);
});

test("Tarjan finds SCCs, self-loops, and leaves two-way arrows and DAGs alone", () => {
  const g = buildCanvasGraph([
    box("A"), box("B"), box("C"), arrow("ab", "A", "B"), arrow("bc", "B", "C"), arrow("ca", "C", "A"),
    box("D"), arrow("cd", "C", "D"),
    box("S"), arrow("ss", "S", "S"),
    box("P"), box("Q"), arrow("pq", "P", "Q", { start: "arrow", end: "arrow" }),
  ]);
  const c = findCycles(g);
  assert.equal(c.count, 2);
  assert.deepEqual(sorted(c.groups[0].nodeIds), ["A", "B", "C"]);
  assert.deepEqual(sorted(c.groups[0].edgeIds), ["ab", "bc", "ca"]);
  assert.deepEqual(c.groups[1].nodeIds, ["S"]);
  assert.deepEqual(c.groups[1].edgeIds, ["ss"]);
  assert.equal(c.cycleNodeIds.has("D"), false);
  assert.equal(c.cycleEdgeIds.has("cd"), false);
  assert.equal(c.cycleNodeIds.has("P"), false);
  const withTwoWay = findCycles(g, { includeBidirectional: true });
  assert.equal(withTwoWay.count, 3);
  assert.equal(findCycles(buildCanvasGraph(chain())).count, 0);
});

test("deep chains (10,000 shapes) do not overflow the stack", () => {
  const els = [];
  const N = 10000;
  for (let i = 0; i < N; i++) {
    els.push(box(`n${i}`));
    if (i) els.push(arrow(`e${i}`, `n${i - 1}`, `n${i}`));
  }
  els.push(arrow("back", `n${N - 1}`, "n0"));
  const g = buildCanvasGraph(els);
  const c = findCycles(g);
  assert.equal(c.count, 1);
  assert.equal(c.groups[0].size, N);
  const dag = buildCanvasGraph(els.filter((e) => e.id !== "back"));
  assert.equal(findCycles(dag).count, 0);
  assert.equal(shortestPath(dag, "n0", `n${N - 1}`).length, N - 1);
  assert.equal(connectedComponents(dag).components[0].size, N);
});

test("a 500-node chain stays well inside a frame budget", () => {
  const els = [];
  for (let i = 0; i < 500; i++) {
    els.push(box(`n${i}`));
    if (i) els.push(arrow(`e${i}`, `n${i - 1}`, `n${i}`));
  }
  const t0 = performance.now();
  const g = buildCanvasGraph(els);
  findCycles(g);
  connectedComponents(g);
  reachability(g, ["n0"], { direction: "both", maxDepth: 1000 });
  assert.equal(hubMetrics(g).betweennessComputed, false);
  assert.ok(performance.now() - t0 < 100);
});

// ---- fake DOM ----

function makeDom() {
  const listeners = {};
  const all = [];
  function el(tag) {
    const node = {
      tag, attrs: {}, children: [], parentNode: null, style: {}, listeners: {}, textContent: "", className: "",
      get firstChild() { return this.children[0] ?? null; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      removeAttribute(k) { delete this.attrs[k]; },
      getAttribute(k) { return this.attrs[k] ?? null; },
      append(...kids) { for (const k of kids) { k.parentNode?.children && k.remove(); k.parentNode = this; this.children.push(k); } },
      remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; } },
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
      removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
      fire(t, ev = {}) { for (const f of [...(this.listeners[t] || [])]) f({ type: t, preventDefault() {}, stopPropagation() {}, ...ev }); },
    };
    all.push(node);
    return node;
  }
  const body = el("body");
  const doc = {
    body, listeners, all,
    createElement: (t) => el(t),
    createElementNS: (_ns, t) => el(t),
    addEventListener(t, f) { (listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { listeners[t] = (listeners[t] || []).filter((x) => x !== f); },
    key(key) { for (const f of [...(listeners.keydown || [])]) f({ key }); },
    listenerCount() { return Object.values(listeners).reduce((s, l) => s + l.length, 0); },
  };
  return doc;
}

function find(node, pred) {
  if (pred(node)) return node;
  for (const c of node.children) {
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
}
const byClass = (node, cls) => find(node, (n) => String(n.className ?? "").split(/\s+/).includes(cls) || String(n.attrs?.class ?? "").split(/\s+/).includes(cls));
const countClass = (node, cls) => {
  let n = 0;
  const walk = (x) => { if (String(x.className ?? "").split(/\s+/).includes(cls) || String(x.attrs?.class ?? "").split(/\s+/).includes(cls)) n++; x.children.forEach(walk); };
  walk(node);
  return n;
};

function makeApp(elements, state = {}) {
  const subs = { scroll: new Set(), change: new Set() };
  const emitter = (set) => ({ on: (cb) => { set.add(cb); return () => set.delete(cb); } });
  const app = {
    elements,
    writes: 0,
    selections: [],
    state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, theme: "light", selectedElementIds: {}, ...state },
    getSceneElementsIncludingDeleted: () => app.elements,
    onScrollChangeEmitter: emitter(subs.scroll),
    onChangeEmitter: emitter(subs.change),
    updateScene(arg) {
      if (arg.elements) app.writes++;
      if (arg.appState?.selectedElementIds) app.selections.push(Object.keys(arg.appState.selectedElementIds));
    },
    subs,
    subCount: () => subs.scroll.size + subs.change.size,
  };
  return app;
}

const syncRaf = { raf: (cb) => { cb(); return 1; }, caf: () => {} };

// ---- overlay ----

test("the layer mounts nothing until show(), then draws outlines, arrow strokes, badges and a legend", () => {
  const doc = makeDom();
  const app = makeApp([...chain()]);
  const layer = createGraphAnalysisLayer({ doc, app, ...syncRaf });
  assert.equal(doc.body.children.length, 0);
  assert.equal(doc.listenerCount(), 0);
  assert.equal(app.subCount(), 0);
  assert.equal(layer.show({
    title: "Shortest path", summary: ["2 hops"],
    nodes: [{ id: "A", colour: "#f00", badge: "1" }, { id: "B", colour: "#f00", badge: "2" }],
    edges: [{ id: "ab", colour: "#f00" }],
    legend: [{ colour: "#f00", label: "Path", count: 2 }],
  }), true);
  const root = doc.body.children[0];
  assert.match(root.className, /plexus-portal plexus-graph-analysis/);
  assert.equal(countClass(root, "plexus-graph-analysis-node"), 2);
  assert.equal(countClass(root, "plexus-graph-analysis-edge"), 1);
  assert.equal(countClass(root, "plexus-graph-analysis-badge"), 2);
  const rectA = byClass(root, "plexus-graph-analysis-node");
  assert.equal(rectA.attrs.x, "-5");
  assert.equal(rectA.attrs.width, "110");
  assert.equal(byClass(root, "plexus-graph-analysis-edge").attrs.points, "0,0 10,10");
  assert.equal(byClass(root, "plexus-graph-analysis-legend-title").textContent, "Shortest path");
  assert.equal(app.subCount(), 2);
  assert.equal(app.writes, 0);
  layer.dispose();
});

test("dark canvas theme flips the class", () => {
  const doc = makeDom();
  const app = makeApp(chain(), { theme: "dark" });
  const layer = createGraphAnalysisLayer({ doc, app, ...syncRaf });
  layer.show({ title: "x", nodes: [{ id: "A" }] });
  assert.match(doc.body.children[0].className, /plexus-graph-analysis--dark/);
  layer.dispose();
});

test("dimOthers mounts a focus veil with holes over the highlighted shapes; dispose removes it", () => {
  const doc = makeDom();
  const app = makeApp(chain());
  let veilArgs = null;
  let veilRemoved = 0;
  const veil = (args) => { veilArgs = args; return () => { veilRemoved++; }; };
  const layer = createGraphAnalysisLayer({ doc, app, veil, ...syncRaf });
  layer.show({ title: "x", nodes: [{ id: "A" }, { id: "B" }], edges: [{ id: "ab" }], dimOthers: true });
  assert.ok(veilArgs);
  const holes = veilArgs.getHoles();
  assert.equal(holes.length, 3);
  assert.deepEqual(holes[0], { left: -6, top: -6, width: 112, height: 62 });
  let placed = 0;
  const off = veilArgs.subscribe(() => { placed++; });
  layer.refresh();
  assert.equal(placed, 1);
  off();
  layer.dispose();
  assert.equal(veilRemoved, 1);
});

test("the real focus veil is used by default and cleaned up", () => {
  const doc = makeDom();
  const app = makeApp(chain());
  const layer = createGraphAnalysisLayer({ doc, app, ...syncRaf });
  layer.show({ title: "x", nodes: [{ id: "A" }], dimOthers: true });
  assert.ok(doc.body.children.some((c) => /plexus-focus-veil/.test(c.className)));
  layer.dispose();
  assert.equal(doc.body.children.length, 0);
  assert.equal(doc.listenerCount(), 0);
});

test("Select matching calls onSelectIds with the ids", () => {
  const doc = makeDom();
  const app = makeApp(chain());
  const picked = [];
  const layer = createGraphAnalysisLayer({ doc, app, onSelectIds: (ids) => picked.push(ids), ...syncRaf });
  layer.show({ title: "x", nodes: [{ id: "A" }], selectIds: ["A", "ab", "B"] });
  const btn = byClass(doc.body, "plexus-graph-analysis-select");
  assert.equal(btn.textContent, "Select matching");
  btn.fire("click");
  assert.deepEqual(picked, [["A", "ab", "B"]]);
  assert.equal(app.writes, 0);
  layer.dispose();
});

for (const how of ["escape", "close-button", "dispose"]) {
  test(`${how} removes every node, listener and subscription`, () => {
    const doc = makeDom();
    const app = makeApp(chain());
    let closed = 0;
    const layer = createGraphAnalysisLayer({ doc, app, onClose: () => { closed++; }, ...syncRaf });
    layer.show({ title: "x", nodes: [{ id: "A", badge: "1" }], edges: [{ id: "ab" }], dimOthers: true, selectIds: ["A"] });
    assert.ok(doc.listenerCount() > 0);
    if (how === "escape") doc.key("Escape");
    else if (how === "close-button") byClass(doc.body, "plexus-graph-analysis-close").fire("click");
    else layer.dispose();
    assert.equal(doc.body.children.length, 0);
    assert.equal(doc.listenerCount(), 0);
    assert.equal(app.subCount(), 0);
    assert.equal(layer.visible(), false);
    assert.equal(closed, how === "dispose" ? 0 : 1);
    assert.equal(layer.show({ title: "again" }), false);
  });
}

test("a second show replaces the first without leaking listeners", () => {
  const doc = makeDom();
  const app = makeApp(chain());
  const layer = createGraphAnalysisLayer({ doc, app, ...syncRaf });
  layer.show({ title: "one", nodes: [{ id: "A", badge: "1" }], dimOthers: true });
  const count = doc.listenerCount();
  layer.show({ title: "two", nodes: [{ id: "B", badge: "1" }, { id: "C", badge: "2" }], dimOthers: true });
  assert.equal(doc.listenerCount(), count);
  assert.equal(countClass(doc.body, "plexus-graph-analysis-legend"), 1);
  assert.equal(countClass(doc.body, "plexus-graph-analysis-badge"), 2);
  assert.equal(countClass(doc.body, "plexus-focus-veil"), 1);
  layer.dispose();
});

test("a deleted highlighted shape is hidden on the next scene change", () => {
  const doc = makeDom();
  const app = makeApp(chain());
  const layer = createGraphAnalysisLayer({ doc, app, ...syncRaf });
  layer.show({ title: "x", nodes: [{ id: "A", badge: "1" }] });
  app.elements = app.elements.map((e) => (e.id === "A" ? { ...e, isDeleted: true, version: 2 } : e));
  for (const cb of app.subs.change) cb();
  assert.equal(byClass(doc.body, "plexus-graph-analysis-node").attrs.display, "none");
  assert.equal(byClass(doc.body, "plexus-graph-analysis-badge").style.display, "none");
  layer.dispose();
});

// ---- pack ----

function packEnv(elements, { selection = [], answers = null } = {}) {
  const doc = makeDom();
  const app = makeApp(elements);
  const ed = { app, el: null, drawingUid: "uid000001" };
  const toasts = [];
  const closes = new Set();
  let script = false;
  const env = {
    doc,
    editor: () => ed,
    need: () => ed,
    all: (a) => a.getSceneElementsIncludingDeleted(),
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    apply: () => { throw new Error("graph analysis must not write"); },
    select: (e, ids) => { e.app.updateScene({ appState: { selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])) } }); return true; },
    form: async () => answers,
    scripted: () => script,
    onEditorClose: (cb) => { closes.add(cb); return () => closes.delete(cb); },
  };
  const rows = Object.fromEntries(pack.commands(env).map((r) => [r.id, r]));
  return {
    env, doc, app, toasts, rows,
    closeEditor: () => { for (const cb of [...closes]) cb({ drawingUid: "uid000001" }); },
    closeCount: () => closes.size,
    setScripted: (v) => { script = v; },
  };
}

test("the pack exports its identity and six commands with when and short hints", () => {
  assert.equal(pack.id, "graphanalysis");
  assert.equal(pack.group, "Select and view");
  const { rows, doc } = packEnv(chain());
  assert.deepEqual(Object.keys(rows), ["shortest-path", "trace", "hubs", "components", "cycles", "clear"]);
  assert.deepEqual(rows["shortest-path"].when, { min: 2, max: 2 });
  assert.deepEqual(rows.trace.when, { min: 1 });
  for (const id of ["hubs", "components", "cycles", "clear"]) assert.equal(rows[id].when, "any");
  for (const r of Object.values(rows)) assert.ok(r.hint.length <= 60, r.hint);
  const registered = packCommands({}, { packs: [{ ...pack, commands: () => pack.commands({}) }], warn: () => {} });
  assert.equal(registered.length, 6);
  assert.deepEqual(registered.map((r) => r.id), ["shortest-path", "trace", "hubs", "components", "cycles", "clear"].map((x) => `pack.graphanalysis.${x}`));
  assert.equal(doc.body.children.length, 0);
});

test("setup subscribes only to editor close: zero DOM listeners while inactive", () => {
  const p = packEnv(chain());
  const cleanup = packSetups(p.env, { packs: [pack], warn: () => {} });
  assert.equal(p.closeCount(), 1);
  assert.equal(p.doc.listenerCount(), 0);
  assert.equal(p.app.subCount(), 0);
  assert.equal(p.doc.body.children.length, 0);
  cleanup();
  assert.equal(p.closeCount(), 0);
});

test("shortest path: shows the path with a dim veil, select matching selects it, nothing is written", () => {
  const p = packEnv(chain(), { selection: ["D", "A"] });
  const out = p.rows["shortest-path"].run();
  assert.equal(out.found, true);
  assert.equal(out.directed, true);
  assert.deepEqual(out.nodeIds, ["A", "B", "C", "D"]);
  assert.ok(byClass(p.doc.body, "plexus-graph-analysis-legend"));
  assert.ok(p.doc.body.children.some((c) => /plexus-focus-veil/.test(c.className)));
  byClass(p.doc.body, "plexus-graph-analysis-select").fire("click");
  assert.deepEqual(p.app.selections.at(-1), ["A", "B", "C", "D", "ab", "bc", "cd"]);
  assert.equal(p.app.writes, 0);
  p.rows.clear.run();
  assert.equal(p.doc.body.children.length, 0);
  assert.equal(p.doc.listenerCount(), 0);
});

test("shortest path asks for two shapes and reports a missing path", () => {
  const one = packEnv(chain(), { selection: ["A"] });
  assert.equal(one.rows["shortest-path"].run(), undefined);
  assert.deepEqual(one.toasts, ["Select exactly two shapes"]);
  const apart = packEnv([...chain(), box("Z")], { selection: ["A", "Z"] });
  assert.equal(apart.rows["shortest-path"].run().found, false);
  assert.deepEqual(apart.toasts, ["No arrow path connects these two shapes"]);
  assert.equal(apart.doc.body.children.length, 0);
});

test("shortest path falls back to an undirected path and says so", () => {
  const p = packEnv([box("A"), box("B"), box("C"), arrow("ab", "A", "B"), arrow("cb", "C", "B")], { selection: ["A", "C"] });
  const out = p.rows["shortest-path"].run();
  assert.equal(out.directed, false);
  assert.equal(out.length, 2);
  assert.match(byClass(p.doc.body, "plexus-graph-analysis-summary").textContent, /No directed path; undirected path is 2 hops/);
  p.rows.clear.run();
});

test("trace: hop pills, dim veil, cancelled form does nothing", async () => {
  const p = packEnv([...chain(), box("U"), arrow("ua", "U", "A")], { selection: ["tA_missing", "A"], answers: { direction: "both", depth: 2 } });
  const out = await p.rows.trace.run();
  assert.deepEqual(out.hops, { A: 0, B: 1, C: 2, U: 1 });
  const badges = [];
  const walk = (n) => { if (/plexus-graph-analysis-badge/.test(n.className)) badges.push(n.textContent); n.children.forEach(walk); };
  walk(p.doc.body);
  assert.deepEqual(badges.sort(), ["+1", "+2", "0", "−1"]);
  assert.ok(p.doc.body.children.some((c) => /plexus-focus-veil/.test(c.className)));
  p.rows.clear.run();
  const cancel = packEnv(chain(), { selection: ["A"], answers: null });
  assert.equal(await cancel.rows.trace.run(), undefined);
  assert.equal(cancel.doc.body.children.length, 0);
});

test("hubs, components and cycles draw read-only overlays; editor close tears down", () => {
  const els = [...chain(), arrow("ca", "C", "A"), box("O")];
  const p = packEnv(els);
  const cleanup = packSetups(p.env, { packs: [pack], warn: () => {} });
  const hubs = p.rows.hubs.run();
  assert.equal(hubs.counts.total, 5);
  assert.equal(hubs.counts.orphans, 1);
  assert.equal(byClass(p.doc.body, "plexus-graph-analysis-legend-title").textContent, "Hubs and degree");
  const comps = p.rows.components.run();
  assert.equal(comps.components[0].size, 4);
  assert.deepEqual(comps.isolatedIds, ["O"]);
  assert.equal(countClass(p.doc.body, "plexus-graph-analysis-legend"), 1);
  const cyc = p.rows.cycles.run();
  assert.equal(cyc.count, 1);
  assert.deepEqual(sorted(cyc.nodeIds), ["A", "B", "C"]);
  assert.equal(countClass(p.doc.body, "plexus-graph-analysis-legend"), 1);
  p.closeEditor();
  assert.equal(p.doc.body.children.length, 0);
  assert.equal(p.doc.listenerCount(), 0);
  assert.equal(p.app.subCount(), 0);
  assert.equal(p.app.writes, 0);
  assert.deepEqual(p.rows.clear.run(), { cleared: false });
  assert.deepEqual(p.toasts.at(-1), "No graph analysis is showing");
  cleanup();
});

test("pack teardown removes an active overlay", () => {
  const p = packEnv([...chain(), arrow("da", "D", "A")]);
  const cleanup = packSetups(p.env, { packs: [pack], warn: () => {} });
  p.rows.cycles.run();
  assert.ok(p.doc.body.children.length > 0);
  cleanup();
  assert.equal(p.doc.body.children.length, 0);
  assert.equal(p.doc.listenerCount(), 0);
  assert.equal(p.app.subCount(), 0);
});

test("no cycles: toast and no overlay", () => {
  const p = packEnv(chain());
  assert.equal(p.rows.cycles.run().count, 0);
  assert.deepEqual(p.toasts, ["No arrow cycles found"]);
  assert.equal(p.doc.body.children.length, 0);
});

test("scripted runs return plain results and mount nothing", async () => {
  const els = [...chain(), arrow("da", "D", "A"), box("O")];
  const p = packEnv(els, { selection: ["A", "D"], answers: { direction: "downstream", depth: 50 } });
  p.setScripted(true);
  const path = p.rows["shortest-path"].run();
  assert.deepEqual([path.found, path.length, path.from, path.to], [true, 1, "D", "A"]);
  const trace = await p.rows.trace.run();
  assert.deepEqual(trace.hops, { A: 0, B: 1, C: 2, D: 0 });
  const hubs = p.rows.hubs.run();
  assert.ok(Array.isArray(hubs.ranked) && hubs.ranked.every((r) => typeof r.role === "string"));
  const comps = p.rows.components.run();
  assert.equal(comps.totalComponents, 2);
  const cyc = p.rows.cycles.run();
  assert.equal(cyc.count, 1);
  assert.doesNotThrow(() => JSON.stringify({ path, trace, hubs, comps, cyc }));
  assert.deepEqual(p.rows.clear.run(), { cleared: false });
  assert.equal(p.doc.body.children.length, 0);
  assert.equal(p.toasts.length, 0);
  assert.equal(p.app.writes, 0);
});
