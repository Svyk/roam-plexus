// Graph analysis pack: read-only commands that treat shapes as nodes and bound arrows as edges (shortest path, flow
// trace, hubs and degree, connected clusters, arrow cycles) and show the answer as an overlay with a legend. Nothing is
// written to the drawing or the graph; "Select matching" only changes the selection. Cost while no overlay shows: none
// (no DOM, no listener, no viewport subscription). The maths is src/model/graph-analysis.js, the overlay
// src/view/graph-analysis-layer.js. A scripted run returns the result and mounts nothing.
import {
  BETWEENNESS_CAP, buildCanvasGraph, connectedComponents, findCycles, hubMetrics, reachability, resolveNodeIds, shortestPath, ISOLATED_COLOUR,
} from "../model/graph-analysis.js";
import { createGraphAnalysisLayer } from "../view/graph-analysis-layer.js";

export const id = "graphanalysis";
export const group = "Select and view";

export const OVERLAY_CAP = 400;
const LEGEND_ROWS = 8;
const PATH_COLOUR = "#1971c2";
const ROLE_LOOK = Object.freeze({
  hub: { colour: "#e03131", label: "Hubs" },
  source: { colour: "#2f9e44", label: "Sources (only outgoing)" },
  sink: { colour: "#1971c2", label: "Sinks (only incoming)" },
  node: { colour: "#868e96", label: "Other connected" },
  orphan: { colour: ISOLATED_COLOUR, label: "Not connected" },
});
const SIDE_LOOK = Object.freeze({
  start: { colour: "#1971c2", label: "Start" },
  down: { colour: "#2f9e44", label: "Downstream" },
  up: { colour: "#e8590c", label: "Upstream" },
});
const DIRECTIONS = [
  { value: "downstream", label: "Downstream (follow arrows)" },
  { value: "upstream", label: "Upstream (against arrows)" },
  { value: "both", label: "Both ways" },
];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const round = (n) => (n == null ? null : Math.round(n * 100) / 100);

const controllers = new WeakMap();

function controller(env) {
  const known = controllers.get(env);
  if (known) return known;
  let active = null;
  const clear = () => {
    const was = active;
    active = null;
    if (!was) return false;
    try { was.layer.dispose(); } catch (error) { console.warn("[plexus] graph analysis clear failed", error); }
    return true;
  };
  const show = (ed, spec) => {
    clear();
    const layer = createGraphAnalysisLayer({
      doc: env.doc,
      app: ed.app,
      containerEl: ed.el ?? null,
      onSelectIds: (ids) => {
        const now = env.editor();
        if (!now || now.app !== ed.app) return;
        env.select(now, ids);
      },
      onClose: () => { if (active?.layer === layer) active = null; },
    });
    if (!layer.show(spec)) { layer.dispose(); return false; }
    active = { layer, drawingUid: ed.drawingUid ?? null };
    return true;
  };
  const made = { show, clear, active: () => active };
  controllers.set(env, made);
  return made;
}

function graphOf(env, ed) {
  return buildCanvasGraph(env.all(ed.app));
}

function selectedNodes(env, ed, graph) {
  return resolveNodeIds(graph, env.selectedIds(ed.app) ?? []);
}

function capped(list) {
  return list.length > OVERLAY_CAP ? list.slice(0, OVERLAY_CAP) : list;
}

function legendRows(rows) {
  if (rows.length <= LEGEND_ROWS) return rows;
  const rest = rows.slice(LEGEND_ROWS - 1);
  return [...rows.slice(0, LEGEND_ROWS - 1), { colour: rest[0].colour, label: `${plural(rest.length, "more cluster")}`, count: rest.reduce((s, r) => s + (r.count ?? 0), 0) }];
}

