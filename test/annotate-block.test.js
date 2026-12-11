import assert from "node:assert/strict";
import test from "node:test";

import { createBlockAnnotator } from "../src/host/annotate-block.js";

const DRAWING = "{{[[excalidraw]]}}";
const BLOCK = "blockuid1";

function setup({ string = "![alt](https://f.test/a.png)", children = [], editor = null, loaded = { dataURL: "data:image/png;base64,AA", mimeType: "image/png", width: 640, height: 480 }, picks = [], openFails = false, insertOk = true, whenOpen = true } = {}) {
  const log = { toasts: [], created: [], deleted: [], opened: [], added: [], inserted: [], states: [], picks: [] };
  const tree = new Map([[BLOCK, { uid: BLOCK, string, children: [...children] }]]);
  for (const c of children) tree.set(c.uid, { ...c, children: c.kids ?? [] });
  let n = 0;
  let current = editor;
  const host = {
    pullBlock: (uid) => { const b = tree.get(uid); return b ? { uid, string: b.string, children: b.children.map((c) => ({ uid: c.uid, string: tree.get(c.uid)?.string ?? c.string })) } : null; },
    createDrawing: async (args) => { const uid = `draw0000${++n}`; tree.set(uid, { uid, string: DRAWING, children: [] }); tree.get(args.parentUid).children.push({ uid }); log.created.push({ drawing: args, uid }); return { uid }; },
    createBlock: async ({ parentUid, string: s }) => { const uid = `blk0000${++n}`; tree.set(uid, { uid, string: s, children: [] }); tree.get(parentUid).children.push({ uid }); log.created.push({ uid, parentUid, string: s }); return uid; },
    deleteBlock: async (uid) => { log.deleted.push(uid); },
    openBlock: async (uid) => {
      if (openFails) throw new Error("no");
      log.opened.push(uid);
      current = { drawingUid: uid, app: { state: { isLoading: false } } };
    },
  };
  const env = {
    host, win: null,
    toast: (m) => log.toasts.push(m),
    editor: () => current,
    plexus: () => (whenOpen ? { whenOpen: async (uid) => { await host.openBlock(uid); return {}; } } : null),
    pick: async (spec) => { log.picks.push(spec); const p = picks.shift(); return p === undefined ? null : spec.items.find((i) => i.id === p) ?? null; },
    newId: () => "elem1",
    addFiles: (_ed, files) => { log.added.push(...files); return true; },
    insert: (_ed, label, els, opts) => { log.inserted.push({ label, els, opts }); return insertOk; },
    setAppState: (_ed, patch) => { log.states.push(patch); return true; },
  };
  const annotator = createBlockAnnotator(env, { loadImage: async () => loaded, sleep: async () => {}, now: () => 5 });
  return { env, log, tree, annotator, host };
}

test("creates a child drawing with a roam/meta:: attribute, opens it, places the locked image and starts the pen", async () => {
  const { annotator, log, tree } = setup();
  await annotator.run({ blockUid: BLOCK, index: undefined });
  assert.equal(log.created[0].drawing.parentUid, BLOCK);
  assert.deepEqual(log.created.slice(1).map((c) => c.string), ["roam/meta::", "Annotated image:: 1"]);
  assert.equal(log.created[2].parentUid, log.created[1].uid);
  assert.equal(tree.get(BLOCK).string, "![alt](https://f.test/a.png)", "the source block is untouched");
  assert.deepEqual(log.opened, [log.created[0].uid]);
  assert.equal(log.added.length, 1);
  assert.equal(log.added[0].id, "plxablockuid10");
  assert.equal(log.inserted.length, 1);
  const [img] = log.inserted[0].els;
  assert.equal(img.locked, true);
  assert.equal(img.width, 640);
  assert.equal(img.height, 480);
  assert.equal(log.inserted[0].opts.select, false);
  assert.equal(log.states[0].activeTool.type, "freedraw");
  assert.deepEqual(log.toasts, ["Draw on the image, then close the drawing"]);
  assert.deepEqual(log.deleted, []);
});

