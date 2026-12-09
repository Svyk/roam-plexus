// One MutationObserver on the class attribute of <html> and <body> (no subtree) that tells subscribers Roam changed its
// theme. It starts with the first subscriber and stops with the last, so it costs nothing while nobody listens.
const shared = new WeakMap();

export function subscribeThemeChange(doc, callback) {
  const win = doc?.defaultView;
  const MO = win?.MutationObserver ?? globalThis.MutationObserver;
  if (typeof MO !== "function" || typeof callback !== "function" || !doc) return () => {};
  let entry = shared.get(doc);
  if (!entry) {
    entry = { subs: new Set(), mo: null };
    try {
      entry.mo = new MO(() => {
        for (const cb of [...entry.subs]) {
          try { cb(); } catch (error) { console.warn("[plexus] theme watch failed", error); }
        }
      });
      for (const node of [doc.documentElement, doc.body]) if (node) entry.mo.observe(node, { attributes: true, attributeFilter: ["class"] });
    } catch (error) {
      console.warn("[plexus] theme observer failed", error);
      return () => {};
    }
    shared.set(doc, entry);
  }
  entry.subs.add(callback);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    entry.subs.delete(callback);
    if (entry.subs.size) return;
    try { entry.mo?.disconnect(); } catch { /* already gone */ }
    if (shared.get(doc) === entry) shared.delete(doc);
  };
}
