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
// roam/meta::) is updated or deleted where it is; a new one is a direct child.
export function namePlan(children, value, metaChildren) {
  const current = drawingName(children, metaChildren);
  const next = String(value ?? "").trim();
  if (!next) return current ? { action: "delete", uid: current.uid } : { action: "none" };
  const string = `Name:: ${next}`;
  if (current && current.value === next) return { action: "none" };
  if (current) return { action: "update", uid: current.uid, string };
  return { action: "create", string };
}

// The direct children of a drawing block and, when it has a `roam/meta::` child, the children of that block. A name is
// read from the direct children first, then from the meta block (the tolerant read rule).
export function nameState(pullBlock, uid) {
  const children = pullBlock(uid)?.children ?? [];
  const meta = children.find((child) => isMetaString(child?.string));
  const metaChildren = meta ? (pullBlock(meta.uid)?.children ?? null) : null;
  return { children, metaChildren };
}

export function nameOfDrawing(pullBlock, uid) {
  const { children, metaChildren } = nameState(pullBlock, uid);
  return drawingName(children, metaChildren)?.value || "";
}
