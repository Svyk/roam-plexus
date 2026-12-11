import assert from "node:assert/strict";
import test from "node:test";

import { BIND_KEY, BIND_TONES, BIND_WATCH_PATTERN, readBind } from "../src/model/bind-tools.js";
import { baseElement } from "../src/model/embeds.js";
import * as bind from "../src/packs/bind.js";
import { drawingCarrierRefs } from "../src/model/ref-carrier.js";
import { openEmbedPicker } from "../src/view/embed-picker.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

const DRAWING = "drw000001";
const B1 = "blk000001";
const B2 = "blk000002";
const B3 = "blk000003";

const rect = (id, x = 20, y = 40, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 160, 80), ...extra });
const btext = (id, containerId, body, extra = {}) => ({
  ...baseElement(id, "text", 30, 50, 100, 25),
  containerId,
  text: body,
  originalText: body,
  fontSize: 20,
  lineHeight: 1.25,
  ...extra,
});

function rig({ elements = [], selection = [], blocks = {}, scripted = false, answers = [], picks = [], pickedBlock = null } = {}) {
  const store = new Map();
  const put = (uid, string, parent = null) => {
    store.set(uid, { uid, string, time: 1, children: [], parent });
    if (parent && store.has(parent)) store.get(parent).children.push(uid);
  };
  put(DRAWING, "{{[[excalidraw]]}}");
  for (const [uid, spec] of Object.entries(blocks)) {
    const s = typeof spec === "string" ? { string: spec } : spec;
    put(uid, s.string, s.parent ?? null);
  }
  for (const [uid, spec] of Object.entries(blocks)) {
    if (typeof spec === "object" && Array.isArray(spec.children)) {
      for (const c of spec.children) put(c.uid, c.string, uid);
    }
  }

  let seq = 0;
  const calls = {
    toasts: [],
    writes: [],
    blockUpdates: [],
    blockCreates: [],
    fromMarkdown: [],
    addWatch: [],
    removeWatch: [],
    opened: [],
  };
  const activeWatches = new Map(); // `${pattern}|${ident}` -> Set(fn)
  const changeListeners = [];
  const scrollListeners = [];
  const openListeners = [];
  const closeListeners = [];
  const frames = [];

  let scene = [...elements];
  let nonce = 1;
  const app = {
    state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, isLoading: false, editingTextElement: null },
    scene: { getSceneNonce: () => nonce },
    getSceneElementsIncludingDeleted: () => scene,
    onChangeEmitter: {
      on: (fn) => { changeListeners.push(fn); return () => { const i = changeListeners.indexOf(fn); if (i >= 0) changeListeners.splice(i, 1); }; },
    },
    onScrollChangeEmitter: {
      on: (fn) => { scrollListeners.push(fn); return () => { const i = scrollListeners.indexOf(fn); if (i >= 0) scrollListeners.splice(i, 1); }; },
    },
  };

  const doc = new FakeDoc();
  const win = {
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: (id) => { frames[id - 1] = null; },
    setTimeout: (fn) => { frames.push(fn); return frames.length; },
    clearTimeout: (id) => { frames[id - 1] = null; },
  };
  doc.defaultView = win;

  const pullTree = (uid) => {
    const b = store.get(uid);
    if (!b) return null;
    return {
      ":block/uid": b.uid,
      ":block/string": b.string,
      ":edit/time": b.time,
      ":block/children": b.children.map((cid, i) => {
        const c = store.get(cid);
        return { ":block/uid": c.uid, ":block/string": c.string, ":block/order": i };
      }),
    };
  };

  const fireWatch = (uid) => {
    const key = `${BIND_WATCH_PATTERN}|[:block/uid "${uid}"]`;
    const set = activeWatches.get(key);
    if (!set) return;
    const after = pullTree(uid);
    for (const fn of [...set]) fn(null, after);
  };

  const api = {
    graph: { name: "g" },
    ui: {
      mainWindow: { openBlock: ({ block }) => calls.opened.push({ sidebar: false, uid: block.uid }) },
      rightSidebar: { addWindow: ({ window: w }) => calls.opened.push({ sidebar: true, uid: w["block-uid"] }) },
    },
    data: {
      pull: (_pat, [, uid]) => pullTree(uid),
      addPullWatch: (pat, ident, fn) => {
        calls.addWatch.push({ pat, ident });
        const key = `${pat}|${ident}`;
        if (!activeWatches.has(key)) activeWatches.set(key, new Set());
        activeWatches.get(key).add(fn);
      },
      removePullWatch: (pat, ident, fn) => {
        calls.removeWatch.push({ pat, ident });
        const key = `${pat}|${ident}`;
        activeWatches.get(key)?.delete(fn);
        if (activeWatches.get(key)?.size === 0) activeWatches.delete(key);
      },
      block: {
        update: async ({ block }) => {
          calls.blockUpdates.push({ ...block });
          const b = store.get(block.uid);
          if (b) { b.string = block.string; b.time += 1; }
          fireWatch(block.uid);
          if (b?.parent) fireWatch(b.parent);
        },
        create: async ({ location, block }) => {
          const uid = block.uid || `new${String(++seq).padStart(6, "0")}`;
          calls.blockCreates.push({ parentUid: location["parent-uid"], uid, string: block.string });
          put(uid, block.string, location["parent-uid"]);
          fireWatch(location["parent-uid"]);
        },
        delete: async ({ block }) => {
          const b = store.get(block.uid);
          if (b?.parent && store.has(b.parent)) {
            store.get(b.parent).children = store.get(b.parent).children.filter((c) => c !== block.uid);
          }
          store.delete(block.uid);
        },
        fromMarkdown: async ({ location, "markdown-string": md }) => {
          calls.fromMarkdown.push({ parentUid: location["parent-uid"], order: location.order, md });
          const uids = [];
          for (const line of md.split("\n")) {
            const text = line.replace(/^\s*-\s*/, "");
            const uid = `mdk${String(++seq).padStart(6, "0")}`;
            put(uid, text, location["parent-uid"]);
            uids.push(uid);
          }
          return { uids };
        },
      },
    },
  };

  const host = {
    graphName: () => "g",
    pullBlock: (uid) => {
      const b = store.get(uid);
      if (!b) return null;
      return {
        uid: b.uid,
        string: b.string,
        children: b.children.map((cid, i) => ({ uid: cid, string: store.get(cid).string, order: i })),
      };
    },
    createBlock: async ({ parentUid, order, string, open }) => {
      const uid = `crt${String(++seq).padStart(6, "0")}`;
      calls.blockCreates.push({ parentUid, order, string, open, uid });
      put(uid, string, parentUid);
      fireWatch(parentUid);
      return uid;
    },
    deleteBlock: async (uid) => api.data.block.delete({ block: { uid } }),
    ensurePage: async (title) => {
      const uid = `pag${String(++seq).padStart(6, "0")}`;
      put(uid, title);
      return uid;
    },
  };

  const ed = { app, drawingUid: DRAWING, el: { focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }) } };
  const formQueue = [...answers];
  const pickQueue = [...picks];

  const env = {
    doc, win, api, host,
    editor: () => ed,
    need: () => ed,
    all: () => scene,
    live: () => scene.filter((e) => !e.isDeleted),
    selected: () => scene.filter((e) => selection.includes(e.id)),
    selectedIds: () => selection,
    measure: (s, f) => String(s).length * (f || 20) * 0.5,
    newId: () => `el${++seq}`,
    toast: (m) => calls.toasts.push(m),
    scripted: () => scripted,
    form: async (spec) => {
      const a = formQueue.shift();
      if (a == null) return null;
      const defaults = {};
      for (const f of spec.fields) defaults[f.key] = f.value;
      return { ...defaults, ...a };
    },
    pick: async ({ items }) => {
      const a = pickQueue.shift();
      if (a == null) return null;
      return items.find((i) => i.id === a) ?? null;
    },
    pickBlock: ({ onPick, onClose }) => {
      if (pickedBlock) onPick(pickedBlock);
      else onClose({ picked: false });
      return { close() {} };
    },
    apply: (_ed, label, next, opts = {}) => {
      calls.writes.push({ label, undo: opts.undo !== false });
      scene = typeof next === "function" ? next(scene) : next;
      nonce += 1;
      for (const fn of [...changeListeners]) fn();
      return true;
    },
    onEditorOpen: (fn) => { openListeners.push(fn); return () => { const i = openListeners.indexOf(fn); if (i >= 0) openListeners.splice(i, 1); }; },
    onEditorClose: (fn) => { closeListeners.push(fn); return () => { const i = closeListeners.indexOf(fn); if (i >= 0) closeListeners.splice(i, 1); }; },
  };

  const flush = () => {
    for (let i = 0; i < 6 && frames.length; i++) {
      const due = frames.splice(0);
      for (const fn of due) fn?.();
    }
  };
  const openEditor = () => { for (const fn of [...openListeners]) fn(ed); flush(); };
  const closeEditor = () => { for (const fn of [...closeListeners]) fn({ drawingUid: DRAWING }); flush(); };
  const emitSceneChange = () => { nonce += 1; for (const fn of [...changeListeners]) fn(); flush(); };
  const setScene = (next) => { scene = next; emitSceneChange(); };
  const setSelection = (ids) => { selection = ids; };
  const externalEdit = (uid, nextString, nextChildren = null) => {
    const b = store.get(uid);
    b.string = nextString;
    b.time += 1;
    if (nextChildren) {
      b.children = [];
      for (const c of nextChildren) put(c.uid, c.string, uid);
    }
    fireWatch(uid);
    flush();
  };

  return {
    env, app, doc, ed, calls, store, activeWatches,
    getScene: () => scene,
    setScene,
    setSelection,
    flush,
    openEditor,
    closeEditor,
    emitSceneChange,
    externalEdit,
    cmd: (cmdId) => bind.commands(env).find((r) => r.id === cmdId),
  };
}

