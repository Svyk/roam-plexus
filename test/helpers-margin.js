// Fakes for the margin notes tests: an in-memory Roam (blocks, ops, Notes) and an in-memory scene env. Not a test file.
import { clipElementSpec } from "../src/model/clip.js";
import { baseElement } from "../src/model/embeds.js";
import { anchorOf, marginOf } from "../src/model/margin.js";
import { readLinks } from "../src/vendor/margin/core/index.js";

// Neutral fixtures: an essay on tea clipped from a PDF, two highlights on the clip, and a note beside it.
export const FRAC = [0.1, 0.2, 0.5, 0.25];
export const clip = (id = "clipA", over = {}) => ({
  ...clipElementSpec({ elementId: id, fileId: `f${id}`, url: "https://x/c.png", center: { x: 300, y: 150 }, width: 400, size: { width: 400, height: 200 }, pin: "pin000001", pdf: "pdfblock1", page: 2, frac: FRAC, made: 1 }),
  ...over,
});
export const HIGHLIGHTS = [
  { uid: "hltea0001", color: "yellow", text: "Green tea is steeped for two minutes at most", rects: [{ x: 0.2, y: 0.25, w: 0.2, h: 0.05 }] },
  { uid: "hlwater01", color: "blue", text: "Water just off the boil scalds the leaves", rects: [{ x: 0.3, y: 0.35, w: 0.25, h: 0.04 }] },
];
export const text = (id, t, over = {}) => ({ ...baseElement(id, "text", 700, 100, 160, 25), text: t, originalText: t, fontSize: 20, containerId: null, ...over });
export const noteText = (over = {}) => text("noteEl", "Steeping time matters more than heat", { link: "((note00001))", ...over });

// In-memory Roam: blocks by uid with children lists, the ops a plan writes, and Notes creation.
export function fakeRoam({ blocks = {}, highlights = HIGHLIGHTS, passThrough = [] } = {}) {
  const tree = new Map(Object.entries({
    drawing01: { string: "{{[[excalidraw]]}}", children: [] },
    note00001: { string: "Steeping time matters more than heat", children: [] },
    ...blocks,
  }).map(([uid, b]) => [uid, { uid, string: b.string, children: [...(b.children ?? [])] }]));
  const log = { ops: [], creates: [], reads: [] };
  let n = 0;
  const node = (uid) => {
    const b = tree.get(uid);
    return b ? { uid, string: b.string, order: 0, children: b.children.map((c, i) => ({ ...node(c), order: i })) } : null;
  };
  const roam = {
    graphName: () => "g",
    generateUid: () => `u${String(++n).padStart(8, "0")}`,
    noteTree: (uid) => { log.reads.push(uid); return node(uid); },
    passThrough: () => passThrough,
    highlightsFor: () => highlights,
    async run(ops) {
      for (const op of ops) {
        log.ops.push(op);
        if (op.op === "create") {
          tree.set(op.uid, { uid: op.uid, string: op.string, children: [] });
          const kids = tree.get(op.parent).children;
          if (op.order === "last") kids.push(op.uid); else kids.splice(op.order, 0, op.uid);
        } else if (op.op === "update") tree.get(op.uid).string = op.string;
        else if (op.op === "delete") {
          tree.delete(op.uid);
          for (const b of tree.values()) b.children = b.children.filter((c) => c !== op.uid);
        }
      }
    },
    async notesBlock(parent) {
      const found = tree.get(parent).children.find((c) => tree.get(c).string === "Notes");
      if (found) return found;
      const uid = "notes0001";
      tree.set(uid, { uid, string: "Notes", children: [] });
      tree.get(parent).children.push(uid);
      log.creates.push({ parent, string: "Notes", uid });
      return uid;
    },
    async createBlock(parent, string, uid) {
      tree.set(uid, { uid, string, children: [] });
      tree.get(parent).children.push(uid);
      log.creates.push({ parent, string, uid });
      return uid;
    },
  };
  return { roam, tree, log, node };
}

// A fake env over an in-memory scene: apply runs the scene function, as the write guard does.
export function fakeEnv({ elements, selection, answers = [], scripted = true, editor = true }) {
  const state = { scene: elements, toasts: [], applies: [], forms: [] };
  const ed = { app: { id: "app" }, drawingUid: "drawing01" };
  let k = 0;
  const env = {
    doc: null,
    need: () => (editor ? ed : null),
    all: () => state.scene,
    live: () => state.scene.filter((el) => !el.isDeleted),
    selected: () => state.scene.filter((el) => !el.isDeleted && (typeof selection === "function" ? selection(el) : selection.includes(el.id))),
    toast: (m, opts) => state.toasts.push(opts?.kind ? `${opts.kind}: ${m}` : m),
    scripted: () => scripted,
    form: async (spec) => { state.forms.push(spec); const a = answers.shift(); return a === undefined ? null : a; },
    apply: (_ed, label, next, opts) => { state.scene = typeof next === "function" ? next(state.scene) : next; state.applies.push({ label, opts }); return true; },
    newId: () => `e${++k}`,
    measure: (t, fs) => String(t).length * fs * 0.5,
  };
  return { env, state };
}


export const byId = (scene, id) => scene.find((el) => el.id === id);
export const arrowsOf = (scene) => scene.filter((el) => !el.isDeleted && marginOf(el));
export const anchorsIn = (scene) => scene.filter((el) => !el.isDeleted && anchorOf(el));
export const linksOf = (r, uid) => readLinks(r.node(uid));
