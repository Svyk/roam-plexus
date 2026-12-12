// Wires the conflict tracker, the props pull watch and the banner to one open drawing. Returns a disposer.
import { createConflictTracker, planBringBack } from "../model/conflict.js";
import { mergeScenes } from "../model/scene-merge.js";
import { parseDrawingProps } from "../model/scene.js";
import { openConflictBanner } from "../view/conflict-banner.js";

const PATTERN = "[:block/props]";
const plural = (n) => `${n} change${n === 1 ? "" : "s"}`;
const nonce = () => Math.floor(Math.random() * 2 ** 31);

export function formatMergeToast(stats) {
  const base = `Merged: ${stats.mine} of yours, ${stats.theirs} of theirs`;
  return stats.conflicts > 0 ? `${base}, ${stats.conflicts} picked by newest` : base;
}

function revertToSnapshot(current, snapshot, stamp = Date.now()) {
  const target = new Map();
  for (const el of snapshot) if (el?.id) target.set(el.id, el);
  const done = new Set();
  const next = [];
  for (const cur of current) {
    if (!cur?.id) continue;
    done.add(cur.id);
    const prev = target.get(cur.id);
    if (prev) {
      if (prev.version === cur.version && prev.versionNonce === cur.versionNonce && !!prev.isDeleted === !!cur.isDeleted) {
        next.push(cur);
      } else {
        next.push({ ...prev, version: Math.max(cur.version || 0, prev.version || 0) + 1, versionNonce: nonce(), updated: stamp });
      }
    } else if (!cur.isDeleted) {
      next.push({ ...cur, isDeleted: true, version: (cur.version || 0) + 1, versionNonce: nonce(), updated: stamp });
    } else {
      next.push(cur);
    }
  }
  for (const [id, prev] of target) {
    if (!done.has(id) && !prev.isDeleted) {
      next.push({ ...prev, version: (prev.version || 0) + 1, versionNonce: nonce(), updated: stamp });
    }
  }
  return next;
}

