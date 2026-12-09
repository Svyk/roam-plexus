import assert from "node:assert/strict";
import test from "node:test";

import { MAX_OPS, planOps, sceneRevision, selectionPacket, summarizeElement, summarizeScene } from "../src/model/agent-ops.js";
import { baseElement } from "../src/model/embeds.js";

const rect = (id, x = 0, y = 0, w = 100, h = 50, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), strokeWidth: 2, roughness: 1, ...extra });
const label = (id, containerId, text = "Hi", extra = {}) => ({
  ...baseElement(id, "text", 0, 0, 20, 25), text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: "center",
  verticalAlign: "middle", containerId, lineHeight: 1.25, ...extra,
});
const arrowEl = (id, from, to, extra = {}) => ({
  ...baseElement(id, "arrow", 100, 25, 100, 0), points: [[0, 0], [100, 0]], strokeWidth: 2, roughness: 1,
  startBinding: from ? { elementId: from, focus: 0, gap: 4 } : null, endBinding: to ? { elementId: to, focus: 0, gap: 4 } : null,
  startArrowhead: null, endArrowhead: "arrow", ...extra,
});
const ids = () => { let n = 0; return () => `n${++n}`; };
const measure = (text, size) => text.length * size * 0.5;
const finiteDeep = (v) => {
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(finiteDeep);
  if (v && typeof v === "object") return Object.values(v).every(finiteDeep);
  return true;
};
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };

test("sceneRevision is stable, order independent and changes with version or deletion", () => {
  const a = rect("a");
  const b = rect("b");
  const r = sceneRevision([a, b]);
  assert.match(r, /^[0-9a-f]{8}$/);
  assert.equal(sceneRevision([b, a]), r);
  assert.notEqual(sceneRevision([{ ...a, version: 2 }, b]), r);
  assert.notEqual(sceneRevision([{ ...a, isDeleted: true }, b]), r);
  assert.equal(sceneRevision([]), sceneRevision(null));
});

test("summaries are compact: rounding, labels, bindings, non-default style only, deleted left out", () => {
  const els = [
    rect("a", 1.234, 2.25, 100.06, 50, { backgroundColor: "#ffc9c9", link: "[[P]]", groupIds: ["g"], angle: 0.5 }),
    label("t", "a", "Mixer"),
    arrowEl("r", "a", "b"),
    rect("b", 300, 0),
    rect("gone", 0, 0, 1, 1, { isDeleted: true }),
    rect("e", 0, 0, 10, 10, { customData: { plexus: { embed: "((abcdefghi))" } }, locked: true }),
  ];
  const s = summarizeScene(els);
  assert.equal(s.total, 5);
  assert.equal(s.truncated, false);
  const [a, t, r, b, e] = s.elements;
  assert.deepEqual(a, { id: "a", type: "rectangle", x: 1.2, y: 2.3, width: 100.1, height: 50, angle: 0.5, labelId: "t", label: "Mixer", link: "[[P]]", groupIds: ["g"], backgroundColor: "#ffc9c9" });
  assert.equal(t.text, "Mixer");
  assert.equal(t.containerId, "a");
  assert.equal(r.start, "a");
  assert.equal(r.end, "b");
  assert.equal(r.points, 2);
  assert.deepEqual(Object.keys(b), ["id", "type", "x", "y", "width", "height"]);
  assert.equal(e.ref, "((abcdefghi))");
  assert.equal(e.locked, true);
  const noText = summarizeElement(els[0], { labels: new Map([["a", els[1]]]), includeText: false });
  assert.equal(noText.label, undefined);
  assert.equal(noText.labelId, "t");
});

test("summarizeScene caps at max and says truncated", () => {
  const els = Array.from({ length: 5 }, (_, i) => rect(`r${i}`));
  const s = summarizeScene(els, { max: 3 });
  assert.equal(s.elements.length, 3);
  assert.equal(s.truncated, true);
  assert.equal(s.total, 5);
});

