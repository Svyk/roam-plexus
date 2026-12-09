import assert from "node:assert/strict";
import test from "node:test";

import { ARROWHEADS, createBuilder } from "../src/model/build.js";

const counter = () => { let n = 0; return () => `id${++n}`; };
const measure = (s, fs) => s.length * fs * 0.5;
const mk = (extra = {}) => createBuilder({ measure, newId: counter(), ...extra });
const byId = (els) => new Map(els.map((e) => [e.id, e]));
const finite = (el) => [el.x, el.y, el.width, el.height, ...(el.points ? el.points.flat() : [])].every(Number.isFinite);

// ---- API-01 style keys ----

test("style takes all 15 keys, roundness is another way to say sharpness, bad values throw", () => {
  const b = mk();
  const st = b.style({
    strokeColor: "#111", backgroundColor: "#eee", angle: 0.5, fillStyle: "hachure", strokeWidth: 3, strokeStyle: "dashed", roughness: 2,
    opacity: 50, roundness: "sharp", fontFamily: "helvetica", fontSize: 18, textAlign: "right", verticalAlign: "bottom",
    startArrowhead: "bar", endArrowhead: "triangle_outline",
  });
  assert.deepEqual([st.strokeColor, st.backgroundColor, st.angle, st.fillStyle, st.strokeWidth, st.strokeStyle, st.roughness, st.opacity], ["#111", "#eee", 0.5, "hachure", 3, "dashed", 2, 50]);
  assert.deepEqual([st.sharpness, st.fontFamily, st.fontSize, st.textAlign, st.verticalAlign, st.startArrowhead, st.endArrowhead], ["sharp", 2, 18, "right", "bottom", "bar", "triangle_outline"]);
  assert.equal(b.style({ roundness: "round" }).sharpness, "round");
  assert.equal(b.style({ roundness: { type: 3 } }).sharpness, "round");
  assert.equal(b.style({ roundness: null }).sharpness, "sharp");
  assert.equal(b.style({ endArrowhead: "none" }).endArrowhead, null);
  for (const bad of [{ roundness: "soft" }, { verticalAlign: "centre" }, { startArrowhead: "spike" }, { endArrowhead: 4 }]) assert.throws(() => b.style(bad), /must be/);
});

test("style arrowheads and vertical align reach the elements", () => {
  const b = mk();
  b.style({ endArrowhead: "bar", startArrowhead: "circle_outline" });
  const r1 = b.rect(0, 0, 50, 50);
  const r2 = b.rect(200, 0, 50, 50);
  const a = b.arrow(r1, r2);
  const free = b.arrowThrough([[0, 100], [100, 100]]);
  const m = byId(b.elements());
  assert.equal(m.get(a).startArrowhead, "circle_outline");
  assert.equal(m.get(a).endArrowhead, "bar");
  assert.equal(m.get(free).endArrowhead, "bar");
  const t = mk();
  t.style({ verticalAlign: "bottom" });
  const id = t.text(0, 0, "hi");
  assert.equal(byId(t.elements()).get(id).verticalAlign, "bottom");
});

test("per-shape overrides are checked and win over the style", () => {
  const b = mk();
  const id = b.rect(0, 0, 10, 10, { fillStyle: "zigzag", strokeStyle: "dotted", strokeWidth: 5, roughness: 0, opacity: 30, backgroundColor: "#ff0" });
  const el = byId(b.elements()).get(id);
  assert.deepEqual([el.fillStyle, el.strokeStyle, el.strokeWidth, el.roughness, el.opacity, el.backgroundColor], ["zigzag", "dotted", 5, 0, 30, "#ff0"]);
  assert.throws(() => b.rect(0, 0, 1, 1, { fillStyle: "plaid" }), /fill must be/);
  assert.throws(() => b.rect(0, 0, 1, 1, { opacity: 500 }), /opacity/);
});

// ---- API-06 text ----

