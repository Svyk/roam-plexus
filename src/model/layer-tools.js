// Pure logic for the Layers panel: the tree of a drawing, the visible rows, hide and show, rename, drop plans and
// the windowing maths. No DOM, no Roam. Every change goes through bump(); nothing from the scene is mutated.
import { bump } from "./elements.js";
import { fitZoom, liveElements } from "./scene.js";

export const ROW_H = 28;
export const NAME_MAX = 40;

const TYPE_WORDS = {
  rectangle: "Rectangle", ellipse: "Ellipse", diamond: "Diamond", arrow: "Arrow", line: "Line", text: "Text",
  image: "Image", freedraw: "Freehand", frame: "Frame", magicframe: "Frame", embeddable: "Embed", iframe: "Embed",
};

export const typeWord = (el) => TYPE_WORDS[el?.type] ?? "Shape";

export const plexusOf = (el) => (el?.customData && typeof el.customData === "object" ? el.customData.plexus : null) ?? null;
export const storedName = (el) => {
  const n = plexusOf(el)?.name;
  return typeof n === "string" && n.trim() ? n.trim() : "";
};
export const hiddenMeta = (el) => {
  const h = plexusOf(el)?.hidden;
  return h && typeof h === "object" ? h : null;
};
export const isHiddenEl = (el) => !!hiddenMeta(el);
const groupName = (el, gid) => {
  const n = plexusOf(el)?.groups?.[gid];
  return typeof n === "string" && n.trim() ? n.trim() : "";
};

const clip = (s, n = NAME_MAX) => {
  const one = String(s ?? "").replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n) : one;
};

// Row name: the stored name, else the text (first 40 characters), else the frame name, else the type in plain words.
export function rowName(el, textEl = null) {
  const stored = storedName(el);
  if (stored) return stored;
  const own = el?.type === "text" ? el.text : textEl?.text;
  const text = clip(own);
  if (text) return text;
  if ((el?.type === "frame" || el?.type === "magicframe") && typeof el.name === "string" && el.name.trim()) return el.name.trim();
  return typeWord(el);
}

const outerFirst = (ids) => (Array.isArray(ids) ? ids.slice().reverse() : []);

// ---------------------------------------------------------------- the tree

