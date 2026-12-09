import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { centerOf, newElement } from "../src/model/elements.js";
import {
  aliasTargets, applyAliases, applyPlan, arcLayout, cleanGridOptions, fitTextWidth, fontSizeStep, invertColor, joinTexts, linesToStickyGrid,
  parseWidth, pathSampler, repeatTexts, repeatUnits, replaceAliases, splitTextLines, stepFontSize, textAlongLine, textOnArc, textOutline,
  textsToSticky, unwrapBoxes, wrapInBoxes,
} from "../src/model/text-tools.js";

const measure = (t, s) => String(t).length * s * 0.6;
let n = 0;
const newId = () => `id${++n}`;
const ctx = { newId, measure };

const text = (id, str, x = 0, y = 0, extra = {}) => {
  const lines = str.split("\n");
  const fs = extra.fontSize ?? 20;
  const w = Math.ceil(Math.max(...lines.map((l) => l.length)) * fs * 0.6);
  return { ...newElement("text", { text: str, originalText: str, x, y, width: w, height: lines.length * fs * 1.25, fontSize: fs, ...extra }, { newId }), id };
};
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const label = (id, container, str, extra = {}) =>
  text(id, str, container.x + 20, container.y + 20, { containerId: container.id, textAlign: "center", verticalAlign: "middle", ...extra });
const finiteDeep = (v) => {
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(finiteDeep);
  if (v && typeof v === "object") return Object.values(v).every(finiteDeep);
  return true;
};
const allFinite = (plan) => [...plan.changed.values(), ...plan.added, ...[...plan.before.values()].flat()].every((e) => finiteDeep(e));

test("split: each non-blank line becomes a text at the same pitch, original removed, input untouched", () => {
  const t = text("t", "one\n\n two \nthree", 10, 100);
  const copy = structuredClone(t);
  const plan = splitTextLines([t], ctx);
  assert.deepEqual(t, copy);
  assert.equal(plan.added.length, 3);
  assert.deepEqual(plan.added.map((e) => e.text), ["one", "two", "three"]);
  assert.deepEqual(plan.added.map((e) => e.y), [100, 100 + 2 * 25, 100 + 3 * 25]);
  assert.equal(plan.changed.get("t").isDeleted, true);
  assert.deepEqual(plan.select, plan.added.map((e) => e.id));
  assert.ok(allFinite(plan));
});

test("split: centred lines stay centred, rotated text keeps its rotation", () => {
  const t = text("t", "a\nlonger line", 0, 0, { textAlign: "center" });
  const plan = splitTextLines([t], ctx);
  const [a, b] = plan.added;
  assert.ok(Math.abs(centerOf(a)[0] - centerOf(b)[0]) < 1e-6);
  const r = text("r", "a\nb", 50, 50, { angle: 0.5 });
  const pr = splitTextLines([r], ctx);
  assert.ok(pr.added.every((e) => e.angle === 0.5));
  assert.ok(allFinite(pr));
});

test("split: single line, locked, bound and empty input give null", () => {
  assert.equal(splitTextLines([text("t", "one line")], ctx), null);
  assert.equal(splitTextLines([text("t", "a\nb", 0, 0, { locked: true })], ctx), null);
  assert.equal(splitTextLines([text("t", "a\nb", 0, 0, { containerId: "c" })], ctx), null);
  assert.equal(splitTextLines([], ctx), null);
  assert.equal(splitTextLines([text("t", "a\n \n")], ctx), null);
});

test("join: top to bottom, one line each, originals removed", () => {
  const a = text("a", "second", 40, 100);
  const b = text("b", "first\nwrapped", 10, 0);
  const plan = joinTexts([a, b], ctx);
  assert.equal(plan.added.length, 1);
  assert.equal(plan.added[0].text, "first wrapped\nsecond");
  assert.equal(plan.added[0].x, 10);
  assert.equal(plan.added[0].y, 0);
  assert.equal(plan.changed.get("a").isDeleted, true);
  assert.equal(plan.changed.get("b").isDeleted, true);
  assert.ok(allFinite(plan));
  assert.equal(joinTexts([a], ctx), null);
  assert.equal(joinTexts([a, text("l", "x", 0, 0, { locked: true })], ctx), null);
  assert.equal(joinTexts([], ctx), null);
});

