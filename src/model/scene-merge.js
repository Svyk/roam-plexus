// B1: element-level three-way merge for shared drawings. Pure, no DOM.

const randomNonce = () => Math.floor(Math.random() * 2 ** 31);

function nextNonce(...avoid) {
  let n = randomNonce();
  while (avoid.includes(n)) n = (n + 1) % 2 ** 31;
  return n;
}

const isLive = (el) => !!el && !el.isDeleted;

function sameContent(a, b) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k === "updated") continue;
    const av = a[k];
    const bv = b[k];
    if (av === bv) continue;
    if (typeof av === "object" && av !== null && typeof bv === "object" && bv !== null) {
      if (JSON.stringify(av) !== JSON.stringify(bv)) return false;
    } else {
      return false;
    }
  }
  return true;
}

function isChanged(baseEl, sideEl) {
  if (baseEl === sideEl) return false;
  if (!baseEl || !sideEl) return true;
  if (!!baseEl.isDeleted !== !!sideEl.isDeleted) return true;
  if ((baseEl.version ?? 0) !== (sideEl.version ?? 0)) return true;
  if (baseEl.versionNonce !== sideEl.versionNonce) return true;
  return !sameContent(baseEl, sideEl);
}

const containerIdOf = (el) => (el?.type === "text" && el.containerId ? el.containerId : null);

function mapById(list) {
  const map = new Map();
  for (const el of list ?? []) if (el?.id) map.set(el.id, el);
  return map;
}

