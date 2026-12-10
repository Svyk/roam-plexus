// Mind-map editing helpers: fold levels, the zoom cycle, node colours and borders, box and group, tree stubs. Pure.
import { bump, edgeId, labelId, mmOf, nodeId, patchMarker, textId } from "./mmsync.js";

// ---- fold levels (SCR-34) ----

/**
 * Open-state changes that fold a whole map to `level` (1 = the root and its children show). Level 0 opens everything.
 * Every node with children at that depth or deeper is closed, so a fold covers the whole subtree. Only nodes that
 * change are listed.
 */
export function foldChanges(tree, level) {
  const out = [];
  if (!tree) return out;
  const lvl = Number.isInteger(level) && level > 0 ? level : 0;
  const stack = [{ node: tree, depth: 0 }];
  while (stack.length) {
    const { node, depth } = stack.pop();
    if (node.children.length) {
      const wantOpen = lvl === 0 ? true : depth < lvl;
      if ((node.open !== false) !== wantOpen) out.push({ uid: node.uid, open: wantOpen });
    }
    for (const c of node.children) stack.push({ node: c, depth: depth + 1 });
  }
  return out;
}

// ---- zoom cycle (SCR-38) ----

/**
 * One press of the zoom key. state: { step, prev } (start with null). The first press remembers the view and fits the
 * map; the second goes to 100% at the selected node; the third goes back to the remembered view.
 * Returns { action: "fit" | "node" | "restore", view?, state }.
 */
export function zoomCycleNext(state, view) {
  const step = state && Number.isInteger(state.step) ? state.step : 0;
  if (step === 0) return { action: "fit", state: { step: 1, prev: view } };
  if (step === 1) return { action: "node", state: { step: 2, prev: state.prev ?? view } };
  return { action: "restore", view: state.prev ?? view, state: { step: 0, prev: null } };
}

/** App state that shows `rect` at 100% in the middle of a `width` x `height` viewport. */
export function nodeView(rect, width, height) {
  return {
    zoom: 1,
    scrollX: width / 2 - (rect.x + rect.width / 2),
    scrollY: height / 2 - (rect.y + rect.height / 2),
  };
}

// ---- text colour and border (SCR-23) ----

export const BORDERS = Object.freeze({
  default: Object.freeze({ strokeWidth: 2, strokeColor: "#1e1e1e" }),
  none: Object.freeze({ strokeColor: "transparent" }),
  thin: Object.freeze({ strokeWidth: 1, strokeColor: "#1e1e1e" }),
  thick: Object.freeze({ strokeWidth: 4, strokeColor: "#1e1e1e" }),
});

const HEX = /^#[0-9a-f]{6}$/i;

/** Uids of a node and every descendant, drawn or not. */
export function subtreeUids(node) {
  const out = [];
  const stack = node ? [node] : [];
  while (stack.length) {
    const n = stack.pop();
    out.push(n.uid);
    for (const c of n.children) stack.push(c);
  }
  return out;
}

/**
 * New element list with the colour of the text and the border of the listed nodes changed.
 * textColor: "#rrggbb" sets it, "" goes back to the map's own, undefined leaves it. border: a BORDERS key or undefined.
 */
export function applyNodeStyle(elements, root, uids, { textColor, border } = {}) {
  const wantText = textColor === undefined ? undefined : textColor === "" ? "" : HEX.test(textColor) ? textColor.toLowerCase() : undefined;
  const wantBorder = border !== undefined && BORDERS[border] ? border : undefined;
  if (wantText === undefined && wantBorder === undefined) return elements;
  const byNode = new Map(uids.map((u) => [nodeId(root, u), u]));
  const byText = new Map(uids.map((u) => [textId(root, u), u]));
  return elements.map((el) => {
    if (!el || el.isDeleted || typeof el.id !== "string") return el;
    if (byNode.has(el.id)) {
      let next = el;
      if (wantBorder !== undefined) next = bump(next, { ...BORDERS[wantBorder] });
      const mm = {};
      if (wantBorder !== undefined) mm.border = wantBorder === "default" ? undefined : wantBorder;
      if (wantText !== undefined) mm.textColor = wantText === "" ? undefined : wantText;
      return patchMarker(next, mm);
    }
    if (wantText !== undefined && byText.has(el.id)) return bump(el, { strokeColor: wantText === "" ? "#1e1e1e" : wantText });
    return el;
  });
}

// ---- box and unbox (SCR-28) ----

export const isUnboxed = (el) => mmOf(el)?.unboxed === true;

/** Element list with the node drawn as a plain label (`boxed` false) or as a shape again. */
export function setBoxed(elements, root, uid, boxed) {
  const id = nodeId(root, uid);
  return elements.map((el) => {
    if (!el || el.id !== id || el.isDeleted) return el;
    const mm = mmOf(el) || {};
    if (boxed) {
      if (mm.unboxed !== true) return el;
      const patched = bump(el, { backgroundColor: mm.boxFill ?? el.backgroundColor, strokeColor: mm.boxStroke ?? "#1e1e1e" });
      return patchMarker(patched, { unboxed: undefined, boxFill: undefined, boxStroke: undefined });
    }
    if (mm.unboxed === true) return el;
    const patched = bump(el, { backgroundColor: "transparent", strokeColor: "transparent" });
    return patchMarker(patched, { unboxed: true, boxFill: el.backgroundColor, boxStroke: el.strokeColor });
  });
}