test("text wraps at a character count and at a pixel width", () => {
  const b = mk();
  const wrapped = b.text(0, 0, "aaaa bbbb cccc dddd", { wrapAt: 9, fontSize: 10 });
  const fixed = b.text(0, 0, "aaaa bbbb cccc dddd", { width: 60, fontSize: 10 });
  const m = byId(b.elements());
  assert.equal(m.get(wrapped).text, "aaaa bbbb\ncccc dddd");
  assert.equal(m.get(wrapped).autoResize, true);
  assert.equal(m.get(fixed).width, 60);
  assert.equal(m.get(fixed).autoResize, false);
  assert.ok(m.get(fixed).text.includes("\n"));
  assert.throws(() => b.text(0, 0, "x", { wrapAt: 0 }), /wrapAt/);
  assert.throws(() => b.text(0, 0, "x", { wrapAt: 1.5 }), /wrapAt/);
  assert.throws(() => b.text(0, 0, "x", { width: -4 }), /width/);
});

test("a fixed-size text keeps the height given", () => {
  const b = mk();
  const id = b.text(0, 0, "hi", { width: 100, height: 80 });
  const el = byId(b.elements()).get(id);
  assert.deepEqual([el.width, el.height], [100, 80]);
});

test("text alignment is kept, and box wraps text in a container", () => {
  const b = mk();
  const t = b.text(0, 0, "a\nlonger line", { textAlign: "center", fontSize: 10 });
  assert.equal(byId(b.elements()).get(t).textAlign, "center");
  for (const [kind, type] of [["box", "rectangle"], ["ellipse", "ellipse"], ["diamond", "diamond"]]) {
    const c = mk();
    const id = c.text(10, 20, "hello", { box: kind });
    const els = c.elements();
    const m = byId(els);
    assert.equal(m.get(id).type, type);
    assert.equal(els.length, 2);
    const label = els.find((e) => e.type === "text");
    assert.equal(label.containerId, id);
    assert.deepEqual([m.get(id).x, m.get(id).y], [10, 20]);
  }
  assert.throws(() => mk().text(0, 0, "x", { box: "hexagon" }), /box must be/);
});

test("boxPadding changes the size of the box", () => {
  const small = mk();
  const big = mk();
  const a = small.box("hello world", { boxPadding: 2 });
  const b = big.box("hello world", { boxPadding: 30 });
  const sa = small.size(a);
  const sb = big.size(b);
  assert.ok(sb.width - sa.width >= 55);
  assert.ok(sb.height - sa.height >= 55);
  assert.throws(() => mk().box("x", { boxPadding: -1 }), /boxPadding/);
  assert.equal(mk().box("x", { padding: 4 }) != null, true);
});

test("box text alignment and vertical alignment place the label inside the box", () => {
  const b = mk();
  const id = b.box("hi", { x: 0, y: 0, width: 200, height: 100, textAlign: "left", verticalAlign: "top" });
  const els = b.elements();
  const label = els.find((e) => e.type === "text");
  assert.equal(label.x, 5);
  assert.equal(label.y, 5);
  const c = mk();
  c.box("hi", { x: 0, y: 0, width: 200, height: 100, textAlign: "right", verticalAlign: "bottom" });
  const l2 = c.elements().find((e) => e.type === "text");
  assert.equal(l2.x + l2.width, 195);
  assert.equal(l2.y + l2.height, 95);
  assert.ok(id);
});

test("a blob box is a polygon outline with loose text in one group", () => {
  const b = mk();
  const id = b.text(0, 0, "blobby", { box: "blob" });
  const els = b.elements();
  const blob = byId(els).get(id);
  const label = els.find((e) => e.type === "text");
  assert.equal(blob.type, "line");
  assert.equal(label.containerId, null);
  assert.equal(blob.groupIds.length, 1);
  assert.deepEqual(blob.groupIds, label.groupIds);
  assert.ok(els.every(finite));
});

// ---- API-08 sticky ----

