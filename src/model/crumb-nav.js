// Drawing-level history for one Roam session: where Back and Forward go from the full-screen drawing.
// Pure state. The controller in host/crumb-nav.js does the opening. Each entry is { uid, view } with the
// scroll and zoom the drawing had when it was left.

const RECENT_CAP = 20;

export function createCrumbNav() {
  let back = [];
  let forward = [];
  let current = null;
  let origin = null;
  let pending = false;
  let recent = [];

  const bump = (uid) => {
    if (!uid) return;
    recent = [uid, ...recent.filter((x) => x !== uid)].slice(0, RECENT_CAP);
  };

  return {
    // A drawing is about to be left for another one. Returns the entry so a failed open can undo it.
    leave(view) {
      if (!current?.uid) return null;
      const entry = { uid: current.uid, view: view || null };
      back.push(entry);
      forward = [];
      pending = true;
      return entry;
    },
    cancel(entry) {
      if (entry && back[back.length - 1] === entry) back.pop();
      pending = false;
    },
    // A full-screen editor mounted. { fresh: true } when it was not reached through leave/back/forward.
    mounted(uid) {
      const fresh = !pending;
      if (fresh) {
        back = [];
        forward = [];
        origin = null;
      }
      pending = false;
      current = { uid };
      bump(uid);
      return { fresh };
    },
    closed() {
      current = null;
      pending = false;
    },
    setOrigin(page) { origin = page && page.uid ? { uid: page.uid, title: page.title || "" } : null; },
    origin: () => origin,
    current: () => current,
    canBack: () => back.length > 0 || !!origin,
    canForward: () => forward.length > 0,
    // The target of Back: { kind: "drawing", uid, view } or { kind: "page", page } or null. Moves the cursor.
    back(view) {
      if (back.length) {
        const entry = back.pop();
        if (current?.uid) forward.push({ uid: current.uid, view: view || null });
        pending = true;
        return { kind: "drawing", uid: entry.uid, view: entry.view, entry };
      }
      if (origin) return { kind: "page", page: origin };
      return null;
    },
    forward(view) {
      if (!forward.length) return null;
      const entry = forward.pop();
      if (current?.uid) back.push({ uid: current.uid, view: view || null });
      pending = true;
      return { kind: "drawing", uid: entry.uid, view: entry.view, entry };
    },
    recent: () => recent.slice(),
    size: () => ({ back: back.length, forward: forward.length }),
  };
}