// Three-way merge of Excalidraw scene element arrays.
// Returns { elements, stats: { mine, theirs, both, conflicts }, conflicts: [ids] }.
export function mergeScenes({ base = [], mine = [], theirs = [], now = Date.now() } = {}) {
  const stamp = typeof now === "function" ? now() : now;
  const baseById = mapById(base);
  const mineById = mapById(mine);
  const theirsById = mapById(theirs);

  const allIds = [];
  const seenIds = new Set();
  for (const list of [theirs, mine, base]) {
    for (const el of list ?? []) {
      if (!el?.id || seenIds.has(el.id)) continue;
      seenIds.add(el.id);
      allIds.push(el.id);
    }
  }

  const bumpAbove = (el, theirsEl, patch = {}) => ({
    ...el,
    ...patch,
    version: Math.max(theirsEl?.version || 0, el.version || 0) + 1,
    versionNonce: nextNonce(el.versionNonce, theirsEl?.versionNonce),
    updated: stamp,
  });

  // Pass 1: per-element three-way decision.
  const decisions = new Map();
  for (const id of allIds) {
    const b = baseById.get(id) ?? null;
    const m = mineById.get(id) ?? null;
    const t = theirsById.get(id) ?? null;
    const bLive = isLive(b);
    const mLive = isLive(m);
    const tLive = isLive(t);

    let d;
    if (!bLive && !mLive && !tLive) {
      d = { id, origin: "unchanged", side: "theirs", live: false, conflict: false };
    } else if (!bLive && mLive && !tLive) {
      d = { id, origin: "mine", side: "mine", live: true, conflict: false };
    } else if (!bLive && !mLive && tLive) {
      d = { id, origin: "theirs", side: "theirs", live: true, conflict: false };
    } else if (!bLive && mLive && tLive) {
      if (!isChanged(m, t)) {
        d = { id, origin: "both", side: "theirs", live: true, conflict: false };
      } else {
        const side = (m.version || 0) >= (t.version || 0) ? "mine" : "theirs";
        d = { id, origin: "both", side, live: true, conflict: true };
      }
    } else if (bLive && mLive && tLive) {
      const mChanged = isChanged(b, m);
      const tChanged = isChanged(b, t);
      if (!mChanged && !tChanged) {
        d = { id, origin: "unchanged", side: "theirs", live: true, conflict: false };
      } else if (mChanged && !tChanged) {
        d = { id, origin: "mine", side: "mine", live: true, conflict: false };
      } else if (!mChanged && tChanged) {
        if ((t.version || 0) < (b.version || 0)) {
          d = { id, origin: "mine", side: "mine", live: true, conflict: false };
        } else {
          d = { id, origin: "theirs", side: "theirs", live: true, conflict: false };
        }
      } else if (!isChanged(m, t)) {
        d = { id, origin: "both", side: "theirs", live: true, conflict: false };
      } else {
        const side = (m.version || 0) >= (t.version || 0) ? "mine" : "theirs";
        d = { id, origin: "both", side, live: true, conflict: true };
      }
    } else if (bLive && !mLive && tLive) {
      const tChanged = isChanged(b, t);
      if (tChanged && (t.version || 0) >= (b.version || 0)) {
        d = { id, origin: "theirs", side: "theirs", live: true, conflict: false };
      } else {
        d = { id, origin: "mine", side: "mine", live: false, conflict: false };
      }
    } else if (bLive && mLive && !tLive) {
      const mChanged = isChanged(b, m);
      if (mChanged) {
        d = { id, origin: "mine", side: "mine", live: true, conflict: false };
      } else {
        d = { id, origin: "theirs", side: "theirs", live: false, conflict: false };
      }
    } else {
      d = { id, origin: "both", side: "theirs", live: false, conflict: false };
    }
    decisions.set(id, d);
  }

  // Pass 2: keep bound text paired with its container's chosen side.
  for (const id of allIds) {
    const b = baseById.get(id) ?? null;
    const m = mineById.get(id) ?? null;
    const t = theirsById.get(id) ?? null;
    const cid = containerIdOf(m) ?? containerIdOf(t) ?? containerIdOf(b);
    if (!cid || !decisions.has(cid)) continue;
    const cd = decisions.get(cid);
    const td = decisions.get(id);
    if (!cd.live) {
      td.live = false;
      td.side = cd.side;
      td.conflict = false;
      if (td.origin !== "unchanged" && td.origin !== cd.origin) td.origin = cd.origin;
    } else if (cd.origin !== "unchanged") {
      const chosenEl = cd.side === "mine" ? m : t;
      const chosenLive = isLive(chosenEl);
      if (td.side !== cd.side || td.live !== chosenLive) {
        td.side = cd.side;
        td.live = chosenLive;
        if (td.origin !== "both") {
          td.origin = chosenLive ? (isLive(b) && !isChanged(b, chosenEl) ? "unchanged" : cd.side) : (isLive(b) ? cd.side : "unchanged");
        }
      }
    }
  }

  // Pass 3: materialize merged elements, bumping everything taken from mine above theirs.
  const finalById = new Map();
  for (const id of allIds) {
    const d = decisions.get(id);
    const m = mineById.get(id) ?? null;
    const t = theirsById.get(id) ?? null;
    if (d.live) {
      if (d.side === "mine") {
        finalById.set(id, { el: bumpAbove(m, t, { isDeleted: false }), bumped: true, theirsEl: t });
      } else {
        finalById.set(id, { el: t, bumped: false, theirsEl: t });
      }
    } else if (d.side === "mine" && isLive(t)) {
      finalById.set(id, { el: bumpAbove(m ?? t, t, { isDeleted: true }), bumped: true, theirsEl: t });
    } else if (t && t.isDeleted) {
      finalById.set(id, { el: t, bumped: false, theirsEl: t });
    }
  }

  // Pass 4: keep arrow bindings and container boundElements valid against the merged live set.
  const liveIds = new Set();
  for (const [id, entry] of finalById) if (isLive(entry.el)) liveIds.add(id);
  for (const entry of finalById.values()) {
    const el = entry.el;
    if (!isLive(el)) continue;
    const patch = {};
    let dirty = false;
    if (el.startBinding?.elementId && !liveIds.has(el.startBinding.elementId)) {
      patch.startBinding = null;
      dirty = true;
    }
    if (el.endBinding?.elementId && !liveIds.has(el.endBinding.elementId)) {
      patch.endBinding = null;
      dirty = true;
    }
    if (Array.isArray(el.boundElements) && el.boundElements.some((ref) => ref?.id && !liveIds.has(ref.id))) {
      const kept = el.boundElements.filter((ref) => ref?.id && liveIds.has(ref.id));
      patch.boundElements = kept.length ? kept : null;
      dirty = true;
    }
    if (dirty) {
      entry.el = entry.bumped ? { ...el, ...patch } : bumpAbove(el, entry.theirsEl, patch);
      entry.bumped = true;
    }
  }

  // Pass 5: order = theirs' order, with mine's added elements inserted at their relative positions in mine.
  const order = [];
  const inOrder = new Set();
  for (const el of theirs ?? []) {
    if (!el?.id || inOrder.has(el.id) || !finalById.has(el.id)) continue;
    inOrder.add(el.id);
    order.push(el.id);
  }
  let anchorId = null;
  let leading = [];
  for (const el of mine ?? []) {
    if (!el?.id || !finalById.has(el.id)) continue;
    if (inOrder.has(el.id)) {
      if (leading.length) {
        const idx = order.indexOf(el.id);
        order.splice(idx >= 0 ? idx : 0, 0, ...leading);
        leading = [];
      }
      anchorId = el.id;
    } else {
      inOrder.add(el.id);
      if (anchorId === null) {
        leading.push(el.id);
      } else {
        const idx = order.indexOf(anchorId);
        order.splice(idx >= 0 ? idx + 1 : order.length, 0, el.id);
        anchorId = el.id;
      }
    }
  }
  if (leading.length) order.push(...leading);
  for (const id of finalById.keys()) {
    if (!inOrder.has(id)) {
      inOrder.add(id);
      order.push(id);
    }
  }

  const stats = { mine: 0, theirs: 0, both: 0, conflicts: 0 };
  const conflicts = [];
  for (const d of decisions.values()) {
    if (d.origin === "mine") stats.mine++;
    else if (d.origin === "theirs") stats.theirs++;
    else if (d.origin === "both") stats.both++;
    if (d.conflict) {
      stats.conflicts++;
      conflicts.push(d.id);
    }
  }

  return {
    elements: order.map((id) => finalById.get(id).el),
    stats,
    conflicts,
  };
}