test("sticky is a yellow box with a fitted label", () => {
  const b = mk();
  const id = b.sticky("Remember the milk", { x: 10, y: 20 });
  const els = b.elements();
  const note = byId(els).get(id);
  assert.equal(note.type, "rectangle");
  assert.equal(note.backgroundColor, "#fff3bf");
  assert.equal(note.roughness, 0);
  assert.ok(note.width >= 200 && note.height >= 140);
  assert.deepEqual([note.x, note.y], [10, 20]);
  const label = els.find((e) => e.type === "text");
  assert.equal(label.containerId, id);
  assert.ok(label.x >= note.x && label.x + label.width <= note.x + note.width);
});

test("sticky shrinks the label to fit a fixed box and allows empty text", () => {
  const b = mk();
  const id = b.sticky("a long note that will not fit at the full size in a tiny note box", { width: 120, height: 60, fontSize: 24 });
  const els = b.elements();
  const label = els.find((e) => e.type === "text");
  assert.ok(label.fontSize < 24);
  assert.ok(label.height + 20 <= 60 || label.fontSize === 8);
  assert.equal(byId(els).get(id).height, 60);
  const empty = mk();
  const e = empty.sticky("");
  const only = empty.elements();
  assert.equal(only.length, 1);
  assert.equal(only[0].id, e);
  assert.deepEqual([only[0].width, only[0].height], [200, 140]);
  assert.throws(() => mk().sticky("x", { width: NaN }), /width/);
});

// ---- API-11 free arrow, heads ----

test("arrowThrough runs through free points with every head kind", () => {
  for (const kind of ARROWHEADS) {
    const b = mk();
    const id = b.arrowThrough([[10, 10], [50, 10], [50, 60]], { startArrowhead: kind, endArrowhead: kind });
    const el = byId(b.elements()).get(id);
    assert.equal(el.type, "arrow");
    assert.deepEqual(el.points, [[0, 0], [40, 0], [40, 50]]);
    assert.deepEqual([el.x, el.y, el.width, el.height], [10, 10, 40, 50]);
    assert.equal(el.startArrowhead, kind);
    assert.equal(el.endArrowhead, kind);
  }
});

test("arrowThrough defaults, none heads and bad input", () => {
  const b = mk();
  const id = b.arrowThrough([[0, 0], [10, 0]]);
  const none = b.arrowThrough([[0, 0], [10, 0]], { endArrowhead: "none" });
  const m = byId(b.elements());
  assert.deepEqual([m.get(id).startArrowhead, m.get(id).endArrowhead], [null, "arrow"]);
  assert.equal(m.get(none).endArrowhead, null);
  assert.throws(() => b.arrowThrough([[0, 0]]), /at least 2/);
  assert.throws(() => b.arrowThrough([[0, 0], [NaN, 1]]), /points/);
  assert.throws(() => b.arrowThrough("nope"), /points/);
  assert.throws(() => b.arrowThrough([[0, 0], [1, 1]], { endArrowhead: "spike" }), /endArrowhead/);
});

test("arrow with an array of points is the same as arrowThrough, with optional bound ends", () => {
  const b = mk();
  const r = b.rect(100, 0, 50, 50);
  const id = b.arrow([[0, 25], [100, 25]], { to: r, label: "go" });
  const els = b.elements();
  const m = byId(els);
  const el = m.get(id);
  assert.equal(el.endBinding.elementId, r);
  assert.equal(el.startBinding, null);
  assert.ok(m.get(r).boundElements.some((x) => x.id === id));
  const label = els.find((e) => e.type === "text");
  assert.equal(label.containerId, id);
  assert.ok(finite(label));
  assert.throws(() => b.arrow([[0, 0], [1, 1]], { from: "nope" }), /Unknown element/);
});

test("arrow between ids still works and gets a head kind from the style", () => {
  const b = mk();
  const a = b.rect(0, 0, 50, 50);
  const c = b.rect(200, 0, 50, 50);
  const id = b.arrow(a, c, { endArrowhead: "diamond" });
  assert.equal(byId(b.elements()).get(id).endArrowhead, "diamond");
  assert.throws(() => b.arrow(a, c, { endArrowhead: "spike" }), /endArrowhead/);
});

// ---- API-12 connect ----