// Tree of the live elements. The first root is the front of the drawing. Frames own their children, a native group is
// one node with its members under it (nested groups nest), and a container and its bound text are one node.
// Returns { roots, byKey, size }. Node: { key, kind, el, name, type, depth, ids, selectIds, children, parent,
// hidden, locked, search }. ids are every element the node stands for (children and bound text included);
// selectIds are the ones a click selects.
export function buildTree(elements) {
  const live = liveElements(elements ?? []);
  const byId = new Map();
  for (const el of live) byId.set(el.id, el);
  const texts = new Map();
  for (const el of live) if (el.type === "text" && el.containerId && byId.has(el.containerId)) texts.set(el.containerId, el);

  const byKey = new Map();
  const roots = [];
  const mk = (key, kind, el, parent) => {
    const node = { key, kind, el, name: "", type: "", depth: 0, ids: [], selectIds: [], children: [], parent, hidden: false, locked: false, search: "" };
    byKey.set(key, node);
    (parent ? parent.children : roots).push(node);
    return node;
  };

  const place = (el, scope) => {
    let parent = scope;
    for (const gid of outerFirst(el.groupIds)) {
      let g = byKey.get(`g:${gid}`);
      if (!g) {
        g = mk(`g:${gid}`, "group", null, parent);
        g.gid = gid;
      }
      parent = g;
    }
    const node = mk(`e:${el.id}`, "element", el, parent);
    return node;
  };

  // Pass one, front to back: frames and everything outside a frame. Pass two: what sits inside a frame.
  const frameNodes = new Map();
  const deferred = [];
  for (let i = live.length - 1; i >= 0; i -= 1) {
    const el = live[i];
    if (el.type === "text" && texts.size && el.containerId && byId.has(el.containerId)) continue;
    if (el.type === "frame" || el.type === "magicframe") {
      const node = mk(`e:${el.id}`, "frame", el, null);
      frameNodes.set(el.id, node);
      continue;
    }
    deferred.push(el);
  }
  const inFrame = [];
  for (const el of deferred) {
    const frame = el.frameId ? frameNodes.get(el.frameId) : null;
    if (frame) inFrame.push([el, frame]);
    else place(el, null);
  }
  for (const [el, frame] of inFrame) place(el, frame);

  // Post order: names, ids, state. Iterative so a deep drawing cannot overflow the stack.
  const order = [];
  const walk = [...roots];
  while (walk.length) {
    const n = walk.pop();
    order.push(n);
    for (const c of n.children) walk.push(c);
  }
  for (const root of roots) setDepth(root, 0);
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const n = order[i];
    if (n.kind === "group") {
      let named = "";
      const first = n.children[0];
      const probe = (c) => (c.kind === "group" ? null : c.el);
      for (const c of n.children) { const el = probe(c); if (el && !named) named = groupName(el, n.gid); }
      n.name = named || "Group";
      n.type = "group";
      n.el = first?.el ?? null;
      for (const c of n.children) { n.ids.push(...c.ids); n.selectIds.push(...c.selectIds); }
    } else {
      const text = texts.get(n.el.id) ?? null;
      n.name = rowName(n.el, text);
      n.type = n.kind === "frame" ? "frame" : n.el.type;
      n.ids = [n.el.id];
      if (text) n.ids.push(text.id);
      n.selectIds = [n.el.id];
      for (const c of n.children) n.ids.push(...c.ids);
      if (n.kind === "element" && text) n.textEl = text;
    }
    const members = n.ids.map((id) => byId.get(id));
    n.hidden = members.length > 0 && members.every((m) => isHiddenEl(m));
    n.locked = members.length > 0 && members.every((m) => m.locked === true && !isHiddenEl(m));
    n.search = `${n.name}\n${n.kind === "element" ? (n.textEl?.text ?? (n.el.type === "text" ? n.el.text : "")) : ""}\n${typeWord(n.el)}\n${n.type}`.toLowerCase();
  }
  return { roots, byKey, size: byKey.size };
}

function setDepth(root, depth) {
  const stack = [[root, depth]];
  while (stack.length) {
    const [n, d] = stack.pop();
    n.depth = d;
    for (const c of n.children) stack.push([c, d + 1]);
  }
}

// Visible rows. filter is a string or { text, hideLocked, frameId }. A filter shows matches with their parents (a
// matching parent keeps its whole subtree) and ignores collapsing. Row: { node, depth, hasChildren, collapsed, key }.
export function flatten(tree, collapsed = new Set(), filter = "") {
  const f = typeof filter === "string" ? { text: filter } : (filter ?? {});
  const text = String(f.text ?? "").trim().toLowerCase();
  const out = [];
  const keep = (n) => !(f.hideLocked && n.locked);
  const roots = f.frameId ? [tree.byKey.get(`e:${f.frameId}`)].filter(Boolean) : tree.roots;
  const push = (n, depth, forced, skipCollapse) => {
    if (!keep(n)) return;
    const matched = !text || forced || n.search.includes(text);
    if (!matched && !hasMatch(n, text, keep)) return;
    const hasChildren = n.children.length > 0;
    const isCollapsed = hasChildren && !skipCollapse && collapsed.has(n.key);
    out.push({ key: n.key, node: n, depth, hasChildren, collapsed: isCollapsed });
    if (hasChildren && !isCollapsed) {
      const subtree = !!text && matched;
      for (const c of n.children) push(c, depth + 1, subtree, !!text);
    }
  };
  for (const r of roots) push(r, 0, false, !!text);
  if (f.frameId && out.length) {
    const base = out[0].depth;
    if (base) for (const r of out) r.depth -= base;
  }
  return out;
}

