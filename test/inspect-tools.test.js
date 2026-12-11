import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { hideElement } from "../src/model/layer-tools.js";
import {
  applyEdit, FIELDS, linksOfSelection, parseInput, planEdit, readFields, readSignature, scrubValue, stepOf, tagsOfSelection,
} from "../src/model/inspect-tools.js";
import { setCustom } from "../src/model/layer-tools.js";
import { budget } from "./helpers-bench.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });
const measure = (text, size) => String(text).length * size * 0.6;
const frozen = (list) => { for (const e of list) Object.freeze(e); return list; };

test("readFields: one shape gives its own values", () => {
  const r = readFields([el("a", "rectangle", { x: 10, y: 20, width: 30, height: 40, angle: Math.PI / 2, strokeWidth: 2.5, opacity: 80 })], ["a"]);
  assert.equal(r.count, 1);
  assert.equal(r.fields.x.value, 10);
  assert.equal(r.fields.height.value, 40);
  assert.equal(r.fields.angle.value, 90);
  assert.equal(r.fields.strokeWidth.value, 2.5);
  assert.equal(r.fields.opacity.value, 80);
  assert.equal(r.fields.fontSize.applies, false);
  assert.equal(r.fields.roundness.value, "sharp");
});

test("readFields: shared values show, mixed ones are blank", () => {
  const els = [el("a", "rectangle", { x: 5, width: 10 }), el("b", "ellipse", { x: 5, width: 20 })];
  const r = readFields(els, ["a", "b"]);
  assert.equal(r.fields.x.mixed, false);
  assert.equal(r.fields.x.value, 5);
  assert.equal(r.fields.width.mixed, true);
  assert.equal(r.fields.width.value, null);
});

test("readFields: text has no width, a container reads its bound text's font size, nothing selected is empty", () => {
  const box = el("c", "rectangle", { boundElements: [{ id: "t", type: "text" }] });
  const text = el("t", "text", { containerId: "c", fontSize: 24, text: "hi", originalText: "hi" });
  const free = el("f", "text", { fontSize: 24, text: "yo", originalText: "yo" });
  const r = readFields([box, text, free], ["c", "t", "f"]);
  assert.equal(r.count, 2);
  assert.equal(r.fields.fontSize.value, 24);
  assert.equal(r.fields.width.applies, true);
  const onlyFree = readFields([free], ["f"]);
  assert.equal(onlyFree.fields.width.applies, false);
  assert.equal(readFields([box], []).count, 0);
});

test("readFields skips locked and deleted shapes and does not mutate", () => {
  const els = frozen([el("a", "rectangle"), el("b", "rectangle", { locked: true }), el("c", "rectangle", { isDeleted: true })]);
  assert.equal(readFields(els, ["a", "b", "c"]).count, 1);
});

test("readSignature changes with the values and not otherwise", () => {
  const a = readSignature(readFields([el("a", "rectangle")], ["a"]));
  assert.equal(a, readSignature(readFields([el("a", "rectangle")], ["a"])));
  assert.notEqual(a, readSignature(readFields([el("a", "rectangle", { x: 1 })], ["a"])));
});

test("parseInput: plain numbers, signs, decimals, junk", () => {
  assert.deepEqual(parseInput("12", "width"), { mode: "set", value: 12 });
  assert.deepEqual(parseInput("12,5", "width"), { mode: "set", value: 12.5 });
  assert.deepEqual(parseInput("+20", "width"), { mode: "add", value: 20 });
  assert.deepEqual(parseInput("-20", "width"), { mode: "add", value: -20 });
  assert.deepEqual(parseInput("-20", "x", { count: 1 }), { mode: "set", value: -20 });
  assert.deepEqual(parseInput("-20", "x", { count: 3 }), { mode: "add", value: -20 });
  assert.deepEqual(parseInput("45°", "angle"), { mode: "set", value: 45 });
  assert.equal(parseInput("abc", "width"), null);
  assert.equal(parseInput("", "width"), null);
  assert.equal(parseInput("1e9", "width"), null);
  assert.equal(parseInput("5", "roundness"), null);
});