test("connect leaves by the chosen sides with padding", () => {
  const b = mk();
  const a = b.rect(0, 0, 100, 50);
  const c = b.rect(300, 200, 100, 50);
  const id = b.connect(a, c, { fromSide: "bottom", toSide: "left", padding: 10, via: [[50, 225]] });
  const els = b.elements();
  const el = byId(els).get(id);
  const abs = el.points.map((p) => [el.x + p[0], el.y + p[1]]);
  assert.deepEqual(abs[0], [50, 60]);
  assert.deepEqual(abs[1], [50, 225]);
  assert.deepEqual(abs[2], [290, 225]);
  assert.deepEqual(el.points[0], [0, 0]);
  assert.equal(el.startBinding.elementId, a);
  assert.equal(el.endBinding.elementId, c);
  assert.equal(el.startBinding.gap, 10);
  assert.ok(byId(els).get(a).boundElements.some((x) => x.id === id));
  assert.ok(finite(el));
});

test("connect follows a shape that moves, and without a side leaves along the line", () => {
  const b = mk();
  const a = b.rect(0, 0, 100, 100);
  const c = b.rect(400, 0, 100, 100);
  const id = b.connect(a, c, { padding: 0 });
  b.place(c, 400, 300);
  const el = byId(b.elements()).get(id);
  const end = [el.x + el.points[1][0], el.y + el.points[1][1]];
  assert.ok(end[1] > 100 && end[0] >= 400);
  assert.ok(finite(el));
});

test("connect heads and label, and refusals", () => {
  const b = mk();
  const a = b.rect(0, 0, 50, 50);
  const c = b.rect(200, 0, 50, 50);
  const both = b.connect(a, c, { heads: "both", label: "yes" });
  const els = b.elements();
  const el = byId(els).get(both);
  assert.deepEqual([el.startArrowhead, el.endArrowhead], ["arrow", "arrow"]);
  assert.ok(els.some((e) => e.type === "text" && e.containerId === both && e.text === "yes"));
  const obj = b.connect(a, c, { heads: { start: "dot", end: "none" } });
  assert.deepEqual([byId(b.elements()).get(obj).startArrowhead, byId(b.elements()).get(obj).endArrowhead], ["dot", null]);
  assert.throws(() => b.connect(a, a), /one element/);
  assert.throws(() => b.connect(a, c, { fromSide: "middle" }), /fromSide/);
  assert.throws(() => b.connect(a, c, { padding: -1 }), /padding/);
  assert.throws(() => b.connect(a, c, { heads: "nine" }), /heads/);
  assert.throws(() => b.connect(a, c, { via: "x" }), /via/);
  assert.throws(() => b.connect(a, c, { via: [[1, NaN]] }), /via/);
  assert.throws(() => b.connect(a, "nope"), /Unknown element/);
  const line = b.line(0, 0, [[0, 0], [1, 1]]);
  assert.throws(() => b.connect(a, line), /Cannot bind/);
});

// ---- API-13 label ----

test("a line label is loose text at the middle of the line", () => {
  const b = mk();
  const id = b.line(0, 0, [[0, 0], [200, 0]], { label: "mid" });
  const els = b.elements();
  const text = els.find((e) => e.type === "text");
  assert.equal(text.containerId, null);
  assert.equal(text.text, "mid");
  assert.ok(Math.abs(text.x + text.width / 2 - 100) < 1);
  assert.ok(Math.abs(text.y + text.height / 2 - 0) < 1);
  assert.ok(byId(els).get(id));
});

test("label() adds text to an existing line or arrow, once", () => {
  const b = mk();
  const line = b.line(0, 0, [[0, 0], [100, 100]]);
  const arrow = b.arrowThrough([[0, 0], [100, 0]]);
  const t1 = b.label(line, "diag");
  const t2 = b.label(arrow, "flat");
  const m = byId(b.elements());
  assert.equal(m.get(t1).containerId, null);
  assert.equal(m.get(t2).containerId, arrow);
  assert.ok(m.get(arrow).boundElements.some((x) => x.id === t2));
  assert.throws(() => b.label(line, "again"), /already has a label/);
  assert.throws(() => b.label(arrow, "x"), /already has a label/);
  assert.throws(() => b.label(b.rect(0, 0, 5, 5), "x"), /line or an arrow/);
  assert.throws(() => b.label(b.line(0, 0, [[0, 0], [5, 5]]), ""), /empty/);
});