function hasMatch(n, text, keep) {
  const stack = [...n.children];
  while (stack.length) {
    const c = stack.pop();
    if (!keep(c)) continue;
    if (c.search.includes(text)) return true;
    for (const k of c.children) stack.push(k);
  }
  return false;
}

export const containerKeys = (tree) => {
  const out = new Set();
  for (const [key, n] of tree.byKey) if (n.children.length) out.add(key);
  return out;
};

// Frame holding the selection (the selected frame itself, else the frame of the first selected element), or null.
export function frameOfSelection(tree, selectedIds) {
  for (const id of selectedIds ?? []) {
    const n = tree.byKey.get(`e:${id}`);
    if (!n) continue;
    if (n.kind === "frame") return n.el.id;
    let p = n.parent;
    while (p && p.kind !== "frame") p = p.parent;
    if (p) return p.el.id;
  }
  return null;
}

export const ancestorKeys = (node) => {
  const out = [];
  for (let p = node?.parent; p; p = p.parent) out.push(p.key);
  return out;
};

// ---------------------------------------------------------------- selection

export const rowSelected = (node, selected) => node.selectIds.length > 0 && node.selectIds.every((id) => selected.has(id));

// Ids for a click range between two row keys of the visible list (either order).
export function rangeIds(rows, fromKey, toKey) {
  const a = rows.findIndex((r) => r.key === fromKey);
  const b = rows.findIndex((r) => r.key === toKey);
  if (b < 0) return [];
  const lo = Math.min(a < 0 ? b : a, b);
  const hi = Math.max(a < 0 ? b : a, b);
  const out = new Set();
  for (let i = lo; i <= hi; i += 1) for (const id of rows[i].node.selectIds) out.add(id);
  return [...out];
}

export function toggleIds(current, node) {
  const set = new Set(current);
  if (rowSelected(node, set)) for (const id of node.selectIds) set.delete(id);
  else for (const id of node.selectIds) set.add(id);
  return [...set];
}

export const selectionSignature = (ids) => [...(ids ?? [])].sort().join("|");

// Cheap fingerprint of a scene: changes when an element is added, removed, changed or moved in the stack.
export function sceneSignature(elements) {
  const list = elements ?? [];
  let h = list.length | 0;
  for (let i = 0; i < list.length; i += 1) {
    const el = list[i];
    h = (Math.imul(h ^ ((el.versionNonce | 0) + (el.version | 0)), 16777619) ^ i) | 0;
    if (el.isDeleted) h = (h + 7) | 0;
  }
  return `${list.length}:${h}`;
}

// ---------------------------------------------------------------- windowing

// Rows to draw for a scroll position: { start, end, top } (end is exclusive).
export function windowRange({ scrollTop = 0, viewHeight = 400, total = 0, rowHeight = ROW_H, overscan = 6 } = {}) {
  const n = Math.max(0, Math.floor(total));
  const h = Math.max(1, Number(rowHeight) || ROW_H);
  const first = Math.min(Math.max(0, n - 1), Math.max(0, Math.floor((Math.max(0, Number(scrollTop) || 0)) / h)));
  const count = Math.ceil(Math.max(1, Number(viewHeight) || 1) / h) + 1;
  const start = Math.min(n, Math.max(0, first - overscan));
  const end = Math.min(n, first + count + overscan);
  return { start, end, top: start * h };
}

// scrollTop that brings row `index` into view (unchanged when it already is).
export function scrollToRow({ index, scrollTop, viewHeight, rowHeight = ROW_H }) {
  const top = index * rowHeight;
  if (top < scrollTop) return top;
  if (top + rowHeight > scrollTop + viewHeight) return Math.max(0, top + rowHeight - viewHeight);
  return scrollTop;
}