test("the meta block is created collapsed", async () => {
  const seen = [];
  const { annotator, host } = setup();
  const original = host.createBlock;
  host.createBlock = async (args) => { seen.push(args); return original(args); };
  await annotator.run({ blockUid: BLOCK });
  assert.equal(seen[0].open, false);
  assert.equal(seen[0].string, "roam/meta::");
});

test("a second annotate on the same image opens the existing drawing instead of making another", async () => {
  const { annotator, log } = setup();
  await annotator.run({ blockUid: BLOCK });
  const first = log.created[0].uid;
  log.toasts.length = 0;
  const again = setup({ children: [{ uid: "old000001", string: DRAWING, kids: [{ uid: "meta00001", string: "roam/meta::" }] }] });
  again.tree.set("meta00001", { uid: "meta00001", string: "roam/meta::", children: [{ uid: "attr00001" }] });
  again.tree.set("attr00001", { uid: "attr00001", string: "Annotated image:: 1", children: [] });
  await again.annotator.run({ blockUid: BLOCK });
  assert.equal(again.log.created.length, 0);
  assert.deepEqual(again.log.opened, ["old000001"]);
  assert.deepEqual(again.log.toasts, ["Opened the annotation of this image"]);
  assert.ok(first);
});

test("several images: one drawing per image index, asked with a list when no index is given", async () => {
  const s = "![one](https://f.test/1.png) ![two](https://f.test/2.png)";
  const picked = setup({ string: s, picks: ["1"] });
  await picked.annotator.run({ blockUid: BLOCK });
  assert.equal(picked.log.picks.length, 1);
  assert.deepEqual(picked.log.picks[0].items.map((i) => i.label), ["Image 1: one", "Image 2: two"]);
  assert.equal(picked.log.created[2].string, "Annotated image:: 2");
  const given = setup({ string: s });
  await given.annotator.run({ blockUid: BLOCK, index: 0 });
  assert.equal(given.log.picks.length, 0);
  assert.equal(given.log.created[2].string, "Annotated image:: 1");
  const cancelled = setup({ string: s, picks: [] });
  await cancelled.annotator.run({ blockUid: BLOCK });
  assert.equal(cancelled.log.created.length, 0);
});

test("refuses without a block, without an image, with a drawing open, or when the image cannot be read", async () => {
  const none = setup();
  await none.annotator.run({});
  assert.deepEqual(none.log.toasts, ["Focus a block with an image first"]);
  const plain = setup({ string: "just words" });
  await plain.annotator.run({ blockUid: BLOCK });
  assert.deepEqual(plain.log.toasts, ["That block has no image"]);
  const open = setup({ editor: { drawingUid: "x", app: {} } });
  await open.annotator.run({ blockUid: BLOCK });
  assert.deepEqual(open.log.toasts, ["Close the open drawing first"]);
  const missing = setup();
  await missing.annotator.run({ blockUid: "zzzzzzzzz" });
  assert.deepEqual(missing.log.toasts, ["Could not find that block"]);
  const unreadable = setup({ loaded: null });
  await unreadable.annotator.run({ blockUid: BLOCK });
  assert.deepEqual(unreadable.log.toasts, ["Could not read that image"]);
  assert.equal(unreadable.log.created.length, 0, "nothing is created before the image can be read");
});

test("a failed open or write removes the drawing it made and says so", async () => {
  const failOpen = setup({ openFails: true, whenOpen: false });
  await failOpen.annotator.run({ blockUid: BLOCK });
  assert.deepEqual(failOpen.log.deleted, [failOpen.log.created[0].uid]);
  assert.deepEqual(failOpen.log.toasts, ["Could not annotate that image"]);
  const failInsert = setup({ insertOk: false });
  await failInsert.annotator.run({ blockUid: BLOCK });
  assert.deepEqual(failInsert.log.deleted, [failInsert.log.created[0].uid]);
  assert.deepEqual(failInsert.log.toasts, ["Could not annotate that image"]);
});

test("a second run while one is opening is refused", async () => {
  const { annotator, log } = setup();
  const a = annotator.run({ blockUid: BLOCK });
  const b = annotator.run({ blockUid: BLOCK });
  await Promise.all([a, b]);
  assert.ok(log.toasts.includes("Annotation is opening"));
  assert.equal(log.created.filter((c) => c.drawing).length, 1);
});
