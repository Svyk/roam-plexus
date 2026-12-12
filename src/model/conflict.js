// O2: notice when another window's save replaces edits made here, and plan bringing them back. Pure, no DOM.
//
// Roam applies a props change from elsewhere to the open editor wholesale, so elements come back with a LOWER
// version than the copy kept here, or vanish. The tracker remembers the newest object per id, and a rolled-back or
// vanished element counts as a conflict when the drawing block's props changed within windowMs of it (either order).
// Lost copies pile up in the tracker until resolve() is called; onConflict(lost) fires with every outstanding copy
// each time more arrive.

const nonce = () => Math.floor(Math.random() * 2 ** 31);

export function createConflictTracker({ now = Date.now, windowMs = 3000, onConflict = () => {} } = {}) {
  // id -> { v, n, el, rb, sv, sn }; rb marks a rolled-back or vanished entry still holding my copy in el.
  const kept = new Map();
  const pending = new Map(); // id -> { el, t } rolled back but no props change seen nearby yet
  const outstanding = new Map(); // id -> my newest copy
  let propsAt = null;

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
    if (added) {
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
      let hit = false;
      let matched = 0;
      for (let i = 0; i < elements.length; i++) {
        const el = elements[i];
        if (!el) continue;
        const id = el.id;
        const entry = kept.get(id);
        if (!entry) {
          kept.set(id, { v: el.version, n: el.versionNonce, el, rb: false, sv: 0, sn: 0 });
          matched++;
          continue;
        }
        matched++;
        if (entry.rb) {
          if (el.version !== entry.sv || el.versionNonce !== entry.sn) {
            entry.v = el.version; entry.n = el.versionNonce; entry.el = el; entry.rb = false;
            pending.delete(id);
          }
          continue;
        }
        if (el === entry.el) {
          entry.v = el.version;
          entry.n = el.versionNonce;
        } else if (el.version < entry.v || (el.version === entry.v && el.versionNonce !== entry.n)) {
          rollback(id, entry, el);
          hit = true;
        } else {
          entry.v = el.version; entry.n = el.versionNonce; entry.el = el;
        }
      }
      if (matched < kept.size) {
        const seen = new Set();
        for (let i = 0; i < elements.length; i++) if (elements[i]) seen.add(elements[i].id);
        for (const [id, entry] of kept) {
          if (!seen.has(id) && !entry.rb && !entry.el?.isDeleted) { rollback(id, entry, null); hit = true; }
        }
      }
      if (hit || pending.size) settle();
    },
    propsChanged() {
      propsAt = now();
      settle();
    },
    pending: () => [...outstanding.values()],
    resolve() {
      outstanding.clear();
      pending.clear();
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
