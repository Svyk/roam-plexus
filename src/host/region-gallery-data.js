// What a region gallery reads from the graph for one match run: every region row, the page titles a region block
// mentions, the attributes of its entity, the page a drawing sits on, and when a region was made. Read only. Each call
// of scan() returns fresh memos, so a run sees one consistent set of answers and nothing outlives it.

import { TREE_PATTERN, createAttrReader, normTree } from "../model/back-attrs.js";
import { refTitlesIn } from "../model/region-gallery.js";

const REGION_HEAD = /^\s*\{\{\[\[plexus-region\]\]:[^}]*\}\}/;

export function createGalleryData({ host, api = globalThis.roamAlphaAPI } = {}) {
  const pull = (pattern, lookup) => api.data.pull(pattern, lookup);
  const stringsOf = (node, out = [], root = true) => {
    if (!node) return out;
    // The region macro names plexus-region itself; that is not something the caption refers to.
    out.push(root ? String(node.string ?? "").replace(REGION_HEAD, "") : node.string);
    for (const child of node.children || []) stringsOf(child, out, false);
    return out;
  };
  return {
    scan() {
      const reader = createAttrReader({ pull, q: (query) => api.data.q(query) });
      const refs = new Map();
      const pages = new Map();
      return {
        rows: () => host.allRegionBlocks?.() ?? [],
        refsOf(uid) {
          if (refs.has(uid)) return refs.get(uid);
          const out = new Set();
          try {
            for (const text of stringsOf(normTree(pull(TREE_PATTERN, [":block/uid", uid])))) for (const t of refTitlesIn(text)) out.add(t);
          } catch { /* an unreadable region matches nothing */ }
          refs.set(uid, out);
          return out;
        },
        attrsOf: (target) => reader.read(target.kind === "page" ? { title: target.title } : { uid: target.uid }),
        pageOf(drawingUid) {
          if (!pages.has(drawingUid)) {
            let page = null;
            try { page = host.blockInfo(drawingUid)?.pageUid ?? null; } catch { page = null; }
            pages.set(drawingUid, page);
          }
          return pages.get(drawingUid);
        },
        timeOf(uid) {
          try { return pull("[:create/time]", [":block/uid", uid])?.[":create/time"] ?? 0; } catch { return 0; }
        },
        commentCounts: (uids) => host?.commentCountsOf?.(uids) ?? new Map(),
        herePage: () => Promise.resolve(host.openPageUid?.()).catch(() => null),
      };
    },
  };
}
