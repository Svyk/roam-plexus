import { bump, centerOf, selectionUnits, translate, withAbsPoints } from "./elements.js";
import { BINDING_GAP, arrowLabelPosition, connectionGeometry, orthogonalRoute, outlinePoint, sidePoint } from "./connector-tools.js";
import { liveElements } from "./scene.js";

// Automatic layout (SCR-62), written from scratch: no graph library. Pure: callers pass elements in and get a
// Map(id -> bumped element) out. Nodes are shapes (with their bound text) and groups; edges are arrows bound at both
// ends to two different nodes. Everything is deterministic: ties are broken by the nodes' current position.

export const LAYOUT_KINDS = Object.freeze([
  { value: "layered", label: "Layered" },
  { value: "tree", label: "Tree" },
  { value: "radial", label: "Radial" },
  { value: "grid", label: "Grid by connection" },
]);
export const LAYOUT_DIRECTIONS = Object.freeze(["right", "down", "left", "up"]);
// The Auto layout form's algorithm choices (SCR-62): a kind and a direction in one pick.
export const LAYOUT_ALGORITHMS = Object.freeze([
  { value: "layered-right", label: "Layered, left to right", kind: "layered", direction: "right" },
  { value: "layered-down", label: "Layered, top to bottom", kind: "layered", direction: "down" },
  { value: "layered-left", label: "Layered, right to left", kind: "layered", direction: "left" },
  { value: "layered-up", label: "Layered, bottom to top", kind: "layered", direction: "up" },
  { value: "tree", label: "Tree, top to bottom", kind: "tree", direction: "down" },
  { value: "tree-right", label: "Tree, left to right", kind: "tree", direction: "right" },
  { value: "radial", label: "Radial", kind: "radial", direction: "right" },
  { value: "grid", label: "Grid by connection", kind: "grid", direction: "right" },
]);
// How arrows between laid-out shapes are redrawn: keep each arrow's own style, force one style, or leave them alone.
export const LAYOUT_ROUTINGS = Object.freeze([
  { value: "keep", label: "Keep each arrow's style" },
  { value: "straight", label: "Straight" },
  { value: "elbow", label: "Elbow" },
  { value: "curved", label: "Curved" },
  { value: "none", label: "Leave arrows alone" },
]);
export const LAYOUT_ALIGNS = Object.freeze([
  { value: "start", label: "Start of the layer" },
  { value: "center", label: "Centre of the layer" },
  { value: "end", label: "End of the layer" },
]);
export const LAYOUT_DEFAULTS = Object.freeze({
  kind: "layered", direction: "right", layerGap: 80, nodeGap: 40, route: true, routing: "keep", align: "center", compact: false,
});

// { kind, direction } for an algorithm value, or null.
export function algorithmOptions(value) {
  const hit = LAYOUT_ALGORITHMS.find((a) => a.value === value);
  return hit ? { kind: hit.kind, direction: hit.direction } : null;
}

// The algorithm value that matches a kind and direction (the closest one when there is no exact match).
export function algorithmOf(kind, direction) {
  return LAYOUT_ALGORITHMS.find((a) => a.kind === kind && a.direction === direction)?.value
    ?? LAYOUT_ALGORITHMS.find((a) => a.kind === kind)?.value ?? "layered-right";
}
export const GAP_MAX = 2000;
export const FRAME_PAD = 24;

const DIR_VEC = { right: [1, 0], down: [0, 1], left: [-1, 0], up: [0, -1] };
const DUMMY_CAP = 20000;
const SWEEP_BUDGET = 120000;
const SWEEP_MAX = 8;
const EPS = 1e-9;

const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
const num = (v) => (Number.isFinite(v) ? v : 0);

// A gap typed into the form: a finite number from 0 to GAP_MAX, otherwise null.
export function parseGap(value) {
  const n = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isFinite(n) ? Math.min(GAP_MAX, Math.max(0, n)) : null;
}

export function layoutOptions(raw = {}) {
  const gap = (v, d) => parseGap(v) ?? d;
  return {
    kind: LAYOUT_KINDS.some((k) => k.value === raw?.kind) ? raw.kind : LAYOUT_DEFAULTS.kind,
    direction: LAYOUT_DIRECTIONS.includes(raw?.direction) ? raw.direction : LAYOUT_DEFAULTS.direction,
    layerGap: gap(raw?.layerGap, LAYOUT_DEFAULTS.layerGap),
    nodeGap: gap(raw?.nodeGap, LAYOUT_DEFAULTS.nodeGap),
    ...routingOf(raw),
    align: LAYOUT_ALIGNS.some((a) => a.value === raw?.align) ? raw.align : LAYOUT_DEFAULTS.align,
    compact: raw?.compact === true,
  };
}

// routing wins over the older route switch: route false means "none".
function routingOf(raw) {
  const routing = LAYOUT_ROUTINGS.some((r) => r.value === raw?.routing) ? raw.routing : raw?.route === false ? "none" : "keep";
  return { routing, route: routing !== "none" };
}

// Offset of a node of size `size` inside a slot of size `slot` for an alignment.
const alignIn = (slot, size, align) => (align === "start" ? 0 : align === "end" ? slot - size : (slot - size) / 2);

