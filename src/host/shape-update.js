// "Update all uses" of a graph-library shape. Finds every drawing that holds a copy, asks once, then swaps the copies for
// the current library version: the open drawing through the write guard (one undo step), closed drawings by writing
// their scene props one at a time through the shared write limiter. Runs only when the person asks.
import { countShapeInstances, replaceShapeInstances } from "../model/shape-update.js";
import { parseDrawingProps } from "../model/scene.js";
import { propsStyle } from "./nested-write.js";
import { sharedWriteLimiter } from "./write-limiter.js";

const VERIFY_STEPS = 20;
const VERIFY_MS = 50;
const liveCount = (els) => (Array.isArray(els) ? els.reduce((n, el) => n + (el && !el.isDeleted ? 1 : 0), 0) : 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Writes a scene into a closed drawing's props, keeping every other prop, and reads it back. Throws when it did not save.
export function createSceneUpdater({ api, host, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), instanceId = () => `plx${Math.random().toString(36).slice(2, 10)}` } = {}) {
  async function write(uid, elements) {
    if (!uid || typeof api?.data?.block?.update !== "function") throw new Error("[plexus] cannot write a scene here");
    const list = (Array.isArray(elements) ? elements : []).filter((el) => el && !el.isDeleted);
    if (!list.length) throw new Error("[plexus] nothing to write");
    const props = host.pullBlock(uid)?.props;
    if (!props) throw new Error("[plexus] that drawing has no saved scene");
    const { prefix } = propsStyle(props);
    const next = { ...props, [`${prefix}elements-json`]: JSON.stringify(list), [`${prefix}instance-id`]: instanceId() };
    await api.data.block.update({ block: { uid, props: next } });
    for (let i = 0; i < VERIFY_STEPS; i += 1) {
      let saved = null;
      try { saved = host.pullBlock(uid)?.props ?? null; } catch { saved = null; }
      const parsed = saved ? parseDrawingProps(saved) : null;
      if (parsed && liveCount(parsed.elements) === list.length) return true;
      await sleep(VERIFY_MS);
    }
    throw new Error("[plexus] the drawing did not save");
  }
  return { write };
}

// A named restore point on this device, taken before a write. False when the store is off or the put failed; never throws.
async function saveRestorePoint(env, drawingUid, elements, label) {
  if (typeof env.saveVersion !== "function") return false;
  try { return !!(await env.saveVersion(drawingUid, elements, label)); } catch { return false; }
}

// env: the pack env. shape: { uid, name, elements, drawings: [{ drawingUid, pageTitle }] }.
// seams (tests): writer, limiter. Resolves { updated, drawings, skipped } or null when nothing was changed.
export async function updateShapeUses(env, shape, seams = {}) {
  const { uid, name = "shape", elements: library = [] } = shape ?? {};
  if (!uid || !Array.isArray(library) || !library.length) { env.toast("That shape has no elements"); return null; }
  const ed = env.editor?.() ?? null;
  const active = ed?.app && ed.drawingUid ? ed : null;
  const writer = seams.writer ?? createSceneUpdater({ api: env.api, host: env.host });
  const limiter = seams.limiter ?? sharedWriteLimiter(env.api ?? env);

  const targets = [];
  const seen = new Set();
  for (const d of [...(active ? [{ drawingUid: active.drawingUid }] : []), ...(shape.drawings ?? [])]) {
    if (!d?.drawingUid || seen.has(d.drawingUid)) continue;
    seen.add(d.drawingUid);
    targets.push(d.drawingUid);
  }
  const read = (drawingUid) => {
    if (active && drawingUid === active.drawingUid) return env.all(active.app);
    try { return env.host.drawing(drawingUid)?.elements ?? null; } catch { return null; }
  };

  const found = [];
  let copies = 0;
  let locked = 0;
  for (const drawingUid of targets) {
    const els = read(drawingUid);
    if (!Array.isArray(els)) continue;
    const n = countShapeInstances(els, uid, library);
    locked += n.locked;
    if (n.copies) { found.push(drawingUid); copies += n.copies; }
  }
  if (!copies) { env.toast(locked ? "Those copies are locked" : "No copies of this shape to update"); return null; }

  const answer = await env.form({
    title: `Update ${plural(copies, "copy", "copies")} in ${plural(found.length, "drawing", "drawings")} to the current version?`,
    submitLabel: "Update",
    fields: [],
  });
  if (!answer) return null;

  let updated = 0;
  let drawings = 0;
  let skipped = locked;
  const label = `Update shape ${name}`;
  for (const drawingUid of found) {
    if (active && drawingUid === active.drawingUid) {
      await saveRestorePoint(env, drawingUid, env.all(active.app), `Before updating shape ${name}`);
      let result = null;
      const ok = env.apply(active, label, (current) => {
        result = replaceShapeInstances(current, uid, library, { newId: env.newId });
        return result.replaced ? result.elements : current;
      });
      if (ok && result?.replaced) { updated += result.replaced; drawings += 1; } else if (!ok) skipped += countShapeInstances(env.all(active.app), uid, library).copies;
      continue;
    }
    const els = read(drawingUid);
    const result = Array.isArray(els) ? replaceShapeInstances(els, uid, library, { newId: env.newId }) : null;
    if (!result?.replaced) continue;
    const pointLabel = `Before updating shape ${name}`;
    const kept = await saveRestorePoint(env, drawingUid, els, pointLabel);
    try {
      await limiter.run(() => writer.write(drawingUid, result.elements));
    } catch (error) {
      console.warn("[plexus] update shape uses failed", drawingUid, error);
      skipped += result.replaced;
      continue;
    }
    const before = els.filter((el) => !result.elements.includes(el));
    const keep = new Set(els.map((el) => el.id));
    if (!kept) env.remember?.(drawingUid, { label: pointLabel, before, added: result.elements.filter((el) => !keep.has(el.id)).map((el) => el.id) });
    updated += result.replaced;
    drawings += 1;
  }
  env.toast(`Updated ${plural(updated, "copy", "copies")} in ${plural(drawings, "drawing", "drawings")}${skipped ? `, ${skipped} skipped` : ""}`, skipped && !updated ? { kind: "error" } : undefined);
  return { updated, drawings, skipped };
}