test("selectionPacket adds bound labels and gives bounds and revision", () => {
  const els = [rect("a", 0, 0, 100, 50), label("t", "a"), rect("b", 200, 0, 10, 10)];
  const p = selectionPacket({ elements: els, selectedIds: ["a"], drawingUid: "d", pageTitle: "P" });
  assert.deepEqual(p.selection.map((e) => e.id), ["a", "t"]);
  assert.deepEqual(p.bounds, { x: 0, y: 0, width: 100, height: 50 });
  assert.equal(p.revision, sceneRevision(els));
  assert.equal(p.drawingUid, "d");
  assert.equal(p.pageTitle, "P");
  assert.equal(selectionPacket({ elements: els, selectedIds: [] }).bounds, null);
});

test("add makes a labelled box and an arrow bound through client ids, without touching inputs", () => {
  const scene = freeze([rect("x", 400, 0, 100, 50)]);
  const ops = freeze([
    { op: "add", element: { id: "box", type: "rectangle", x: 0, y: 0, label: "Mixer" } },
    { op: "add", element: { id: "link", type: "arrow", x: 0, y: 0, start: "box", end: "x", label: "feeds" } },
  ]);
  const plan = planOps(scene, ops, { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.created, [{ clientId: "box", id: "n1", labelId: "n2" }, { clientId: "link", id: "n3", labelId: "n4" }]);
  const byId = new Map(plan.next.map((e) => [e.id, e]));
  const box = byId.get("n1");
  const text = byId.get("n2");
  const arrow = byId.get("n3");
  assert.equal(text.containerId, "n1");
  assert.equal(text.text, "Mixer");
  assert.deepEqual(box.boundElements, [{ id: "n2", type: "text" }, { id: "n3", type: "arrow" }]);
  assert.equal(arrow.startBinding.elementId, "n1");
  assert.equal(arrow.endBinding.elementId, "x");
  assert.deepEqual(arrow.points[0], [0, 0]);
  assert.ok(arrow.x > box.x + box.width - 1, "arrow starts at the box edge");
  assert.deepEqual(byId.get("x").boundElements, [{ id: "n3", type: "arrow" }]);
  assert.ok(byId.get("x").version > scene[0].version);
  assert.equal(byId.get("n4").containerId, "n3");
  assert.deepEqual(plan.updated, ["x"]);
  assert.ok(finiteDeep(plan.next));
  assert.equal(scene[0].boundElements, null);
});

test("add covers text, ellipse, diamond, line, frame and embed refs", () => {
  const plan = planOps([], [
    { op: "add", element: { type: "text", x: 1, y: 2, text: "a\nlonger" } },
    { op: "add", element: { type: "ellipse", x: 0, y: 0, width: 40, height: 30 } },
    { op: "add", element: { type: "diamond", x: 0, y: 0, label: "?" } },
    { op: "add", element: { type: "line", x: 10, y: 10, points: [[5, 5], [25, 5], [25, 45]] } },
    { op: "add", element: { id: "f", type: "frame", x: 0, y: 0, label: "Area" } },
    { op: "add", element: { type: "rectangle", x: 0, y: 0, ref: "((abcdefghi))", frameId: "f" } },
  ], { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  const [text, ellipse, diamond, , line, frame, embed] = plan.next;
  assert.equal(text.width, Math.ceil(measure("longer", 20)));
  assert.equal(text.height, 2 * 20 * 1.25);
  assert.equal(ellipse.width, 40);
  assert.equal(diamond.type, "diamond");
  assert.equal(line.x, 15);
  assert.deepEqual(line.points, [[0, 0], [20, 0], [20, 40]]);
  assert.equal(line.width, 20);
  assert.equal(line.height, 40);
  assert.equal(line.endArrowhead, null);
  assert.equal(frame.type, "frame");
  assert.equal(frame.name, "Area");
  assert.equal(embed.customData.plexus.embed, "((abcdefghi))");
  assert.equal(embed.link, "((abcdefghi))");
  assert.equal(embed.frameId, frame.id);
  assert.ok(finiteDeep(plan.next));
});

test("update re-measures text, repositions the label of a moved container and re-routes bound arrows", () => {
  const scene = freeze([rect("a", 0, 0, 100, 50, { boundElements: [{ id: "t", type: "text" }, { id: "r", type: "arrow" }] }), label("t", "a", "Hi"), arrowEl("r", "a", "b"), rect("b", 300, 0, 100, 50, { boundElements: [{ id: "r", type: "arrow" }] })]);
  const plan = planOps(scene, [
    { op: "update", id: "t", set: { text: "Much longer" } },
    { op: "update", id: "a", set: { x: 0, y: 200, backgroundColor: "#a5d8ff" } },
  ], { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  const byId = new Map(plan.next.map((e) => [e.id, e]));
  const t = byId.get("t");
  assert.equal(t.text, "Much longer");
  assert.equal(t.originalText, "Much longer");
  assert.equal(t.width, Math.ceil(measure("Much longer", 20)));
  assert.ok(Math.abs(t.y + t.height / 2 - 225) < 1e-6, "label centred in the moved box");
  assert.equal(byId.get("a").backgroundColor, "#a5d8ff");
  assert.notEqual(byId.get("r").y, scene[2].y, "arrow follows");
  assert.deepEqual(plan.updated.sort(), ["a", "r", "t"]);
  for (const id of ["a", "r", "t"]) assert.equal(byId.get(id).version, 2, "bumped once per call");
  assert.equal(byId.get("b"), scene[3]);
});

test("delete takes the label along and unbinds arrows instead of deleting them", () => {
  const scene = freeze([rect("a", 0, 0, 100, 50, { boundElements: [{ id: "t", type: "text" }, { id: "r", type: "arrow" }] }), label("t", "a"), arrowEl("r", "a", "b"), rect("b", 300, 0)]);
  const plan = planOps(scene, [{ op: "delete", id: "a" }], { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  const byId = new Map(plan.next.map((e) => [e.id, e]));
  assert.equal(byId.get("a").isDeleted, true);
  assert.equal(byId.get("t").isDeleted, true);
  assert.equal(byId.get("r").isDeleted, false);
  assert.equal(byId.get("r").startBinding, null);
  assert.equal(byId.get("r").endBinding.elementId, "b");
  assert.deepEqual(plan.deleted.sort(), ["a", "t"]);
  assert.deepEqual(plan.updated, ["r"]);
});

test("deleting a frame detaches its children; move carries frame children and labels", () => {
  const scene = [{ ...baseElement("f", "frame", 0, 0, 300, 300), name: "F" }, rect("a", 10, 10, 100, 50, { frameId: "f" }), label("t", "a")];
  const del = planOps(scene, [{ op: "delete", id: "f" }], { newId: ids(), measure });
  assert.equal(del.next.find((e) => e.id === "a").frameId, null);
  const mv = planOps(scene, [{ op: "move", id: "f", dx: 5, dy: -5 }], { newId: ids(), measure });
  assert.deepEqual(mv.next.map((e) => [e.x, e.y]), [[5, -5], [15, 5], [5, -5]]);
});

test("select picks the selection, including just-added ids", () => {
  const plan = planOps([rect("a")], [{ op: "add", element: { id: "new", type: "rectangle", x: 0, y: 0 } }, { op: "select", ids: ["a", "new"] }], { newId: ids(), measure });
  assert.deepEqual(plan.selection, ["a", "n1"]);
});

test("one invalid op fails the whole call with a per-op error list and no next scene", () => {
  const scene = freeze([rect("a"), rect("lk", 0, 0, 10, 10, { locked: true })]);
  const plan = planOps(scene, [
    { op: "add", element: { type: "rectangle", x: 0, y: 0 } },
    { op: "update", id: "missing", set: { x: 1 } },
    { op: "update", id: "a", set: { foo: 1 } },
    { op: "update", id: "a", set: { text: "x" } },
    { op: "update", id: "lk", set: { x: 1 } },
    { op: "delete", id: "lk" },
    { op: "move", id: "a", dx: 1 },
    { op: "spin", id: "a" },
    { op: "add", element: { type: "star", x: 0, y: 0 } },
    { op: "add", element: { type: "arrow", x: 0, y: 0, start: "nope" } },
    { op: "add", element: { type: "rectangle", x: 0, y: 0, frameId: "a" } },
    "bad",
  ], { newId: ids(), measure });
  assert.equal(plan.next, null);
  assert.deepEqual(plan.errors.map((e) => e.index), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(plan.created, []);
});

test("unlocking a locked element is allowed", () => {
  const plan = planOps([rect("lk", 0, 0, 10, 10, { locked: true })], [{ op: "update", id: "lk", set: { locked: false, x: 4 } }], { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.next[0].locked, false);
  assert.equal(plan.next[0].x, 4);
});

test("non-finite numbers are rejected everywhere", () => {
  const cases = [
    { op: "add", element: { type: "rectangle", x: NaN, y: 0 } },
    { op: "add", element: { type: "rectangle", x: 0, y: 0, width: Infinity } },
    { op: "add", element: { type: "line", x: 0, y: 0, points: [[0, 0], [NaN, 1]] } },
    { op: "update", id: "a", set: { y: -Infinity } },
    { op: "update", id: "a", set: { opacity: NaN } },
    { op: "move", id: "a", dx: Infinity, dy: 0 },
  ];
  for (const op of cases) {
    const plan = planOps([rect("a")], [op], { newId: ids(), measure });
    assert.equal(plan.next, null, JSON.stringify(op));
    assert.equal(plan.errors.length, 1);
  }
});

test("caps: empty ops and more than MAX_OPS fail", () => {
  assert.equal(planOps([], [], {}).errors.length, 1);
  assert.equal(planOps([], null, {}).errors.length, 1);
  const many = Array.from({ length: MAX_OPS + 1 }, () => ({ op: "select", ids: [] }));
  const plan = planOps([], many, {});
  assert.equal(plan.next, null);
  assert.match(plan.errors[0].error, /At most 500/);
  assert.deepEqual(planOps([], many.slice(0, MAX_OPS), {}).errors, []);
});

test("client ids cannot collide with each other or with scene ids", () => {
  const plan = planOps([rect("a")], [
    { op: "add", element: { id: "a", type: "rectangle", x: 0, y: 0 } },
    { op: "add", element: { id: "k", type: "rectangle", x: 0, y: 0 } },
    { op: "add", element: { id: "k", type: "rectangle", x: 0, y: 0 } },
  ], { newId: ids(), measure });
  assert.deepEqual(plan.errors.map((e) => e.index), [0, 2]);
});

test("add arrow and line by endpoint ids alone, bound for arrows only", () => {
  const base = [rect("a", 0, 0), rect("b", 300, 0)];
  const out = planOps(base, [
    { op: "add", element: { id: "ar", type: "arrow", start: "a", end: "b", label: "feeds" } },
    { op: "add", element: { id: "ln", type: "line", start: "a", end: "b" } },
  ], { newId: ids(), measure });
  assert.deepEqual(out.errors, []);
  const byId = new Map(out.next.map((el) => [el.id, el]));
  const arrow = byId.get(out.created[0].id);
  assert.equal(arrow.startBinding.elementId, "a");
  assert.equal(arrow.endBinding.elementId, "b");
  assert.ok(arrow.x > 100 && arrow.x < 150 && arrow.width > 100 && arrow.width < 200);
  assert.ok(out.created[0].labelId);
  assert.deepEqual(byId.get("a").boundElements.filter((b) => b.type === "arrow").map((b) => b.id), [arrow.id]);
  const line = byId.get(out.created[1].id);
  assert.equal(line.startBinding ?? null, null);
  assert.equal(line.endBinding ?? null, null);
  assert.ok(line.width > 100);
});

test("add arrow between shapes added earlier in the same ops", () => {
  const out = planOps([], [
    { op: "add", element: { id: "p", type: "rectangle", x: 0, y: 0 } },
    { op: "add", element: { id: "q", type: "rectangle", x: 0, y: 300 } },
    { op: "add", element: { type: "arrow", start: "p", end: "q" } },
  ], { newId: ids(), measure });
  assert.deepEqual(out.errors, []);
  const arrow = out.next.find((el) => el.type === "arrow");
  assert.ok(arrow.height > 100);
});

test("add arrow endpoint errors", () => {
  const base = [rect("a", 0, 0), rect("b", 300, 0)];
  const err = (element) => planOps(base, [{ op: "add", element }], { newId: ids(), measure }).errors[0]?.error;
  assert.equal(err({ type: "arrow", start: "a" }), "x and y are required unless both start and end are given");
  assert.equal(err({ type: "arrow", end: "b" }), "x and y are required unless both start and end are given");
  assert.match(err({ type: "arrow", start: "a", end: "zz" }), /zz/);
  assert.match(err({ type: "arrow", start: "a", end: "a" }), /different/);
  assert.match(err({ type: "line", start: "a", end: "a" }), /different/);
  assert.equal(err({ type: "arrow" }), "x and y are required finite numbers");
});

test("link accepts null, [[Page]], ((uid)) and http(s) only, on add and update", () => {
  for (const link of ["javascript:alert(1)", "data:text/html,<b>x</b>", "ftp://x.org/a", "plain words", ""]) {
    const add = planOps([], [{ op: "add", element: { type: "rectangle", x: 0, y: 0, link } }], { newId: ids() });
    assert.equal(add.errors.length, 1, `add ${link}`);
    const upd = planOps([rect("a")], [{ op: "update", id: "a", set: { link } }], { newId: ids() });
    assert.equal(upd.errors.length, 1, `update ${link}`);
  }
  for (const link of ["[[Plant map]]", "((abcdefghi))", "https://example.com/a", "http://example.com", null]) {
    const add = planOps([], [{ op: "add", element: { type: "rectangle", x: 0, y: 0, link } }], { newId: ids() });
    assert.deepEqual(add.errors, [], `add ${link}`);
    const upd = planOps([rect("a")], [{ op: "update", id: "a", set: { link } }], { newId: ids() });
    assert.deepEqual(upd.errors, [], `update ${link}`);
  }
});

test("an element added and deleted in one batch is in neither list and is never selected", () => {
  const plan = planOps([rect("a")], [
    { op: "add", element: { id: "tmp", type: "rectangle", x: 0, y: 0, label: "x" } },
    { op: "add", element: { id: "keep", type: "rectangle", x: 300, y: 0 } },
    { op: "delete", id: "tmp" },
  ], { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.created.map((c) => c.clientId), ["keep"]);
  assert.deepEqual(plan.deleted, []);
  assert.deepEqual(plan.next.map((el) => el.id).sort(), ["a", plan.created[0].id].sort());
  const sel = planOps([rect("a")], [
    { op: "add", element: { id: "tmp", type: "rectangle", x: 0, y: 0 } },
    { op: "select", ids: ["tmp", "a"] },
    { op: "delete", id: "tmp" },
  ], { newId: ids() });
  assert.deepEqual(sel.selection, ["a"]);
});

test("moving a shape makes curved, elbowed and single-bound arrows follow, without NaN", () => {
  const els = [
    rect("a", 0, 0), rect("b", 300, 0),
    arrowEl("curve", "a", "b", { points: [[0, 0], [50, -40], [100, 0]], x: 100, y: 25 }),
    arrowEl("elbow", "a", "b", { elbowed: true, points: [[0, 0], [50, 0], [50, 40], [100, 40]], x: 100, y: 25 }),
    arrowEl("single", "a", null, { x: 100, y: 25, points: [[0, 0], [60, 0]] }),
  ];
  const plan = planOps(els, [{ op: "move", id: "b", dx: 0, dy: 100 }, { op: "move", id: "a", dx: 0, dy: 100 }], { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  assert.ok(finiteDeep(plan.next));
  for (const id of ["curve", "elbow", "single"]) {
    const was = els.find((e) => e.id === id);
    const now = plan.next.find((e) => e.id === id);
    assert.notDeepEqual([now.x, now.y, now.points], [was.x, was.y, was.points], id);
    assert.ok(plan.updated.includes(id), id);
    assert.ok(now.version > was.version, id);
  }
  assert.equal(plan.next.find((e) => e.id === "curve").startBinding.elementId, "a");
  assert.equal(plan.next.find((e) => e.id === "curve").endBinding.elementId, "b");
});

test("an arrow the batch updated itself keeps what the batch set when its shapes move", () => {
  const els = [rect("a", 0, 0), rect("b", 300, 0), arrowEl("r", "a", "b")];
  const points = [[0, 0], [30, 0]];
  const plan = planOps(els, [
    { op: "move", id: "b", dx: 0, dy: 200 },
    { op: "update", id: "r", set: { points, x: 100, y: 25 } },
  ], { newId: ids(), measure });
  assert.deepEqual(plan.errors, []);
  const r = plan.next.find((e) => e.id === "r");
  assert.deepEqual(r.points, points);
  assert.equal(r.y, 25);
});
