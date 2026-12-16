// Roam side of margin notes: note trees in the shape the shared core reads, the user's pass-through attributes, the planned
// ops run in order through the shared write limiter, and the drawing's Notes block. api is roamAlphaAPI.
import { NOTES_TITLE } from "../model/card-tools.js";
import { createClipRoam } from "./pdf-source.js";
import { sharedWriteLimiter } from "./write-limiter.js";

// Six levels of children: the note, its attribute blocks, their value and quote children, and roam/meta pass-through levels.
const LEVELS = 6;
const treePattern = () => {
  let kids = "[:block/uid :block/string :block/order]";
  for (let i = 1; i < LEVELS; i++) kids = `[:block/uid :block/string :block/order {:block/children ${kids}}]`;
  return `[:block/uid :block/string :block/order {:block/children ${kids}}]`;
};
const TREE = treePattern();
const PROXY_QUERY = "[:find ?t :where [?p :attr/proxy true] [?p :node/title ?t]]";

const many = (v) => (Array.isArray(v) ? v : v ? [v] : []);
export const nodeOf = (raw) => ({
  uid: raw?.[":block/uid"] ?? "",
  string: raw?.[":block/string"] ?? "",
  order: Number.isFinite(raw?.[":block/order"]) ? raw[":block/order"] : 0,
  children: many(raw?.[":block/children"]).map(nodeOf).sort((a, b) => a.order - b.order),
});

export function createMarginRoam(api) {
  const clip = createClipRoam(api);
  const pull = (pattern, uid) => { try { return api.data.pull(pattern, [":block/uid", uid]); } catch { return null; } };
  return {
    clip,
    graphName: () => { try { return String(api.graph?.name ?? ""); } catch { return ""; } },
    generateUid: () => api.util.generateUID(),
    // The note as the core reads it: { uid, string, order, children: [...] }, or null when the block is gone.
    noteTree(uid) {
      const raw = uid ? pull(TREE, uid) : null;
      return raw?.[":block/uid"] ? nodeOf(raw) : null;
    },
    exists: (uid) => !!(uid && pull("[:block/uid]", uid)?.[":block/uid"]),
    // Titles of the attributes the user marked as pass-through (roam/meta is the core's own fixed one).
    passThrough() {
      try { return (api.data.q(PROXY_QUERY) || []).map((r) => String(r?.[0] ?? "")).filter(Boolean); } catch { return []; }
    },
    highlightsFor: (pdfUid, page) => clip.highlightsFor(pdfUid, page),
    // The planned ops in order. Each create, update and delete is one Roam write; Roam's API has no way to group them into one
    // undo step.
    async run(ops) {
      const limiter = sharedWriteLimiter(api);
      for (const op of ops ?? []) {
        if (op.op === "create") await limiter.run(() => api.data.block.create({ location: { "parent-uid": op.parent, order: op.order ?? "last" }, block: { uid: op.uid, string: op.string } }));
        else if (op.op === "update") await limiter.run(() => api.data.block.update({ block: { uid: op.uid, string: op.string } }));
        else if (op.op === "delete") await limiter.run(() => api.data.block.delete({ block: { uid: op.uid } }));
        else throw new Error(`Unknown op ${op?.op}`);
      }
    },
    // The drawing's Notes block (where Text to block puts canvas text): found, or made on first use.
    async notesBlock(drawingUid) {
      const raw = pull("[{:block/children [:block/uid :block/string]}]", drawingUid);
      const found = many(raw?.[":block/children"]).find((c) => String(c?.[":block/string"] ?? "").trim() === NOTES_TITLE);
      if (found) return found[":block/uid"];
      const uid = api.util.generateUID();
      await sharedWriteLimiter(api).run(() => api.data.block.create({ location: { "parent-uid": drawingUid, order: "last" }, block: { uid, string: NOTES_TITLE } }));
      return uid;
    },
    async createBlock(parentUid, string, uid = api.util.generateUID()) {
      await sharedWriteLimiter(api).run(() => api.data.block.create({ location: { "parent-uid": parentUid, order: "last" }, block: { uid, string } }));
      return uid;
    },
  };
}