// ---- graph from the selection ----

const LINEAR = new Set(["arrow", "line", "freedraw"]);
const FRAMES = new Set(["frame", "magicframe"]);

// { nodes, edges, arrows, owner }. nodes: { index, unit, x, y, w, h, fixed, frameId }; edges: unique [a, b] pairs;
// arrows: every connecting arrow { el, a, b }; owner: Map(element id -> node index).
export function buildGraph(elements, ids) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const nodes = [];
  const owner = new Map();
  for (const unit of selectionUnits(live, ids)) {
    const els = unit.elements;
    if (els.every((el) => LINEAR.has(el.type) || (el.type === "text" && el.containerId && LINEAR.has(byId.get(el.containerId)?.type)))) continue;
    if (els.length === 1 && (els[0].type === "text" || FRAMES.has(els[0].type))) continue;
    const [x1, y1, x2, y2] = unit.bounds ? [unit.bounds.minX, unit.bounds.minY, unit.bounds.maxX, unit.bounds.maxY] : [0, 0, 0, 0];
    const root = els.find((el) => el.type !== "text") ?? els[0];
    const node = { index: nodes.length, unit, x: x1, y: y1, w: x2 - x1, h: y2 - y1, fixed: els.some((el) => el.locked), frameId: root.frameId ?? null };
    nodes.push(node);
    for (const el of els) owner.set(el.id, node.index);
  }
  const edges = [];
  const arrows = [];
  const seen = new Set();
  for (const el of live) {
    if (el.type !== "arrow" || owner.has(el.id)) continue;
    const a = owner.get(el.startBinding?.elementId);
    const b = owner.get(el.endBinding?.elementId);
    if (a === undefined || b === undefined || a === b) continue;
    arrows.push({ el, a, b });
    const key = `${a}:${b}`;
    if (!seen.has(key)) { seen.add(key); edges.push([a, b]); }
  }
  return { nodes, edges, arrows, owner };
}

// ---- small numeric helpers ----

// Least-squares non-decreasing fit (pool adjacent violators).
function isotonic(values) {
  const sums = [];
  const counts = [];
  for (const v of values) {
    sums.push(v);
    counts.push(1);
    while (sums.length > 1) {
      const t = sums.length - 1;
      if (sums[t - 1] / counts[t - 1] <= sums[t] / counts[t]) break;
      sums[t - 1] += sums[t];
      counts[t - 1] += counts[t];
      sums.pop();
      counts.pop();
    }
  }
  const out = new Array(values.length);
  let k = 0;
  for (let b = 0; b < sums.length; b += 1) {
    const mean = sums[b] / counts[b];
    for (let i = 0; i < counts[b]; i += 1) out[k++] = mean;
  }
  return out;
}

// Number of edge crossings between consecutive layers (inversions counted with a Fenwick tree).
function countCrossings(layers, down, posIn) {
  let total = 0;
  for (let r = 0; r + 1 < layers.length; r += 1) {
    const width = layers[r + 1].length + 1;
    const keys = [];
    for (const item of layers[r]) for (const t of down[item]) keys.push(posIn[item] * width + posIn[t]);
    if (keys.length < 2) continue;
    const sorted = Float64Array.from(keys).sort();
    const tree = new Int32Array(width + 1);
    let seen = 0;
    for (const key of sorted) {
      const pv = key - Math.floor(key / width) * width;
      let le = 0;
      for (let i = pv + 1; i > 0; i -= i & -i) le += tree[i];
      total += seen - le;
      seen += 1;
      for (let i = pv + 1; i <= width; i += i & -i) tree[i] += 1;
    }
  }
  return total;
}

// ---- component layouts, in layer/cross coordinates (L along the direction, C across it); top-left corners ----

function pickRoot(members, ctx) {
  const m = members.length;
  const hint = ctx.rootHint >= 0 && ctx.comp[ctx.rootHint] === ctx.comp[members[0]] ? ctx.lid[ctx.rootHint] : -1;
  const outDeg = (i) => ctx.out[members[i]].length;
  const cands = [];
  for (let i = 0; i < m; i += 1) if (!ctx.inn[members[i]].length) cands.push(i);
  if (cands.length) {
    if (hint >= 0 && cands.includes(hint)) return hint;
    return cands.reduce((best, i) => (outDeg(i) > outDeg(best) ? i : best), cands[0]);
  }
  if (hint >= 0) return hint;
  let best = 0;
  for (let i = 1; i < m; i += 1) if (outDeg(i) > outDeg(best)) best = i;
  return best;
}

// Breadth-first spanning tree: outgoing arrows first, then incoming ones. Children are sorted by position.
function spanningTree(members, ctx) {
  const m = members.length;
  const root = pickRoot(members, ctx);
  const parent = new Int32Array(m).fill(-1);
  const depth = new Int32Array(m);
  const seen = new Uint8Array(m);
  const children = Array.from({ length: m }, () => []);
  const order = [root];
  seen[root] = 1;
  for (let h = 0; h < order.length; h += 1) {
    const u = order[h];
    for (const list of [ctx.out[members[u]], ctx.inn[members[u]]]) {
      for (const g of list) {
        const v = ctx.lid[g];
        if (seen[v]) continue;
        seen[v] = 1;
        parent[v] = u;
        depth[v] = depth[u] + 1;
        children[u].push(v);
        order.push(v);
      }
    }
  }
  for (const kids of children) kids.sort((a, b) => a - b);
  return { root, parent, depth, children, order };
}

