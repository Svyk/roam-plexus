import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { elementBounds } from "../src/model/scene.js";
import {
  CURVE_TOLERANCE, arcSegments, catmullRomRing, combineRings, diamondRing, elementToRing, regionArea, roundedRectCurveRing, smoothEllipseRing,
} from "../src/model/polygon-tools.js";
import { LAYOUT_ROUTINGS, algorithmOf, algorithmOptions, layoutOptions, planLayout, styledConnection } from "../src/model/layout-tools.js";
import * as shapes from "../src/packs/shapes.js";
import * as layout from "../src/packs/layout.js";

const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const arrow = (id, a, b, extra = {}) => ({
  ...baseElement(id, "arrow", 0, 0, 10, 0), points: [[0, 0], [10, 0]], startArrowhead: null, endArrowhead: "arrow", elbowed: false,
  startBinding: { elementId: a, focus: 0, gap: 4 }, endBinding: { elementId: b, focus: 0, gap: 4 }, ...extra,
});
const maxRadialError = (ring, cx, cy, rx, ry) => Math.max(...ring.map(([x, y]) => Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry)));

// ---- SCR-63 true curve sampling ----

test("curve sampling: segment count grows with radius so the chord error stays under the tolerance", () => {
  const small = arcSegments(10, Math.PI * 2);
  const big = arcSegments(1000, Math.PI * 2);
  assert.ok(big > small);
  const r = 500;
  const n = arcSegments(r, Math.PI * 2);
  assert.ok(r * (1 - Math.cos(Math.PI / n)) <= CURVE_TOLERANCE + 1e-9);
});

test("curve sampling: a big ellipse ring stays within tolerance of the true ellipse; rounded rectangle corners curve", () => {
  const ring = smoothEllipseRing(0, 0, 800, 400);
  assert.ok(ring.length > 48);
  const mids = ring.map((p, i) => { const q = ring[(i + 1) % ring.length]; return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; });
  assert.ok(maxRadialError(mids, 0, 0, 800, 400) <= CURVE_TOLERANCE * 2 + 1e-6);
  const rr = roundedRectCurveRing(0, 0, 400, 200, 40);
  assert.ok(rr.length > 24);
  const d = diamondRing(0, 0, 200, 200, { type: 2 });
  assert.ok(d.length > 4);
  const el = rect("r", 0, 0, 400, 200, { roundness: { type: 3 } });
  assert.ok(elementToRing(el).length > 24);
});

test("curve sampling: a smooth closed line follows its spline instead of the raw points", () => {
  const pts = [[0, 0], [100, 0], [100, 100], [0, 100]];
  const ring = catmullRomRing(pts, true);
  assert.ok(ring.length > pts.length * 4);
  const line = { ...baseElement("l", "line", 0, 0, 100, 100), points: [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], roundness: { type: 2 } };
  assert.ok(elementToRing(line).length > 16);
});

test("boolean union of two overlapping circles keeps a near-true area", () => {
  const a = elementToRing({ ...baseElement("a", "ellipse", 0, 0, 200, 200) });
  const b = elementToRing({ ...baseElement("b", "ellipse", 100, 0, 200, 200) });
  const region = combineRings([a, b], "union");
  const r = 100;
  const lens = 2 * r * r * Math.acos(0.5) - 50 * Math.sqrt(4 * r * r - 100 * 100);
  const truth = 2 * Math.PI * r * r - lens;
  assert.ok(Math.abs(regionArea(region) - truth) / truth < 0.01);
  const fine = combineRings([elementToRing({ ...baseElement("a", "ellipse", 0, 0, 200, 200) }, { tolerance: 0.05 }), elementToRing({ ...baseElement("b", "ellipse", 100, 0, 200, 200) }, { tolerance: 0.05 })], "union");
  assert.ok(Math.abs(regionArea(fine) - truth) < Math.abs(regionArea(region) - truth));
});

// ---- SCR-131 comic callout ----

test("starburst ring is repeatable from its seed and has alternating spikes", () => {
  const a = shapes.starburstRing(0, 0, 200, 100, 7);
  const b = shapes.starburstRing(0, 0, 200, 100, 7);
  assert.deepEqual(a, b);
  assert.equal(a.length % 2, 0);
  assert.ok(a.length >= 24);
});

test("tail from angle: the tip lies along the angle, length beyond the outline", () => {
  const tip = shapes.tailFromAngle({ kind: "oval", x: 0, y: 0, w: 200, h: 100, seed: 1 }, 0, 50);
  assert.ok(Math.abs(tip[1] - 50) < 1e-6);
  assert.ok(Math.abs(tip[0] - 250) < 2);
  assert.equal(shapes.tailFromAngle({ kind: "oval", x: 0, y: 0, w: 200, h: 100 }, 0, 0), null);
});