function runShortestPath(env) {
  const ed = env.need();
  if (!ed) return undefined;
  const graph = graphOf(env, ed);
  const sel = selectedNodes(env, ed, graph);
  if (sel.length !== 2) { env.toast("Select exactly two shapes"); return undefined; }
  let [a, b] = sel;
  // Selection order says nothing about direction: take the shorter directed path either way, then ignore direction.
  let path = shortestPath(graph, a, b, { fallbackUndirected: false });
  const back = shortestPath(graph, b, a, { fallbackUndirected: false });
  if (back.found && (!path.found || back.length < path.length)) { path = back; [a, b] = [b, a]; }
  if (!path.found) path = shortestPath(graph, a, b, { directed: false });
  const result = { found: path.found, directed: path.directed, length: path.length, from: a, to: b, nodeIds: path.nodeIds, edgeIds: path.edgeIds, labels: path.labels };
  if (!path.found) {
    if (!env.scripted?.()) env.toast("No arrow path connects these two shapes");
    return result;
  }
  if (env.scripted?.()) return result;
  const hops = plural(path.length, "hop");
  const summary = path.directed ? [`${hops}: ${path.labels.join(" → ")}`] : [`No directed path; undirected path is ${hops}`, path.labels.join(" — ")];
  controller(env).show(ed, {
    title: "Shortest path",
    summary,
    nodes: path.nodeIds.map((nid, i) => ({ id: nid, colour: PATH_COLOUR, badge: String(i + 1), title: graph.nodes.get(nid)?.label })),
    edges: path.edgeIds.map((eid) => ({ id: eid, colour: PATH_COLOUR })),
    legend: [{ colour: PATH_COLOUR, label: path.directed ? "Path (follows arrows)" : "Path (ignores direction)", count: path.nodeIds.length }],
    selectIds: [...path.nodeIds, ...path.edgeIds],
    dimOthers: true,
  });
  return result;
}

async function runTrace(env) {
  const ed = env.need();
  if (!ed) return undefined;
  const starts = selectedNodes(env, ed, graphOf(env, ed));
  if (!starts.length) { env.toast("Select a shape (not an arrow) first"); return undefined; }
  const v = await env.form({
    title: "Trace connected flow",
    submitLabel: "Trace",
    rememberKey: "graphanalysis.trace",
    fields: [
      { key: "direction", label: "Direction", type: "select", value: "downstream", options: DIRECTIONS },
      { key: "depth", label: "Most hops", type: "number", value: 50 },
    ],
  });
  if (!v) return undefined;
  const direction = DIRECTIONS.some((d) => d.value === v.direction) ? v.direction : "downstream";
  const depth = Number.isFinite(Number(v.depth)) && Number(v.depth) >= 0 ? Math.floor(Number(v.depth)) : 50;
  const now = env.editor();
  if (!now || now.app !== ed.app) return undefined;
  const graph = graphOf(env, ed);
  const reach = reachability(graph, starts, { direction, maxDepth: depth });
  const hops = Object.fromEntries(reach.distances);
  const result = { direction, maxDepth: depth, startIds: reach.startIds, nodeIds: reach.nodeIds, edgeIds: reach.edgeIds, maxHop: reach.maxHop, hops };
  if (env.scripted?.()) return result;
  const reached = reach.nodeIds.length - reach.startIds.length;
  if (!reached) env.toast(direction === "upstream" ? "Nothing leads into the selection" : direction === "downstream" ? "Nothing leads out of the selection" : "Nothing is connected to the selection");
  const counts = { start: 0, down: 0, up: 0 };
  const nodes = capped(reach.nodeIds).map((nid) => {
    const side = reach.sides.get(nid) ?? "start";
    counts[side]++;
    const d = reach.distances.get(nid);
    const badge = side === "start" ? "0" : side === "down" ? `+${d}` : `−${d}`;
    return { id: nid, colour: SIDE_LOOK[side].colour, badge, title: `${graph.nodes.get(nid)?.label ?? nid}: ${plural(d, "hop")}` };
  });
  const sideOfEdge = (eid) => {
    const e = graph.edgeById.get(eid);
    const s = reach.sides.get(e?.to) === "up" || reach.sides.get(e?.from) === "up" ? "up" : "down";
    return SIDE_LOOK[s].colour;
  };
  controller(env).show(ed, {
    title: "Connected flow",
    summary: [`${plural(reached, "shape")} reached, up to ${plural(reach.maxHop, "hop")}`],
    nodes,
    edges: capped(reach.edgeIds).map((eid) => ({ id: eid, colour: sideOfEdge(eid) })),
    legend: ["start", "down", "up"].filter((s) => counts[s] > 0).map((s) => ({ colour: SIDE_LOOK[s].colour, label: SIDE_LOOK[s].label, count: counts[s] })),
    selectIds: [...reach.nodeIds, ...reach.edgeIds],
    dimOthers: true,
  });
  return result;
}

