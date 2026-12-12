import assert from "node:assert/strict";
import test from "node:test";

import { createAgentTools } from "../src/agent-tools.js";
import { flowchartElements, parseFlowchart } from "../src/model/flowchart.js";
import { sceneRevision } from "../src/model/agent-ops.js";

const measure = (text, size) => String(text).length * size * 0.5;
const draw = (text) => {
  let n = 0;
  return flowchartElements(parseFlowchart(text), { measure, newId: () => `e${n++}` });
};

const boxOf = (els, label) => {
  const t = els.find((el) => el.type === "text" && el.originalText === label && el.containerId);
  return els.find((el) => el.id === t.containerId);
};
const pairOf = (els, a, b) => {
  const A = boxOf(els, a);
  const B = boxOf(els, b);
  const arrows = els.filter((el) => el.type === "arrow" && [A.id, B.id].includes(el.startBinding.elementId) && [A.id, B.id].includes(el.endBinding.elementId));
  const straight = arrows.find((ar) => ar.points.length === 2);
  const bent = arrows.find((ar) => ar.points.length === 3);
  const labelOf = (ar) => els.find((el) => el.type === "text" && el.containerId === ar.id);
  return { arrows, straight, bent, labelOf };
};
const distToLine = (p, ar) => {
  const [dx, dy] = ar.points[ar.points.length - 1];
  return Math.abs((p.x - ar.x) * dy - (p.y - ar.y) * dx) / Math.hypot(dx, dy);
};
const rectsOverlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const segHitsRect = (ar, r) => {
  const [dx, dy] = ar.points[ar.points.length - 1];
  for (let i = 0; i <= 100; i++) {
    const x = ar.x + (dx * i) / 100;
    const y = ar.y + (dy * i) / 100;
    if (x > r.x && x < r.x + r.width && y > r.y && y < r.y + r.height) return true;
  }
  return false;
};

for (const dir of ["TD", "LR"]) {
  test(`${dir}: a two-way pair keeps one straight edge and sends the other round the outside with room`, () => {
    const els = draw(`flowchart ${dir}\n A[Plan] -->|go| B[Ship]\n B -->|back| A`);
    const { arrows, straight, bent, labelOf } = pairOf(els, "Plan", "Ship");
    assert.equal(arrows.length, 2);
    assert.ok(straight && bent, "one straight and one bent");
    const apex = { x: bent.x + bent.points[1][0], y: bent.y + bent.points[1][1] };
    assert.ok(distToLine(apex, straight) >= 36, `apex ${distToLine(apex, straight)} from the straight line`);
    const bl = labelOf(bent);
    const sl = labelOf(straight);
    assert.ok(Math.abs(bl.x + bl.width / 2 - apex.x) < 0.5 && Math.abs(bl.y + bl.height / 2 - apex.y) < 0.5, "label centred on the bend");
    assert.equal(rectsOverlap(bl, sl), false, "labels apart");
    assert.equal(segHitsRect(straight, bl), false, "bent label clear of the straight edge");
  });

  test(`${dir}: the edge that runs against the layout is the one that bends`, () => {
    const els = draw(`flowchart ${dir}\n A[Plan] --> B[Ship]\n B --> A`);
    const { straight, bent } = pairOf(els, "Plan", "Ship");
    const plan = boxOf(els, "Plan");
    assert.equal(straight.startBinding.elementId, plan.id);
    assert.notEqual(bent.startBinding.elementId, plan.id);
  });
}

test("long labels get more room so the two labels never touch", () => {
  const els = draw("flowchart TD\n A[Plan] -->|a rather long label here| B[Ship]\n B -->|another long label| A");
  const { straight, bent, labelOf } = pairOf(els, "Plan", "Ship");
  const apex = { x: bent.x + bent.points[1][0], y: bent.y + bent.points[1][1] };
  assert.ok(distToLine(apex, straight) >= 36);
  assert.equal(rectsOverlap(labelOf(bent), labelOf(straight)), false);
});

// ---- px_run_command reveal ----

function setup({ before = [], adds = [], viewport = { scrollX: 0, scrollY: 0, width: 1000, height: 800, zoom: 1 }, ok = true } = {}) {
  let scene = before.map((el) => ({ ...el }));
  const fits = [];
  const app = {
    getSceneElementsIncludingDeleted: () => scene,
    state: { scrollX: viewport.scrollX, scrollY: viewport.scrollY, width: viewport.width, height: viewport.height, zoom: { value: viewport.zoom } },
    scrollToContent: (target, opts) => fits.push({ target, opts }),
    updateScene() {},
    files: {},
    addFiles() {},
  };
  const scenes = { activeApp: () => app, activeUid: () => "drawA0001", measure, beforeBulk() {} };
  const host = { graphName: () => "demo", drawing: () => ({ elements: scene }), blockInfo: () => null, pageUidByTitle: () => null, pageTitleOf: () => null };
  const publicApi = {
    apiVersion: 10,
    run: async () => {
      if (!ok) return { ok: false, error: "nope" };
      scene = [...scene, ...adds.map((el) => ({ ...el }))];
      return { ok: true };
    },
  };
  let n = 0;
  const tools = Object.fromEntries(createAgentTools({
    host, publicApi, api: { data: { q: () => [] } }, scenes, guard: { guardedWrite: (a, opts) => { if (Array.isArray(opts?.next)) scene = opts.next; return true; } }, native: { selectedElementIds: () => [] },
    now: () => ++n, sleep: async () => {}, saveWaitMs: 0, win: {}, version: "9.9.9", extraToolCount: 2,
  }).map((tool) => [tool.name, tool]));
  return { tools, fits };
}
const rect = (id, x, y, extra = {}) => ({ id, type: "rectangle", x, y, width: 100, height: 60, isDeleted: false, ...extra });
const run = (s) => s.tools.px_run_command.execute({ uid: "drawA0001", id: "pack.mermaid.diagram", answers: [] });

