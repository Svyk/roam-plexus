// O2: notice when another window's save replaces edits made here, and plan bringing them back. Pure, no DOM.
//
// Roam applies a props change from elsewhere to the open editor wholesale, so elements come back with a LOWER
// version than the copy kept here, or vanish. The tracker remembers the newest object per id, and a rolled-back or
// vanished element counts as a conflict when the drawing block's props changed within windowMs of it (either order).
// Lost copies pile up in the tracker until resolve() is called; onConflict(lost) fires with every outstanding copy
// each time more arrive.

const nonce = () => Math.floor(Math.random() * 2 ** 31);

const cloneScene = (elements) => {
  const out = [];
  for (let i = 0; i < (elements?.length ?? 0); i++) {
    const el = elements[i];
    if (el?.id) out.push({ ...el });
  }
  return out;
};

const snapshotFrom = (scene, kept) => {
  const out = [];
  const seen = new Set();
  for (let i = 0; i < (scene?.length ?? 0); i++) {
    const el = scene[i];
    if (!el?.id || seen.has(el.id)) continue;
    seen.add(el.id);
    const entry = kept.get(el.id);
    out.push({ ...(entry ? entry.el : el) });
  }
  for (const [id, entry] of kept) {
    if (!seen.has(id) && entry.el) out.push({ ...entry.el });
  }
  return out;
};

function mergeSnapshots(prev, next, outstanding) {
  const byId = new Map();
  const order = [];
  for (const el of prev ?? []) {
    if (!el?.id) continue;
    byId.set(el.id, el);
    order.push(el.id);
  }
  for (const el of next ?? []) {
    if (!el?.id) continue;
    const have = byId.get(el.id);
    if (!have) {
      byId.set(el.id, el);
      order.push(el.id);
    } else if ((el.version || 0) >= (have.version || 0)) {
      byId.set(el.id, el);
    }
  }
  for (const [id, el] of outstanding) {
    const have = byId.get(id);
    if (!have) {
      byId.set(id, { ...el });
      order.push(id);
    } else if ((el.version || 0) >= (have.version || 0)) {
      byId.set(id, { ...el });
    }
  }
  return order.map((id) => byId.get(id));
}

