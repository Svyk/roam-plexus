// "Remove old versions…": keeps the newest N saved versions of the open drawing (the ones "Restore an earlier version"
// lists under Saved) and deletes the rest, oldest first. Only the saved versions are touched, never the drawing itself.
export const KEEP_CHOICES = Object.freeze([5, 10, 20]);
export const DEFAULT_KEEP = 10;

// entries: the store's list for one drawing (newest first or not; t decides). Returns the entries to delete, oldest first.
export function prunePlan(entries, keep) {
  const n = Number.isInteger(keep) && keep >= 1 ? keep : DEFAULT_KEEP;
  const sorted = [...(Array.isArray(entries) ? entries : [])].filter((e) => e && Array.isArray(e.key)).sort((a, b) => a.t - b.t);
  return sorted.slice(0, Math.max(0, sorted.length - n));
}

const plural = (n) => `${n} version${n === 1 ? "" : "s"}`;

// store: { isEnabled, list, prune }. form: env.form. Returns { count, removed } or null when nothing was asked.
// A scripted run that gets no answer reports how many the default would remove and deletes nothing.
export async function removeOldVersions({ store, drawingUid, form, toast, scripted = () => false } = {}) {
  if (!drawingUid) { toast?.("Open a drawing full-screen first", { kind: "error" }); return null; }
  if (!store?.isEnabled?.()) { toast?.("Saved versions are not available here", { kind: "error" }); return null; }
  const entries = await store.list(drawingUid);
  const have = Array.isArray(entries) ? entries : [];
  if (have.length <= KEEP_CHOICES[0]) { toast?.("No old versions to remove"); return { count: 0, removed: 0 }; }
  const options = KEEP_CHOICES.map((n) => ({ value: String(n), label: `Keep the newest ${n}` }));
  const removing = (n) => prunePlan(have, n).length;
  const answer = await form({
    title: "Remove old versions",
    submitLabel: "Remove",
    fields: [{ key: "keep", type: "select", label: "Saved versions to keep", value: String(DEFAULT_KEEP), options, hint: `${plural(have.length)} saved. ${KEEP_CHOICES.map((n) => `Keep ${n}: removes ${removing(n)}`).join(". ")}.` }],
  });
  if (!answer) {
    if (scripted()) return { count: removing(DEFAULT_KEEP), removed: 0 };
    return null;
  }
  const keep = Number(answer.keep);
  const plan = prunePlan(have, KEEP_CHOICES.includes(keep) ? keep : DEFAULT_KEEP);
  if (!plan.length) { toast?.("No old versions to remove"); return { count: 0, removed: 0 }; }
  const removed = await store.prune(drawingUid, plan.map((e) => e.key));
  toast?.(removed ? `Removed ${plural(removed)}` : "Could not remove the versions", removed ? undefined : { kind: "error" });
  return { count: plan.length, removed };
}
