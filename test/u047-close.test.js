import assert from "node:assert/strict";
import test from "node:test";

import { createAgentTools } from "../src/agent-tools.js";
import { sceneRevision } from "../src/model/agent-ops.js";

const measure = (t, s) => t.length * s * 0.5;

function setup({ open = "drawA0001", closeResult = true, noCloser = false, hold = false, sleep = async () => {} } = {}) {
  let scene = [];
  let current = open;
  const calls = { close: 0, whenOpen: [], made: [], mind: [] };
  const app = { getSceneElementsIncludingDeleted: () => scene, files: {}, addFiles() {} };
  const scenes = { activeApp: () => (current ? app : null), activeUid: () => current, measure, beforeBulk() {} };
  const guard = { guardedWrite: (a, opts) => { scene = opts.next; return true; } };
  const host = { graphName: () => "demo", drawing: () => (hold ? { elements: [{ id: "zz" }] } : { elements: scene }), blockInfo: () => null, pageUidByTitle: (t) => (t === "Plant map" ? "page00001" : null), pageTitleOf: () => null };
  const publicApi = {
    apiVersion: 10,
    create: async (a) => { calls.made.push(a); return { uid: "new000001", pageUid: "page00001" }; },
    whenOpen: async (uid) => { calls.whenOpen.push([uid, calls.close]); current = uid; scene = []; return {}; },
  };
  const closeEditor = async () => { calls.close += 1; if (closeResult) { current = null; scene = []; } return closeResult; };
  const mindMap = async (args) => { calls.mind.push(args); return { ok: true, drawingUid: "map000001", rootUid: "root00001", nodes: 3, layout: "right" }; };
  let n = 0;
  const tools = Object.fromEntries(createAgentTools({
    host, publicApi, api: { data: { q: () => [] } }, scenes, guard, native: { selectedElementIds: () => [] },
    now: () => ++n, sleep, saveWaitMs: 100, win: {}, version: "9.9.9", extraToolCount: 2, mindMap,
    ...(noCloser ? {} : { closeEditor }),
  }).map((tool) => [tool.name, tool]));
  return { tools, calls };
}

const NODES = { nodes: [{ id: "a", label: "Mix" }, { id: "b", label: "Fill" }], edges: [{ from: "a", to: "b" }] };
const graph = (s) => s.tools.px_draw_graph.execute({ create: { name: "Next" }, requestId: "r1", ...NODES });

test("px_draw_graph create closes the open drawing first and says which", async () => {
  const s = setup();
  const out = await graph(s);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.calls.close, 1);
  assert.equal(out.closed, "drawA0001");
  assert.equal(out.created, true);
  assert.deepEqual(s.calls.made, [{ title: "Next" }]);
});

test("a held write lock on the open drawing makes create busy and nothing closes", async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const s = setup({ hold: true, sleep: () => gate });
  const pending = s.tools.px_apply.execute({ uid: "drawA0001", expectedRevision: sceneRevision([]), requestId: "w1", ops: [{ op: "add", element: { id: "x", type: "rectangle", x: 0, y: 0, label: "X" } }] });
  await new Promise((resolve) => setImmediate(resolve));
  const out = await graph(s);
  release();
  await pending;
  assert.equal(out.ok, false);
  assert.equal(out.code, "BUSY");
  assert.equal(out.error, "busy");
  assert.equal(s.calls.close, 0);
  assert.deepEqual(s.calls.made, []);
});

test("a drawing that will not close leaves create refused with nothing made", async () => {
  const s = setup({ closeResult: false });
  const out = await graph(s);
  assert.equal(out.ok, false);
  assert.equal(out.code, "BUSY");
  assert.equal(out.error, "another-drawing-open");
  assert.match(out.message, /could not be closed/);
  assert.equal(s.calls.close, 1);
  assert.deepEqual(s.calls.made, []);
});

test("without closeEditor the refusal stays", async () => {
  const s = setup({ noCloser: true });
  const out = await graph(s);
  assert.equal(out.ok, false);
  assert.equal(out.error, "another-drawing-open");
  assert.deepEqual(s.calls.made, []);
});

test("px_create_drawing without ops or template needs no close", async () => {
  const s = setup();
  const out = await s.tools.px_create_drawing.execute({ page: "Plant map" });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.calls.close, 0);
  assert.equal(out.closed, undefined);
});

test("px_create_drawing with ops closes the open drawing and reports it", async () => {
  const s = setup();
  const out = await s.tools.px_create_drawing.execute({ page: "Plant map", ops: [{ op: "add", element: { id: "a", type: "rectangle", x: 0, y: 0, label: "A" } }] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.calls.close, 1);
  assert.equal(out.closed, "drawA0001");
});

test("px_open_drawing of another drawing closes the open one, then opens", async () => {
  const s = setup();
  const out = await s.tools.px_open_drawing.execute({ uid: "drawB0001" });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.calls.close, 1);
  assert.deepEqual(s.calls.whenOpen, [["drawB0001", 1]]);
  assert.equal(out.closed, "drawA0001");
});

test("px_open_drawing of the drawing already open closes nothing", async () => {
  const s = setup();
  const out = await s.tools.px_open_drawing.execute({ uid: "drawA0001" });
  assert.equal(out.ok, true);
  assert.equal(s.calls.close, 0);
});

test("px_mindmap closes the open drawing first", async () => {
  const s = setup();
  const out = await s.tools.px_mindmap.execute({ blockUid: "block0001" });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.calls.close, 1);
  assert.equal(s.calls.mind.length, 1);
  assert.equal(out.closed, "drawA0001");
});