function layeredLocal(members, ctx) {
  const m = members.length;
  const { o } = ctx;
  const ls = members.map((g) => ctx.ls[g]);
  const cs = members.map((g) => ctx.cs[g]);
  const out = members.map((g) => ctx.out[g].map((h) => ctx.lid[h]));
  const indeg0 = members.map((g) => ctx.inn[g].length === 0);

  // Break cycles: edges that close a depth-first cycle are reversed for ranking only.
  const dag = [];
  const dagSeen = new Set();
  const addDag = (u, v) => {
    const k = u * m + v;
    if (!dagSeen.has(k)) { dagSeen.add(k); dag.push([u, v]); }
  };
  const state = new Uint8Array(m);
  const starts = [];
  for (let i = 0; i < m; i += 1) if (indeg0[i]) starts.push(i);
  for (let i = 0; i < m; i += 1) if (!indeg0[i]) starts.push(i);
  for (const s of starts) {
    if (state[s]) continue;
    state[s] = 1;
    const stack = [s];
    const iter = [0];
    while (stack.length) {
      const u = stack[stack.length - 1];
      const i = iter[iter.length - 1];
      if (i < out[u].length) {
        iter[iter.length - 1] += 1;
        const v = out[u][i];
        if (state[v] === 1) addDag(v, u);
        else {
          addDag(u, v);
          if (state[v] === 0) { state[v] = 1; stack.push(v); iter.push(0); }
        }
      } else { state[u] = 2; stack.pop(); iter.pop(); }
    }
  }

  // Longest-path ranks; a source with arrows is pulled down next to its nearest child.
  const dout = Array.from({ length: m }, () => []);
  const deg = new Int32Array(m);
  for (const [u, v] of dag) { dout[u].push(v); deg[v] += 1; }
  const source = Array.from(deg, (d) => d === 0);
  const rank = new Int32Array(m);
  const queue = [];
  for (let i = 0; i < m; i += 1) if (deg[i] === 0) queue.push(i);
  for (let h = 0; h < queue.length; h += 1) {
    const u = queue[h];
    for (const v of dout[u]) {
      if (rank[v] < rank[u] + 1) rank[v] = rank[u] + 1;
      deg[v] -= 1;
      if (deg[v] === 0) queue.push(v);
    }
  }
  for (let i = 0; i < m; i += 1) {
    if (!source[i] || !dout[i].length) continue;
    let low = Infinity;
    for (const v of dout[i]) low = Math.min(low, rank[v]);
    rank[i] = Math.max(0, low - 1);
  }
  let R = 1;
  for (let i = 0; i < m; i += 1) R = Math.max(R, rank[i] + 1);

  // Layers, with a dummy item on every rank a long arrow passes through.
  const layers = Array.from({ length: R }, () => []);
  const itemRank = [];
  const itemKey = [];
  const up = [];
  const down = [];
  for (let i = 0; i < m; i += 1) { layers[rank[i]].push(i); itemRank.push(rank[i]); itemKey.push(i); up.push([]); down.push([]); }
  let total = m;
  let dummies = 0;
  const link = (a, b) => { down[a].push(b); up[b].push(a); };
  for (const [u, v] of dag) {
    const span = rank[v] - rank[u];
    if (span === 1) link(u, v);
    else if (span > 1 && dummies + span - 1 <= DUMMY_CAP) {
      let prev = u;
      for (let r = rank[u] + 1; r < rank[v]; r += 1) {
        const id = total++;
        dummies += 1;
        itemRank.push(r);
        itemKey.push((u + v) / 2);
        up.push([]);
        down.push([]);
        layers[r].push(id);
        link(prev, id);
        prev = id;
      }
      link(prev, v);
    }
  }
  for (const layer of layers) layer.sort((a, b) => itemKey[a] - itemKey[b] || a - b);
  const posIn = new Int32Array(total);
  const reindex = (layer) => { for (let i = 0; i < layer.length; i += 1) posIn[layer[i]] = i; };
  layers.forEach(reindex);

  // Crossing reduction: barycentre sweeps, keeping the best order seen. The sweep count depends on size only.
  let edgeTotal = 0;
  for (let i = 0; i < total; i += 1) edgeTotal += down[i].length;
  const sweeps = Math.min(SWEEP_MAX, Math.floor(SWEEP_BUDGET / (total + edgeTotal + 1)));
  let best = layers.map((l) => l.slice());
  let bestCross = sweeps > 0 ? countCrossings(layers, down, posIn) : 0;
  const bary = new Float64Array(total);
  const reorder = (layer, nbr) => {
    let sorted = true;
    for (let i = 0; i < layer.length; i += 1) {
      const item = layer[i];
      const list = nbr[item];
      if (!list.length) bary[item] = posIn[item];
      else {
        let sum = 0;
        for (let k = 0; k < list.length; k += 1) sum += posIn[list[k]];
        bary[item] = sum / list.length;
      }
      if (i && bary[item] < bary[layer[i - 1]]) sorted = false;
    }
    if (sorted) return;
    layer.sort((a, b) => bary[a] - bary[b] || posIn[a] - posIn[b]);
    reindex(layer);
  };
  let stalled = 0;
  for (let it = 0; it < sweeps && bestCross > 0 && stalled < 2; it += 1) {
    for (let r = 1; r < R; r += 1) reorder(layers[r], up);
    for (let r = R - 2; r >= 0; r -= 1) reorder(layers[r], down);
    const c = countCrossings(layers, down, posIn);
    if (c < bestCross) { bestCross = c; best = layers.map((l) => l.slice()); stalled = 0; } else stalled += 1;
  }
  for (let r = 0; r < R; r += 1) { layers[r] = best[r]; reindex(layers[r]); }

  // Cross coordinates: pack each layer, then alternate pulling items towards their parents and children while
  // keeping the minimum separation (an isotonic fit per layer). The last pass runs upward so parents sit over children.
  const csOf = (it) => (it < m ? cs[it] : 0);
  const sep = (a, b) => (csOf(a) + csOf(b)) / 2 + (a >= m || b >= m ? o.nodeGap * 0.4 : o.nodeGap);
  const cpos = new Float64Array(total);
  for (const layer of layers) {
    for (let i = 0; i < layer.length; i += 1) cpos[layer[i]] = i === 0 ? csOf(layer[0]) / 2 : cpos[layer[i - 1]] + sep(layer[i - 1], layer[i]);
  }
  const pass = (r, nbr) => {
    const layer = layers[r];
    const off = new Array(layer.length);
    const want = new Array(layer.length);
    for (let i = 0; i < layer.length; i += 1) {
      off[i] = i === 0 ? 0 : off[i - 1] + sep(layer[i - 1], layer[i]);
      const list = nbr[layer[i]];
      let d = cpos[layer[i]];
      if (list.length) { d = 0; for (const t of list) d += cpos[t]; d /= list.length; }
      want[i] = d - off[i];
    }
    const fit = isotonic(want);
    for (let i = 0; i < layer.length; i += 1) cpos[layer[i]] = fit[i] + off[i];
  };
  if (R > 1) {
    for (let p = 0; p < 4; p += 1) {
      for (let r = 1; r < R; r += 1) pass(r, up);
      for (let r = R - 2; r >= 0; r -= 1) pass(r, down);
    }
  }

  const thick = new Float64Array(R);
  for (let i = 0; i < m; i += 1) thick[rank[i]] = Math.max(thick[rank[i]], ls[i]);
  const start = new Float64Array(R);
  for (let r = 1; r < R; r += 1) start[r] = start[r - 1] + thick[r - 1] + o.layerGap;
  return members.map((_, i) => ({ L: start[rank[i]] + alignIn(thick[rank[i]], ls[i], o.align), C: cpos[i] - cs[i] / 2 }));
}

