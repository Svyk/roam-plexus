import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { regionArea, signedArea } from "../src/model/polygon-tools.js";
import { baseElement } from "../src/model/embeds.js";
import * as shapes from "../src/packs/shapes.js";

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const text = (id, containerId, x, y, w, h, t = "Hi") => ({
  ...baseElement(id, "text", x, y, w, h), text: t, originalText: t, fontSize: 20, fontFamily: 5, containerId, textAlign: "center", verticalAlign: "middle", lineHeight: 1.25,
});
const area = (el) => {
  const pts = el.points.slice(0, -1).map(([px, py]) => [el.x + px, el.y + py]);
  return Math.abs(signedArea(pts));
};

function setup({ elements = [], selection = [], editor = true, answers = {} } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  const app = { id: "app" };
  let count = 0;
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : (toasts.push("Open a drawing full-screen first"), null)),
    all: () => elements,
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    newId: () => `id${++count}`,
    measure: (line, fs) => line.length * fs * 0.5,
    center: () => ({ x: 300, y: 200 }),
    form: async (spec) => {
      forms.push(spec);
      const a = answers[spec.title];
      return typeof a === "function" ? a(spec) : a === undefined ? Object.fromEntries(spec.fields.map((f) => [f.key, f.value])) : a === null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a };
    },
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
  };
  const rows = Object.fromEntries(shapes.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, writes, forms };
}

const two = () => [rect("a", 0, 0, 100, 100, { strokeColor: "#aa0000", backgroundColor: "#ffcc00" }), rect("b", 50, 50, 100, 100, { strokeColor: "#0000aa" })];
const live = (out) => out.filter((el) => !el.isDeleted);

test("the pack exports its identity and seven rows with distinct short labels, when and hint", () => {
  assert.equal(shapes.id, "shapes");
  assert.equal(shapes.group, "Shapes");
  const { rows } = setup();
  assert.deepEqual(Object.keys(rows), ["combine", "union", "intersect", "subtract", "exclude", "bubble", "aim-tail"]);
  const labels = Object.values(rows).map((r) => r.label);
  assert.equal(new Set(labels.map((l) => l.toLowerCase())).size, 7);
  for (const row of Object.values(rows)) {
    assert.ok(row.label.length <= 30);
    assert.ok(row.hint && row.hint.length <= 60, row.id);
    assert.ok(row.when === "any" || (typeof row.when === "object" && row.when.min >= 1), row.id);
  }
  assert.deepEqual(rows.combine.when, { min: 2 });
  assert.equal(rows.bubble.when, "any");
});

test("with no editor nothing asks or writes", async () => {
  const { rows, writes, forms } = setup({ editor: false, elements: two(), selection: ["a", "b"] });
  for (const row of Object.values(rows)) await row.run({});
  assert.equal(writes.length, 0);
  assert.equal(forms.length, 0);
});

test("combine rows toast when fewer than two closed shapes are selected", async () => {
  const els = [...two(), text("t", null, 0, 0, 10, 10)];
  for (const sel of [[], ["a"], ["a", "t"]]) {
    const { rows, toasts, writes } = setup({ elements: els, selection: sel });
    for (const id of ["union", "intersect", "subtract", "exclude", "combine"]) await rows[id].run({});
    assert.equal(writes.length, 0);
    assert.equal(toasts.length, 5);
    assert.equal(toasts[0], "Select two or more closed shapes");
  }
});

test("union writes one outline in the bottom shape's style and deletes the originals", async () => {
  const els = two();
  const { rows, writes, toasts } = setup({ elements: els, selection: ["a", "b"] });
  await rows.union.run({});
  assert.deepEqual(toasts, []);
  assert.equal(writes.length, 1);
  const out = writes[0].out;
  assert.equal(out.length, 3);
  assert.ok(out[0].isDeleted && out[1].isDeleted);
  assert.ok(out[0].version > els[0].version);
  const made = out[2];
  assert.equal(made.type, "line");
  assert.equal(made.strokeColor, "#aa0000");
  assert.equal(made.backgroundColor, "#ffcc00");
  assert.deepEqual(made.points[0], [0, 0]);
  assert.deepEqual(made.points[made.points.length - 1], [0, 0]);
  assert.ok(Math.abs(area(made) - 17500) < 1e-6);
  assert.deepEqual(writes[0].opts.select, [made.id]);
  assert.equal(els[0].isDeleted, false);
});

