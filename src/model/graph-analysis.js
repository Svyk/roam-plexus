// Read-only graph analysis of a drawing: shapes are nodes, bound arrows are edges. Pure logic, no DOM, no editor, no
// writes. Every walk is iterative (no recursion), so a 10,000-shape chain cannot overflow the call stack.
//
// Direction. An arrow with a head at its end only runs start -> end; a head at its start only runs end -> start. An
// arrow with heads at both ends, or with none (a plain connector), is two-way: it adds a directed edge each way.
// Self-loops (both ends on one shape) stay out of path, reach, degree and component work; findCycles reports them.
import { elementBounds, liveElements } from "./scene.js";
import { isMarker, isMarkerTitle } from "./marker-tools.js";

export const COMPONENT_PALETTE = Object.freeze(["#7f3c8d", "#11a579", "#3969ac", "#f2b701", "#e73f74", "#80ba5a", "#e68310", "#008695"]);
export const ISOLATED_COLOUR = "#adb5bd";
export const BETWEENNESS_CAP = 300;

const NOT_NODE = new Set(["arrow", "line", "frame", "magicframe", "selection"]);
const LABEL_MAX = 60;

const cleanLabel = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);

function bboxOf(el) {
  try {
    const b = elementBounds(el);
    return b.every(Number.isFinite) ? b : null;
  } catch { return null; }
}

const pushTo = (map, key, value) => {
  const list = map.get(key);
  if (list) list.push(value); else map.set(key, [value]);
};

// nodes: Map<id, { id, el, label, bbox }>; edges: [{ id, el, from, to, bidirectional, selfLoop, label }];
// out / in: directed Map<id, [{ to | from, edgeId }]>; undirected: Map<id, [{ to, edgeId }]>.
export function buildCanvasGraph(elements) {
  const live = liveElements(elements).filter((el) => !isMarker(el) && !isMarkerTitle(el));
  const byId = new Map(live.map((el) => [el.id, el]));
  const textOf = new Map();
  for (const el of live) {
    if (el.type === "text" && typeof el.containerId === "string" && el.containerId && !textOf.has(el.containerId)) textOf.set(el.containerId, el);
  }
  const nodes = new Map();
  for (const el of live) {
    if (typeof el.id !== "string" || NOT_NODE.has(el.type)) continue;
    if (el.type === "text" && typeof el.containerId === "string" && el.containerId && byId.has(el.containerId)) continue;
    const text = textOf.get(el.id)?.text ?? (el.type === "text" ? el.text : "");
    nodes.set(el.id, { id: el.id, el, label: cleanLabel(text) || el.type, bbox: bboxOf(el) });
  }
  const resolve = (id) => {
    if (typeof id !== "string") return null;
    if (nodes.has(id)) return id;
    const el = byId.get(id);
    if (el?.type === "text" && nodes.has(el.containerId)) return el.containerId;
    return null;
  };
  const out = new Map();
  const inn = new Map();
  const undirected = new Map();
  for (const id of nodes.keys()) { out.set(id, []); inn.set(id, []); undirected.set(id, []); }
  const edges = [];
  for (const el of live) {
    if (el.type !== "arrow") continue;
    const start = resolve(el.startBinding?.elementId);
    const end = resolve(el.endBinding?.elementId);
    if (!start || !end) continue;
    const headStart = !!el.startArrowhead;
    const headEnd = !!el.endArrowhead;
    const bidirectional = headStart === headEnd;
    const reversed = headStart && !headEnd;
    const from = reversed ? end : start;
    const to = reversed ? start : end;
    const selfLoop = from === to;
    const edge = { id: el.id, el, from, to, bidirectional, selfLoop, label: cleanLabel(textOf.get(el.id)?.text) };
    edges.push(edge);
    if (selfLoop) continue;
    out.get(from).push({ to, edgeId: el.id });
    inn.get(to).push({ from, edgeId: el.id });
    if (bidirectional) {
      out.get(to).push({ to: from, edgeId: el.id });
      inn.get(from).push({ from: to, edgeId: el.id });
    }
    undirected.get(from).push({ to, edgeId: el.id });
    undirected.get(to).push({ to: from, edgeId: el.id });
  }
  return { nodes, edges, edgeById: new Map(edges.map((e) => [e.id, e])), out, in: inn, undirected, resolve };
}