test("sticky: a text becomes a sticky rectangle with a bound label in the sticky colours", () => {
  const t = text("t", "Buy milk", 100, 100);
  const plan = textsToSticky([t], ctx);
  const [r, l] = plan.added;
  assert.equal(r.type, "rectangle");
  assert.equal(r.backgroundColor, "#fff3bf");
  assert.ok(r.width >= 200 && r.height >= 140);
  assert.equal(l.containerId, r.id);
  assert.deepEqual(r.boundElements, [{ id: l.id, type: "text" }]);
  assert.equal(l.verticalAlign, "middle");
  assert.ok(Math.abs(centerOf(r)[0] - centerOf(t)[0]) < 1e-6);
  assert.ok(Math.abs(centerOf(l)[1] - centerOf(r)[1]) < 1);
  assert.deepEqual(plan.select, [r.id]);
  assert.equal(plan.changed.get("t").isDeleted, true);
  assert.ok(allFinite(plan));
  assert.equal(textsToSticky([], ctx), null);
  assert.equal(textsToSticky([text("e", "   ")], ctx), null);
});

test("sticky grid: lines laid out in columns from the text's corner", () => {
  const t = text("t", "a\nb\n\nc\nd", 30, 40);
  const plan = linesToStickyGrid([t], { columns: 2, gap: 10, ...ctx });
  const rects = plan.added.filter((e) => e.type === "rectangle");
  assert.equal(rects.length, 4);
  assert.equal(rects[0].x, 30);
  assert.equal(rects[0].y, 40);
  assert.equal(rects[1].x, 30 + rects[0].width + 10);
  assert.equal(rects[2].x, 30);
  assert.equal(rects[2].y, 40 + rects[0].height + 10);
  assert.ok(rects.every((r) => r.width === rects[0].width && r.height === rects[0].height));
  assert.deepEqual(plan.added.filter((e) => e.type === "text").map((e) => e.text), ["a", "b", "c", "d"]);
  assert.ok(allFinite(plan));
  assert.equal(linesToStickyGrid([], { columns: 3, gap: 1, ...ctx }), null);
  assert.equal(linesToStickyGrid([text("x", "")], { columns: 3, gap: 1, ...ctx }), null);
  assert.equal(linesToStickyGrid([t], { columns: NaN, gap: 1, ...ctx }), null);
  assert.deepEqual(cleanGridOptions({ columns: 99, gap: -5 }), { columns: 20, gap: 0 });
});

test("repeat: two numbered texts continue the series with the same spacing", () => {
  const a = text("a", "Step 1", 0, 0);
  const b = text("b", "Step 2", 100, 10);
  const plan = repeatTexts(repeatUnits([a, b], [a, b]), 3, ctx);
  assert.deepEqual(plan.added.map((e) => e.text), ["Step 3", "Step 4", "Step 5"]);
  assert.deepEqual(plan.added.map((e) => e.x), [200, 300, 400]);
  assert.deepEqual(plan.added.map((e) => e.y), [20, 30, 40]);
  assert.ok(plan.added.every((e) => e.version === 1 && e.groupIds.length === 0));
  assert.ok(allFinite(plan));
  const rev = repeatTexts(repeatUnits([b, a], [a, b]), 1, ctx);
  assert.equal(rev.added[0].text, "Step 3");
  assert.equal(rev.added[0].x, 200);
});

test("repeat: no numbers repeats the text, containers keep their label, bad input gives null", () => {
  const a = text("a", "Note", 0, 0);
  const b = text("b", "Note", 50, 0);
  assert.deepEqual(repeatTexts(repeatUnits([a, b], [a, b]), 2, ctx).added.map((e) => e.text), ["Note", "Note"]);
  const c1 = rect("c1", 0, 0, 100, 60);
  const c2 = rect("c2", 0, 100, 100, 60);
  const l1 = label("l1", c1, "A 07");
  const l2 = label("l2", c2, "A 08");
  const scene = [c1, l1, c2, l2];
  const plan = repeatTexts(repeatUnits([c1, l1, c2, l2], scene), 2, ctx);
  const rects = plan.added.filter((e) => e.type === "rectangle");
  const texts = plan.added.filter((e) => e.type === "text");
  assert.deepEqual(texts.map((e) => e.text), ["A 09", "A 10"]);
  assert.deepEqual(rects.map((e) => e.y), [200, 300]);
  assert.equal(texts[0].containerId, rects[0].id);
  assert.deepEqual(rects[0].boundElements, [{ id: texts[0].id, type: "text" }]);
  assert.ok(allFinite(plan));
  assert.equal(repeatTexts(repeatUnits([a], [a]), 2, ctx), null);
  assert.equal(repeatTexts(repeatUnits([a, b], [a, b]), 0, ctx), null);
  assert.equal(repeatTexts([{ shape: c1, text: l1 }, { shape: null, text: a }], 2, ctx), null);
  assert.equal(repeatUnits([text("k", "1", 0, 0, { locked: true })], []).length, 0);
});