function treeLocal(members, ctx) {
  const m = members.length;
  const { o } = ctx;
  const ls = members.map((g) => ctx.ls[g]);
  const cs = members.map((g) => ctx.cs[g]);
  const { depth, children, order } = spanningTree(members, ctx);
  const width = new Float64Array(m);
  for (let h = order.length - 1; h >= 0; h -= 1) {
    const v = order[h];
    const kids = children[v];
    if (!kids.length) { width[v] = cs[v]; continue; }
    let sum = o.nodeGap * (kids.length - 1);
    for (const k of kids) sum += width[k];
    width[v] = Math.max(cs[v], sum);
  }
  const begin = new Float64Array(m);
  for (const v of order) {
    const kids = children[v];
    if (!kids.length) continue;
    let sum = o.nodeGap * (kids.length - 1);
    for (const k of kids) sum += width[k];
    let s = begin[v] + (width[v] - sum) / 2;
    for (const k of kids) { begin[k] = s; s += width[k] + o.nodeGap; }
  }
  let levels = 1;
  for (let i = 0; i < m; i += 1) levels = Math.max(levels, depth[i] + 1);
  const thick = new Float64Array(levels);
  for (let i = 0; i < m; i += 1) thick[depth[i]] = Math.max(thick[depth[i]], ls[i]);
  const start = new Float64Array(levels);
  for (let d = 1; d < levels; d += 1) start[d] = start[d - 1] + thick[d - 1] + o.layerGap;
  return members.map((_, i) => ({ L: start[depth[i]] + alignIn(thick[depth[i]], ls[i], o.align), C: begin[i] + width[i] / 2 - cs[i] / 2 }));
}