test("a command that adds elements outside the view scrolls them into view", async () => {
  const s = setup({ before: [rect("old", 100, 100)], adds: [rect("n1", 1500, 100), { id: "t1", type: "text", x: 1500, y: 100, width: 20, height: 10, containerId: "n1", isDeleted: false }] });
  const out = await run(s);
  assert.equal(out.revealed, "ifOffscreen");
  assert.equal(s.fits.length, 1);
  assert.deepEqual(s.fits[0].target.map((el) => el.id), ["n1"]);
});

test("added elements under the 72px inset count as offscreen", async () => {
  const s = setup({ before: [rect("old", 300, 300)], adds: [rect("n1", 10, 300)] });
  const out = await run(s);
  assert.equal(out.revealed, "ifOffscreen");
  assert.equal(s.fits.length, 1);
});

test("the inset is in screen pixels: it grows in scene units when zoomed out", async () => {
  const s = setup({ before: [rect("old", 300, 300)], adds: [rect("n1", 120, 300)], viewport: { scrollX: 0, scrollY: 0, width: 1000, height: 800, zoom: 0.5 } });
  await run(s);
  assert.equal(s.fits.length, 1, "120 scene px is 60 screen px, inside the 72px inset");
  assert.ok(s.fits[0].opts.maxZoom <= 0.5, "never zooms in");
});

test("a command that adds elements inside the view does not scroll", async () => {
  const s = setup({ before: [rect("old", 100, 100)], adds: [rect("n1", 400, 300)] });
  const out = await run(s);
  assert.equal(out.revealed, "ifOffscreen");
  assert.equal(s.fits.length, 0);
});

test("an empty scene before the command fits the result", async () => {
  const s = setup({ before: [], adds: [rect("n1", 400, 300)] });
  const out = await run(s);
  assert.equal(out.revealed, "fit");
  assert.equal(s.fits.length, 1);
  assert.equal(s.fits[0].target, undefined);
  assert.equal(s.fits[0].opts.fitToContent, true);
});

test("a command that adds nothing does not scroll", async () => {
  const s = setup({ before: [rect("old", 100, 100)], adds: [] });
  const out = await run(s);
  assert.equal(out.revealed, "none");
  assert.equal(s.fits.length, 0);
});

test("a failed command does not scroll", async () => {
  const s = setup({ before: [rect("old", 100, 100)], adds: [rect("n1", 5000, 5000)], ok: false });
  const out = await run(s);
  assert.equal(out.ok, false);
  assert.equal(s.fits.length, 0);
});

test("px_draw_graph into the open drawing brings a graph placed off screen into view", async () => {
  const s = setup({ before: [rect("old", 100, 100, { width: 900, height: 600 })] });
  const rev = sceneRevision([rect("old", 100, 100, { width: 900, height: 600 })]);
  const out = await s.tools.px_draw_graph.execute({ uid: "drawA0001", expectedRevision: rev, requestId: "rv1", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.fits.length, 1, "the new graph lands right of the old content, outside the 1000px view");
  assert.ok(s.fits[0].opts.maxZoom <= 1, "never zooms in");
});

test("a command that drops new shapes on top of old ones moves them right of the old content and shows them", async () => {
  const s = setup({
    before: [rect("old", 100, 100, { width: 600, height: 400 })],
    adds: [
      { id: "fr", type: "frame", x: 200, y: 150, width: 300, height: 200, isDeleted: false },
      rect("n1", 220, 170, { frameId: "fr" }),
      { id: "t1", type: "text", x: 230, y: 180, width: 20, height: 10, containerId: "n1", frameId: "fr", isDeleted: false },
    ],
  });
  const out = await run(s);
  assert.deepEqual(out.moved, { dx: 100 + 600 + 160 - 200, dy: 100 - 150 });
  assert.equal(s.fits.length, 1, "the moved block is off the 1000px view, so it is revealed");
  const ids = s.fits[0].target.map((el) => el.id).sort();
  assert.deepEqual(ids, ["fr", "n1"]);
  assert.ok(s.fits[0].target.every((el) => el.x >= 860), "fit targets are the moved elements");
});

test("px_apply moving a shape off screen brings it into view", async () => {
  const s = setup({ before: [rect("old", 100, 100)] });
  const rev = sceneRevision([rect("old", 100, 100)]);
  const out = await s.tools.px_apply.execute({ uid: "drawA0001", expectedRevision: rev, requestId: "mv1", ops: [{ op: "move", id: "old", dx: 3000, dy: 0 }] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.fits.length, 1);
});