function bubbleSetup(answers) {
  const writes = [];
  const app = { id: "app" };
  let n = 0;
  const env = {
    need: () => ({ app }), all: () => [], selectedIds: () => [], toast: () => {}, newId: () => `id${++n}`,
    measure: (s, f) => s.length * f * 0.5, center: () => ({ x: 300, y: 200 }), scripted: () => true,
    form: async (spec) => ({ ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...answers }),
    apply: (_e, label, next) => { writes.push({ label, out: next([]) }); return true; },
  };
  return { rows: Object.fromEntries(shapes.commands(env).map((r) => [r.id, r])), writes };
}

test("speech bubble styles: starburst and caption have no tail, whisper is dashed, an angle tail stores its angle", async () => {
  for (const [kind, check] of [
    ["starburst", (out) => { const l = out.find((x) => x.type === "line"); assert.equal(l.customData.plexus.bubble.variant, "starburst"); }],
    ["whisper", (out) => { const l = out.find((x) => x.type === "line"); assert.equal(l.strokeStyle, "dashed"); }],
    ["caption", (out) => { assert.ok(!out.some((x) => x.type === "line")); assert.ok(out.some((x) => x.type === "rectangle")); assert.ok(out.some((x) => x.type === "text" && x.containerId)); }],
  ]) {
    const { rows, writes } = bubbleSetup({ kind, side: "bottom-left" });
    await rows.bubble.run({});
    assert.equal(writes.length, 1, kind);
    check(writes[0].out.filter((x) => !x.isDeleted));
  }
  const { rows, writes } = bubbleSetup({ kind: "oval", side: "angle", angle: 45, length: 60 });
  await rows.bubble.run({});
  const line = writes[0].out.find((x) => x.type === "line");
  assert.equal(line.customData.plexus.bubble.angle, 45);
});

// ---- SCR-62 configurable auto layout ----

test("layout options: routing wins over the old route switch, align and compact read safely", () => {
  assert.equal(layoutOptions({ route: false }).routing, "none");
  assert.equal(layoutOptions({ route: false, routing: "elbow" }).routing, "elbow");
  assert.equal(layoutOptions({ routing: "zigzag" }).routing, "keep");
  assert.equal(layoutOptions({ align: "start" }).align, "start");
  assert.equal(layoutOptions({ compact: "yes" }).compact, false);
  assert.deepEqual(algorithmOptions("tree-right"), { kind: "tree", direction: "right" });
  assert.equal(algorithmOf("layered", "down"), "layered-down");
  assert.ok(LAYOUT_ROUTINGS.some((r) => r.value === "curved"));
});

test("layout routing: elbow makes elbowed arrows, none leaves arrows untouched", () => {
  const els = [rect("a", 0, 0), rect("b", 500, 300), arrow("ab", "a", "b")];
  const elbow = planLayout(els, ["a", "b"], { routing: "elbow" });
  assert.equal(elbow.changes.get("ab")?.elbowed, true);
  const none = planLayout(els, ["a", "b"], { routing: "none" });
  assert.equal(none.changes.has("ab"), false);
  const s = rect("s", 0, 0);
  const e = rect("e", 300, 200);
  const curved = styledConnection(arrow("x", "s", "e"), s, e, "curved");
  assert.ok(curved && curved.points.length >= 3);
});

test("layout align start lines up the top edges of a layer", () => {
  const els = [rect("r", 0, 0, 100, 200), rect("c1", 0, 0, 100, 40), rect("c2", 0, 0, 100, 80), arrow("r1", "r", "c1"), arrow("r2", "r", "c2")];
  const plan = planLayout(els, ["r", "c1", "c2"], { direction: "down", align: "start" });
  const at = (id) => plan.changes.get(id) ?? els.find((x) => x.id === id);
  const tops = ["c1", "c2"].map((id) => elementBounds(at(id))[1]);
  assert.ok(Math.abs(tops[0] - tops[1]) < 1e-6);
});

test("layout pack: one form with algorithm, gaps, routing, align and compact", async () => {
  const forms = [];
  const els = [rect("a", 0, 0), rect("b", 500, 300), arrow("ab", "a", "b")];
  const writes = [];
  const env = {
    need: () => ({ app: {} }), editor: () => ({ app: {} }), all: () => els, live: () => els, selectedIds: () => ["a", "b", "ab"],
    selected: () => els, toast: () => {}, settings: () => ({}),
    form: async (spec) => { forms.push(spec); return { algorithm: "layered-down", nodeGap: 40, layerGap: 80, routing: "elbow", align: "center", compact: false }; },
    apply: (_e, label, next) => { writes.push(label); next(els); return true; },
  };
  const row = layout.commands(env).find((r) => r.id === "auto-layout") ?? layout.commands(env)[0];
  await row.run();
  assert.deepEqual(forms[0].fields.map((f) => f.key), ["algorithm", "nodeGap", "layerGap", "routing", "align", "compact"]);
  assert.equal(writes.length, 1);
});