function radialLocal(members, ctx) {
  const m = members.length;
  const { o } = ctx;
  const ls = members.map((g) => ctx.ls[g]);
  const cs = members.map((g) => ctx.cs[g]);
  const { depth, children, order } = spanningTree(members, ctx);
  const leaves = new Float64Array(m);
  for (let h = order.length - 1; h >= 0; h -= 1) {
    const v = order[h];
    if (!children[v].length) leaves[v] = 1;
    else for (const k of children[v]) leaves[v] += leaves[k];
  }
  const lo = new Float64Array(m);
  const span = new Float64Array(m);
  const root = order[0];
  lo[root] = -Math.PI / 2;
  span[root] = 2 * Math.PI;
  for (const v of order) {
    let a = lo[v];
    for (const k of children[v]) {
      span[k] = span[v] * (leaves[k] / leaves[v]);
      lo[k] = a;
      a += span[k];
    }
  }
  let levels = 1;
  for (let i = 0; i < m; i += 1) levels = Math.max(levels, depth[i] + 1);
  const half = new Float64Array(levels);
  const need = new Float64Array(levels);
  for (let i = 0; i < m; i += 1) {
    const d = depth[i];
    const diag = Math.hypot(ls[i], cs[i]);
    half[d] = Math.max(half[d], diag / 2);
    if (d > 0 && span[i] < Math.PI) need[d] = Math.max(need[d], (diag + o.nodeGap) / (2 * Math.sin(span[i] / 2)));
  }
  const radius = new Float64Array(levels);
  for (let d = 1; d < levels; d += 1) radius[d] = Math.max(radius[d - 1] + o.layerGap + half[d - 1] + half[d], need[d]);
  return members.map((_, i) => {
    const angle = lo[i] + span[i] / 2;
    const r = depth[i] === 0 ? 0 : radius[depth[i]];
    return { L: r * Math.cos(angle) - ls[i] / 2, C: r * Math.sin(angle) - cs[i] / 2 };
  });
}

// Row-major cells filled along L, wrapped along C. `items` are global node indices in reading order.
function gridPlace(items, ctx) {
  const k = items.length;
  const cols = Math.max(1, Math.ceil(Math.sqrt(k)));
  const rows = Math.ceil(k / cols);
  const colW = new Float64Array(cols);
  const rowH = new Float64Array(rows);
  items.forEach((g, j) => {
    colW[j % cols] = Math.max(colW[j % cols], ctx.ls[g]);
    rowH[Math.floor(j / cols)] = Math.max(rowH[Math.floor(j / cols)], ctx.cs[g]);
  });
  const lStart = new Float64Array(cols);
  for (let c = 1; c < cols; c += 1) lStart[c] = lStart[c - 1] + colW[c - 1] + ctx.o.layerGap;
  const cStart = new Float64Array(rows);
  for (let r = 1; r < rows; r += 1) cStart[r] = cStart[r - 1] + rowH[r - 1] + ctx.o.nodeGap;
  return items.map((g, j) => {
    const c = j % cols;
    const r = Math.floor(j / cols);
    return { L: lStart[c] + alignIn(colW[c], ctx.ls[g], ctx.o.align), C: cStart[r] + alignIn(rowH[r], ctx.cs[g], ctx.o.align) };
  });
}

// ---- compact packing ----

// Shelf-packs separate parts of a layout (in place, on LC) so the whole is about as wide as it is tall instead of one long
// strip: parts go along L and wrap to a new shelf across C once the shelf passes the target width.
function packGroups(groups, LC, ls, cs, gap) {
  const boxes = groups.map((members) => {
    let l1 = Infinity;
    let c1 = Infinity;
    let l2 = -Infinity;
    let c2 = -Infinity;
    for (const g of members) {
      l1 = Math.min(l1, LC[g].L);
      c1 = Math.min(c1, LC[g].C);
      l2 = Math.max(l2, LC[g].L + ls[g]);
      c2 = Math.max(c2, LC[g].C + cs[g]);
    }
    return { members, l1, c1, w: l2 - l1, h: c2 - c1 };
  });
  const area = boxes.reduce((sum, b) => sum + (b.w + gap) * (b.h + gap), 0);
  const target = Math.max(Math.sqrt(area) * 1.15, ...boxes.map((b) => b.w));
  let atL = 0;
  let atC = 0;
  let shelf = 0;
  for (const b of boxes) {
    if (atL > 0 && atL + b.w > target) { atL = 0; atC += shelf + gap; shelf = 0; }
    const dl = atL - b.l1;
    const dc = atC - b.c1;
    for (const g of b.members) LC[g] = { L: LC[g].L + dl, C: LC[g].C + dc };
    atL += b.w + gap;
    shelf = Math.max(shelf, b.h);
  }
}

// ---- overlap clean-up ----

