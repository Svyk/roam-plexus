// Wires the conflict tracker, the props pull watch and the banner to one open drawing. Returns a disposer.
import { createConflictTracker, planBringBack } from "../model/conflict.js";
import { openConflictBanner } from "../view/conflict-banner.js";

const PATTERN = "[:block/props]";
const plural = (n) => `${n} change${n === 1 ? "" : "s"}`;

export function installConflictGuard({ app, api, doc, container, zIndex, drawingUid, guard, toaster, mac = false, compare = () => null } = {}) {
  if (!app || !drawingUid || typeof app.onChangeEmitter?.on !== "function") return () => {};
  let banner = null;
  let alive = true;
  const closeBanner = () => { try { banner?.close(); } catch { /* gone */ } banner = null; };

  const live = () => (app.getSceneElementsIncludingDeleted?.() ?? []).filter((e) => e && !e.isDeleted);
  const answer = (act) => () => {
    banner = null;
    const lost = tracker.pending();
    tracker.resolve();
    if (alive && lost.length) act(lost);
  };

  const onConflict = (lost) => {
    if (!alive) return;
    if (banner) { banner.update(lost.length); return; }
    const comparer = compare();
    banner = openConflictBanner({
      doc, container, zIndex, count: lost.length,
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
  const handler = () => tracker.propsChanged();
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
