// Pure logic for "Update all uses" of a graph-library shape: find the copies of the shape placed in a scene (stamped
// `customData.plexusShape = { uid }`) and swap each for a fresh copy of the current library version, keeping the
// copy's place and size. No DOM, no Roam.
import { bump } from "./elements.js";
import { cloneElements } from "./library-tools.js";
import { stampShapeElements, stripShapeStamp } from "./library-usage.js";
import { commonBounds, elementBounds, liveElements } from "./scene.js";

const stampedWith = (el, uid) => !!el && !el.isDeleted && el?.customData?.plexusShape?.uid === uid;
const isBoundText = (el) => el?.type === "text" && !!el.containerId;
const finite = (n) => Number.isFinite(n);
const randomId = () => `plx${Math.random().toString(36).slice(2, 12)}`;

function touches(a, b) {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

// Live stamped elements of one shape, grouped into the copies the person placed. Each group keeps scene order.
// Copies that are grouped are told apart by the group id of the copy; without `groupDepth` that is the outermost group
// whose members are all stamped with this shape. With `groupDepth` (how many group levels the library shape itself has)
// it is the id at that level, which keeps two copies the person later grouped together apart.
// Ungrouped elements form one copy each when `single` is set (the shape is one element), otherwise they join the copy
// whose bounds they touch or overlap. Bound text always travels with its container.
export function findShapeInstances(elements, shapeUid, { single = false, groupDepth = null } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  const stamped = list.filter((el) => stampedWith(el, shapeUid));
  if (!stamped.length) return [];
  const byId = new Map(stamped.map((el) => [el.id, el]));

  const members = new Map();
  for (const el of list) {
    if (!el || el.isDeleted) continue;
    for (const g of el.groupIds ?? []) {
      const entry = members.get(g) ?? { all: 0, mine: 0 };
      entry.all += 1;
      if (stampedWith(el, shapeUid)) entry.mine += 1;
      members.set(g, entry);
    }
  }
  const groupKey = (el) => {
    const ids = Array.isArray(el.groupIds) ? el.groupIds : [];
    if (!ids.length) return null;
    if (Number.isInteger(groupDepth)) return groupDepth > 0 && ids.length >= groupDepth ? ids[groupDepth - 1] : null;
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const m = members.get(ids[i]);
      if (m && m.all === m.mine) return ids[i];
    }
    return null;
  };

  const parent = new Map(stamped.map((el) => [el.id, el.id]));
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    let at = id;
    while (parent.get(at) !== root) { const next = parent.get(at); parent.set(at, root); at = next; }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const firstOfGroup = new Map();
  const loose = [];
  for (const el of stamped) {
    if (isBoundText(el) && byId.has(el.containerId)) { union(el.id, el.containerId); continue; }
    const key = groupKey(el);
    if (key != null) {
      if (firstOfGroup.has(key)) union(el.id, firstOfGroup.get(key));
      else firstOfGroup.set(key, el.id);
    } else loose.push(el);
  }
  if (!single) {
    const boxes = loose.map((el) => elementBounds(el));
    for (let i = 0; i < loose.length; i += 1) {
      for (let j = i + 1; j < loose.length; j += 1) if (touches(boxes[i], boxes[j])) union(loose[i].id, loose[j].id);
    }
  }

  const groups = new Map();
  for (const el of stamped) {
    const root = find(el.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(el);
  }
  return [...groups.values()];
}

// How the library shape tells copies apart: one element, or the group depth it was saved with.
export function shapeInstanceOptions(libraryElements) {
  const lib = liveElements(libraryElements);
  const units = lib.filter((el) => !isBoundText(el));
  const single = units.length === 1;
  return {
    single,
    textOnly: single && units[0].type === "text",
    groupDepth: Math.max(0, ...lib.map((el) => (Array.isArray(el.groupIds) ? el.groupIds.length : 0))),
  };
}

// { copies, locked } for a scene: copies that an update would replace, and fully locked copies it would skip.
export function countShapeInstances(elements, shapeUid, libraryElements) {
  const { single, groupDepth } = shapeInstanceOptions(libraryElements);
  let copies = 0;
  let locked = 0;
  for (const instance of findShapeInstances(elements, shapeUid, { single, groupDepth })) {
    if (instance.every((el) => el.locked)) locked += 1;
    else copies += 1;
  }
  return { copies, locked };
}

const rotatePoint = (x, y, cx, cy, angle) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos];
};

const sharedAngle = (els) => {
  const first = Number(els[0]?.angle) || 0;
  if (!first) return 0;
  return els.every((el) => (Number(el.angle) || 0) === first) ? first : 0;
};

// The instance with its rotation undone: element centres rotated back about the instance centre, angle zero.
function levelled(els, angle, c) {
  if (!angle) return els;
  return els.map((el) => {
    const cx = (Number(el.x) || 0) + (Number(el.width) || 0) / 2;
    const cy = (Number(el.y) || 0) + (Number(el.height) || 0) / 2;
    const [nx, ny] = rotatePoint(cx, cy, c.x, c.y, -angle);
    return { ...el, x: nx - (Number(el.width) || 0) / 2, y: ny - (Number(el.height) || 0) / 2, angle: 0 };
  });
}

const area = (el) => Math.abs(Number(el.width) || 0) * Math.abs(Number(el.height) || 0);
const largestShape = (els) => els.filter((el) => el.type !== "text").sort((a, b) => area(b) - area(a))[0] ?? els[0];