export function installConflictGuard({ app, api, doc, container, zIndex, drawingUid, guard, toaster, mac = false, compare = () => null, autoMerge = false } = {}) {
  if (!app || !drawingUid || typeof app.onChangeEmitter?.on !== "function") return () => {};
  let banner = null;
  let alive = true;
  const closeBanner = () => { try { banner?.close(); } catch { /* gone */ } banner = null; };

  const live = () => (app.getSceneElementsIncludingDeleted?.() ?? []).filter((e) => e && !e.isDeleted);
  // The last saved shared scene, read from the block props; conflictBase is the one before the change that rolled me back.
  let saved = null;
  let prevSaved = null;
  let conflictBase = null;
  const readSaved = () => {
    try {
      const raw = api?.data?.pull?.(PATTERN, [":block/uid", drawingUid]);
      const props = raw?.[":block/props"] ?? raw?.["block/props"] ?? null;
      const elements = props ? parseDrawingProps(props)?.elements : null;
      return Array.isArray(elements) ? elements : null;
    } catch { return null; }
  };
  const baseNow = () => (Array.isArray(conflictBase) ? conflictBase : tracker.base());
  const answer = (act) => () => {
    banner = null;
    const lost = tracker.pending();
    const base = baseNow();
    conflictBase = null;
    const mine = tracker.mine();
    tracker.resolve();
    if (alive && lost.length) act(lost, { base, mine });
  };

  const applyMerge = ({ base, mine }) => {
    const theirs = app.getSceneElementsIncludingDeleted?.() ?? [];
    const result = mergeScenes({ base, mine, theirs });
    const ok = guard.guardedWrite(app, { drawingUid, label: "Merge changes", next: result.elements, captureUpdate: "IMMEDIATELY", force: true });
    return { ok, result, theirs };
  };

  const onConflict = (lost) => {
    if (!alive) return;
    if (conflictBase === null && Array.isArray(prevSaved)) conflictBase = prevSaved;
    const isAuto = typeof autoMerge === "function" ? !!autoMerge() : !!autoMerge;
    if (isAuto) {
      closeBanner();
      const base = baseNow();
      conflictBase = null;
      const mine = tracker.mine();
      const theirs = app.getSceneElementsIncludingDeleted?.() ?? [];
      const theirsSnap = theirs.map((e) => (e ? { ...e } : e));
      tracker.resolve();
      const { ok, result } = applyMerge({ base, mine });
      if (!ok) {
        toaster.show("Could not merge the changes", { kind: "error" });
        return;
      }
      toaster.show(formatMergeToast(result.stats), {
        action: {
          label: "Undo",
          run: () => {
            if (!alive) return;
            const cur = app.getSceneElementsIncludingDeleted?.() ?? [];
            const reverted = revertToSnapshot(cur, theirsSnap);
            const undone = guard.guardedWrite(app, { drawingUid, label: "Undo merge", next: reverted, captureUpdate: "IMMEDIATELY", force: true });
            if (undone) {
              guard.remember?.(drawingUid, { label: "My changes before another window saved", before: lost, added: [] });
              toaster.show("Undid merge");
            }
          },
        },
      });
      return;
    }
    if (banner) { banner.update(lost.length); return; }
    const comparer = compare();
    banner = openConflictBanner({
      doc, container, zIndex, count: lost.length,
      onMerge: answer((_mine, ctx) => {
        const { ok, result } = applyMerge(ctx);
        toaster.show(ok ? formatMergeToast(result.stats) : "Could not merge the changes", ok ? undefined : { kind: "error" });
      }),
      onBringBack: answer((mine) => {
        const plan = planBringBack({ current: app.getSceneElementsIncludingDeleted?.() ?? [], lost: mine });
        const ok = guard.guardedWrite(app, { drawingUid, label: "Bring back my changes", next: plan.next, captureUpdate: "IMMEDIATELY", force: true });
        toaster.show(ok ? `Brought back ${plural(plan.count)} \u00b7 ${mac ? "Cmd" : "Ctrl"}+Z undoes` : "Could not bring them back", ok ? undefined : { kind: "error" });
      }),
      onKeep: answer((mine) => {
        guard.remember(drawingUid, { label: "My changes before another window saved", before: mine, added: [] });
        toaster.show("Kept theirs \u00b7 Restore an earlier version brings yours back");
      }),
      onCompare: typeof comparer === "function" ? () => {
        const mine = tracker.pending();
        const theirs = live();
        const plan = planBringBack({ current: app.getSceneElementsIncludingDeleted?.() ?? [], lost: mine });
        comparer({ mine: plan.next.filter((e) => e && !e.isDeleted), theirs, drawingUid });
      } : undefined,
    });
  };

  const tracker = createConflictTracker({ onConflict });
  const ident = `[:block/uid "${String(drawingUid).replace(/["\\]/g, "")}"]`;
  const handler = () => {
    prevSaved = saved;
    saved = readSaved();
    tracker.propsChanged();
  };
  saved = readSaved();
  let watching = false;
  try {
    if (typeof api?.data?.addPullWatch === "function") { api.data.addPullWatch(PATTERN, ident, handler); watching = true; }
  } catch (error) { console.warn("[plexus] conflict watch failed", error); }
  let off = null;
  try { off = app.onChangeEmitter.on(() => tracker.observe(app.getSceneElementsIncludingDeleted?.() ?? [])); } catch { off = null; }
  tracker.observe(app.getSceneElementsIncludingDeleted?.() ?? []);

  return () => {
    alive = false;
    closeBanner();
    if (typeof off === "function") { try { off(); } catch { /* ignore */ } }
    if (watching) { try { api.data.removePullWatch(PATTERN, ident, handler); } catch { /* already gone */ } }
  };
}
