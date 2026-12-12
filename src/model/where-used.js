// Where used: which Roam blocks point at a shape, a region or the drawing itself. Pure: no DOM, no Roam, no writes.
// A target is { kind: "region" | "back" | "object" | "drawing", uid, label }. A block "uses" a target when it references the target's uid.
import { parseEmbedRef } from "./embeds.js";

export const USES_CAP = 200;

const text = (value) => (typeof value === "string" ? value : "");
const internal = (string) => text(string).trimStart().startsWith("{{[[plexus-");

// regions: [{ uid, region }] of this drawing, region from parseRegion. backOf(el) -> a flip-card back, or null.
// regionUid: a region outline that is selected (it wins over shapes). Nothing selected: the drawing and all its regions.
export function targetsFor(selection, { elements = [], regions = [], backOf = null, drawingUid = "", regionUid = null, labelOf = null } = {}) {
  const rows = (Array.isArray(regions) ? regions : []).filter((r) => r?.uid && r.region?.supported);
  const labelRegion = (row) => {
    let label = "";
    try { label = text(labelOf?.(row)); } catch { label = ""; }
    return label || "Region";
  };
  const out = [];
  const seen = new Set();
  const add = (target) => {
    if (!target?.uid || seen.has(target.uid)) return;
    seen.add(target.uid);
    out.push(target);
  };

  if (typeof regionUid === "string" && regionUid) {
    const row = rows.find((r) => r.uid === regionUid);
    add({ kind: "region", uid: regionUid, label: row ? labelRegion(row) : "Region" });
    return out;
  }

  const picked = (Array.isArray(selection) ? selection : []).filter((el) => el && !el.isDeleted);
  if (!picked.length) {
    if (drawingUid) add({ kind: "drawing", uid: drawingUid, label: "This drawing" });
    for (const row of rows) if (row.region.drawingUid === drawingUid || !drawingUid) add({ kind: "region", uid: row.uid, label: labelRegion(row) });
    return out;
  }

  const all = Array.isArray(elements) ? elements : [];
  for (const el of picked) {
    if (typeof el.customData?.plexus?.embed === "string" && parseEmbedRef(el.customData.plexus.embed)) continue;
    let back = null;
    try { back = typeof backOf === "function" ? backOf(all, el) : null; } catch { back = null; }
    if (back?.kind === "note" && back.uid) add({ kind: "back", uid: back.uid, label: "Back of the shape" });
    for (const row of rows) {
      const r = row.region;
      if (r.kind === "area" && r.ids?.length === 1 && r.ids[0] === el.id) add({ kind: "object", uid: row.uid, label: "This shape" });
    }
    for (const row of rows) {
      const r = row.region;
      const holds =
        (r.kind === "area" && r.ids?.includes(el.id) && r.ids.length > 1) ||
        ((r.kind === "frame" || r.kind === "cframe") && (r.frameId === el.id || r.frameId === el.frameId)) ||
        (r.kind === "group" && Array.isArray(el.groupIds) && el.groupIds.includes(r.groupId)) ||
        ((r.kind === "rect" || r.kind === "poly") && r.el === el.id);
      if (holds) add({ kind: "region", uid: row.uid, label: labelRegion(row) });
    }
  }
  return out;
}

// rows: [{ target, uid, string, pageTitle, order, path?, refs? }], one per (target, block). Region blocks and the target
// blocks themselves are dropped, a block is listed once per target, and the list is cut at cap.
// -> { groups: [{ target, count, pages: [{ pageTitle, rows }] }], total, capped }. total counts distinct blocks.
export function groupUses(rows, { targets = [], cap = USES_CAP } = {}) {
  const order = new Map((Array.isArray(targets) ? targets : []).map((t, i) => [t.uid, i]));
  const own = new Set(order.keys());
  const seen = new Set();
  const kept = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row.uid !== "string" || !order.has(row.target)) continue;
    if (own.has(row.uid) || internal(row.string)) continue;
    const key = `${row.target}|${row.uid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(row);
  }
  const num = (v) => (Number.isFinite(v) ? v : 0);
  kept.sort((a, b) =>
    order.get(a.target) - order.get(b.target) ||
    text(a.pageTitle).localeCompare(text(b.pageTitle)) ||
    num(a.order) - num(b.order) ||
    (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  const limit = Number.isFinite(cap) && cap > 0 ? cap : USES_CAP;
  const capped = kept.length > limit;
  const cut = capped ? kept.slice(0, limit) : kept;
  const groups = [];
  for (const row of cut) {
    let group = groups[groups.length - 1];
    if (!group || group.target.uid !== row.target) {
      group = { target: targets[order.get(row.target)], count: 0, pages: [] };
      groups.push(group);
    }
    let page = group.pages[group.pages.length - 1];
    if (!page || page.pageTitle !== text(row.pageTitle)) {
      page = { pageTitle: text(row.pageTitle), rows: [] };
      group.pages.push(page);
    }
    page.rows.push(row);
    group.count += 1;
  }
  return { groups, total: new Set(cut.map((r) => r.uid)).size, capped };
}
