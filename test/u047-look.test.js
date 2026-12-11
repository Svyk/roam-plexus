import assert from "node:assert/strict";
import test from "node:test";

import { createAgentTools } from "../src/agent-tools.js";
import { GUIDE_BUDGET, TOPIC_NAMES, TOPICS } from "../src/model/agent-guide.js";
import { sceneRevision } from "../src/model/agent-ops.js";
import { baseElement } from "../src/model/embeds.js";

const rect = (id, x = 0, y = 0, w = 100, h = 50) => baseElement(id, "rectangle", x, y, w, h);

function setup({ elements = [rect("a"), rect("b", 200)], state = null, pngBytes = 4, noScroll = false, open = "draw00001" } = {}) {
  let current = open;
  let scene = elements;
  const scrolls = [];
  const updates = [];
  const exports = [];
  const app = {
    getSceneElementsIncludingDeleted: () => scene,
    state,
    updateScene: (u) => updates.push(u),
    ...(noScroll ? {} : { scrollToContent: (target, opts) => scrolls.push({ target, opts }) }),
  };
  const scenes = { activeApp: () => (current ? app : null), activeUid: () => current, measure: (t, s) => t.length * s * 0.5, beforeBulk() {} };
  const guard = { guardedWrite: (a, opts) => { scene = opts.next; return true; } };
  const publicApi = {
    commands: () => [],
    run: async () => ({ ok: true }),
    scene: () => ({ exportPng: async (ids, opts) => { exports.push({ ids, opts }); return new Blob([new Uint8Array(pngBytes).fill(7)], { type: "image/png" }); } }),
    create: async () => ({ uid: "new000001", pageUid: "pnew" }),
    whenOpen: async (uid) => { current = uid; return {}; },
  };
  let t = 1;
  const tools = Object.fromEntries(createAgentTools({ host: { drawing: () => null }, publicApi, api: { data: { q: () => [] } }, scenes, guard, native: { selectedElementIds: () => ["a"] }, now: () => t++, sleep: async () => {}, saveWaitMs: 200 }).map((x) => [x.name, x]));
  return { tools, scrolls, updates, exports, get scene() { return scene; } };
}

const applyOps = (s, id, ops) => s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: id, ops });

test("px_look returns a model image, size, element count and problem counts, no dataUrl", async () => {
  const s = setup({ elements: [rect("a"), rect("b", 50, 20)] });
  const out = await s.tools.px_look.execute({});
  assert.equal(out.ok, true);
  assert.equal(out.modelImages.length, 1);
  assert.equal(out.modelImages[0].mimeType, "image/png");
  assert.equal(out.modelImages[0].data, Buffer.from([7, 7, 7, 7]).toString("base64"));
  assert.ok(!("dataUrl" in out));
  assert.equal(out.elements, 2);
  assert.deepEqual(out.problems, [{ code: "OVERLAP", count: 1 }]);
  assert.ok(out.width > 0 && out.height > 0);
  assert.equal(s.tools.px_look.readOnly, true);
  assert.equal(s.exports[0].opts.theme, "light");
});

test("px_look area new looks at what the last px_apply added", async () => {
  const s = setup();
  assert.equal((await s.tools.px_look.execute({ area: "new" })).code, "BAD_INPUT");
  const r = await applyOps(s, "n1", [{ op: "add", element: { id: "z", type: "rectangle", x: 0, y: 200, label: "New" } }]);
  const out = await s.tools.px_look.execute({ area: "new", theme: "dark" });
  assert.equal(out.ok, true);
  assert.ok(s.exports.at(-1).ids.includes(r.created[0].id));
  assert.equal(s.exports.at(-1).opts.theme, "dark");
});

test("px_look keeps the picture under 1.2 MB of base64", async () => {
  const s = setup({ pngBytes: 1_000_000 });
  const out = await s.tools.px_look.execute({});
  assert.equal(out.ok, false);
  assert.equal(out.code, "TOO_LARGE");
});

test("px_look refuses a drawing that is not open", async () => {
  const s = setup();
  assert.equal((await s.tools.px_look.execute({ uid: "other0001" })).code, "NOT_OPEN");
});