// The node an id stands for: the node itself, or the shape a label is bound to. Arrows and unknown ids give null.
export function resolveNodeId(graph, id) {
  return graph?.resolve?.(id) ?? null;
}

// Node ids for a selection, in selection order, without repeats.
export function resolveNodeIds(graph, ids) {
  const seen = new Set();
  const outIds = [];
  for (const id of ids ?? []) {
    const n = resolveNodeId(graph, id);
    if (n && !seen.has(n)) { seen.add(n); outIds.push(n); }
  }
  return outIds;
}

const labelOf = (graph, id) => graph.nodes.get(id)?.label ?? id;

function bfsPath(graph, fromId, toId, adjacency) {
  const parent = new Map([[fromId, null]]);
  const queue = [fromId];
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    if (u === toId) break;
    for (const { to, edgeId } of adjacency.get(u) ?? []) {
      if (parent.has(to)) continue;
      parent.set(to, { prev: u, edgeId });
      queue.push(to);
    }
  }
  if (!parent.has(toId)) return null;
  const nodeIds = [toId];
  const edgeIds = [];
  for (let step = parent.get(toId); step; step = parent.get(step.prev)) {
    edgeIds.push(step.edgeId);
    nodeIds.push(step.prev);
  }
  return { nodeIds: nodeIds.reverse(), edgeIds: edgeIds.reverse() };
}

export function shortestPath(graph, fromId, toId, { directed = true, fallbackUndirected = true } = {}) {
  const none = { found: false, directed, nodeIds: [], edgeIds: [], length: -1, labels: [] };
  if (!graph?.nodes?.has(fromId) || !graph.nodes.has(toId)) return { ...none, reason: "not-a-node" };
  const done = (path, isDirected) => ({
    found: true, directed: isDirected, nodeIds: path.nodeIds, edgeIds: path.edgeIds,
    length: path.edgeIds.length, labels: path.nodeIds.map((id) => labelOf(graph, id)),
  });
  if (directed) {
    const path = bfsPath(graph, fromId, toId, graph.out);
    if (path) return done(path, true);
    if (!fallbackUndirected) return { ...none, reason: "no-path" };
  }
  const path = bfsPath(graph, fromId, toId, graph.undirected);
  return path ? done(path, false) : { ...none, directed: false, reason: "no-path" };
}

function reachOne(graph, starts, adjacency, maxDepth, edgesOut, key) {
  const dist = new Map();
  const queue = [];
  for (const id of starts) { if (!dist.has(id)) { dist.set(id, 0); queue.push(id); } }
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    const d = dist.get(u);
    if (d >= maxDepth) continue;
    for (const step of adjacency.get(u) ?? []) {
      const v = step[key];
      edgesOut.add(step.edgeId);
      if (dist.has(v)) continue;
      dist.set(v, d + 1);
      queue.push(v);
    }
  }
  return dist;
}

// Hop counts from the start shapes. direction "both" walks downstream and upstream separately and keeps the nearer
// count; sides tells which way each shape was reached ("start", "down" or "up").
export function reachability(graph, startIds, { direction = "downstream", maxDepth = 50 } = {}) {
  const starts = [...(startIds ?? [])].filter((id) => graph?.nodes?.has(id));
  const depth = Number.isFinite(maxDepth) && maxDepth >= 0 ? maxDepth : 50;
  const edgeSet = new Set();
  const distances = new Map();
  const sides = new Map();
  const merge = (dist, side) => {
    for (const [id, d] of dist) {
      const known = distances.get(id);
      if (known == null || d < known) { distances.set(id, d); sides.set(id, d === 0 ? "start" : side); }
    }
  };
  if (direction === "downstream" || direction === "both") merge(reachOne(graph, starts, graph.out, depth, edgeSet, "to"), "down");
  if (direction === "upstream" || direction === "both") merge(reachOne(graph, starts, graph.in, depth, edgeSet, "from"), "up");
  const nodeIds = [...distances.keys()];
  const edgeIds = [...edgeSet].filter((id) => {
    const e = graph.edgeById.get(id);
    return e && distances.has(e.from) && distances.has(e.to);
  });
  let maxHop = 0;
  for (const d of distances.values()) if (d > maxHop) maxHop = d;
  return { startIds: starts, direction, distances, sides, nodeIds, edgeIds, maxHop };
}

