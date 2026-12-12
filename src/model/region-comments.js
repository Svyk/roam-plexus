// Pure model for Roam native block comments on regions: Datalog query, count mapping, badge labels, and matching a
// selected canvas element to its region block. Pure: no DOM, no Roam API.

// Live Roam stores block comments under `[[roam/comments]]` > `[[Date]]` > `[[Author]]` > `((target-uid))` > reply.
// One batched query returns [targetUid, threadUid, replyUid] for every reply on any of the given block uids.
export const REGION_COMMENTS_QUERY =
  '[:find ?tuid ?cuid ?ruid :in $ [?tuid ...] :where [?t :block/uid ?tuid] [?c :block/refs ?t] [?c :block/parents ?rc] [?rc :block/string "[[roam/comments]]"] [?c :block/uid ?cuid] [?c :block/children ?r] [?r :block/uid ?ruid]]';

// Maps Datalog rows ([targetUid, threadUid, replyUid] or [targetUid, replyUid]) -> Map<targetUid, { count, threadUids }>.
export function mapCommentCounts(rows) {
  const byTarget = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const tuid = typeof row[0] === "string" ? row[0] : "";
    const cuid = row.length >= 3 && typeof row[1] === "string" ? row[1] : "";
    const ruid = typeof row[row.length >= 3 ? 2 : 1] === "string" ? row[row.length >= 3 ? 2 : 1] : "";
    if (!tuid || !ruid) continue;
    let entry = byTarget.get(tuid);
    if (!entry) {
      entry = { replies: new Set(), threads: new Set() };
      byTarget.set(tuid, entry);
    }
    entry.replies.add(ruid);
    if (cuid) entry.threads.add(cuid);
  }
  const out = new Map();
  for (const [tuid, entry] of byTarget) {
    out.set(tuid, { count: entry.replies.size, threadUids: [...entry.threads] });
  }
  return out;
}

// Badge text for a region's comment count: "" for 0, "1 comment", "2 comments".
export function commentBadgeText(count) {
  const n = Number(count) || 0;
  if (n <= 0) return "";
  return n === 1 ? "1 comment" : `${n} comments`;
}

// Finds the region row matching the current canvas selection (or an explicit regionUid).
// Prefers an exact selection match for area regions before a broader containing region.
export function selectedRegionForComment(selection, { regions = [], regionUid = null } = {}) {
  const rows = (Array.isArray(regions) ? regions : []).filter((r) => r?.uid && r.region?.supported);
  if (typeof regionUid === "string" && regionUid) {
    return rows.find((r) => r.uid === regionUid) ?? { uid: regionUid, region: null };
  }
  const picked = (Array.isArray(selection) ? selection : []).filter((el) => el && !el.isDeleted);
  if (!picked.length || !rows.length) return null;
  const pickedIds = new Set(picked.map((el) => el.id));

  // Exact match: an area region whose ids equal the selected ids, or a selected frame matching a frame/cframe region.
  for (const row of rows) {
    const r = row.region;
    if (r.kind === "area" && r.ids?.length === pickedIds.size && r.ids.every((id) => pickedIds.has(id))) return row;
    if ((r.kind === "frame" || r.kind === "cframe") && picked.length === 1 && r.frameId === picked[0].id) return row;
    if ((r.kind === "rect" || r.kind === "poly") && picked.length === 1 && r.el === picked[0].id) return row;
  }

  // Broader match: any region containing all selected elements.
  for (const row of rows) {
    const r = row.region;
    const holdsAll = picked.every((el) =>
      (r.kind === "area" && r.ids?.includes(el.id)) ||
      ((r.kind === "frame" || r.kind === "cframe") && (r.frameId === el.id || r.frameId === el.frameId)) ||
      (r.kind === "group" && Array.isArray(el.groupIds) && el.groupIds.includes(r.groupId)) ||
      ((r.kind === "rect" || r.kind === "poly") && r.el === el.id));
    if (holdsAll) return row;
  }

  return null;
}