test("intersect, subtract and exclude areas; the top shape is the one cut out", async () => {
  const run = async (id) => {
    const { rows, writes } = setup({ elements: two(), selection: ["a", "b"] });
    await rows[id].run({});
    return live(writes[0].out).filter((el) => el.type === "line");
  };
  assert.ok(Math.abs(area((await run("intersect"))[0]) - 2500) < 1e-6);
  assert.ok(Math.abs(area((await run("subtract"))[0]) - 7500) < 1e-6);
  const xor = await run("exclude");
  assert.ok(Math.abs(xor.reduce((s, el) => s + area(el), 0) - 15000) < 1e-6);
});

test("z-order decides the bottom shape: scene order, not selection order", async () => {
  const els = two();
  const { rows, writes } = setup({ elements: els, selection: ["b", "a"] });
  await rows.subtract.run({});
  const made = live(writes[0].out).find((el) => el.type === "line");
  assert.ok(Math.abs(area(made) - 7500) < 1e-6);
  assert.equal(made.strokeColor, "#aa0000");
});

test("a result with a hole stays one outline with the right area; separate pieces are grouped", async () => {
  const holed = setup({ elements: [rect("a", 0, 0, 100, 100), rect("b", 30, 30, 20, 20)], selection: ["a", "b"] });
  await holed.rows.subtract.run({});
  const lines = live(holed.writes[0].out).filter((el) => el.type === "line");
  assert.equal(lines.length, 1);
  assert.ok(Math.abs(area(lines[0]) - 9600) < 1e-6);
  const split = setup({ elements: [rect("a", 0, 0, 100, 100), rect("b", 40, -10, 20, 120)], selection: ["a", "b"] });
  await split.rows.subtract.run({});
  const pieces = live(split.writes[0].out).filter((el) => el.type === "line");
  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].groupIds.length, 1);
  assert.deepEqual(pieces[0].groupIds, pieces[1].groupIds);
});

test("an empty result toasts and writes nothing", async () => {
  const { rows, writes, toasts } = setup({ elements: [rect("a", 0, 0, 10, 10), rect("b", 50, 50, 10, 10)], selection: ["a", "b"] });
  await rows.intersect.run({});
  assert.equal(writes.length, 0);
  assert.deepEqual(toasts, ["Nothing is left after combining"]);
});

test("locked and deleted shapes are left out", async () => {
  const els = [rect("a", 0, 0, 100, 100), rect("b", 50, 50, 100, 100, { locked: true }), rect("c", 80, 0, 50, 50, { isDeleted: true })];
  const { rows, writes, toasts } = setup({ elements: els, selection: ["a", "b", "c"] });
  await rows.union.run({});
  assert.equal(writes.length, 0);
  assert.equal(toasts.length, 1);
});

test("the bottom shape's bound text becomes free text at the result's centre; other text goes", async () => {
  const els = [
    rect("a", 0, 0, 100, 100, { boundElements: [{ id: "ta", type: "text" }] }), text("ta", "a", 30, 40, 40, 25),
    rect("b", 50, 50, 100, 100, { boundElements: [{ id: "tb", type: "text" }] }), text("tb", "b", 80, 90, 40, 25),
  ];
  const { rows, writes } = setup({ elements: els, selection: ["a", "b"] });
  await rows.union.run({});
  const out = writes[0].out;
  const ta = out.find((el) => el.id === "ta");
  const tb = out.find((el) => el.id === "tb");
  assert.equal(ta.containerId, null);
  assert.equal(ta.isDeleted, false);
  assert.equal(tb.isDeleted, true);
  assert.ok(Math.abs(ta.x + ta.width / 2 - 75) < 1e-9 && Math.abs(ta.y + ta.height / 2 - 75) < 1e-9);
  assert.ok(writes[0].opts.select.includes("ta"));
});