// Pushes boxes apart (in place) until none overlap by more than `margin`. Fixed boxes never move.
export function resolveOverlaps(boxes, fixed = [], margin = 0, maxIter = 16) {
  const n = boxes.length;
  for (let it = 0; it < maxIter; it += 1) {
    const idx = [...Array(n).keys()].sort((a, b) => boxes[a].x - boxes[b].x || a - b);
    let moved = false;
    for (let p = 0; p < n; p += 1) {
      const a = idx[p];
      for (let q = p + 1; q < n; q += 1) {
        const b = idx[q];
        const A = boxes[a];
        const B = boxes[b];
        if (B.x >= A.x + A.w + margin) break;
        if (fixed[a] && fixed[b]) continue;
        const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x) + margin;
        const oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y) + margin;
        if (!(ox > EPS) || !(oy > EPS)) continue;
        const horizontal = ox <= oy;
        const sign = horizontal ? (A.x + A.w / 2 <= B.x + B.w / 2 ? 1 : -1) : (A.y + A.h / 2 <= B.y + B.h / 2 ? 1 : -1);
        const amount = (horizontal ? ox : oy) + 1e-6;
        const shareA = fixed[a] ? 0 : fixed[b] ? 1 : 0.5;
        const key = horizontal ? "x" : "y";
        A[key] -= sign * amount * shareA;
        B[key] += sign * amount * (1 - shareA);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return boxes;
}

// ---- the layout of a set of nodes ----

// nodes: [{ x, y, w, h }] (current top-left and size), edges: [[a, b]] indexes. Returns the new top-left of every node
// ({ x, y }), laid out on its own (not yet centred on anything). rootHint is a node index or -1.
export function layoutNodes(nodes, edges = [], raw = {}, rootHint = -1) {
  const o = layoutOptions(raw);
  const n = nodes.length;
  if (!n) return [];
  const horizontal = o.direction === "right" || o.direction === "left";
  const ls = nodes.map((nd) => Math.max(1, Math.abs(finite(horizontal ? nd.w : nd.h))));
  const cs = nodes.map((nd) => Math.max(1, Math.abs(finite(horizontal ? nd.h : nd.w))));
  const px = nodes.map((nd) => finite(nd.x));
  const py = nodes.map((nd) => finite(nd.y));
  const order = [...Array(n).keys()].sort((a, b) => (horizontal ? py[a] - py[b] || px[a] - px[b] : px[a] - px[b] || py[a] - py[b]) || a - b);
  const pos0 = new Int32Array(n);
  order.forEach((i, r) => { pos0[i] = r; });

  const out = Array.from({ length: n }, () => []);
  const inn = Array.from({ length: n }, () => []);
  const seen = new Set();
  for (const e of edges) {
    const a = e?.[0];
    const b = e?.[1];
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a >= n || b >= n || a === b) continue;
    const key = a * n + b;
    if (seen.has(key)) continue;
    seen.add(key);
    out[a].push(b);
    inn[b].push(a);
  }
  for (const list of [...out, ...inn]) list.sort((a, b) => pos0[a] - pos0[b]);

  // Connected parts (undirected), each with its members in position order.
  const comp = new Int32Array(n).fill(-1);
  const comps = [];
  for (const s of order) {
    if (comp[s] >= 0) continue;
    const id = comps.length;
    const list = [s];
    comp[s] = id;
    for (let h = 0; h < list.length; h += 1) {
      for (const nb of [out[list[h]], inn[list[h]]]) for (const v of nb) if (comp[v] < 0) { comp[v] = id; list.push(v); }
    }
    list.sort((a, b) => pos0[a] - pos0[b]);
    comps.push(list);
  }
  const lid = new Int32Array(n);
  for (const list of comps) list.forEach((g, i) => { lid[g] = i; });
  const ctx = { o, ls, cs, out, inn, comp, lid, rootHint };

  const LC = new Array(n);
  const place = (members, local, atC) => {
    let minL = Infinity;
    let minC = Infinity;
    let maxC = -Infinity;
    local.forEach((p) => { minL = Math.min(minL, p.L); minC = Math.min(minC, p.C); });
    members.forEach((g, i) => { maxC = Math.max(maxC, local[i].C + cs[g]); });
    members.forEach((g, i) => { LC[g] = { L: local[i].L - minL, C: local[i].C - minC + atC }; });
    return maxC - minC;
  };
  if (o.kind === "grid") {
    const items = [];
    for (const members of comps) {
      const tree = spanningTree(members, ctx);
      for (const v of tree.order) items.push(members[v]);
    }
    place(items, gridPlace(items, ctx), 0);
  } else {
    const local = { layered: layeredLocal, tree: treeLocal, radial: radialLocal }[o.kind];
    const singles = comps.filter((c) => c.length === 1);
    const block = singles.length >= 4;
    const gap = o.nodeGap + 24;
    let cursor = 0;
    const groups = [];
    for (const members of comps) {
      if (block && members.length === 1) continue;
      cursor += place(members, local(members, ctx), cursor) + gap;
      groups.push(members);
    }
    if (block) {
      const items = singles.map((c) => c[0]);
      place(items, gridPlace(items, ctx), cursor);
      groups.push(items);
    }
    if (o.compact && groups.length > 1) packGroups(groups, LC, ls, cs, gap);
  }

  const result = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const { L, C } = LC[i];
    if (o.direction === "right") result[i] = { x: L, y: C };
    else if (o.direction === "left") result[i] = { x: -(L + ls[i]), y: C };
    else if (o.direction === "down") result[i] = { x: C, y: L };
    else result[i] = { x: C, y: -(L + ls[i]) };
  }
  if (o.kind === "radial") {
    const boxes = result.map((p, i) => ({ x: p.x, y: p.y, w: finite(nodes[i].w), h: finite(nodes[i].h) }));
    resolveOverlaps(boxes, [], Math.min(o.nodeGap, 16));
    boxes.forEach((b, i) => { result[i] = { x: b.x, y: b.y }; });
  }
  return result;
}