function runHubs(env) {
  const ed = env.need();
  if (!ed) return undefined;
  const graph = graphOf(env, ed);
  if (!graph.nodes.size) { env.toast("This drawing has no shapes"); return undefined; }
  const hubs = hubMetrics(graph);
  const ranked = hubs.ranked.map((m) => ({ ...m, betweenness: round(m.betweenness) }));
  const result = { counts: hubs.counts, betweennessComputed: hubs.betweennessComputed, edges: graph.edges.length, ranked };
  if (env.scripted?.()) return result;
  let hubRank = 0;
  const nodes = capped(hubs.ranked).map((m) => {
    const look = ROLE_LOOK[m.role];
    const badge = m.role === "hub" ? `#${++hubRank}` : m.role === "orphan" ? "0" : `${m.outDegree}↗ ${m.inDegree}↙`;
    const between = m.betweenness == null ? "" : ` · betweenness ${round(m.betweenness)}`;
    return { id: m.id, colour: look.colour, badge, title: `${m.label}: ${m.role} · in ${m.inDegree} · out ${m.outDegree} · degree ${m.degree}${between}` };
  });
  const summary = [`${plural(graph.nodes.size, "shape")} · ${plural(graph.edges.length, "arrow")}`];
  if (!hubs.betweennessComputed) summary.push(`Betweenness skipped above ${BETWEENNESS_CAP} shapes`);
  if (hubs.ranked.length > OVERLAY_CAP) summary.push(`Showing the top ${OVERLAY_CAP}`);
  const countOf = { hub: hubs.counts.hubs, source: hubs.counts.sources, sink: hubs.counts.sinks, node: hubs.counts.nodes, orphan: hubs.counts.orphans };
  controller(env).show(ed, {
    title: "Hubs and degree",
    summary,
    nodes,
    edges: [],
    legend: Object.keys(ROLE_LOOK).filter((r) => countOf[r] > 0).map((r) => ({ colour: ROLE_LOOK[r].colour, label: ROLE_LOOK[r].label, count: countOf[r] })),
    selectIds: hubs.ranked.filter((m) => m.role === "hub").map((m) => m.id),
    dimOthers: false,
  });
  return result;
}

function runComponents(env) {
  const ed = env.need();
  if (!ed) return undefined;
  const graph = graphOf(env, ed);
  if (!graph.nodes.size) { env.toast("This drawing has no shapes"); return undefined; }
  const cc = connectedComponents(graph);
  const result = {
    totalComponents: cc.totalComponents,
    components: cc.components.map(({ index, size, nodeIds, edgeIds, colour, label }) => ({ index, size, nodeIds, edgeIds, colour, label })),
    isolatedIds: cc.isolatedIds,
  };
  if (env.scripted?.()) return result;
  const nodes = [];
  const edges = [];
  for (const c of cc.components) {
    c.nodeIds.forEach((nid, i) => nodes.push({ id: nid, colour: c.colour, badge: i === 0 ? `C${c.index + 1}` : null, title: `${c.label}: ${plural(c.size, "shape")}` }));
    for (const eid of c.edgeIds) edges.push({ id: eid, colour: c.colour });
  }
  for (const nid of cc.isolatedIds) nodes.push({ id: nid, colour: ISOLATED_COLOUR, badge: null });
  const rows = legendRows(cc.components.map((c) => ({ colour: c.colour, label: c.label, count: c.size })));
  if (cc.isolatedIds.length) rows.push({ colour: ISOLATED_COLOUR, label: "Isolated", count: cc.isolatedIds.length });
  const summary = [`${plural(cc.components.length, "cluster")} · ${plural(cc.isolatedIds.length, "isolated shape")}`];
  if (nodes.length > OVERLAY_CAP) summary.push(`Showing the first ${OVERLAY_CAP} shapes`);
  const largest = cc.components[0];
  controller(env).show(ed, {
    title: "Connected clusters",
    summary,
    nodes: capped(nodes),
    edges: capped(edges),
    legend: rows,
    selectIds: largest ? [...largest.nodeIds, ...largest.edgeIds] : [],
    dimOthers: false,
  });
  return result;
}