test("px_create_drawing with ops clears the selection and fits the content (zoom 0.3 to 1.2)", async () => {
  const s = setup({ elements: [], open: null });
  const out = await s.tools.px_create_drawing.execute({ name: "Fit me", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0, label: "A" } }] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.scrolls.length, 1);
  assert.deepEqual([s.scrolls[0].opts.fitToContent, s.scrolls[0].opts.minZoom, s.scrolls[0].opts.maxZoom], [true, 0.3, 1.2]);
  assert.deepEqual(s.updates.at(-1).appState.selectedElementIds, {});
});

test("px_apply scrolls only when an added element is outside the view, and never zooms in", async () => {
  const state = { scrollX: 0, scrollY: 0, zoom: { value: 0.8 }, width: 800, height: 600 };
  const s = setup({ state });
  await applyOps(s, "v1", [{ op: "add", element: { type: "rectangle", x: 10, y: 10, label: "In view" } }]);
  assert.equal(s.scrolls.length, 0);
  await applyOps(s, "v2", [{ op: "add", element: { type: "rectangle", x: 5000, y: 10, label: "Far" } }]);
  assert.equal(s.scrolls.length, 1);
  assert.equal(s.scrolls[0].opts.maxZoom, 0.8);
  assert.equal(s.scrolls[0].target.length, 1);
  const quiet = setup({ state, noScroll: true });
  assert.equal((await applyOps(quiet, "v3", [{ op: "add", element: { type: "rectangle", x: 5000, y: 0 } }])).ok, true);
  const dry = setup({ state });
  await dry.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(dry.scene), requestId: "d1", dryRun: true, ops: [{ op: "add", element: { type: "rectangle", x: 5000, y: 0 } }] });
  assert.equal(dry.scrolls.length, 0);
});

test("saved: waits up to 5 s by default and reports pending, not unsaved, when the stored props lag", async () => {
  const waits = [];
  let scene = [rect("a")];
  const app = { getSceneElementsIncludingDeleted: () => scene };
  const apply = createAgentTools({
    host: { drawing: () => ({ elements: [rect("zzz")] }) },
    publicApi: {},
    scenes: { activeApp: () => app, activeUid: () => "d1", beforeBulk() {} },
    guard: { guardedWrite: (a, o) => { scene = o.next; return true; } },
    native: {},
    sleep: async (ms) => { waits.push(ms); },
  }).find((x) => x.name === "px_apply");
  const out = await apply.execute({ uid: "d1", expectedRevision: sceneRevision(scene), requestId: "p1", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  assert.equal(out.saved, "pending");
  assert.match(out.message, /within a few seconds/);
  assert.equal(waits.length, 50);
});

test("guide: graph, mindmap and charts-tables topics, px_look rule, correct mermaid claim, under budget", () => {
  for (const name of ["graph", "mindmap", "charts-tables"]) assert.ok(TOPIC_NAMES.includes(name), name);
  assert.match(TOPICS.import.text, /pack\.mermaid\.diagram/);
  assert.match(TOPICS["charts-tables"].text, /pack\.generate\.chart/);
  assert.match(TOPICS["charts-tables"].text, /pack\.paste\.table/);
  assert.match(TOPICS.rules.text, /px_look/);
  assert.match(TOPICS["first-drawing"].text, /px_draw_graph/);
  assert.match(TOPICS.errors.text, /pending/);
  let total = 0;
  for (const name of TOPIC_NAMES) total += TOPICS[name].text.length + TOPICS[name].title.length;
  assert.ok(total < GUIDE_BUDGET);
});

test("every px tool the guide names exists", () => {
  const names = new Set(createAgentTools({}).map((t) => t.name));
  const later = new Set(["px_draw_graph", "px_mindmap"]); // TODO: drop once the graph and mindmap tools are merged
  for (const topic of Object.values(TOPICS)) {
    for (const m of topic.text.matchAll(/\bpx_[a-z_]+/g)) assert.ok(names.has(m[0]) || later.has(m[0]), m[0]);
  }
});
