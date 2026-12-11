// Layer actions for the Layers panel: group, ungroup, delete, order (forward, backward, front, back) and quick move to
// a named layer (a frame, a named group, or the drawing itself). Pure: no DOM, no Roam. The tree is buildTree() of
// layer-tools.js and the nodes are its top-level selected rows. Every change goes through bump(); a result is
// { elements, moved, select } or { error } (moved 0 means nothing to do).
import { bump } from "./elements.js";
import { buildTree, planMove, planStep } from "./layer-tools.js";
import { liveElements } from "./scene.js";

const none = (elements) => ({ elements, moved: 0, select: [] });
const fail = (error) => ({ error });
const frameOf = (el) => el.frameId ?? null;

const frameIdOfNode = (node) => {
  for (let p = node; p; p = p.parent) if (p.kind === "frame") return p.el.id;
  return null;
};
const groupAncestors = (node) => {
  const out = [];
  for (let p = node?.parent; p; p = p.parent) if (p.kind === "group") out.push(p);
  return out;
};
const withinNode = (node, ancestor) => {
  for (let p = node; p; p = p.parent) if (p === ancestor) return true;
  return false;
};

// The rows an action applies to: the given nodes minus any whose ancestor is also in the list.
export function topNodes(nodes) {
  const set = new Set(nodes);
  return [...set].filter((n) => { for (let p = n.parent; p; p = p.parent) if (set.has(p)) return false; return true; });
}

const idsOf = (nodes) => [...new Set(nodes.flatMap((n) => n.ids))];
const selectOf = (nodes) => [...new Set(nodes.flatMap((n) => n.selectIds))];

const mapLive = (elements, ids, fn) => {
  const want = new Set(ids);
  const changed = new Map();
  for (const el of liveElements(elements ?? [])) {
    if (!want.has(el.id)) continue;
    const next = fn(el);
    if (next && next !== el) changed.set(el.id, next);
  }
  return changed;
};
const applyMap = (elements, changed) => (changed.size ? elements.map((el) => changed.get(el.id) ?? el) : elements);

// ---------------------------------------------------------------- group and ungroup

// Makes one new group of the rows. They must sit at the same level (same frame, same parent group) and none is a frame.
export function planGroup(elements, nodes, newId) {
  const top = topNodes(nodes);
  if (top.length < 2) return fail("Select two or more layers to group");
  if (top.some((n) => n.kind === "frame")) return fail("A frame cannot be grouped");
  const parent = top[0].parent;
  if (top.some((n) => n.parent !== parent)) return fail("Select layers at the same level to group");
  const depth = groupAncestors(top[0]).length;
  const gid = typeof newId === "function" ? newId() : `grp${Math.random().toString(36).slice(2, 10)}`;
  const changed = mapLive(elements, idsOf(top), (el) => {
    const ids = Array.isArray(el.groupIds) ? el.groupIds : [];
    const at = Math.max(0, ids.length - depth);
    return bump(el, { groupIds: [...ids.slice(0, at), gid, ...ids.slice(at)] });
  });
  if (!changed.size) return none(elements);
  return { elements: applyMap(elements, changed), moved: top.length, select: selectOf(top), label: "Group layers" };
}

// Dissolves the groups among the rows (one level each); their members stay where they are in the drawing.
export function planUngroup(elements, nodes) {
  const groups = topNodes(nodes).filter((n) => n.kind === "group");
  if (!groups.length) return fail("Select a group to ungroup");
  const gidOf = new Map();
  for (const g of groups) for (const id of g.ids) gidOf.set(id, g.gid);
  const changed = mapLive(elements, [...gidOf.keys()], (el) => {
    const gid = gidOf.get(el.id);
    const ids = Array.isArray(el.groupIds) ? el.groupIds : [];
    return ids.includes(gid) ? bump(el, { groupIds: ids.filter((g) => g !== gid) }) : null;
  });
  if (!changed.size) return none(elements);
  return { elements: applyMap(elements, changed), moved: groups.length, select: selectOf(groups), label: "Ungroup layers" };
}

// ---------------------------------------------------------------- delete

// Deletes the rows with everything they hold (a frame takes its children, a container its label).
export function planDelete(elements, nodes) {
  const top = topNodes(nodes);
  if (!top.length) return fail("Select a layer to delete");
  const changed = mapLive(elements, idsOf(top), (el) => bump(el, { isDeleted: true }));
  if (!changed.size) return none(elements);
  return { elements: applyMap(elements, changed), moved: top.length, select: [], label: "Delete layers" };
}

// ---------------------------------------------------------------- order

export const ORDER_MODES = Object.freeze(["forward", "backward", "front", "back"]);
const ORDER_LABELS = { forward: "Bring layers forward", backward: "Send layers backward", front: "Bring layers to front", back: "Send layers to back" };

