// Slide notes live as child blocks of a frame's region block. A region of kind "cframe" is preferred over "frame",
// and one that already has children over one that has none. Pure: the caller supplies the block reader.
const KIND_RANK = { cframe: 0, frame: 1 };

// The region block that holds a frame's notes. regions: [{ uid, region }] as host.regionsOf returns them.
// childCount(uid) gives how many children a region block has.
export function notesRegionFor(regions, frameId, childCount = () => 0) {
  const cands = (Array.isArray(regions) ? regions : [])
    .filter((r) => r?.region?.supported && (r.region.kind === "cframe" || r.region.kind === "frame") && r.region.frameId === frameId)
    .sort((a, b) => KIND_RANK[a.region.kind] - KIND_RANK[b.region.kind]);
  return cands.find((r) => (childCount(r.uid) || 0) > 0) ?? cands[0] ?? null;
}

// The notes under one block as outline nodes { string, heading: 0, children }. An empty block is left out and its children move up.
// pullBlock(uid) returns { children: [{ uid, string }] }. Depth and total count are capped so a huge notes tree stays cheap.
export function notesNodes(pullBlock, uid, { depth = 4, cap = 200 } = {}) {
  let left = cap;
  const walk = (parentUid, level) => {
    if (level > depth || left <= 0) return [];
    const kids = pullBlock(parentUid)?.children ?? [];
    const out = [];
    for (const kid of kids) {
      if (left <= 0) break;
      const string = String(kid?.string ?? "").trim();
      left -= 1;
      const children = kid?.uid ? walk(kid.uid, level + 1) : [];
      if (!string) out.push(...children);
      else out.push({ string, heading: 0, children });
    }
    return out;
  };
  return walk(uid, 1);
}
