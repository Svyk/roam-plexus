import { newItemIds } from "../model/library-store.js";

// Tells when Excalidraw's own "Add to library" put shapes on this computer. The editor stores its library on the
// device (onLibraryChange), so Plexus offers the graph as the better home. The editor's library calls are wrapped for
// as long as one drawing is open and put back when it closes; Plexus's own writes are marked and never reported.
const METHODS = ["updateLibrary", "setLibrary"];
let own = 0;

// Runs a Plexus library write without it being reported as a native add.
export async function asOwn(fn) {
  own += 1;
  try { return await fn(); } finally { own -= 1; }
}

const holdersOf = (app) => {
  const seen = new Set();
  const out = [];
  for (const h of [app, app?.library, app?.api]) {
    if (!h || (typeof h !== "object" && typeof h !== "function") || seen.has(h)) continue;
    seen.add(h);
    out.push(h);
  }
  return out;
};

const extractIncoming = (name, args) => {
  const first = args[0];
  if (name === "updateLibrary") {
    if (first && typeof first === "object" && "libraryItems" in first) return first.libraryItems;
    return null;
  }
  if (name === "setLibrary") return first;
  return null;
};

const addedItems = (pre, items) => {
  const ids = new Set(newItemIds(pre, items));
  if (!ids.size) return [];
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(items) ? items : []) {
    if (it?.id == null || !ids.has(it.id) || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out;
};

// watchNativeAdds(app, onAdded, opts) -> stop().
// onAdded(ids) gets the ids of the items that were new after a call (when not intercepted).
// Optional opts: { shouldIntercept(), beforeAdd(items) -> "handled" | "pass" }.
// When shouldIntercept() is true and newly added items are detected, beforeAdd(items) runs before the device write;
// returning "handled" leaves the device library untouched.
export function watchNativeAdds(app, onAdded, { shouldIntercept = null, beforeAdd = null } = {}) {
  const get = app?.library?.getLatestLibrary;
  if (typeof get !== "function" || typeof onAdded !== "function") return () => {};
  const read = async () => { try { const items = await get.call(app.library); return Array.isArray(items) ? items : []; } catch { return null; } };
  const wrapped = [];
  let depth = 0;
  let stopped = false;

  const wrap = (holder, name) => {
    const orig = holder[name];
    if (typeof orig !== "function") return;
    const wrapper = function plexusLibraryWatch(...args) {
      if (stopped || own > 0 || depth > 0) return orig.apply(this, args);
      if (typeof beforeAdd === "function" && (!shouldIntercept || shouldIntercept())) {
        const raw = extractIncoming(name, args);
        if (Array.isArray(raw) || (raw && typeof raw.then === "function")) {
          depth += 1;
          return (async () => {
            try {
              const [pre, list] = await Promise.all([read(), Promise.resolve(raw)]);
              if (stopped || !pre || !Array.isArray(list)) return await orig.apply(this, args);
              const added = addedItems(pre, list);
              if (!added.length) return await orig.apply(this, args);
              const decision = beforeAdd(added);
              if (decision === "handled") return pre;
              return await orig.apply(this, args);
            } finally {
              depth -= 1;
            }
          })();
        }
      }
      depth += 1;
      const before = read();
      let result;
      try { result = orig.apply(this, args); } catch (error) { depth -= 1; throw error; }
      Promise.resolve(result).then(async () => {
        const [pre, post] = await Promise.all([before, read()]);
        depth -= 1;
        if (stopped || !pre || !post) return;
        const ids = newItemIds(pre, post);
        if (ids.length) onAdded(ids);
      }, () => { depth -= 1; });
      return result;
    };
    try {
      holder[name] = wrapper;
      wrapped.push({ holder, name, orig, wrapper });
    } catch { /* a frozen holder keeps its own method */ }
  };

  for (const holder of holdersOf(app)) for (const name of METHODS) wrap(holder, name);

  return () => {
    stopped = true;
    for (const { holder, name, orig, wrapper } of wrapped.splice(0)) {
      try { if (holder[name] === wrapper) holder[name] = orig; } catch { /* already gone */ }
    }
  };
}