test("steps and scrub: arrow step is the field step, Shift is ten times, scrub is clamped", () => {
  assert.equal(stepOf("x"), 1);
  assert.equal(stepOf("x", { shift: true }), 10);
  assert.equal(stepOf("strokeWidth"), 0.5);
  assert.equal(scrubValue(10, 20, "x"), 20);
  assert.equal(scrubValue(10, 20, "x", { shift: true }), 110);
  assert.equal(scrubValue(50, 1000, "opacity"), 100);
  assert.equal(scrubValue(1, -1000, "width"), 1);
  assert.equal(scrubValue(NaN, 5, "x"), null);
  assert.equal(scrubValue(1, 5, "roundness"), null);
});

test("planEdit x moves the shape and its bound label", () => {
  const box = el("c", "rectangle", { x: 0, y: 0, boundElements: [{ id: "t", type: "text" }] });
  const text = el("t", "text", { containerId: "c", x: 10, y: 5, text: "hi", originalText: "hi" });
  const els = frozen([box, text]);
  const plan = planEdit(els, ["c"], "x", "40");
  assert.equal(plan.changed.get("c").x, 40);
  assert.equal(plan.changed.get("t").x, 50);
  assert.ok(plan.changed.get("c").version > box.version);
});

test("planEdit width scales the points of a line and repositions the label", () => {
  const line = el("l", "line", { width: 100, height: 20, points: [[0, 0], [100, 20]] });
  const plan = planEdit([line], ["l"], "width", "200");
  const next = plan.changed.get("l");
  assert.equal(next.width, 200);
  assert.deepEqual(next.points, [[0, 0], [200, 20]]);
  const box = el("c", "rectangle", { width: 100, height: 50, boundElements: [{ id: "t", type: "text" }] });
  const text = el("t", "text", { containerId: "c", width: 20, height: 25, x: 40, y: 12.5, textAlign: "center", verticalAlign: "middle" });
  const grown = planEdit([box, text], ["c"], "width", "300");
  assert.equal(grown.changed.get("t").x, 140);
});

test("planEdit relative values apply to every selected shape", () => {
  const els = [el("a", "rectangle", { width: 10 }), el("b", "rectangle", { width: 30 })];
  const plan = planEdit(els, ["a", "b"], "width", "+20");
  assert.equal(plan.changed.get("a").width, 30);
  assert.equal(plan.changed.get("b").width, 50);
  const minus = planEdit(els, ["a", "b"], "width", "-20");
  assert.equal(minus.changed.get("a").width, 1);
  assert.equal(minus.changed.get("b").width, 10);
});

test("planEdit absolute value on several shapes sets all of them", () => {
  const els = [el("a", "rectangle", { x: 1 }), el("b", "rectangle", { x: 2 })];
  const plan = planEdit(els, ["a", "b"], "x", "7");
  assert.equal(plan.changed.size, 2);
  assert.ok([...plan.changed.values()].every((e) => e.x === 7));
});

test("planEdit angle wraps and turns the bound label with it", () => {
  const box = el("c", "rectangle", { boundElements: [{ id: "t", type: "text" }] });
  const text = el("t", "text", { containerId: "c" });
  const plan = planEdit([box, text], ["c"], "angle", "450");
  assert.ok(Math.abs(plan.changed.get("c").angle - Math.PI / 2) < 1e-9);
  assert.equal(plan.changed.get("t").angle, plan.changed.get("c").angle);
  const neg = planEdit([box], ["c"], "angle", "+360");
  assert.equal(neg.noop, true);
});

test("planEdit stroke width and opacity are clamped; hidden shapes keep their opacity", () => {
  const a = el("a", "rectangle", { strokeWidth: 2, opacity: 50 });
  assert.equal(planEdit([a], ["a"], "strokeWidth", "0").changed.get("a").strokeWidth, 0.1);
  assert.equal(planEdit([a], ["a"], "strokeWidth", "7.25").changed.get("a").strokeWidth, 7.25);
  assert.equal(planEdit([a], ["a"], "opacity", "250").changed.get("a").opacity, 100);
  const hidden = hideElement(a);
  assert.equal(planEdit([hidden], ["a"], "opacity", "50").error, "Nothing selected has that");
});

test("planEdit corners: round and sharp", () => {
  const a = el("a", "rectangle");
  const round = planEdit([a], ["a"], "roundness", "round").changed.get("a");
  assert.deepEqual(round.roundness, { type: 3 });
  assert.equal(planEdit([round], ["a"], "roundness", "sharp").changed.get("a").roundness, null);
  assert.equal(planEdit([round], ["a"], "roundness", "round").noop, true);
  const arrow = el("r", "arrow");
  assert.deepEqual(planEdit([arrow], ["r"], "roundness", "round").changed.get("r").roundness, { type: 2 });
  assert.equal(planEdit([el("e", "ellipse")], ["e"], "roundness", "round").error, "Nothing selected has that");
});