// Moves the rows one step (forward / backward) or to the front / back of their level. Rows must share a parent.
export function planOrder(elements, tree, nodes, mode) {
  const top = topNodes(nodes);
  if (!top.length) return fail("Select a layer first");
  if (!ORDER_MODES.includes(mode)) return fail("Unknown order");
  if (top.some((n) => n.parent !== top[0].parent)) return fail("Select layers at the same level");
  const keys = top.map((n) => n.key);
  const select = selectOf(top);
  let plan;
  if (mode === "forward") plan = planStep(elements, tree, keys, -1);
  else if (mode === "backward") plan = planStep(elements, tree, keys, 1);
  else {
    const siblings = top[0].parent ? top[0].parent.children : tree.roots;
    const mine = new Set(keys);
    const rest = siblings.filter((s) => !mine.has(s.key));
    if (!rest.length) return none(elements);
    plan = mode === "front" ? planMove(elements, tree, keys, rest[0].key, "before") : planMove(elements, tree, keys, rest[rest.length - 1].key, "after");
  }
  if (!plan.moved) return none(elements);
  return { elements: plan.elements, moved: plan.moved, select, label: ORDER_LABELS[mode] };
}

// ---------------------------------------------------------------- quick move to a named layer

export const ROOT_KEY = "root";

// Where the rows can be sent: the drawing itself, every frame, and every group that has a name.
// [{ key, label, kind }] without anything that holds, or sits inside, one of the rows.
export function layerTargets(tree, nodes) {
  const movers = topNodes(nodes);
  const out = [{ key: ROOT_KEY, label: "Drawing (no frame)", kind: "root" }];
  for (const [key, n] of tree.byKey) {
    if (n.kind !== "frame" && !(n.kind === "group" && n.name !== "Group")) continue;
    if (movers.some((m) => withinNode(n, m))) continue;
    out.push({ key, label: `${n.kind === "frame" ? "Frame" : "Group"}: ${n.name}`, kind: n.kind });
  }
  return out;
}

const innerPrefix = (el, mover) => {
  if (mover.kind !== "group") return [];
  const ids = Array.isArray(el.groupIds) ? el.groupIds : [];
  const at = ids.indexOf(mover.gid);
  return at >= 0 ? ids.slice(0, at + 1) : [];
};

// Sends the rows to a frame, a named group, or out of every frame and parent group (key ROOT_KEY).
export function planMoveToLayer(elements, tree, nodes, targetKey) {
  const movers = topNodes(nodes).filter((n) => n.kind !== "frame" || targetKey === ROOT_KEY);
  if (!movers.length) return fail(topNodes(nodes).length ? "A frame cannot go into another layer" : "Select a layer first");
  const moverKeys = movers.map((n) => n.key);
  if (targetKey === ROOT_KEY) {
    const changed = new Map();
    for (const m of movers) {
      for (const el of liveElements(elements)) {
        if (!m.ids.includes(el.id)) continue;
        const keepFrame = m.kind === "frame" ? frameOf(el) : null;
        const prefix = innerPrefix(el, m);
        const same = (frameOf(el) ?? null) === (keepFrame ?? null) && (el.groupIds ?? []).length === prefix.length;
        if (!same) changed.set(el.id, bump(el, { frameId: keepFrame, groupIds: prefix }));
      }
    }
    if (!changed.size) return none(elements);
    return { elements: applyMap(elements, changed), moved: movers.length, select: selectOf(movers), label: "Move layers" };
  }
  const target = tree.byKey.get(targetKey);
  if (!target) return fail("That layer is gone");
  if (movers.some((m) => withinNode(target, m))) return fail("A layer cannot go into itself");
  if (target.kind === "frame") {
    const plan = planMove(elements, tree, moverKeys, targetKey, "inside");
    if (!plan.moved) return none(elements);
    return { elements: plan.elements, moved: plan.moved, select: selectOf(movers), label: "Move layers" };
  }
  if (target.kind !== "group") return fail("Pick a frame or a group");
  const chain = [target.gid, ...groupAncestors(target).map((g) => g.gid)];
  const frameId = frameIdOfNode(target);
  const mine = new Map();
  for (const m of movers) for (const id of m.ids) mine.set(id, m);
  const changed = mapLive(elements, [...mine.keys()], (el) => {
    const groupIds = [...innerPrefix(el, mine.get(el.id)), ...chain];
    const same = frameOf(el) === frameId && groupIds.length === (el.groupIds ?? []).length && groupIds.every((g, i) => g === el.groupIds[i]);
    return same ? null : bump(el, { frameId, groupIds });
  });
  if (!changed.size) return none(elements);
  let next = applyMap(elements, changed);
  const fresh = buildTree(next);
  const placed = planMove(next, fresh, moverKeys, target.key, "before");
  if (placed.moved) next = placed.elements;
  return { elements: next, moved: movers.length, select: selectOf(movers), label: "Move layers" };
}