test("outline: eight copies sit under the text, share a group with it, and use the colour", () => {
  const t = text("t", "Hi", 10, 10, { strokeColor: "#000000" });
  const plan = textOutline([t], { color: "#ffffff", thickness: 2, newId });
  const copies = plan.before.get("t");
  assert.equal(copies.length, 8);
  assert.ok(copies.every((c) => c.strokeColor === "#ffffff" && c.groupIds.length === 1));
  assert.equal(plan.changed.get("t").groupIds[0], copies[0].groupIds[0]);
  assert.ok(copies.every((c) => Math.abs(Math.hypot(c.x - 10, c.y - 10) - 2) < 1e-9));
  assert.equal(t.groupIds.length, 0);
  const next = applyPlan([rect("r", 0, 0, 1, 1), t], plan);
  assert.deepEqual(next.map((e) => e.id).slice(0, 2), ["r", copies[0].id]);
  assert.equal(next[next.length - 1].id, "t");
  assert.ok(allFinite(plan));
  assert.equal(textOutline([t], { color: "red", thickness: 2, newId }), null);
  assert.equal(textOutline([t], { color: "#ffffff", thickness: 0, newId }), null);
  assert.equal(textOutline([], { color: "#ffffff", thickness: 2, newId }), null);
  assert.equal(invertColor("#000000"), "#ffffff");
  assert.equal(invertColor("#fff"), "#000000");
  assert.equal(invertColor("transparent"), "#ffffff");
});

test("font ladder steps to the nearest size", () => {
  assert.equal(stepFontSize(20, 1), 28);
  assert.equal(stepFontSize(20, -1), 16);
  assert.equal(stepFontSize(18, 1), 20);
  assert.equal(stepFontSize(18, -1), 16);
  assert.equal(stepFontSize(96, 1), 96);
  assert.equal(stepFontSize(10, -1), 10);
  assert.equal(stepFontSize(NaN, 1), 28);
});

test("font size up keeps the centre and re-measures; at the end of the ladder nothing changes", () => {
  const t = text("t", "Hello", 100, 100, { fontSize: 20 });
  const [cx, cy] = centerOf(t);
  const plan = fontSizeStep([t], [t], 1, { measure });
  const up = plan.changed.get("t");
  assert.equal(up.fontSize, 28);
  assert.equal(up.width, Math.ceil(5 * 28 * 0.6));
  assert.equal(up.height, 28 * 1.25);
  assert.ok(Math.abs(centerOf(up)[0] - cx) < 1e-9 && Math.abs(centerOf(up)[1] - cy) < 1e-9);
  assert.equal(t.fontSize, 20);
  assert.equal(fontSizeStep([text("m", "x", 0, 0, { fontSize: 96 })], [], 1, { measure }), null);
  assert.equal(fontSizeStep([text("l", "x", 0, 0, { locked: true })], [], 1, { measure }), null);
  assert.equal(fontSizeStep([], [], 1, { measure }), null);
});

test("font size inside a container grows the box when the label no longer fits", () => {
  const c = rect("c", 0, 0, 60, 40);
  const l = label("l", c, "Hi", { fontSize: 20 });
  const plan = fontSizeStep([l], [c, l], 1, { measure });
  const nl = plan.changed.get("l");
  const nc = plan.changed.get("c");
  assert.equal(nl.fontSize, 28);
  assert.ok(nc.height >= nl.height + 10);
  assert.ok(nl.x >= nc.x && nl.y >= nc.y && nl.x + nl.width <= nc.x + nc.width);
  assert.ok(allFinite(plan));
});

