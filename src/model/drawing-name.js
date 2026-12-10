import { isMetaString } from "./drawing-options.js";

const NAME_RE =/^Name::\s*(\S(?:.*\S)?)\s*$/;

// The first Name child, in the order given. Other attributes are ignored. metaChildren (the children of the drawing's
// roam/meta:: block, when the caller has them) are read after the direct children.
export function drawingName(children, metaChildren) {
  const list = [...(Array.isArray(children) ? children : []), ...(Array.isArray(metaChildren) ? metaChildren : [])];
  for (const child of list) {
    const match = NAME_RE.exec(String(child?.string ?? ""));
    if (!match) continue;
    return { uid: child.uid, value: match[1] };
  }
  return null;
}

// How to store one Name child. Never describes a props write. A Name block that already exists (direct or under
// roam/meta::) is updated where it is; a new one is a direct child. Clearing deletes every Name block (and the
// roam/meta:: block when that leaves it empty, given its uid), unless one of them has blocks nested under it.
export function namePlan(children, value, metaChildren, metaUid) {
  const current = drawingName(children, metaChildren);
  const next = String(value ?? "").trim();
  if (!next) {
    const matched = [...(Array.isArray(children) ? children : []), ...(Array.isArray(metaChildren) ? metaChildren : [])]
      .filter((child) => NAME_RE.test(String(child?.string ?? "")));
    if (!matched.length) return { action: "none" };
    if (matched.some((child) => child.hasChildren)) return { action: "refuse", reason: "Name has blocks nested under it. Move them out first." };
    const uids = matched.map((child) => child.uid);
    const meta = metaUid && Array.isArray(metaChildren) ? metaChildren : null;
    const emptied = !!meta && meta.length > 0 && meta.every((child) => uids.includes(child.uid));
    return { action: "delete", uid: uids[0], ...(uids.length > 1 ? { uids } : {}), ...(emptied ? { deleteMeta: metaUid } : {}) };
  }
  const string = `Name:: ${next}`;
  if (current && current.value === next) return { action: "none" };
  if (current) return { action: "update", uid: current.uid, string };
  return { action: "create", string };
}

// The direct children of a drawing block and, when it has a `roam/meta::` child, the children of that block. A name is
// read from the direct children first, then from the meta block (the tolerant read rule). With { nested: true } each
// Name child also carries hasChildren (one more pull each), which a clear needs.
export function nameState(pullBlock, uid, { nested = false } = {}) {
  const flag = (list) => (nested && Array.isArray(list)
    ? list.map((child) => (NAME_RE.test(String(child?.string ?? "")) && child.hasChildren === undefined ? { ...child, hasChildren: (pullBlock(child.uid)?.children?.length ?? 0) > 0 } : child))
    : list);
  const children = flag(pullBlock(uid)?.children ?? []);
  const meta = children.find((child) => isMetaString(child?.string));
  const metaChildren = meta ? flag(pullBlock(meta.uid)?.children ?? null) : null;
  return { children, metaChildren, metaUid: meta?.uid ?? null };
}

export function nameOfDrawing(pullBlock, uid) {
  const { children, metaChildren } = nameState(pullBlock, uid);
  return drawingName(children, metaChildren)?.value || "";
}