// Drop place for a pointer at `y` (pixels from the top of the list, scroll included). place is "before" (above the
// row, in front of it), "after", or "inside" (a frame row only).
export function dropAt(rows, y, { movingKeys = new Set(), rowHeight = ROW_H } = {}) {
  if (!rows.length) return null;
  const idx = Math.min(rows.length - 1, Math.max(0, Math.floor(y / rowHeight)));
  const row = rows[idx];
  const frac = (y - idx * rowHeight) / rowHeight;
  let place;
  if (row.node.kind === "frame" && !movingKeys.has(row.key) && frac >= 0.25 && frac <= 0.75) place = "inside";
  else place = frac < 0.5 ? "before" : "after";
  return { index: idx, key: row.key, place, line: idx * rowHeight + (place === "after" ? rowHeight : 0) };
}

// ---------------------------------------------------------------- hide, lock, rename

const withPlexus = (el, patch) => {
  const plexus = { ...(plexusOf(el) ?? {}), ...patch };
  for (const k of Object.keys(plexus)) if (plexus[k] === undefined) delete plexus[k];
  const customData = { ...(el.customData ?? {}) };
  if (Object.keys(plexus).length) customData.plexus = plexus;
  else delete customData.plexus;
  return Object.keys(customData).length ? customData : undefined;
};

export const setCustom = (el, plexusPatch, extra = {}) => {
  const customData = withPlexus(el, plexusPatch);
  const next = bump(el, extra);
  if (customData) next.customData = customData;
  else delete next.customData;
  return next;
};

// Hidden means kept but not drawn: opacity 0 and locked, the old opacity and lock state remembered.
export function hideElement(el) {
  if (isHiddenEl(el)) return el;
  return setCustom(el, { hidden: { opacity: Number.isFinite(el.opacity) ? el.opacity : 100, locked: el.locked === true } }, { opacity: 0, locked: true });
}

export function showElement(el) {
  const meta = hiddenMeta(el);
  if (!meta) return el;
  return setCustom(el, { hidden: undefined }, { opacity: Number.isFinite(meta.opacity) ? meta.opacity : 100, locked: meta.locked === true });
}

const mapIds = (elements, ids, fn) => {
  const want = new Set(ids);
  const changed = new Map();
  for (const el of liveElements(elements ?? [])) {
    if (!want.has(el.id)) continue;
    const next = fn(el);
    if (next !== el) changed.set(el.id, next);
  }
  return changed;
};

const applyChanged = (current, changed) => (changed.size ? current.map((el) => changed.get(el.id) ?? el) : current);

// Hides the elements; when all of them are hidden already it shows them instead (the eye toggles).
export function toggleHidden(elements, ids) {
  const want = new Set(ids);
  const list = liveElements(elements ?? []).filter((e) => want.has(e.id));
  const showing = list.length > 0 && list.every(isHiddenEl);
  return { changed: mapIds(elements, ids, showing ? showElement : hideElement), showing };
}

export const hideIds = (elements, ids) => mapIds(elements, ids, hideElement);
export const hiddenIds = (elements) => liveElements(elements ?? []).filter(isHiddenEl).map((e) => e.id);
export const showAllChanged = (elements) => mapIds(elements, hiddenIds(elements), showElement);

// The lock button: locks when any element is unlocked, unlocks when all are locked. Hidden ones are left alone.
export function toggleLocked(elements, ids) {
  const want = new Set(ids);
  const list = liveElements(elements ?? []).filter((e) => want.has(e.id) && !isHiddenEl(e));
  const locking = list.some((e) => e.locked !== true);
  return { changed: mapIds(elements, list.map((e) => e.id), (el) => (el.locked === locking ? el : bump(el, { locked: locking }))), locking };
}

export const applyChangedTo = applyChanged;