// ---- arrows ----

const elbowFlags = { elbowed: true, roundness: null, fixedSegments: null, startIsSpecial: null, endIsSpecial: null };
const stripFixed = (b) => {
  if (!b) return b ?? null;
  const { fixedPoint: _f, ...rest } = b;
  return { ...rest, focus: 0 };
};
const axisOf = (v) => (Math.abs(v[0]) >= Math.abs(v[1]) ? "h" : "v");
const allFinite = (pts) => pts.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));

// Patch for a connecting arrow between its (already moved) shapes: two points for a straight arrow, an orthogonal
// path for an elbow arrow that leaves along the layout direction. Curved arrows are left to the bound-arrow follow.
export function routeConnection(arrow, s, e, direction = "right") {
  if (!arrow || !s || !e || arrow.type !== "arrow" || !arrow.startBinding || !arrow.endBinding) return null;
  if (arrow.roundness != null && !arrow.elbowed) return null;
  const cS = centerOf(s);
  const cE = centerOf(e);
  const delta = [cE[0] - cS[0], cE[1] - cS[1]];
  const length = Math.hypot(delta[0], delta[1]);
  if (!(length > 1e-6)) return null;
  const gS = Math.max(0, Number.isFinite(arrow.startBinding.gap) ? arrow.startBinding.gap : BINDING_GAP);
  const gE = Math.max(0, Number.isFinite(arrow.endBinding.gap) ? arrow.endBinding.gap : BINDING_GAP);
  let pts;
  let startBinding;
  let endBinding;
  let flags = { elbowed: false };
  if (arrow.elbowed) {
    const vec = DIR_VEC[direction] ?? DIR_VEC.right;
    const forward = delta[0] * vec[0] + delta[1] * vec[1] > 0;
    const dir = forward ? vec : [delta[0] / length, delta[1] / length];
    const a = sidePoint(s, dir, gS);
    const b = sidePoint(e, [-dir[0], -dir[1]], gE);
    pts = orthogonalRoute(a.point, axisOf(a.normal), b.point, axisOf(b.normal));
    startBinding = { ...arrow.startBinding, focus: 0, fixedPoint: a.fixedPoint };
    endBinding = { ...arrow.endBinding, focus: 0, fixedPoint: b.fixedPoint };
    flags = elbowFlags;
  } else {
    const p0 = outlinePoint(s, cE, gS);
    const p1 = outlinePoint(e, cS, gE);
    if (!p0 || !p1 || Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1) return null;
    pts = [p0, p1];
    startBinding = stripFixed(arrow.startBinding);
    endBinding = stripFixed(arrow.endBinding);
  }
  if (!allFinite(pts)) return null;
  return { ...withAbsPoints(arrow, pts), angle: 0, ...flags, startBinding, endBinding };
}

// Patch for a connecting arrow redrawn in one style ("straight", "elbow" or "curved") between its shapes. Bindings keep
// their own gap. null when the shapes overlap or touch.
export function styledConnection(arrow, s, e, style = "straight") {
  if (!arrow || !s || !e || arrow.type !== "arrow" || !arrow.startBinding || !arrow.endBinding) return null;
  const gap = Number.isFinite(arrow.startBinding.gap) ? Math.max(0, arrow.startBinding.gap) : BINDING_GAP;
  const geo = connectionGeometry(s, e, { kind: style === "elbow" ? "elbow" : style === "curved" ? "curved" : "straight", gap });
  if (!geo || !allFinite(geo.points)) return null;
  const keep = (b, g) => ({ ...stripFixed(b), ...g, elementId: b.elementId, ...(g.fixedPoint ? { fixedPoint: g.fixedPoint } : {}) });
  return {
    ...withAbsPoints(arrow, geo.points), angle: 0,
    ...(geo.elbowed ? elbowFlags : { elbowed: false, roundness: geo.roundness ?? null }),
    startBinding: keep(arrow.startBinding, geo.startBinding), endBinding: keep(arrow.endBinding, geo.endBinding),
  };
}

const samePoints = (arrow, patch) => {
  const abs = (arrow.points ?? []).map(([px, py]) => [num(arrow.x) + px, num(arrow.y) + py]);
  const next = (patch.points ?? []).map(([px, py]) => [patch.x + px, patch.y + py]);
  return abs.length === next.length && abs.every((p, i) => Math.abs(p[0] - next[i][0]) < 0.01 && Math.abs(p[1] - next[i][1]) < 0.01);
};

// ---- the whole command ----