// Scales and moves cloned library elements into `box` ([x1,y1,x2,y2], fit inside, centred) and applies `angle` about `c`.
function fitCopy(copies, libBox, box, { keepSize, angle, centre }) {
  const lw = libBox[2] - libBox[0];
  const lh = libBox[3] - libBox[1];
  const bw = box[2] - box[0];
  const bh = box[3] - box[1];
  let s = 1;
  if (!keepSize) {
    const sx = lw > 0 ? bw / lw : Infinity;
    const sy = lh > 0 ? bh / lh : Infinity;
    s = Math.min(sx, sy);
    if (!finite(s) || s <= 0) s = 1;
  }
  const ox = (box[0] + box[2]) / 2 - (libBox[0] + libBox[2]) / 2 * s;
  const oy = (box[1] + box[3]) / 2 - (libBox[1] + libBox[3]) / 2 * s;
  return copies.map((el) => {
    const next = { ...el, x: (Number(el.x) || 0) * s + ox, y: (Number(el.y) || 0) * s + oy };
    if (s !== 1) {
      if (finite(el.width)) next.width = el.width * s;
      if (finite(el.height)) next.height = el.height * s;
      if (Array.isArray(el.points)) next.points = el.points.map((p) => (Array.isArray(p) ? [p[0] * s, p[1] * s] : p));
      if (el.type === "text" && finite(el.fontSize)) next.fontSize = el.fontSize * s;
    }
    if (angle) {
      const cx = next.x + (Number(next.width) || 0) / 2;
      const cy = next.y + (Number(next.height) || 0) / 2;
      const [rx, ry] = rotatePoint(cx, cy, centre.x, centre.y, angle);
      next.x = rx - (Number(next.width) || 0) / 2;
      next.y = ry - (Number(next.height) || 0) / 2;
      next.angle = (Number(el.angle) || 0) + angle;
    }
    return next;
  });
}

// Swaps every placed copy of the shape for a fresh copy of `libraryElements`. Returns { elements, replaced, skipped }:
// old elements stay in the scene as deleted (version bumped), new ones sit where the copy was, stamped with the same
// uid. Arrows elsewhere that were bound to an old element are rebound to the new one. Unstamped elements are untouched.
export function replaceShapeInstances(elements, shapeUid, libraryElements, { newId = randomId, now = Date.now() } = {}) {
  const scene = Array.isArray(elements) ? elements : [];
  const lib = liveElements(stripShapeStamp(libraryElements));
  if (!lib.length || !shapeUid) return { elements: scene, replaced: 0, skipped: 0 };
  const libBox = commonBounds(lib);
  if (!libBox) return { elements: scene, replaced: 0, skipped: 0 };
  const { single, textOnly, groupDepth } = shapeInstanceOptions(lib);
  const found = findShapeInstances(scene, shapeUid, { single, groupDepth });
  if (!found.length) return { elements: scene, replaced: 0, skipped: 0 };

  const order = new Map(scene.map((el, i) => [el, i]));
  const patches = new Map();
  const after = new Map();
  const rebind = new Map();
  const added = [];
  let replaced = 0;
  let skipped = 0;

  for (const instance of found) {
    if (instance.every((el) => el.locked)) { skipped += 1; continue; }
    instance.sort((a, b) => order.get(a) - order.get(b));
    const angle = sharedAngle(instance);
    const raw = commonBounds(instance);
    if (!raw) { skipped += 1; continue; }
    const c = { x: (raw[0] + raw[2]) / 2, y: (raw[1] + raw[3]) / 2 };
    const box = angle ? commonBounds(levelled(instance, angle, c)) ?? raw : raw;
    const copies = stampShapeElements(cloneElements(lib, { newId, now }), shapeUid);
    const fitted = fitCopy(copies, libBox, box, { keepSize: textOnly, angle, centre: c });
    const frames = new Set(instance.map((el) => el.frameId ?? null));
    const frameId = frames.size === 1 ? [...frames][0] : null;
    for (const el of fitted) el.frameId = frameId;

    const oldIds = new Set(instance.map((el) => el.id));
    const target = fitted.length === instance.length ? null : largestShape(fitted.filter((el) => !isBoundText(el)));
    instance.forEach((el, i) => {
      rebind.set(el.id, target ?? fitted[i]);
      patches.set(el, bump(patches.get(el) ?? el, { isDeleted: true, boundElements: null }, now));
    });

    for (const el of instance) {
      for (const b of el.boundElements ?? []) {
        if (!b || b.type !== "arrow" || oldIds.has(b.id)) continue;
        const arrow = scene.find((x) => x.id === b.id);
        if (!arrow || arrow.isDeleted) continue;
        const to = rebind.get(el.id);
        for (const key of ["startBinding", "endBinding"]) {
          if (arrow[key]?.elementId !== el.id) continue;
          const current = patches.get(arrow) ?? arrow;
          patches.set(arrow, bump(current, { [key]: { ...current[key], elementId: to.id } }, now));
          to.boundElements = [...(to.boundElements ?? []), { id: arrow.id, type: "arrow" }];
        }
      }
    }
    const last = instance[instance.length - 1];
    after.set(last, fitted);
    added.push(...fitted);
    replaced += 1;
  }

  const out = [];
  for (const el of scene) {
    out.push(patches.get(el) ?? el);
    if (after.has(el)) out.push(...after.get(el));
  }
  return { elements: out, replaced, skipped };
}