test("fit width wraps to a fixed width and auto unwraps", () => {
  const t = text("t", "the quick brown fox jumps over", 0, 0);
  assert.deepEqual(parseWidth("300px"), { width: 300 });
  assert.deepEqual(parseWidth("Auto"), { auto: true });
  assert.equal(parseWidth("abc"), null);
  assert.equal(parseWidth("5"), null);
  const plan = fitTextWidth([t], { width: 100 }, { measure });
  const w = plan.changed.get("t");
  assert.equal(w.autoResize, false);
  assert.equal(w.width, 100);
  assert.ok(w.text.split("\n").length > 1);
  assert.equal(w.originalText, t.originalText);
  assert.equal(w.height, w.text.split("\n").length * 25);
  const back = fitTextWidth([w], { auto: true }, { measure }).changed.get("t");
  assert.equal(back.autoResize, true);
  assert.equal(back.text, "the quick brown fox jumps over");
  assert.equal(fitTextWidth([t], null, { measure }), null);
  assert.equal(fitTextWidth([], { auto: true }, { measure }), null);
});

test("wrap in boxes: rectangle with padding, bound centred text, box sits under the text; unwrap reverses", () => {
  const t = text("t", "Hello", 100, 100, { groupIds: ["g"] });
  const plan = wrapInBoxes([t], { newId });
  const box = plan.before.get("t")[0];
  assert.equal(box.type, "rectangle");
  assert.equal(box.width, t.width + 24);
  assert.equal(box.height, t.height + 24);
  assert.deepEqual(box.groupIds, ["g"]);
  const bt = plan.changed.get("t");
  assert.equal(bt.containerId, box.id);
  assert.deepEqual(box.boundElements, [{ id: "t", type: "text" }]);
  assert.ok(Math.abs(centerOf(bt)[0] - centerOf(box)[0]) < 1e-6);
  assert.ok(allFinite(plan));
  const scene = applyPlan([t], plan);
  assert.equal(scene[0].id, box.id);
  const arrow = { ...baseElement("ar", "arrow", 0, 0, 10, 10), startBinding: { elementId: box.id, focus: 0, gap: 1 }, endBinding: null, points: [[0, 0], [10, 10]] };
  const un = unwrapBoxes([scene[0]], [...scene, arrow]);
  assert.equal(un.changed.get(box.id).isDeleted, true);
  assert.equal(un.changed.get("t").containerId, null);
  assert.equal(un.changed.get("ar").startBinding, null);
  assert.deepEqual(un.select, ["t"]);
  assert.equal(unwrapBoxes([rect("e", 0, 0, 5, 5)], [rect("e", 0, 0, 5, 5)]), null);
  assert.equal(unwrapBoxes([{ ...box, locked: true }], scene), null);
  assert.equal(wrapInBoxes([], { newId }), null);
  assert.equal(wrapInBoxes([text("x", "a", 0, 0, { containerId: "c" })], { newId }), null);
});

test("wrap in boxes follows a rotated text", () => {
  const t = text("t", "Hello", 100, 100, { angle: 0.7 });
  const plan = wrapInBoxes([t], { newId });
  const box = plan.before.get("t")[0];
  assert.equal(box.angle, 0.7);
  assert.ok(allFinite(plan));
  const bt = plan.changed.get("t");
  assert.ok(Math.abs(centerOf(bt)[0] - centerOf(box)[0]) < 1e-6);
  assert.ok(Math.abs(centerOf(bt)[1] - centerOf(box)[1]) < 1e-6);
});

test("link alias: tokens become [alias](target), existing aliases are replaced, blank alias keeps the link", () => {
  const t = text("t", "see [[Plant Zones]] and ((abc_123-x)) and [old]([[Other]])", 0, 0);
  const targets = aliasTargets([t], [t]);
  assert.deepEqual(targets.map((x) => x.target), ["[[Plant Zones]]", "((abc_123-x))", "[[Other]]"]);
  assert.equal(targets[2].alias, "old");
  const out = replaceAliases(t.text, new Map([["[[Plant Zones]]", "zones"], ["[[Other]]", "new"], ["((abc_123-x))", " "]]));
  assert.equal(out, "see [zones]([[Plant Zones]]) and ((abc_123-x)) and [new]([[Other]])");
  const plan = applyAliases([t], [t], new Map([["[[Plant Zones]]", "zones"]]), { measure });
  const nt = plan.changed.get("t");
  assert.ok(nt.text.includes("[zones]([[Plant Zones]])"));
  assert.ok(nt.width > t.width);
  assert.ok(allFinite(plan));
  assert.equal(applyAliases([t], [t], new Map(), { measure }), null);
  assert.equal(applyAliases([{ ...t, locked: true }], [], new Map([["[[Plant Zones]]", "z"]]), { measure }), null);
  assert.deepEqual(aliasTargets([], []), []);
});