test("arrows bound to the originals are unbound, not deleted", async () => {
  const arrow = { ...baseElement("ar", "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]], startBinding: { elementId: "a", focus: 0, gap: 4 }, endBinding: { elementId: "zz", focus: 0, gap: 4 } };
  const { rows, writes } = setup({ elements: [...two(), arrow], selection: ["a", "b"] });
  await rows.union.run({});
  const out = writes[0].out.find((el) => el.id === "ar");
  assert.equal(out.isDeleted, false);
  assert.equal(out.startBinding, null);
  assert.equal(out.endBinding.elementId, "zz");
});

test("the Combine form: keep originals writes only the new outline; defaults give a union; cancel writes nothing", async () => {
  const plain = setup({ elements: two(), selection: ["a", "b"] });
  await plain.rows.combine.run({});
  assert.equal(plain.writes[0].label, "Combine shapes (union)");
  assert.equal(plain.forms[0].fields.length, 2);
  const keep = setup({ elements: two(), selection: ["a", "b"], answers: { "Combine shapes": { op: "intersect", keep: true } } });
  await keep.rows.combine.run({});
  assert.equal(keep.writes.length, 1);
  assert.equal(keep.writes[0].out.filter((el) => el.isDeleted).length, 0);
  assert.equal(keep.writes[0].out.length, 3);
  assert.equal(keep.writes[0].label, "Combine shapes (intersect)");
  const cancelled = setup({ elements: two(), selection: ["a", "b"], answers: { "Combine shapes": null } });
  await cancelled.rows.combine.run({});
  assert.equal(cancelled.writes.length, 0);
  const bad = setup({ elements: two(), selection: ["a", "b"], answers: { "Combine shapes": { op: "nope" } } });
  await bad.rows.combine.run({});
  assert.equal(bad.writes[0].label, "Combine shapes (union)");
});

test("an outline that crosses itself is refused", async () => {
  const bow = { ...baseElement("l", "line", 0, 0, 10, 10), points: [[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]] };
  const { rows, writes, toasts } = setup({ elements: [bow, rect("b", 0, 0, 5, 5)], selection: ["l", "b"] });
  await rows.union.run({});
  assert.equal(writes.length, 0);
  assert.match(toasts[0], /crosses itself/);
});

test("combining 5,000 other elements in the scene stays fast", async () => {
  const many = Array.from({ length: 5000 }, (_, i) => rect(`r${i}`, i * 3, 5000, 2, 2));
  const els = [...two(), ...many];
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const { rows, writes } = setup({ elements: els, selection: ["a", "b"] });
    const t = performance.now();
    await rows.union.run({});
    best = Math.min(best, performance.now() - t);
    assert.equal(writes.length, 1);
  }
  console.log(`# combine with 5000 elements best ${best.toFixed(2)} ms`);
  assert.ok(best < budget(50), `took ${best} ms`);
});

test("speech bubble with nothing selected draws at the view centre, grouped, one write", async () => {
  const { rows, writes, toasts } = setup();
  await rows.bubble.run({});
  assert.deepEqual(toasts, []);
  assert.equal(writes.length, 1);
  const out = writes[0].out;
  const line = out.find((el) => el.type === "line");
  const txt = out.find((el) => el.type === "text");
  assert.ok(line.customData.plexus.bubble.tip);
  assert.equal(txt.text, "Hello!");
  assert.deepEqual(line.groupIds, txt.groupIds);
  const b = line.customData.plexus.bubble;
  assert.ok(Math.abs(txt.x + txt.width / 2 - (b.x + b.w / 2)) < 1e-9);
  assert.ok(Math.abs(b.x + b.w / 2 - 300) < 1e-9 && Math.abs(b.y + b.h / 2 - 200) < 1e-9);
  assert.deepEqual(writes[0].opts.select, [line.id, txt.id]);
});

test("speech bubble kinds, tail side none and thought dots", async () => {
  for (const kind of ["rounded", "oval", "cloud", "shout"]) {
    const { rows, writes } = setup({ answers: { "Speech bubble": { kind, side: "none" } } });
    await rows.bubble.run({});
    const line = writes[0].out.find((el) => el.type === "line");
    assert.equal(line.customData.plexus.bubble.kind, kind);
    assert.equal(line.customData.plexus.bubble.tip, null);
  }
  const thought = setup({ answers: { "Speech bubble": { kind: "thought", side: "bottom-right", length: 120 } } });
  await thought.rows.bubble.run({});
  assert.equal(thought.writes[0].out.filter((el) => el.type === "ellipse").length, 3);
});

test("a shape with text is replaced by a bubble built around that text", async () => {
  const els = [rect("a", 100, 100, 160, 80, { strokeColor: "#aa0000", boundElements: [{ id: "ta", type: "text" }] }), text("ta", "a", 120, 125, 80, 25, "Wow")];
  const { rows, writes, forms } = setup({ elements: els, selection: ["a"], answers: { "Speech bubble": { kind: "oval" } } });
  await rows.bubble.run({});
  assert.equal(forms[0].fields.find((f) => f.key === "text").value, "Wow");
  const out = writes[0].out;
  assert.equal(out.find((el) => el.id === "a").isDeleted, true);
  assert.equal(out.find((el) => el.id === "ta").isDeleted, true);
  const line = out.find((el) => el.type === "line");
  assert.equal(line.strokeColor, "#aa0000");
  const b = line.customData.plexus.bubble;
  assert.ok(Math.abs(b.x + b.w / 2 - 180) < 1e-9 && Math.abs(b.y + b.h / 2 - 140) < 1e-9);
  assert.equal(out.find((el) => el.type === "text" && !el.isDeleted).text, "Wow");
});

test("a selected target makes the tail point at it", async () => {
  const els = [text("t", null, 0, 0, 60, 25, "Look"), rect("target", 500, 0, 100, 100)];
  const { rows, writes } = setup({ elements: els, selection: ["t", "target"] });
  await rows.bubble.run({});
  const out = writes[0].out;
  assert.equal(out.find((el) => el.id === "t").isDeleted, true);
  assert.equal(out.find((el) => el.id === "target").isDeleted, false);
  const tip = out.find((el) => el.type === "line").customData.plexus.bubble.tip;
  assert.ok(tip[0] > 60 && tip[0] < 500);
});

test("a lone shape without text becomes the target: the bubble sits above it", async () => {
  const { rows, writes } = setup({ elements: [rect("target", 500, 500, 100, 100)], selection: ["target"] });
  await rows.bubble.run({});
  const b = writes[0].out.find((el) => el.type === "line").customData.plexus.bubble;
  assert.ok(b.y + b.h < 500);
  assert.ok(b.tip[1] < 500);
});

test("bubble form: cancel, empty text and bad numbers write nothing", async () => {
  const cancelled = setup({ answers: { "Speech bubble": null } });
  await cancelled.rows.bubble.run({});
  assert.equal(cancelled.writes.length, 0);
  const empty = setup({ answers: { "Speech bubble": { text: "   " } } });
  await empty.rows.bubble.run({});
  assert.equal(empty.writes.length, 0);
  assert.equal(empty.toasts.length, 1);
  const bad = setup({ answers: { "Speech bubble": { length: "abc" } } });
  await bad.rows.bubble.run({});
  assert.equal(bad.writes.length, 0);
  assert.deepEqual(bad.toasts, ["Check the numbers"]);
});

test("aim: re-aims a bubble tail at the other selected element, one write", async () => {
  const made = setup({ answers: { "Speech bubble": { kind: "thought", side: "bottom-left", length: 100 } } });
  await made.rows.bubble.run({});
  const bubbleEls = made.writes[0].out;
  const line = bubbleEls.find((el) => el.type === "line");
  const target = rect("target", 900, 150, 80, 80);
  const scene = [...bubbleEls, target];
  const aim = setup({ elements: scene, selection: [line.id, "target"] });
  await aim.rows["aim-tail"].run({});
  assert.deepEqual(aim.toasts, []);
  assert.equal(aim.writes.length, 1);
  const out = aim.writes[0].out;
  const next = out.find((el) => el.id === line.id);
  assert.ok(next.version > line.version);
  assert.equal(next.customData.plexus.bubble.side, "aim");
  assert.ok(next.customData.plexus.bubble.tip[0] > 600);
  assert.equal(out.filter((el) => el.type === "ellipse" && el.isDeleted).length, 3);
  assert.equal(out.filter((el) => el.type === "ellipse" && !el.isDeleted).length, 3);
  assert.deepEqual(aim.writes[0].opts.select, [line.id, "target"]);
});

test("aim toasts when there is no bubble or no target", async () => {
  const made = setup();
  await made.rows.bubble.run({});
  const line = made.writes[0].out.find((el) => el.type === "line");
  const noBubble = setup({ elements: two(), selection: ["a", "b"] });
  await noBubble.rows["aim-tail"].run({});
  assert.equal(noBubble.writes.length, 0);
  assert.equal(noBubble.toasts.length, 1);
  const noTarget = setup({ elements: made.writes[0].out, selection: [line.id] });
  await noTarget.rows["aim-tail"].run({});
  assert.equal(noTarget.writes.length, 0);
  assert.equal(noTarget.toasts.length, 1);
  const inside = setup({ elements: [...made.writes[0].out, rect("t", 280, 190, 20, 20)], selection: [line.id, "t"] });
  await inside.rows["aim-tail"].run({});
  assert.equal(inside.writes.length, 0);
  assert.equal(inside.toasts.length, 1);
});

test("region area helper agrees with the written outline", () => {
  assert.equal(regionArea([[[0, 0], [2, 0], [2, 2], [0, 2]]]), 4);
});
