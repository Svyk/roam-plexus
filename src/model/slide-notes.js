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

// ----- the notes field in the slides panel -----

const NOTE_LINES = 60;
const NOTE_CHARS = 2000;

// The top-level note blocks as text for a plain field: one line per block. Flat is false when any block has blocks under
// it, which a plain field cannot edit without flattening them; the field then shows the text and stays read-only.
// children: [{ uid, string, children? }].
export function notesText(children) {
  const list = Array.isArray(children) ? children : [];
  const flat = list.every((c) => !(Array.isArray(c?.children) && c.children.length) && !c?.hasChildren);
  return { text: list.map((c) => String(c?.string ?? "")).join("\n"), flat, count: list.length };
}

// The writes that make the top-level note blocks match the field text. Lines are trimmed, empty lines are dropped, and
// block n becomes line n. A block that no line is left for is deleted (only when it has nothing under it). Returns
// { steps } or { refused }: steps are { action: "update", uid, string } | { action: "create", string } | { action: "delete", uid }.
export function planNotes(children, text) {
  const list = Array.isArray(children) ? children : [];
  if (!notesText(list).flat) return { refused: "Notes with blocks under them are edited in the block" };
  const lines = String(text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, NOTE_LINES).map((l) => l.slice(0, NOTE_CHARS));
  const steps = [];
  lines.forEach((line, i) => {
    const cur = list[i];
    if (!cur) steps.push({ action: "create", string: line });
    else if (String(cur.string ?? "") !== line) steps.push({ action: "update", uid: cur.uid, string: line });
  });
  for (let i = lines.length; i < list.length; i++) if (list[i]?.uid) steps.push({ action: "delete", uid: list[i].uid });
  return { steps };
}