test("link alias: a linked box with an empty label gets the alias as its label and keeps its link", () => {
  const c = rect("c", 0, 0, 150, 60, { link: "[[Page]]" });
  const l = label("l", c, "");
  const [target] = aliasTargets([c], [c, l]);
  assert.equal(target.target, "[[Page]]");
  const plan = applyAliases([c, l], [c, l], new Map([["[[Page]]", "My page"]]), { measure });
  assert.equal(plan.changed.get("l").text, "My page");
  assert.equal(plan.changed.has("c"), false);
  assert.ok(allFinite(plan));
  const withText = label("l2", c, "already");
  assert.deepEqual(aliasTargets([c], [c, withText]), []);
});

test("arc layout: clockwise from the top starts upright and turns, counter-clockwise reads along the bottom", () => {
  const chars = [{ ch: "a", w: 10 }, { ch: "b", w: 10 }];
  const cw = arcLayout(chars, { radius: 100, startDeg: -90, clockwise: true });
  assert.ok(Math.abs(cw[0].cx - 5) < 0.5 && cw[0].cy < -99);
  assert.ok(Math.abs(cw[0].angle) < 0.06 || cw[0].angle > Math.PI * 2 - 0.06);
  assert.ok(cw[1].cx > cw[0].cx);
  const ccw = arcLayout(chars, { radius: 100, startDeg: 90, clockwise: false });
  assert.ok(ccw[0].cy > 99);
  assert.ok(ccw[1].cx > ccw[0].cx);
  assert.ok(ccw.every((l) => l.angle >= 0 && l.angle < Math.PI * 2));
  assert.deepEqual(arcLayout(chars, { radius: 0 }), []);
  const wide = arcLayout(chars, { radius: 100, spacing: 3 });
  assert.ok(Math.hypot(wide[1].cx - wide[0].cx, wide[1].cy - wide[0].cy) > Math.hypot(cw[1].cx - cw[0].cx, cw[1].cy - cw[0].cy));
});

test("text on arc: one text per letter, grouped, original removed, spaces skipped", () => {
  const t = text("t", "A B", 100, 100);
  const plan = textOnArc(t, { radius: 150, startDeg: -90, clockwise: true, spacing: 1, ...ctx });
  assert.equal(plan.added.length, 2);
  assert.deepEqual(plan.added.map((e) => e.text), ["A", "B"]);
  assert.equal(new Set(plan.added.map((e) => e.groupIds[0])).size, 1);
  assert.equal(plan.changed.get("t").isDeleted, true);
  assert.ok(plan.added.every((e) => e.angle >= 0 && e.fontSize === 20));
  const [ox, oy] = centerOf(t);
  const [cx, cy] = centerOf(plan.added[0]);
  assert.ok(Math.abs(Math.hypot(cx - ox, cy - oy) - 150) < 0.5);
  assert.ok(allFinite(plan));
  assert.equal(textOnArc(text("m", "a\nb"), { radius: 100, ...ctx }), null);
  assert.equal(textOnArc(text("l", "ab", 0, 0, { locked: true }), { radius: 100, ...ctx }), null);
  assert.equal(textOnArc(text("e", "  "), { radius: 100, ...ctx }), null);
  assert.equal(textOnArc(t, { radius: 0, ...ctx }), null);
  assert.equal(textOnArc(t, { radius: 100, spacing: 0, ...ctx }), null);
});

test("path sampler walks arc length and extends past the ends", () => {
  const p = pathSampler([[0, 0], [10, 0], [10, 10]]);
  assert.equal(p.total, 20);
  assert.deepEqual([p.at(5).x, p.at(5).y, p.at(5).angle], [5, 0, 0]);
  const v = p.at(15);
  assert.ok(v.x === 10 && v.y === 5 && Math.abs(v.angle - Math.PI / 2) < 1e-9);
  assert.equal(p.at(-5).x, -5);
  assert.equal(p.at(30).y, 20);
  assert.equal(pathSampler([[0, 0], [0, 0]]), null);
  assert.equal(pathSampler([[0, NaN], [1, 1]]), null);
  assert.equal(pathSampler([]), null);
});