// Name for a node: the element (or frame) itself, or a group (stored under customData.plexus.groups on its members).
export function renameChanged(elements, node, name) {
  const clean = clip(name, 120);
  const changed = new Map();
  if (node.kind === "group") {
    const want = new Set(node.ids);
    for (const el of liveElements(elements ?? [])) {
      if (!want.has(el.id)) continue;
      const groups = { ...(plexusOf(el)?.groups ?? {}) };
      if (clean) groups[node.gid] = clean; else delete groups[node.gid];
      changed.set(el.id, setCustom(el, { groups: Object.keys(groups).length ? groups : undefined }));
    }
    return changed;
  }
  const el = liveElements(elements ?? []).find((e) => e.id === node.el?.id);
  if (!el) return changed;
  if (node.kind === "frame") {
    if ((el.name ?? "") !== clean) changed.set(el.id, bump(el, { name: clean || null }));
    return changed;
  }
  if (storedName(el) !== clean) changed.set(el.id, setCustom(el, { name: clean || undefined }));
  return changed;
}

// What "Name layer" names: one element, or one whole group. null when the selection is several things.
export function renameTarget(elements, selectedIds) {
  const tree = buildTree(elements);
  const picked = new Set(selectedIds ?? []);
  const nodes = [];
  const stack = [...tree.roots];
  while (stack.length) {
    const n = stack.pop();
    if (n.selectIds.length && n.selectIds.every((id) => picked.has(id))) { nodes.push(n); continue; }
    for (const c of n.children) stack.push(c);
  }
  const covered = new Set(nodes.flatMap((n) => n.selectIds));
  const loose = [...picked].filter((id) => !covered.has(id) && tree.byKey.has(`e:${id}`));
  if (nodes.length !== 1 || loose.length) return null;
  return nodes[0];
}

// ---------------------------------------------------------------- reorder

const frameIdOf = (node) => {
  for (let p = node; p; p = p.parent) if (p.kind === "frame") return p.el.id;
  return null;
};

// Where the dragged rows land. Returns { elements, moved } or { elements, moved: 0 } for no change.
// moveKeys are row keys, targetKey a row key, place "before" (above in the list, in front), "after" or "inside" (frame).
// A group moves as one; a frame moves with its children. Dropping on a frame row puts the rows in that frame, a
// row of a frame puts them in the same frame, and anything else takes them out of frames. A drop inside a group
// is read as a drop beside the whole group.
export function planMove(elements, tree, moveKeys, targetKey, place) {
  const arr = Array.isArray(elements) ? elements : [];
  const none = { elements: arr, moved: 0 };
  let target = tree.byKey.get(targetKey);
  if (!target) return none;
  const movers = [];
  for (const k of moveKeys) {
    const n = tree.byKey.get(k);
    if (!n) continue;
    if (movers.some((m) => within(n, m))) continue;
    for (let i = movers.length - 1; i >= 0; i -= 1) if (within(movers[i], n)) movers.splice(i, 1);
    movers.push(n);
  }
  if (!movers.length) return none;
  if (movers.some((m) => within(target, m))) return none;
  while (target.parent && target.parent.kind === "group") target = target.parent;
  if (place === "inside" && target.kind !== "frame") place = "after";
  if (movers.some((m) => m.kind === "frame") && frameIdOf(target) !== null && place !== "inside") {
    // A frame never goes into another frame: drop beside that frame instead.
    while (target.parent) target = target.parent;
  }
  if (movers.some((m) => m.kind === "frame") && place === "inside") return none;

  const moveIds = new Set();
  for (const m of movers) for (const id of m.ids) moveIds.add(id);
  const slots = [];
  arr.forEach((el, i) => { if (el && !el.isDeleted) slots.push(i); });
  const live = slots.map((i) => arr[i]);
  const newFrame = place === "inside" ? target.el.id : frameIdOf(target);
  const reframe = movers.every((m) => m.kind !== "frame");
  if (reframe && live.some((el) => moveIds.has(el.id) && (el.frameId ?? null) !== newFrame)) {
    // Into another frame, a group goes whole: the outermost group of each moved element pulls in its other members.
    const outer = new Set();
    for (const el of live) if (moveIds.has(el.id) && Array.isArray(el.groupIds) && el.groupIds.length) outer.add(el.groupIds[el.groupIds.length - 1]);
    if (outer.size) {
      for (const el of live) if (Array.isArray(el.groupIds) && el.groupIds.some((g) => outer.has(g))) moveIds.add(el.id);
      for (const el of live) if (el.type === "text" && el.containerId && moveIds.has(el.containerId)) moveIds.add(el.id);
    }
  }
  const moving = live.filter((el) => moveIds.has(el.id));
  const rest = live.filter((el) => !moveIds.has(el.id));
  const where = new Map(rest.map((el, i) => [el.id, i]));
  const targetIds = target.ids.filter((id) => where.has(id));
  let at;
  if (place === "inside") {
    at = where.has(target.el.id) ? where.get(target.el.id) : rest.length;
  } else if (!targetIds.length) {
    return none;
  } else if (place === "before") {
    at = Math.max(...targetIds.map((id) => where.get(id))) + 1;
  } else {
    at = Math.min(...targetIds.map((id) => where.get(id)));
  }
  const order = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  const was = new Map(live.map((el, i) => [el.id, i]));
  const final = order.map((el, i) => {
    if (!moveIds.has(el.id)) return el;
    // A pure reorder is invisible to (id, version) change detection, so a row that changed place gets a new version.
    const reframed = reframe && (el.frameId ?? null) !== newFrame;
    if (reframed) return bump(el, { frameId: newFrame });
    return was.get(el.id) !== i ? bump(el) : el;
  });
  const same = final.every((el, i) => el === live[i]);
  if (same) return none;
  const next = arr.slice();
  slots.forEach((slot, k) => { next[slot] = final[k]; });
  return { elements: next, moved: moving.length };
}

