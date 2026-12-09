import { bump } from "./elements.js";

// Safety net for the write seam: repairs references that point at nothing. Pure; one pass builds an id map, one pass
// looks for broken elements. Returns the same array instance when nothing is broken. Never touches deleted elements,
// containerId, frameId or groupIds.

const dead = (el) => !el || el.isDeleted;

function boundOk(entry, owner, target) {
  if (dead(target)) return false;
  if (entry.type === "arrow") return target.type === "arrow";
  if (entry.type === "text") return target.type === "text" && target.containerId === owner.id;
  return true;
}

export function healRefs(elements) {
  if (!Array.isArray(elements) || !elements.length) return elements;
  const byId = new Map();
  for (const el of elements) if (el && el.id !== undefined) byId.set(el.id, el);
  let out = null;
  for (let i = 0; i < elements.length; i += 1) {
    const el = elements[i];
    if (!el || el.isDeleted) continue;
    const patch = {};
    if (Array.isArray(el.boundElements) && el.boundElements.length) {
      const kept = el.boundElements.filter((b) => b && boundOk(b, el, byId.get(b.id)));
      if (kept.length !== el.boundElements.length) patch.boundElements = kept.length ? kept : null;
    }
    if (el.type === "arrow") {
      if (el.startBinding && dead(byId.get(el.startBinding.elementId))) patch.startBinding = null;
      if (el.endBinding && dead(byId.get(el.endBinding.elementId))) patch.endBinding = null;
    }
    if (Object.keys(patch).length) {
      if (!out) out = elements.slice();
      out[i] = bump(el, patch);
    }
  }
  return out ?? elements;
}