test("planEdit font size resizes text and the label of a container", () => {
  const text = el("t", "text", { fontSize: 20, text: "hello", originalText: "hello", width: 60, height: 25 });
  const plan = planEdit([text], ["t"], "fontSize", "40", { measure });
  assert.equal(plan.changed.get("t").fontSize, 40);
  assert.ok(plan.changed.get("t").width > 60);
  const rel = planEdit([text], ["t"], "fontSize", "+4", { measure });
  assert.equal(rel.changed.get("t").fontSize, 24);
  const box = el("c", "rectangle", { width: 300, height: 100, boundElements: [{ id: "b", type: "text" }] });
  const bound = el("b", "text", { containerId: "c", fontSize: 20, text: "hi", originalText: "hi", width: 24, height: 25 });
  const viaBox = planEdit([box, bound], ["c"], "fontSize", "30", { measure });
  assert.equal(viaBox.changed.get("b").fontSize, 30);
});

test("planEdit rejects non-numbers, skips locked, never writes a non-finite number", () => {
  const a = el("a", "rectangle");
  const bad = planEdit([a], ["a"], "width", "wide");
  assert.equal(bad.error, "Type a number");
  assert.equal(bad.changed.size, 0);
  assert.equal(planEdit([el("l", "rectangle", { locked: true })], ["l"], "width", "5").error, "Nothing selected has that");
  assert.equal(planEdit([a], ["a"], "nope", "5").error, "Unknown field");
  const zero = el("z", "rectangle", { width: 0, height: 0 });
  const grown = planEdit([zero], ["z"], "width", "+5");
  assert.ok(Number.isFinite(grown.changed.get("z").width));
  const copy = JSON.stringify(a);
  planEdit([a], ["a"], "width", "99");
  assert.equal(JSON.stringify(a), copy);
});

test("applyEdit keeps order and returns the same array when nothing changed", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle")];
  assert.equal(applyEdit(els, { changed: new Map() }), els);
  const out = applyEdit(els, planEdit(els, ["b"], "x", "9"));
  assert.deepEqual(out.map((e) => e.id), ["a", "b"]);
  assert.equal(out[1].x, 9);
  assert.equal(out[0], els[0]);
});

test("tagsOfSelection and linksOfSelection read tags, notes, links and text references", () => {
  const a = setCustom(el("a", "rectangle", { link: "[[Plan]]" }), { tags: ["#Idea", "plain"], note: "check later" });
  const t = el("t", "text", { text: "see [[Other Page]] and ((abcdefghi))", originalText: "see [[Other Page]] and ((abcdefghi))" });
  const u = el("u", "rectangle", { link: "https://example.com/x" });
  const all = [a, t, u];
  const tags = tagsOfSelection(all, ["a", "t", "u"]);
  assert.deepEqual(tags.tags.map((x) => x.tag), ["#Idea", "plain"]);
  assert.equal(tags.tags[0].page, "Idea");
  assert.equal(tags.tags[1].page, null);
  assert.deepEqual(tags.notes, ["check later"]);
  const links = linksOfSelection(all, ["a", "t", "u"]);
  const kinds = links.map((l) => `${l.kind}:${l.title ?? l.uid ?? l.url}`);
  assert.ok(kinds.includes("page:Plan"));
  assert.ok(kinds.includes("page:Other Page"));
  assert.ok(kinds.includes("block:abcdefghi"));
  assert.ok(kinds.includes("url:https://example.com/x"));
  assert.ok(kinds.includes("page:Idea"));
  assert.equal(new Set(kinds).size, kinds.length);
  assert.equal(linksOfSelection(all, ["a", "t", "u"], { limit: 2 }).length, 2);
});

test("FIELDS has every field once and numeric fields have steps", () => {
  assert.equal(new Set(FIELDS.map((f) => f.key)).size, FIELDS.length);
  for (const f of FIELDS) assert.ok(f.select || f.step > 0);
});

test("readFields over 5,000 shapes is fast", () => {
  const els = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, "rectangle", { x: i }));
  const ids = els.slice(0, 40).map((e) => e.id);
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) { const t = performance.now(); readFields(els, ids); best = Math.min(best, performance.now() - t); }
  assert.ok(best < budget(50), `best of 3 was ${best.toFixed(1)} ms`);
});
