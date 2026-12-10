// A small in-memory Roam for the library tests: pages, blocks, drawing blocks with elements, the datalog queries the
// library code runs, and the public API call whenOpen that fills a drawing. Not a test file (no .test.js suffix).
import { LIBRARIES_PREFIX, LIBRARIES_QUERY, SHAPES_QUERY } from "../src/model/library-store.js";

export function fakeGraph({ original = "orig00001", device = null, openFails = false, outer: outerNode = null } = {}) {
  let n = 0;
  let clock = 1000;
  const nextUid = () => `u${String(++n).padStart(8, "0")}`;
  const blocks = new Map();
  const titles = new Map();
  const drawings = new Map();
  const log = { sidebarRemoved: [], opens: [], updates: [], deleted: [] };
  const state = { editor: original ? { drawingUid: original, app: null, outer: null } : null, minimized: 0 };

  const make = (uid, string, parent) => {
    blocks.set(uid, { uid, string, parent, children: [], editTime: ++clock });
    if (parent && blocks.get(parent)) blocks.get(parent).children.push(uid);
    return uid;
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
    blocks.set(page, { uid: page, string: "", title, parent: null, children: [], editTime: ++clock });
    titles.set(title, page);
    for (const s of shapes) {
      const name = make(nextUid(), s.name, page);
      const d = make(nextUid(), "{{[[excalidraw]]}}", name);
      drawings.set(d, s.elements);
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
      return { uid, string: b.string, editTime: b.editTime, children: b.children.map((c, order) => ({ uid: c, string: blocks.get(c).string, order })) };
    },
    createBlock: async ({ parentUid, string = "" }) => make(nextUid(), string, parentUid),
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
        for (const d of nb.children) if (blocks.get(d).string.startsWith("{{[[excalidraw]]}}")) rows.push([c, nb.string, order, d, blocks.get(d).editTime]);
      });
      return rows;
    }
    return [];
  };
  const api = {
    data: {
      q,
      page: {
        update: async ({ page }) => {
          const old = [...titles].find(([, u]) => u === page.uid);
          if (old) { titles.delete(old[0]); titles.set(page.title, page.uid); blocks.get(page.uid).title = page.title; }
        },
        delete: async ({ page }) => {
          const old = [...titles].find(([, u]) => u === page.uid);
          if (old) { titles.delete(old[0]); dropBlock(page.uid); }
        },
      },
      block: { update: async ({ block }) => { log.updates.push(block); const b = blocks.get(block.uid); if (b) b.string = block.string; } },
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