function neighbourLists(graph) {
  const ids = [...graph.nodes.keys()];
  const index = new Map(ids.map((id, i) => [id, i]));
  const lists = ids.map((id) => {
    const seen = new Set();
    for (const { to } of graph.out.get(id) ?? []) if (to !== id) seen.add(index.get(to));
    return [...seen];
  });
  return { ids, lists };
}

// Brandes (2001), unweighted and directed: exact betweenness for every node.
function brandes(graph) {
  const { ids, lists } = neighbourLists(graph);
  const n = ids.length;
  const cb = new Float64Array(n);
  const sigma = new Float64Array(n);
  const dist = new Int32Array(n);
  const delta = new Float64Array(n);
  const preds = Array.from({ length: n }, () => []);
  const stack = new Int32Array(n);
  const queue = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    for (let i = 0; i < n; i++) { sigma[i] = 0; dist[i] = -1; delta[i] = 0; preds[i].length = 0; }
    sigma[s] = 1;
    dist[s] = 0;
    let head = 0, tail = 0, top = 0;
    queue[tail++] = s;
    while (head < tail) {
      const v = queue[head++];
      stack[top++] = v;
      for (const w of lists[v]) {
        if (dist[w] < 0) { dist[w] = dist[v] + 1; queue[tail++] = w; }
        if (dist[w] === dist[v] + 1) { sigma[w] += sigma[v]; preds[w].push(v); }
      }
    }
    while (top > 0) {
      const w = stack[--top];
      for (const v of preds[w]) delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
      if (w !== s) cb[w] += delta[w];
    }
  }
  return new Map(ids.map((id, i) => [id, cb[i]]));
}

