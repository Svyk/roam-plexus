// Where a block is shown as a front on the canvas: the outline-marks index registers a lookup here, the flip layer reads
// it for the "Used in" list on a back's header. uid -> [{ drawingUid, drawingName, elementId, role }].
let lookup = null;

export function setBackUses(fn) {
  lookup = typeof fn === "function" ? fn : null;
  return () => { if (lookup === fn) lookup = null; };
}

export function backUses(uid) {
  if (!lookup || typeof uid !== "string" || !uid) return [];
  try {
    const rows = lookup(uid);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}