export function createConflictTracker({ now = Date.now, windowMs = 3000, onConflict = () => {} } = {}) {
  // id -> { v, n, el, rb, sv, sn }; rb marks a rolled-back or vanished entry still holding my copy in el.
  const kept = new Map();
  const pending = new Map(); // id -> { el, t } rolled back but no props change seen nearby yet
  const outstanding = new Map(); // id -> my newest copy
  let propsAt = null;
  let initialized = false;
  let base = [];
  let lastScene = [];
  let pendingMine = null; // { t, elements } captured right before a rollback
  let activeMine = null; // my scene snapshot for the current outstanding conflict
  let saveCandidate = null; // { at, elements } from our own save, promoted to base after windowMs without rollback

  const maybePromoteSave = (t) => {
    if (saveCandidate && !pending.size && !outstanding.size && t - saveCandidate.at > windowMs) {
      base = saveCandidate.elements;
      saveCandidate = null;
    }
  };

  const settle = () => {
    if (propsAt === null || !pending.size) return;
    const t = now();
    let added = false;
    for (const [id, p] of pending) {
      if (Math.abs(p.t - propsAt) <= windowMs) {
        const have = outstanding.get(id);
        if (!have || (p.el.version || 0) >= (have.version || 0)) outstanding.set(id, p.el);
        pending.delete(id);
        added = true;
      } else if (t - p.t > windowMs && t - propsAt > windowMs) {
        pending.delete(id);
      }
    }
    if (!pending.size && !added) pendingMine = null;
    if (added) {
      saveCandidate = null;
      const snap = pendingMine ? pendingMine.elements : snapshotFrom(lastScene, kept);
      pendingMine = null;
      activeMine = activeMine ? mergeSnapshots(activeMine, snap, outstanding) : mergeSnapshots(snap, null, outstanding);
      try { onConflict([...outstanding.values()]); } catch (error) { console.warn("[plexus] conflict callback failed", error); }
    }
  };

  const rollback = (id, entry, theirs) => {
    entry.rb = true;
    entry.sv = theirs ? theirs.version : -1;
    entry.sn = theirs ? theirs.versionNonce : -1;
    pending.set(id, { el: entry.el, t: now() });
  };

  return {
    observe(elements) {
      if (!initialized) {
        if (!elements.length) { lastScene = elements; return; }
        initialized = true;
        for (let i = 0; i < elements.length; i++) {
          const el = elements[i];
          if (!el) continue;
          kept.set(el.id, { v: el.version, n: el.versionNonce, el, rb: false, sv: 0, sn: 0 });
        }
        base = cloneScene(elements);
        lastScene = elements;
        return;
      }
      if (saveCandidate) maybePromoteSave(now());
      let hit = false;
      let matched = 0;
      let deferred = null;
      let rollbacks = null;
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (!el) continue;
        const id = el.id;
        const entry = kept.get(id);
        if (!entry) {
          (deferred ??= []).push([id, null, el]);
          continue;
        }
        matched++;
        if (entry.rb) {
          if (el.version !== entry.sv || el.versionNonce !== entry.sn) {
            (deferred ??= []).push([id, entry, el]);
          }
          continue;
        }
        if (el === entry.el) {
          entry.v = el.version;
          entry.n = el.versionNonce;
        } else if (el.version < entry.v || (el.version === entry.v && el.versionNonce !== entry.n)) {
          (rollbacks ??= []).push([id, entry, el]);
          hit = true;
        } else {
          (deferred ??= []).push([id, entry, el]);
        }
      }
      if (matched < kept.size) {
        const seen = new Set();
        for (let i = 0; i < elements.length; i++) if (elements[i]) seen.add(elements[i].id);
        for (const [id, entry] of kept) {
          if (!seen.has(id) && !entry.rb && !entry.el?.isDeleted) {
            (rollbacks ??= []).push([id, entry, null]);
            hit = true;
          }
        }
      }
      if (hit) pendingMine = { t: now(), elements: snapshotFrom(lastScene, kept) };
      if (deferred) {
        for (let i = 0; i < deferred.length; i++) {
          const [id, entry, el] = deferred[i];
          if (!entry) {
            kept.set(id, { v: el.version, n: el.versionNonce, el, rb: false, sv: 0, sn: 0 });
          } else {
            entry.v = el.version; entry.n = el.versionNonce; entry.el = el; entry.rb = false;
            pending.delete(id);
          }
        }
      }
      if (rollbacks) {
        for (let i = 0; i < rollbacks.length; i++) {
          const [id, entry, theirs] = rollbacks[i];
          rollback(id, entry, theirs);
        }
      }
      lastScene = elements;
      if (hit || pending.size) settle();
    },
    propsChanged() {
      const t = now();
      maybePromoteSave(t);
      propsAt = t;
      settle();
      if (!pending.size && !outstanding.size) {
        saveCandidate = { at: t, elements: snapshotFrom(lastScene, kept) };
      }
    },
    pending: () => [...outstanding.values()],
    base: () => base.slice(),
    mine: () => (activeMine ? activeMine.slice() : snapshotFrom(lastScene, kept)),
    resolve() {
      outstanding.clear();
      pending.clear();
      pendingMine = null;
      activeMine = null;
      saveCandidate = null;
      kept.clear();
      for (let i = 0; i < (lastScene?.length ?? 0); i++) {
        const el = lastScene[i];
        if (!el) continue;
        kept.set(el.id, { v: el.version, n: el.versionNonce, el, rb: false, sv: 0, sn: 0 });
      }
      base = cloneScene(lastScene);
    },
  };
}

// Elements for a drawing where every lost copy of mine replaces what is there (or is added back).
export function planBringBack({ current = [], lost = [], now = Date.now() } = {}) {
  const mine = new Map();
  for (const el of lost) if (el?.id) mine.set(el.id, el);
  const stamp = typeof now === "function" ? now() : now;
  const revive = (el, was) => ({ ...el, version: Math.max(was?.version || 0, el.version || 0) + 1, versionNonce: nonce(), updated: stamp });
  const done = new Set();
  const next = current.map((el) => {
    const m = el ? mine.get(el.id) : null;
    if (!m) return el;
    done.add(el.id);
    return revive(m, el);
  });
  for (const [id, el] of mine) if (!done.has(id)) next.push(revive(el, null));
  return { next, count: mine.size };
}