test("pack registers all expected commands with valid hints, when clauses and labels", () => {
  const r = rig();
  const rows = bind.commands(r.env);
  assert.equal(bind.id, "bind");
  assert.equal(bind.group, "Cards");
  assert.deepEqual(rows.map((x) => x.label), [
    "Bind shape to block…",
    "Make block from shape",
    "Set status…",
    "Unbind shape",
    "Bind selection to blocks…",
    "Bound shape options…",
    "Status colours…",
  ]);
  for (const row of rows) {
    assert.ok(row.hint && row.hint.length <= 60, row.id);
    assert.ok(row.keywords.length > 0, row.id);
  }
});

test("Bind shape to block… stores plexusBind, syncs label & colour, carries the ref on close, and Unbind removes both", async () => {
  const r = rig({
    elements: [rect("s1")],
    selection: ["s1"],
    blocks: {
      [B1]: {
        string: "{{[[TODO]]}} Deploy **service**",
        children: [{ uid: "c10000001", string: "Status:: [[In progress]]" }],
      },
    },
    pickedBlock: { kind: "block", uid: B1, title: "Deploy service" },
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();

  const s1 = r.getScene().find((e) => e.id === "s1");
  const t1 = r.getScene().find((e) => e.containerId === "s1");
  assert.deepEqual(s1.customData[BIND_KEY], { uid: B1, label: "text", colour: "Status" });
  assert.equal(t1.originalText, "Deploy service");
  assert.equal(s1.backgroundColor, BIND_TONES.yellow.fill);
  assert.equal(s1.strokeColor, BIND_TONES.yellow.stroke);
  // Rewriting the drawing block while it is open closes Roam's editor, so the carrier ref is written on close instead.
  assert.equal(r.store.get(DRAWING).string, "{{[[excalidraw]]}}");
  assert.deepEqual(drawingCarrierRefs(r.getScene()), [`((${B1}))`]);
  assert.equal(r.calls.addWatch.length, 1);

  // Unbind removes plexusBind, watch, and carrier ref
  await r.cmd("unbind").run();
  r.flush();
  const s1After = r.getScene().find((e) => e.id === "s1");
  assert.equal(readBind(s1After), null);
  assert.equal(r.store.get(DRAWING).string, "{{[[excalidraw]]}}");
  assert.deepEqual(drawingCarrierRefs(r.getScene()), []);
  assert.equal(r.activeWatches.size, 0);

  stop();
});

test("Make block from shape creates a block under Notes, binds the shape, and leaves the open drawing block alone", async () => {
  const r = rig({
    elements: [rect("s1", 20, 40, { boundElements: [{ id: "t1", type: "text" }] }), btext("t1", "s1", "Audit pipeline")],
    selection: ["s1"],
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("make-block").run();
  r.flush();

  const s1 = r.getScene().find((e) => e.id === "s1");
  const b = readBind(s1);
  assert.ok(b?.uid);
  const notes = r.env.host.pullBlock(DRAWING).children.find((c) => c.string === "Notes");
  assert.ok(notes);
  assert.equal(r.store.get(b.uid).string, "Audit pipeline");
  assert.equal(r.store.get(b.uid).parent, notes.uid);
  assert.ok(!r.store.get(DRAWING).string.includes(`((${b.uid}))`), "the open drawing block is not rewritten");
  assert.ok(drawingCarrierRefs(r.getScene()).includes(`((${b.uid}))`), "the ref is carried when the drawing closes");

  stop();
});

test("two-way canvas edit writes back keeping TODO prefix and children, and echo fence prevents write loop", async () => {
  const r = rig({
    elements: [rect("s1", 20, 40, { boundElements: [{ id: "t1", type: "text" }] }), btext("t1", "s1", "Old")],
    selection: ["s1"],
    blocks: {
      [B1]: {
        string: "{{[[TODO]]}} Buy milk",
        children: [{ uid: "c10000001", string: "Status:: In progress" }],
      },
    },
    pickedBlock: { kind: "block", uid: B1, title: "Buy milk" },
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();
  const writesAfterBind = r.calls.writes.length;

  // Simulate entering text edit on bound text t1
  const t1 = r.getScene().find((e) => e.id === "t1");
  r.app.state.editingTextElement = t1;
  r.emitSceneChange();

  // User changes text and finishes editing (editingTextElement -> null)
  const editedScene = r.getScene().map((e) => (e.id === "t1" ? { ...e, text: "Buy **oat** milk", originalText: "Buy **oat** milk" } : e));
  r.app.state.editingTextElement = null;
  r.setScene(editedScene);
  await new Promise((resolve) => setImmediate(resolve));
  r.flush();

  // Block string updated keeping TODO prefix, and Status:: child stays untouched
  assert.equal(r.store.get(B1).string, "{{[[TODO]]}} Buy **oat** milk");
  assert.deepEqual(r.store.get(B1).children, ["c10000001"]);
  assert.equal(r.store.get("c10000001").string, "Status:: In progress");

  // Echo from block.update fired pull watch, and echo fence suppressed any second canvas write!
  assert.equal(r.calls.writes.length, writesAfterBind, "no echo write back to canvas");

  // Now an EXTERNAL edit in Roam arrives -> canvas DOES update!
  r.externalEdit(B1, "{{[[DONE]]}} Bought oat milk", [{ uid: "c10000001", string: "Status:: Done" }]);
  assert.equal(r.calls.writes.length, writesAfterBind + 1);
  assert.equal(r.getScene().find((e) => e.id === "t1").originalText, "Bought oat milk");
  assert.equal(r.getScene().find((e) => e.id === "s1").backgroundColor, BIND_TONES.green.fill);

  stop();
});

test("canvas edit on a block with formatting is refused: block unchanged, label restored", async () => {
  const r = rig({
    elements: [rect("s1", 20, 40, { boundElements: [{ id: "t1", type: "text" }] }), btext("t1", "s1", "Old")],
    selection: ["s1"],
    blocks: { [B1]: { string: "Ship **now**", children: [] } },
    pickedBlock: { kind: "block", uid: B1, title: "Ship now" },
  });
  const stop = bind.setup(r.env);
  r.openEditor();
  await r.cmd("bind-existing").run();
  r.flush();
  assert.equal(r.getScene().find((e) => e.id === "t1").originalText, "Ship now");

  r.app.state.editingTextElement = r.getScene().find((e) => e.id === "t1");
  r.emitSceneChange();
  const edited = r.getScene().map((e) => (e.id === "t1" ? { ...e, text: "Ship later", originalText: "Ship later" } : e));
  r.app.state.editingTextElement = null;
  r.setScene(edited);
  await new Promise((resolve) => setImmediate(resolve));
  r.flush();
  r.flush();

  assert.equal(r.store.get(B1).string, "Ship **now**");
  assert.ok(r.calls.toasts.some((m) => /cannot show/.test(m)));
  assert.equal(r.getScene().find((e) => e.id === "t1").originalText, "Ship now");
  stop();
});

test("Set status… rewrites Status:: in place (or creates one) and does not echo back as a second canvas write", async () => {
  const r = rig({
    elements: [rect("s1")],
    selection: ["s1"],
    blocks: {
      [B1]: {
        string: "Ship feature",
        children: [{ uid: "c10000001", string: "Status:: [[Todo]]" }],
      },
    },
    pickedBlock: { kind: "block", uid: B1, title: "Ship feature" },
    picks: ["Done"],
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();
  const writesBefore = r.calls.writes.length;

  await r.cmd("set-status").run();
  r.flush();

  assert.equal(r.store.get("c10000001").string, "Status:: [[Done]]");
  assert.equal(r.getScene().find((e) => e.id === "s1").backgroundColor, BIND_TONES.green.fill);
  // Exactly ONE canvas write (from Set status…), zero echo writes from pull watch
  assert.equal(r.calls.writes.length, writesBefore + 1);

  stop();
});

test("pull watches are deduplicated across shapes bound to the same uid and removed on close/unload", async () => {
  const r = rig({
    elements: [rect("s1"), rect("s2", 220, 40)],
    selection: ["s1", "s2"],
    blocks: { [B1]: { string: "Shared task", children: [] } },
    pickedBlock: { kind: "block", uid: B1, title: "Shared task" },
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();
  assert.equal(r.calls.addWatch.length, 1, "one pull watch for two shapes sharing B1");
  assert.equal(r.activeWatches.size, 1);

  // Unbind only s1 -> watch stays for s2
  r.setSelection(["s1"]);
  await r.cmd("unbind").run();
  r.flush();
  assert.equal(r.activeWatches.size, 1);

  // Close editor -> all watches removed
  r.closeEditor();
  assert.equal(r.activeWatches.size, 0);
  assert.equal(r.calls.removeWatch.length, 1);

  // Reopen -> watch restored; unload -> watch removed again
  r.openEditor();
  assert.equal(r.activeWatches.size, 1);
  stop();
  assert.equal(r.activeWatches.size, 0);
});

test("bind link dot opens block on click and sidebar on Shift+click, and cleans up on close", async () => {
  const r = rig({
    elements: [rect("s1", 100, 100)],
    selection: ["s1"],
    blocks: { [B1]: { string: "Click me", children: [] } },
    pickedBlock: { kind: "block", uid: B1, title: "Click me" },
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();

  const layer = r.doc.body.children.find((n) => /plexus-binddots/.test(n.className));
  assert.ok(layer, "bind dot layer mounted");
  const dot = layer.children[0];
  assert.ok(dot, "dot button rendered");

  // Click opens main window
  fire(dot, "click", { shiftKey: false });
  // Shift+click opens sidebar
  fire(dot, "click", { shiftKey: true });
  assert.deepEqual(r.calls.opened, [
    { sidebar: false, uid: B1 },
    { sidebar: true, uid: B1 },
  ]);

  r.closeEditor();
  assert.equal(r.doc.body.children.find((n) => /plexus-binddots/.test(n.className)), undefined);
  stop();
});

test("Bind selection to blocks… creates blocks with one fromMarkdown write and binds every shape", async () => {
  const r = rig({
    elements: [
      rect("s1", 10, 10, { boundElements: [{ id: "t1", type: "text" }] }), btext("t1", "s1", "Alpha"),
      rect("s2", 200, 10, { boundElements: [{ id: "t2", type: "text" }] }), btext("t2", "s2", "Beta"),
      rect("s3", 400, 10),
    ],
    selection: ["s1", "s2", "s3"],
    answers: [{ dest: "notes", page: "", colour: "Status" }],
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-many").run();
  r.flush();

  assert.equal(r.calls.fromMarkdown.length, 1, "one fromMarkdown call for all shapes");
  assert.equal(r.calls.fromMarkdown[0].md, "- Alpha\n- Beta\n- Shape 3");

  const b1 = readBind(r.getScene().find((e) => e.id === "s1"));
  const b2 = readBind(r.getScene().find((e) => e.id === "s2"));
  const b3 = readBind(r.getScene().find((e) => e.id === "s3"));
  assert.ok(b1?.uid && b2?.uid && b3?.uid);
  assert.equal(new Set([b1.uid, b2.uid, b3.uid]).size, 3);
  assert.equal(r.activeWatches.size, 3);
  const carried = drawingCarrierRefs(r.getScene());
  assert.ok(carried.includes(`((${b1.uid}))`) && carried.includes(`((${b2.uid}))`) && carried.includes(`((${b3.uid}))`));
  assert.ok(!r.store.get(DRAWING).string.includes("Refs in drawing"), "the open drawing block is not rewritten");

  stop();
});

test("Status colours… saves drawing option under roam/meta:: and re-applies colours to bound shapes", async () => {
  const r = rig({
    elements: [rect("s1")],
    selection: ["s1"],
    blocks: {
      [B1]: { string: "Waiting task", children: [{ uid: "c10000001", string: "Status:: Waiting" }] },
    },
    pickedBlock: { kind: "block", uid: B1, title: "Waiting task" },
    answers: [{ map: "Waiting=purple" }],
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();
  // Initially "Waiting" is unmapped -> unchanged
  assert.notEqual(r.getScene().find((e) => e.id === "s1").backgroundColor, BIND_TONES.purple.fill);

  await r.cmd("status-colours").run();
  r.flush();
  assert.equal(r.getScene().find((e) => e.id === "s1").backgroundColor, BIND_TONES.purple.fill);
  assert.equal(r.getScene().find((e) => e.id === "s1").strokeColor, BIND_TONES.purple.stroke);

  stop();
});

test("embed picker blocksOnly option searches blocks only and hides Today row", async () => {
  const doc = new FakeDoc();
  const win = { innerWidth: 1200, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = win;
  const searches = [];
  const api = {
    data: {
      async: {
        search: async (args) => {
          searches.push(args);
          return [{ ":block/uid": B2, ":block/string": "Found block" }];
        },
      },
      pull: async () => ({ ":block/page": { ":node/title": "Page" } }),
    },
  };
  let timerFn = null;
  const picks = [];
  const handle = openEmbedPicker({
    doc, api, blocksOnly: true,
    onPick: (p) => picks.push(p),
    requestFrame: (fn) => fn(),
    setTimeout: (fn) => { timerFn = fn; return 1; },
    clearTimeout: () => {},
  });
  const root = doc.body.children.find((n) => /plexus-picker/.test(n.className));
  const input = root.children[0];
  input.value = "Found";
  fire(input, "input");
  assert.ok(timerFn);
  await timerFn();
  assert.equal(searches.length, 1);
  assert.equal(searches[0]["search-pages"], false);
  assert.equal(searches[0]["search-blocks"], true);
  handle.close();
});

test("scripted Bind shape to block… binds via form with custom label mode and colour attribute", async () => {
  const r = rig({
    elements: [rect("s1", 20, 40, { boundElements: [{ id: "t1", type: "text" }] }), btext("t1", "s1", "Keep me")],
    selection: ["s1"],
    blocks: {
      [B1]: { string: "Block text", children: [{ uid: "c10000001", string: "State:: Blocked" }] },
    },
    scripted: true,
    answers: [{ uid: `((${B1}))`, label: "none", colour: "State" }],
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();

  const s1 = r.getScene().find((e) => e.id === "s1");
  assert.deepEqual(readBind(s1), { uid: B1, label: "none", colour: "State" });
  assert.equal(r.getScene().find((e) => e.id === "t1").originalText, "Keep me", "label: none keeps shape text");
  assert.equal(s1.backgroundColor, BIND_TONES.red.fill);

  stop();
});

test("Set status… creates a Status:: child when missing (leaving BT_attrStatus untouched) and Bound shape options… updates binding", async () => {
  const r = rig({
    elements: [rect("s1")],
    selection: ["s1"],
    blocks: {
      [B1]: { string: "Task", children: [{ uid: "c10000001", string: "BT_attrStatus:: Blocked" }] },
    },
    pickedBlock: { kind: "block", uid: B1, title: "Task" },
    picks: ["In progress"],
    answers: [{ label: "none", colour: "" }],
  });
  const stop = bind.setup(r.env);
  r.openEditor();

  await r.cmd("bind-existing").run();
  r.flush();
  assert.equal(r.getScene().find((e) => e.id === "s1").backgroundColor, BIND_TONES.red.fill);

  await r.cmd("set-status").run();
  r.flush();
  assert.equal(r.store.get("c10000001").string, "BT_attrStatus:: Blocked", "BT_attrStatus never mutated");
  const kids = r.env.host.pullBlock(B1).children;
  assert.ok(kids.some((c) => c.string === "Status:: In progress"), "created Status:: child");
  assert.equal(r.getScene().find((e) => e.id === "s1").backgroundColor, BIND_TONES.yellow.fill);

  await r.cmd("bind-options").run();
  r.flush();
  assert.deepEqual(readBind(r.getScene().find((e) => e.id === "s1")), { uid: B1, label: "none", colour: null });

  stop();
});

test("hot reload leaves exactly one dot layer and one pull watch", async () => {
  const r = rig({
    elements: [rect("s1", 100, 100)],
    selection: ["s1"],
    blocks: { [B1]: { string: "Live node", children: [] } },
    pickedBlock: { kind: "block", uid: B1, title: "Live node" },
  });
  const stop1 = bind.setup(r.env);
  r.openEditor();
  await r.cmd("bind-existing").run();
  r.flush();
  stop1();

  assert.equal(r.activeWatches.size, 0);
  assert.equal(r.doc.body.children.filter((n) => /plexus-binddots/.test(n.className)).length, 0);

  const stop2 = bind.setup(r.env);
  r.openEditor();
  r.flush();
  assert.equal(r.activeWatches.size, 1);
  assert.equal(r.doc.body.children.filter((n) => /plexus-binddots/.test(n.className)).length, 1);
  stop2();
  assert.equal(r.activeWatches.size, 0);
});

test("a bound text changed without an edit session writes back to the block, and block edits do not loop", async () => {
  const r = rig({
    elements: [rect("s1", 20, 40, { boundElements: [{ id: "t1", type: "text" }] }), btext("t1", "s1", "Old")],
    selection: ["s1"],
    blocks: { [B1]: { string: "{{[[TODO]]}} Buy [[Milk]]", children: [] } },
    pickedBlock: { kind: "block", uid: B1, title: "Buy milk" },
  });
  const stop = bind.setup(r.env);
  r.openEditor();
  await r.cmd("bind-existing").run();
  r.flush();
  assert.equal(r.calls.blockUpdates.length, 0, "binding writes nothing to the block");

  const scripted = r.getScene().map((e) => (e.id === "t1" ? { ...e, text: "Buy Milk today", originalText: "Buy Milk today" } : e));
  r.setScene(scripted);
  r.emitSceneChange();
  await new Promise((resolve) => setImmediate(resolve));
  r.flush();

  assert.equal(r.store.get(B1).string, "{{[[TODO]]}} Buy [[Milk]] today");
  assert.equal(r.calls.blockUpdates.length, 1);
  const writes = r.calls.writes.length;
  r.flush();
  assert.equal(r.calls.blockUpdates.length, 1, "no repeat write");
  assert.equal(r.calls.writes.length, writes, "no echo write to the canvas");

  r.externalEdit(B1, "{{[[TODO]]}} Buy oat milk", []);
  r.flush();
  assert.equal(r.getScene().find((e) => e.id === "t1").originalText, "Buy oat milk");
  assert.equal(r.calls.blockUpdates.length, 1, "block-side change is not written back");
  stop();
});