// Lays out the selected nodes. Returns { ok: false, reason } ("empty", "one", "locked") or
// { ok: true, changes: Map(id -> bumped element), nodes, edges, moved, rerouted }.
export function planLayout(elements, ids, raw = {}, { rootId = null } = {}) {
  const o = layoutOptions(raw);
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const graph = buildGraph(live, ids);
  const { nodes } = graph;
  if (!nodes.length) return { ok: false, reason: "empty" };
  if (nodes.length < 2) return { ok: false, reason: "one" };
  if (nodes.every((nd) => nd.fixed)) return { ok: false, reason: "locked" };

  const partitions = new Map();
  for (const nd of nodes) {
    const frame = nd.frameId ? byId.get(nd.frameId) : null;
    const framed = frame && FRAMES.has(frame.type);
    if (framed && frame.locked) continue;
    const key = framed ? frame.id : "";
    if (!partitions.has(key)) partitions.set(key, []);
    partitions.get(key).push(nd.index);
  }
  const rootNode = rootId ? graph.owner.get(rootId) : undefined;

  const final = new Map();
  const changes = new Map();
  for (const [key, members] of partitions) {
    if (members.length < 2) continue;
    const local = new Map(members.map((g, i) => [g, i]));
    const edges = [];
    for (const [a, b] of graph.edges) if (local.has(a) && local.has(b)) edges.push([local.get(a), local.get(b)]);
    const part = members.map((g) => nodes[g]);
    const fresh = layoutNodes(part, edges, o, rootNode !== undefined && local.has(rootNode) ? local.get(rootNode) : -1);
    const fixedFlags = part.map((nd) => nd.fixed);
    const oldC = part.map((nd) => [nd.x + nd.w / 2, nd.y + nd.h / 2]);
    const newC = fresh.map((p, i) => [p.x + part[i].w / 2, p.y + part[i].h / 2]);
    let tx;
    let ty;
    if (fixedFlags.some(Boolean)) {
      const f = fixedFlags.flatMap((on, i) => (on ? [i] : []));
      tx = f.reduce((s, i) => s + oldC[i][0] - newC[i][0], 0) / f.length;
      ty = f.reduce((s, i) => s + oldC[i][1] - newC[i][1], 0) / f.length;
    } else {
      const span = (cs, k) => [Math.min(...cs.map((c, i) => c[k] - part[i][k === 0 ? "w" : "h"] / 2)), Math.max(...cs.map((c, i) => c[k] + part[i][k === 0 ? "w" : "h"] / 2))];
      const [ox1, ox2] = span(oldC, 0);
      const [oy1, oy2] = span(oldC, 1);
      const [nx1, nx2] = span(newC, 0);
      const [ny1, ny2] = span(newC, 1);
      tx = (ox1 + ox2) / 2 - (nx1 + nx2) / 2;
      ty = (oy1 + oy2) / 2 - (ny1 + ny2) / 2;
    }
    const boxes = fresh.map((p, i) => ({ x: p.x + tx, y: p.y + ty, w: part[i].w, h: part[i].h }));
    if (fixedFlags.some(Boolean)) {
      boxes.forEach((b, i) => { if (fixedFlags[i]) { b.x = part[i].x; b.y = part[i].y; } });
      resolveOverlaps(boxes, fixedFlags, Math.min(o.nodeGap, 16));
    }
    members.forEach((g, i) => final.set(g, boxes[i]));

    if (key) {
      const frame = byId.get(key);
      const pad = FRAME_PAD;
      const x1 = Math.min(frame.x, ...boxes.map((b) => b.x - pad));
      const y1 = Math.min(frame.y, ...boxes.map((b) => b.y - pad));
      const x2 = Math.max(frame.x + frame.width, ...boxes.map((b) => b.x + b.w + pad));
      const y2 = Math.max(frame.y + frame.height, ...boxes.map((b) => b.y + b.h + pad));
      if (Math.abs(x1 - frame.x) > 0.01 || Math.abs(y1 - frame.y) > 0.01 || Math.abs(x2 - frame.x - frame.width) > 0.01 || Math.abs(y2 - frame.y - frame.height) > 0.01) {
        changes.set(frame.id, bump(frame, { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }));
      }
    }
  }

  let moved = 0;
  for (const [g, box] of final) {
    const nd = nodes[g];
    const dx = box.x - nd.x;
    const dy = box.y - nd.y;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) continue;
    moved += 1;
    for (const el of nd.unit.elements) changes.set(el.id, translate(el, dx, dy));
  }

  let rerouted = 0;
  if (o.route && (moved || o.routing !== "keep")) {
    const labels = new Map();
    for (const el of live) if (el.type === "text" && el.containerId && !labels.has(el.containerId)) labels.set(el.containerId, el);
    const now = (id) => changes.get(id) ?? byId.get(id);
    for (const { el } of graph.arrows) {
      if (el.locked) continue;
      const s = now(el.startBinding.elementId);
      const e = now(el.endBinding.elementId);
      const patch = o.routing === "keep" ? routeConnection(el, s, e, o.direction) : styledConnection(el, s, e, o.routing);
      if (!patch || samePoints(el, patch)) continue;
      const next = bump(el, patch);
      changes.set(el.id, next);
      rerouted += 1;
      const label = labels.get(el.id);
      const at = label ? arrowLabelPosition(next, label) : null;
      if (at) changes.set(label.id, bump(label, at));
    }
  }
  return { ok: true, changes, nodes: nodes.length, edges: graph.edges.length, moved, rerouted };
}
