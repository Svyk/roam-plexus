// A small in-memory Roam for the library tests: pages, blocks, drawing blocks and compact plexus-shape blocks,
// the datalog queries the library code runs, pull/create/update/delete, and whenOpen. Not a test file.
import { LIBRARIES_PREFIX, LIBRARIES_QUERY, SHAPES_QUERY } from "../src/model/library-store.js";

export function fakeGraph({ original = "orig00001", device = null, openFails = false, createFails = false, outer: outerNode = null, withFromMarkdown = false, mutateMarkdownBlock = null } = {}) {
  let n = 0;
  let clock = 1000;
  const nextUid = () => `u${String(++n).padStart(8, "0")}`;
  const blocks = new Map();
  const titles = new Map();
  const drawings = new Map();
  const log = { sidebarRemoved: [], opens: [], updates: [], deleted: [], created: [], fromMarkdown: [], writeCalls: 0 };
  const state = { editor: original ? { drawingUid: original, app: null, outer: null } : null, minimized: 0 };

  const make = (uid, string, parent, { open = true, order = "last" } = {}) => {
    const id = uid || nextUid();
    blocks.set(id, { uid: id, string, parent, open, children: [], editTime: ++clock });
    if (parent && blocks.get(parent)) {
      const kids = blocks.get(parent).children;
      if (typeof order === "number" && order >= 0 && order <= kids.length) kids.splice(order, 0, id);
      else kids.push(id);
    }
    return id;
  };
  const dropBlock = (uid) => {
    const b = blocks.get(uid);
    if (!b) return;
    for (const c of [...b.children]) dropBlock(c);
    const parent = blocks.get(b.parent);
    if (parent) parent.children = parent.children.filter((c) => c !== uid);
    blocks.delete(uid);
    drawings.delete(uid);
    log.deleted.push(uid);
  };
  const seedPage = (title, shapes = []) => {
    const page = nextUid();
    blocks.set(page, { uid: page, string: "", title, parent: null, open: true, children: [], editTime: ++clock });
    titles.set(title, page);
    for (const s of shapes) {
      const name = make(nextUid(), s.name, page, { open: s.open ?? true });
      if (s.categoryLine) make(nextUid(), s.categoryLine, name);
      if (s.keywordsLine) make(nextUid(), s.keywordsLine, name);
      if (s.payloadBlock != null) {
        make(nextUid(), s.payloadBlock, name);
      } else {
        const d = make(nextUid(), "{{[[excalidraw]]}}", name);
        drawings.set(d, s.elements);
      }
    }
    return page;
  };

  const host = {
    graphName: () => "test-graph",
    pageUidByTitle: (title) => titles.get(title) ?? null,
    ensurePage: async (title) => {
      if (titles.has(title)) return titles.get(title);
      return seedPage(title);
    },
    pullBlock: (uid) => {
      const b = blocks.get(uid);
      if (!b) return null;
      return {
        uid,
        string: b.string,
        open: b.open !== false,
        editTime: b.editTime,
        children: b.children.map((c, order) => ({ uid: c, string: blocks.get(c).string, open: blocks.get(c).open !== false, order })),
      };
    },
    createBlock: async ({ parentUid, string = "", uid, open, order = "last" }) => {
      if (createFails) throw new Error("createBlock failed");
      const id = make(uid || nextUid(), string, parentUid, { open: open ?? true, order });
      log.created.push({ parentUid, uid: id, string, open });
      return id;
    },
    createDrawing: async ({ parentUid }) => ({ uid: make(nextUid(), "{{[[excalidraw]]}}", parentUid) }),
    deleteBlock: async (uid) => { dropBlock(uid); return true; },
    drawing: (uid) => (blocks.has(uid) ? { elements: drawings.get(uid) ?? [], editTime: blocks.get(uid).editTime } : null),
  };

  const q = (query, arg) => {
    if (query === LIBRARIES_QUERY) return [...titles].filter(([t]) => t.startsWith(LIBRARIES_PREFIX)).map(([t, u]) => [t, u]);
    if (query === SHAPES_QUERY) {
      const page = blocks.get(titles.get(arg));
      if (!page) return [];
      const rows = [];
      page.children.forEach((c, order) => {
        const nb = blocks.get(c);
        if (!nb) return;
        for (const d of nb.children) {
          const cb = blocks.get(d);
          if (!cb) continue;
          const s = String(cb.string ?? "");
          if (s.startsWith("```") && s.includes("plexus-shape/")) rows.push([c, nb.string, order, d, cb.editTime, "shape", ""]);
          else if (s.startsWith("{{[[excalidraw]]}}")) rows.push([c, nb.string, order, d, cb.editTime, "drawing", ""]);
          else if (s.startsWith("Category::")) rows.push([c, nb.string, order, d, cb.editTime, "category", s]);
          else if (s.startsWith("Keywords::")) rows.push([c, nb.string, order, d, cb.editTime, "keywords", s]);
        }
      });
      return rows;
    }
    return [];
  };
  const api = {
    util: { generateUID: nextUid },
    data: {
      q,
      pull: (_pattern, lookup) => {
        const uid = Array.isArray(lookup) && lookup[0] === ":block/uid" ? lookup[1] : null;
        if (!uid) return null;
        const b = blocks.get(uid);
        if (!b) return null;
        return { ":block/uid": b.uid, ":block/string": b.string, ":edit/time": b.editTime, ":block/open": b.open !== false };
      },
      page: {
        create: async ({ page }) => {
          log.writeCalls += 1;
          const uid = page.uid || nextUid();
          blocks.set(uid, { uid, string: "", title: page.title, parent: null, open: true, children: [], editTime: ++clock });
          titles.set(page.title, uid);
        },
        update: async ({ page }) => {
          log.writeCalls += 1;
          const old = [...titles].find(([, u]) => u === page.uid);
          if (old) { titles.delete(old[0]); titles.set(page.title, page.uid); blocks.get(page.uid).title = page.title; }
        },
        delete: async ({ page }) => {
          log.writeCalls += 1;
          const old = [...titles].find(([, u]) => u === page.uid);
          if (old) { titles.delete(old[0]); dropBlock(page.uid); }
        },
      },
      block: {
        create: async ({ location, block }) => {
          log.writeCalls += 1;
          if (createFails) throw new Error("block.create failed");
          const id = make(block.uid || nextUid(), block.string ?? "", location["parent-uid"], { open: block.open ?? true, order: location.order ?? "last" });
          log.created.push({ parentUid: location["parent-uid"], uid: id, string: block.string ?? "", open: block.open, order: location.order });
        },
        update: async ({ block }) => {
          log.writeCalls += 1;
          log.updates.push(block);
          const b = blocks.get(block.uid);
          if (b) {
            if (block.string !== undefined) b.string = block.string;
            if (block.open !== undefined) b.open = block.open;
            b.editTime = ++clock;
          }
        },
        delete: async ({ block }) => {
          log.writeCalls += 1;
          dropBlock(block.uid);
        },
        ...(withFromMarkdown ? {
          fromMarkdown: async ({ location, "markdown-string": md }) => {
            log.writeCalls += 1;
            log.fromMarkdown.push({ location, markdown: md });
            const parentUid = location["parent-uid"];
            const lines = String(md ?? "").split("\n");
            const items = [];
            let cur = null;
            for (let i = 0; i < lines.length; i += 1) {
              const line = lines[i];
              if (line.startsWith("- ")) {
                cur = { name: line.slice(2), children: [] };
                items.push(cur);
              } else if (cur && line.startsWith("  - ```")) {
                // Match Roam's measured behaviour: rewrite ```<lang> to ```plain text.
                const codeLines = ["```plain text"];
                i += 1;
                while (i < lines.length) {
                  const cl = lines[i].startsWith("    ") ? lines[i].slice(4) : lines[i];
                  codeLines.push(cl);
                  if (cl.trim() === "```") break;
                  i += 1;
                }
                cur.children.push(codeLines.join("\n"));
              } else if (cur && line.startsWith("  - ")) {
                cur.children.push(line.slice(4));
              }
            }
            const uids = [];
            const baseOrder = typeof location.order === "number" ? location.order : (blocks.get(parentUid)?.children.length ?? 0);
            for (let idx = 0; idx < items.length; idx += 1) {
              const item = items[idx];
              const nameText = typeof mutateMarkdownBlock === "function"
                ? mutateMarkdownBlock({ kind: "name", text: item.name, index: idx })
                : item.name;
              const topUid = make(nextUid(), nameText, parentUid, { open: true, order: baseOrder + idx });
              uids.push(topUid);
              for (let c = 0; c < item.children.length; c += 1) {
                const rawChild = item.children[c];
                const childText = typeof mutateMarkdownBlock === "function"
                  ? mutateMarkdownBlock({ kind: "child", text: rawChild, index: idx, childIndex: c, parentName: item.name })
                  : rawChild;
                make(nextUid(), childText, topUid, { open: true, order: c });
              }
            }
            return { uids };
          },
        } : {}),
      },
    },
    ui: { rightSidebar: { removeWindow: ({ window }) => log.sidebarRemoved.push(window["block-uid"]) } },
  };

  const outer = outerNode ?? {};
  outer.querySelector = (sel) => (String(sel).includes("minimize") ? { click: () => { state.minimized += 1; state.editor = null; } } : null);
  if (state.editor) state.editor.outer = outer;
  const plexus = {
    whenOpen: async (uid, opts = {}) => {
      log.opens.push({ uid, sidebar: !!opts.sidebar });
      if (openFails && uid !== original) throw new Error("Timed out");
      state.editor = { drawingUid: uid, app: uid === original ? state.app : null, outer };
      return {
        add: (elements) => {
          drawings.set(uid, [...(drawings.get(uid) ?? []), ...elements]);
          const b = blocks.get(uid);
          if (b) b.editTime = ++clock;
        },
      };
    },
  };

  state.app = device
    ? {
      library: { getLatestLibrary: async () => device.items.map((i) => ({ ...i })) },
      updateLibrary: async ({ libraryItems, merge }) => {
        device.calls.push({ libraryItems, merge });
        device.items = merge ? [...device.items, ...libraryItems] : libraryItems;
      },
    }
    : { library: undefined };
  if (state.editor) state.editor.app = state.app;
  return { host, api, plexus, state, log, blocks, titles, drawings, seedPage, editor: () => state.editor };
}