export function hubMetrics(graph, { betweennessCap = BETWEENNESS_CAP } = {}) {
  const between = graph.nodes.size <= betweennessCap ? brandes(graph) : null;
  const metrics = new Map();
  for (const [id, node] of graph.nodes) {
    const outDegree = (graph.out.get(id) ?? []).length;
    const inDegree = (graph.in.get(id) ?? []).length;
    const degree = (graph.undirected.get(id) ?? []).length;
    metrics.set(id, { id, label: node.label, inDegree, outDegree, degree, betweenness: between ? between.get(id) : null, role: "node" });
  }
  const ranked = [...metrics.values()].sort((a, b) =>
    b.degree - a.degree || (b.betweenness ?? 0) - (a.betweenness ?? 0) || a.label.localeCompare(b.label) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const connected = ranked.filter((m) => m.degree > 0);
  const top = Math.max(1, Math.ceil(connected.length * 0.2));
  const cutoff = connected[top - 1]?.degree ?? Infinity;
  connected.forEach((m, i) => {
    if (m.degree >= 2 && (i < top || (m.degree >= 3 && m.degree >= cutoff))) m.role = "hub";
  });
  const counts = { hubs: 0, sources: 0, sinks: 0, nodes: 0, orphans: 0, total: metrics.size };
  for (const m of metrics.values()) {
    if (m.degree === 0) m.role = "orphan";
    else if (m.role !== "hub") {
      if (m.inDegree === 0 && m.outDegree > 0) m.role = "source";
      else if (m.outDegree === 0 && m.inDegree > 0) m.role = "sink";
    }
    if (m.role === "hub") counts.hubs++;
    else if (m.role === "source") counts.sources++;
    else if (m.role === "sink") counts.sinks++;
    else if (m.role === "orphan") counts.orphans++;
    else counts.nodes++;
  }
  return { metrics, ranked, counts, betweennessComputed: !!between };
}

// Weakly connected components, largest first. Singletons go to `isolated`.
export function connectedComponents(graph) {
  const seen = new Set();
  const groups = [];
  for (const id of graph.nodes.keys()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const nodeIds = [id];
    for (let i = 0; i < nodeIds.length; i++) {
      for (const { to } of graph.undirected.get(nodeIds[i]) ?? []) {
        if (!seen.has(to)) { seen.add(to); nodeIds.push(to); }
      }
    }
    groups.push(nodeIds);
  }
  const order = new Map(groups.map((g, i) => [g, i]));
  groups.sort((a, b) => b.length - a.length || order.get(a) - order.get(b));
  const compOf = new Map();
  const components = [];
  const isolatedIds = [];
  for (const nodeIds of groups) {
    if (nodeIds.length < 2) { isolatedIds.push(nodeIds[0]); continue; }
    const index = components.length;
    for (const id of nodeIds) compOf.set(id, index);
    components.push({
      index, nodeIds, edgeIds: [], size: nodeIds.length,
      colour: COMPONENT_PALETTE[index % COMPONENT_PALETTE.length],
      label: `Cluster ${index + 1}`,
    });
  }
  const isolatedSet = new Set(isolatedIds);
  const isolatedEdges = [];
  for (const e of graph.edges) {
    if (compOf.has(e.from)) components[compOf.get(e.from)].edgeIds.push(e.id);
    else if (isolatedSet.has(e.from)) isolatedEdges.push(e.id);
  }
  return {
    components,
    isolatedIds,
    isolated: { nodeIds: isolatedIds, edgeIds: isolatedEdges, size: isolatedIds.length, colour: ISOLATED_COLOUR, label: "Isolated" },
    totalComponents: components.length + isolatedIds.length,
  };
}

// Strongly connected components by an iterative Tarjan walk (O(V + E), no recursion). A cycle group is an SCC of two or
// more shapes, or one shape with a self-loop. Two-way arrows are left out unless includeBidirectional is set: every
// plain connector would otherwise read as a loop.
export function findCycles(graph, { includeBidirectional = false } = {}) {
  const ids = [...graph.nodes.keys()];
  const index = new Map(ids.map((id, i) => [id, i]));
  const n = ids.length;
  const adj = Array.from({ length: n }, () => []);
  for (const e of graph.edges) {
    if (e.selfLoop || (e.bidirectional && !includeBidirectional)) continue;
    const u = index.get(e.from), v = index.get(e.to);
    adj[u].push(v);
    if (e.bidirectional) adj[v].push(u);
  }
  const order = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const sccStack = [];
  const sccs = [];
  let counter = 0;
  const callV = [];
  const callI = [];
  for (let root = 0; root < n; root++) {
    if (order[root] >= 0) continue;
    order[root] = low[root] = counter++;
    sccStack.push(root); onStack[root] = 1;
    callV.push(root); callI.push(0);
    while (callV.length) {
      const top = callV.length - 1;
      const v = callV[top];
      const i = callI[top];
      if (i < adj[v].length) {
        callI[top] = i + 1;
        const w = adj[v][i];
        if (order[w] < 0) {
          order[w] = low[w] = counter++;
          sccStack.push(w); onStack[w] = 1;
          callV.push(w); callI.push(0);
        } else if (onStack[w] && order[w] < low[v]) low[v] = order[w];
        continue;
      }
      callV.pop(); callI.pop();
      if (callV.length) {
        const parent = callV[callV.length - 1];
        if (low[v] < low[parent]) low[parent] = low[v];
      }
      if (low[v] === order[v]) {
        const comp = [];
        let w;
        do { w = sccStack.pop(); onStack[w] = 0; comp.push(w); } while (w !== v);
        sccs.push(comp);
      }
    }
  }
  const selfLoops = new Map();
  for (const e of graph.edges) if (e.selfLoop) pushTo(selfLoops, e.from, e.id);
  const raw = [];
  for (const comp of sccs) {
    const nodeIds = comp.map((i) => ids[i]).reverse();
    if (nodeIds.length >= 2 || selfLoops.has(nodeIds[0])) raw.push(nodeIds);
  }
  raw.sort((a, b) => b.length - a.length);
  const groupOf = new Map();
  const groups = raw.map((nodeIds, i) => {
    for (const id of nodeIds) groupOf.set(id, i);
    return { index: i, nodeIds, edgeIds: [], size: nodeIds.length, colour: COMPONENT_PALETTE[i % COMPONENT_PALETTE.length] };
  });
  for (const e of graph.edges) {
    const g = groupOf.get(e.from);
    if (g == null || groupOf.get(e.to) !== g) continue;
    if (e.selfLoop || !e.bidirectional || includeBidirectional) groups[g].edgeIds.push(e.id);
  }
  const cycleNodeIds = new Set();
  const cycleEdgeIds = new Set();
  for (const g of groups) {
    for (const id of g.nodeIds) cycleNodeIds.add(id);
    for (const id of g.edgeIds) cycleEdgeIds.add(id);
  }
  return { count: groups.length, groups, cycleNodeIds, cycleEdgeIds };
}