function within(node, ancestor) {
  for (let p = node; p; p = p.parent) if (p === ancestor) return true;
  return false;
}

// Alt+Up / Alt+Down: the selected rows step over their next sibling. dir -1 moves toward the front (up the list).
export function planStep(elements, tree, moveKeys, dir) {
  const first = moveKeys.map((k) => tree.byKey.get(k)).find(Boolean);
  if (!first) return { elements, moved: 0 };
  const siblings = first.parent ? first.parent.children : tree.roots;
  const mine = new Set(moveKeys.filter((k) => tree.byKey.get(k)?.parent === first.parent));
  const idx = siblings.map((s, i) => (mine.has(s.key) ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return { elements, moved: 0 };
  let target = null;
  let place = "before";
  if (dir < 0) {
    for (let i = Math.min(...idx) - 1; i >= 0; i -= 1) if (!mine.has(siblings[i].key)) { target = siblings[i]; break; }
    place = "before";
  } else {
    for (let i = Math.max(...idx) + 1; i < siblings.length; i += 1) if (!mine.has(siblings[i].key)) { target = siblings[i]; break; }
    place = "after";
  }
  if (!target) return { elements, moved: 0 };
  return planMove(elements, tree, [...mine], target.key, place);
}

// ---------------------------------------------------------------- view

// App-state patch that shows the elements with a margin, never zoomed in past 100%.
export function zoomPatch(state, elements) {
  const vw = Number(state?.width);
  const vh = Number(state?.height);
  if (!(vw > 0) || !(vh > 0) || !elements?.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    const x = el.x || 0;
    const y = el.y || 0;
    const linear = Array.isArray(el.points) && el.points.length > 0;
    const pts = linear ? el.points : [[0, 0], [el.width || 0, el.height || 0]];
    for (const [px, py] of pts) {
      minX = Math.min(minX, x + px);
      maxX = Math.max(maxX, x + px);
      minY = Math.min(minY, y + py);
      maxY = Math.max(maxY, y + py);
    }
  }
  if (![minX, minY, maxX, maxY].every(Number.isFinite)) return null;
  const fit = fitZoom({ bbox: [minX, minY, maxX, maxY], viewportWidth: vw, viewportHeight: vh, margin: 0.12, minZoom: 0.05, maxZoom: 1 });
  return { zoom: { value: fit.zoom }, scrollX: fit.scrollX, scrollY: fit.scrollY };
}