function runCycles(env) {
  const ed = env.need();
  if (!ed) return undefined;
  const graph = graphOf(env, ed);
  const cycles = findCycles(graph);
  const result = {
    count: cycles.count,
    groups: cycles.groups.map(({ index, size, nodeIds, edgeIds, colour }) => ({ index, size, nodeIds, edgeIds, colour })),
    nodeIds: [...cycles.cycleNodeIds],
    edgeIds: [...cycles.cycleEdgeIds],
  };
  if (env.scripted?.()) return result;
  if (!cycles.count) { env.toast("No arrow cycles found"); return result; }
  const nodes = [];
  const edges = [];
  for (const g of cycles.groups) {
    const badge = g.size === 1 ? "Loop" : `C${g.index + 1}`;
    for (const nid of g.nodeIds) nodes.push({ id: nid, colour: g.colour, badge, title: `Cycle ${g.index + 1}: ${plural(g.size, "shape")}` });
    for (const eid of g.edgeIds) edges.push({ id: eid, colour: g.colour });
  }
  const rows = legendRows(cycles.groups.map((g) => ({ colour: g.colour, label: g.size === 1 ? `Cycle ${g.index + 1} (self-loop)` : `Cycle ${g.index + 1}`, count: g.size })));
  controller(env).show(ed, {
    title: "Arrow cycles",
    summary: [`${plural(cycles.count, "feedback loop")} · ${plural(cycles.cycleNodeIds.size, "shape")}`, "Two-way arrows are not counted as loops"],
    nodes: capped(nodes),
    edges: capped(edges),
    legend: rows,
    selectIds: [...cycles.cycleNodeIds, ...cycles.cycleEdgeIds],
    dimOthers: true,
  });
  return result;
}

export function setup(env) {
  const c = controller(env);
  const off = env.onEditorClose?.(() => c.clear());
  return () => {
    try { off?.(); } catch { /* already gone */ }
    c.clear();
    controllers.delete(env);
  };
}

export function commands(env) {
  return [
    {
      id: "shortest-path", label: "Shortest path between selected", when: { min: 2, max: 2 },
      keywords: ["graph", "route", "connection", "hops", "arrows", "between", "analysis"],
      hint: "Highlights the shortest arrow path between two shapes",
      run: () => runShortestPath(env),
    },
    {
      id: "trace", label: "Trace connected flow…", when: { min: 1 }, interactive: true,
      keywords: ["graph", "downstream", "upstream", "reach", "dependencies", "flow", "hops", "analysis"],
      hint: "Highlights downstream, upstream or both hops",
      run: () => runTrace(env),
    },
    {
      id: "hubs", label: "Analyse canvas hubs & degree", when: "any",
      keywords: ["graph", "degree", "centrality", "betweenness", "source", "sink", "orphan", "analysis"],
      hint: "Shows hub, source, sink and degree badges",
      run: () => runHubs(env),
    },
    {
      id: "components", label: "Show connected components", when: "any",
      keywords: ["graph", "clusters", "islands", "groups", "isolated", "analysis"],
      hint: "Colours each connected cluster of shapes",
      run: () => runComponents(env),
    },
    {
      id: "cycles", label: "Find arrow cycles", when: "any",
      keywords: ["graph", "loops", "feedback", "circular", "scc", "analysis"],
      hint: "Highlights feedback loops in canvas arrows",
      run: () => runCycles(env),
    },
    {
      id: "clear", label: "Clear graph analysis", when: "any",
      keywords: ["graph", "overlay", "hide", "dismiss", "analysis"],
      hint: "Removes the graph analysis overlay",
      run: () => {
        const cleared = controller(env).clear();
        if (!cleared && !env.scripted?.()) env.toast("No graph analysis is showing");
        return { cleared };
      },
    },
  ];
}