test("text along line: letters follow the line, rotated per segment, line kept", () => {
  const line = { ...baseElement("ln", "line", 0, 200, 100, 100), points: [[0, 0], [100, 0], [100, 100]] };
  const t = text("t", "abcdefghij", 0, 0);
  const plan = textAlongLine(t, line, ctx);
  assert.equal(plan.added.length, 10);
  assert.ok(plan.added.slice(0, 5).every((e) => e.angle === 0));
  assert.ok(plan.added.some((e) => Math.abs(e.angle - Math.PI / 2) < 1e-9));
  assert.ok(plan.added[0].y < 200);
  assert.equal(plan.changed.has("ln"), false);
  assert.equal(plan.changed.get("t").isDeleted, true);
  assert.ok(allFinite(plan));
  const flat = { ...line, points: [[0, 0], [0, 0]] };
  assert.equal(textAlongLine(t, flat, ctx), null);
  assert.equal(textAlongLine(text("m", "a\nb"), line, ctx), null);
  assert.equal(textAlongLine(t, null, ctx), null);
  const rot = { ...line, angle: 0.5 };
  assert.ok(allFinite(textAlongLine(t, rot, ctx)));
});

test("applyPlan keeps scene order, puts new elements under their anchor and appends the rest", () => {
  const a = rect("a", 0, 0, 1, 1);
  const b = rect("b", 0, 0, 1, 1);
  const plan = { changed: new Map([["a", { ...a, x: 9 }]]), before: new Map([["b", [rect("n1", 0, 0, 1, 1)]]]), added: [rect("n2", 0, 0, 1, 1)] };
  const out = applyPlan([a, b], plan);
  assert.deepEqual(out.map((e) => e.id), ["a", "n1", "b", "n2"]);
  assert.equal(out[0].x, 9);
  assert.equal(out[1].index, null);
});

const near2 = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);

test("text along a right-to-left rotated line sits on the line (pivot is the points' bbox centre)", () => {
  const t = text("t", "abc", 0, 0);
  const l = { ...baseElement("l", "line", 300, 300, 200, 200), points: [[0, 0], [-200, -200]], angle: Math.PI / 2 };
  const plan = textAlongLine(t, l, ctx);
  for (const e of plan.added) {
    const cx = e.x + e.width / 2;
    const cy = e.y + e.height / 2;
    // the rotated line runs (100,300) to (300,100): x + y = 400
    assert.ok(Math.abs(cx + cy - 400) < 40, `letter centre ${cx},${cy} off the line`);
  }
});

const arrowWithLabel = (points, x, y, w, h) => {
  const arrow = { ...baseElement("ar", "arrow", x, y, w, h), points, boundElements: [{ id: "lb", type: "text" }] };
  const lb = label("lb", arrow, "[[Pump A]]", { x: 0, y: 0 });
  return { arrow, lb };
};

for (const [name, points, x, y, w, h] of [
  ["vertical", [[0, 0], [0, 200]], 100, 100, 0, 200],
  ["right to left", [[0, 0], [-200, 0]], 400, 100, 200, 0],
]) {
  test(`arrow label (${name}): font size and alias keep the arrow untouched and the label on it`, () => {
    const { arrow, lb } = arrowWithLabel(points, x, y, w, h);
    const scene = [arrow, lb];
    const mid = [x + (points[0][0] + points[1][0]) / 2, y + (points[0][1] + points[1][1]) / 2];
    const check = (plan) => {
      assert.ok(plan);
      assert.equal(plan.changed.has("ar"), false);
      const l = plan.changed.get("lb");
      assert.equal(l.text.includes("\n"), false);
      near2(l.x + l.width / 2, mid[0]);
      near2(l.y + l.height / 2, mid[1]);
    };
    check(fontSizeStep([lb], scene, 1, { measure }));
    check(fontSizeStep([lb], scene, -1, { measure }));
    const aliased = applyAliases([lb], scene, new Map([["[[Pump A]]", "pump"]]), { measure });
    assert.equal(aliased.changed.get("lb").originalText, "[pump]([[Pump A]])");
    assert.equal(aliased.changed.has("ar"), false);
    const l = aliased.changed.get("lb");
    near2(l.x + l.width / 2, mid[0]);
    near2(l.y + l.height / 2, mid[1]);
  });
}