// ---- group and ungroup a branch (SCR-28) ----

export const branchGroupId = (root, uid) => `pmm-${root}-${uid}-g`;

/** Ids of the elements that make up a branch: the node, its text and, for each descendant, its box, text, edge and label. */
export function branchMemberIds(root, node) {
  const ids = [nodeId(root, node.uid), textId(root, node.uid)];
  const stack = node.children.map((c) => c);
  while (stack.length) {
    const n = stack.pop();
    ids.push(nodeId(root, n.uid), textId(root, n.uid), edgeId(root, n.uid), labelId(root, n.uid));
    for (const c of n.children) stack.push(c);
  }
  return ids;
}

/** Elements grouped (or, when all of them already are, ungrouped). Returns { elements, grouped, count }. */
export function toggleBranchGroup(elements, root, node) {
  const gid = branchGroupId(root, node.uid);
  const want = new Set(branchMemberIds(root, node));
  const members = elements.filter((el) => el && !el.isDeleted && want.has(el.id));
  if (!members.length) return { elements, grouped: false, count: 0 };
  const all = members.every((el) => Array.isArray(el.groupIds) && el.groupIds.includes(gid));
  const ids = new Set(members.map((el) => el.id));
  // Excalidraw lists groups innermost first: this branch's id goes before the ids of the branches above it.
  const below = new Set();
  const stack = node.children.map((c) => c);
  while (stack.length) {
    const d = stack.pop();
    below.add(branchGroupId(root, d.uid));
    for (const c of d.children) stack.push(c);
  }
  const prefix = `pmm-${root}-`;
  const isAbove = (g) => typeof g === "string" && g !== gid && g.startsWith(prefix) && g.endsWith("-g") && !below.has(g);
  const next = elements.map((el) => {
    if (!ids.has(el.id)) return el;
    const cur = Array.isArray(el.groupIds) ? el.groupIds : [];
    if (all) return bump(el, { groupIds: cur.filter((g) => g !== gid) });
    const at = cur.findIndex(isAbove);
    return bump(el, { groupIds: at < 0 ? [...cur, gid] : [...cur.slice(0, at), gid, ...cur.slice(at)] });
  });
  return { elements: next, grouped: !all, count: members.length };
}

/** The grouped branch a selection stands for: { root, uid } of the branch group most of the selection belongs to. */
export function groupedBranchOf(elements, selectedIds) {
  const picked = new Set(selectedIds || []);
  const tally = new Map();
  for (const el of elements) {
    if (!el || el.isDeleted || !picked.has(el.id)) continue;
    const mm = mmOf(el);
    if (!mm || typeof mm.map !== "string" || typeof mm.uid !== "string") continue;
    const gid = branchGroupId(mm.map, mm.uid);
    if (!Array.isArray(el.groupIds) || !el.groupIds.includes(gid)) continue;
    tally.set(gid, { root: mm.map, uid: mm.uid, n: 0 });
  }
  if (!tally.size) return null;
  for (const el of elements) {
    if (!el || el.isDeleted || !picked.has(el.id) || !Array.isArray(el.groupIds)) continue;
    for (const [gid, t] of tally) if (el.groupIds.includes(gid)) t.n += 1;
  }
  let best = null;
  for (const t of tally.values()) if (!best || t.n > best.n) best = t;
  return { root: best.root, uid: best.uid };
}

// ---- connector stubs for plain shapes (SCR-44) ----

/**
 * Stub lines from a parent shape to the others. shapes: [{ id, x, y, width, height }]. dir: "right" or "down".
 * The parent is the shape that starts first along the growth axis (the larger one when they tie). A child that
 * starts before the parent ends is left out and counted in `skipped`.
 * Returns { parentId, lines: [{ childId, x, y, points }], skipped } or null with fewer than two usable shapes.
 */
export function treeStubs(shapes, dir) {
  const list = (shapes || []).filter((s) => s && [s.x, s.y, s.width, s.height].every(Number.isFinite));
  if (list.length < 2) return null;
  const down = dir === "down";
  const start = (s) => (down ? s.y : s.x);
  const sorted = [...list].sort((a, b) => start(a) - start(b) || b.width * b.height - a.width * a.height);
  const parent = sorted[0];
  const kids = sorted.slice(1);
  const end = down ? parent.y + parent.height : parent.x + parent.width;
  const sx = down ? parent.x + parent.width / 2 : parent.x + parent.width;
  const sy = down ? parent.y + parent.height : parent.y + parent.height / 2;
  const usable = kids.filter((k) => start(k) >= end);
  const skipped = kids.length - usable.length;
  if (!usable.length) return { parentId: parent.id, lines: [], skipped };
  const nearest = Math.min(...usable.map(start));
  const trunk = nearest - end > 16 ? end + (nearest - end) / 2 : end + 12;
  const lines = usable.map((k) => {
    const ex = down ? k.x + k.width / 2 : k.x;
    const ey = down ? k.y : k.y + k.height / 2;
    const pts = down
      ? [[0, 0], [0, trunk - sy], [ex - sx, trunk - sy], [ex - sx, ey - sy]]
      : [[0, 0], [trunk - sx, 0], [trunk - sx, ey - sy], [ex - sx, ey - sy]];
    const points = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
    return { childId: k.id, x: sx, y: sy, points: points.length > 1 ? points : [[0, 0], [ex - sx, ey - sy]] };
  });
  return { parentId: parent.id, lines, skipped };
}