// ---- API-14 group ----

test("group gives elements one new outer group id, with bound text", () => {
  const b = mk();
  const a = b.box("one", { x: 0, y: 0 });
  const c = b.rect(300, 0, 50, 50);
  const g = b.group([a, c]);
  const els = b.elements();
  for (const el of els) assert.deepEqual(el.groupIds, [g]);
  assert.equal(els.length, 3);
  const inner = b.group([a, c]);
  const again = b.elements();
  assert.deepEqual(again.find((e) => e.id === a).groupIds, [g, inner]);
  assert.throws(() => b.group([a]), /at least two/);
  assert.throws(() => b.group("x"), /at least two/);
  const f = b.frame(0, 0, 10, 10);
  assert.throws(() => b.group([a, f]), /frame/);
});

// ---- API-16 embed ----

test("embed makes the same card as the embed command", () => {
  const b = mk();
  const id = b.embed("((abcdefghi))", { x: 10, y: 20, label: "My block" });
  const els = b.elements();
  const card = byId(els).get(id);
  assert.equal(card.type, "rectangle");
  assert.equal(card.customData.plexus.embed, "((abcdefghi))");
  assert.equal(card.link, "((abcdefghi))");
  assert.equal(card.strokeStyle, "dashed");
  assert.deepEqual([card.x, card.y, card.width, card.height], [10, 20, 360, 200]);
  const label = els.find((e) => e.type === "text");
  assert.equal(label.containerId, id);
  assert.equal(label.originalText, "My block");
  assert.deepEqual(card.boundElements, [{ id: label.id, type: "text" }]);
  const page = b.embed("[[Daily notes]]", { width: 400, height: 100 });
  const c2 = byId(b.elements()).get(page);
  assert.equal(c2.customData.plexus.embed, "[[Daily notes]]");
  assert.equal(c2.width, 400);
});

test("embed follows a moved card and refuses bad targets", () => {
  const b = mk();
  const id = b.embed("abcdefghi");
  b.place(id, 500, 500);
  const els = b.elements();
  const card = els.find((e) => e.id === id);
  const label = els.find((e) => e.type === "text");
  assert.equal(card.customData.plexus.embed, "((abcdefghi))");
  assert.ok(label.x > 500 && label.y > 500);
  assert.throws(() => b.embed("not a ref"), /embed needs/);
  assert.throws(() => b.embed(5), /embed needs/);
  assert.throws(() => b.embed("((abcdefghi))", { width: 0 }), /more than 0/);
  assert.throws(() => b.embed("((abcdefghi))", { x: NaN }), /finite/);
});

test("builder methods refuse to run after the builder is sealed", () => {
  const b = mk();
  const a = b.rect(0, 0, 10, 10);
  const c = b.rect(50, 0, 10, 10);
  b.seal();
  for (const fn of [() => b.sticky("x"), () => b.embed("((abcdefghi))"), () => b.group([a, c]), () => b.connect(a, c), () => b.arrowThrough([[0, 0], [1, 1]]), () => b.text(0, 0, "x", { box: "box" })]) {
    assert.throws(fn, /Already committed/);
  }
});

test("new builder methods give finite numbers and do not change what they were given", () => {
  const b = mk();
  const pts = [[0, 0], [10, 10]];
  const via = [[5, 80]];
  const a = b.rect(0, 0, 40, 40);
  const c = b.rect(200, 100, 40, 40);
  b.arrowThrough(pts, { label: "x" });
  b.connect(a, c, { via, fromSide: "bottom", toSide: "top" });
  b.sticky("note");
  b.embed("((abcdefghi))");
  assert.deepEqual(pts, [[0, 0], [10, 10]]);
  assert.deepEqual(via, [[5, 80]]);
  assert.ok(b.elements().every(finite));
});
