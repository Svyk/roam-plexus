import assert from "node:assert/strict";
import test from "node:test";

import { createBuilder, DEFAULT_STYLE } from "../src/model/build.js";

const counter = () => { let n = 0; return () => `id${++n}`; };
const measure = (s, fs) => s.length * fs * 0.5;
const mk = (extra = {}) => createBuilder({ measure, newId: counter(), ...extra });
const first = (b) => b.elements()[0];

test("a plain builder writes the same defaults as before", () => {
  const b = mk();
  b.rect(0, 0, 10, 10);
  const el = first(b);
  assert.equal(el.strokeStyle, "solid");
  assert.equal(el.opacity, 100);
  assert.equal(el.angle, 0);
  assert.deepEqual(el.roundness, { type: 3 });
  assert.deepEqual(b.style(), DEFAULT_STYLE);
});

test("setters return the value they set and apply to later shapes only", () => {
  const b = mk();
  const early = b.rect(0, 0, 10, 10);
  assert.equal(b.fill("hachure"), "hachure");
  assert.equal(b.strokeStyle("dashed"), "dashed");
  assert.equal(b.opacity(40), 40);
  assert.equal(b.roughness(2), 2);
  assert.equal(b.strokeWidth(4), 4);
  assert.equal(b.angle(0.5), 0.5);
  const late = b.rect(0, 0, 10, 10);
  const els = new Map(b.elements().map((e) => [e.id, e]));
  assert.equal(els.get(early).fillStyle, "solid");
  const l = els.get(late);
  assert.deepEqual([l.fillStyle, l.strokeStyle, l.opacity, l.roughness, l.strokeWidth, l.angle], ["hachure", "dashed", 40, 2, 4, 0.5]);
});

test("numeric forms of fill and stroke style are accepted", () => {
  const b = mk();
  assert.equal(b.fill(0), "hachure");
  assert.equal(b.fill(1), "cross-hatch");
  assert.equal(b.fill(2), "solid");
  assert.equal(b.strokeStyle(1), "dashed");
  assert.equal(b.strokeStyle(2), "dotted");
  assert.equal(b.sharpness(0), "sharp");
  assert.equal(b.sharpness(1), "round");
  assert.equal(b.fill(" Cross-Hatch "), "cross-hatch");
});

test("fonts by id or name; size and alignment reach the text", () => {
  const b = mk();
  assert.equal(b.font("Virgil"), 1);
  assert.equal(b.font(3), 3);
  assert.equal(b.font("comic shanns"), 8);
  assert.equal(b.fontSize(30), 30);
  assert.equal(b.textAlign("right"), "right");
  b.text(0, 0, "hi");
  const t = first(b);
  assert.deepEqual([t.fontFamily, t.fontSize, t.textAlign], [8, 30, "right"]);
});

test("style(patch) takes the new keys and validates them", () => {
  const b = mk();
  const st = b.style({ fillStyle: "zigzag", strokeStyle: "dotted", sharpness: "sharp", opacity: 10, textAlign: "center", angle: 1, fontFamily: "helvetica" });
  assert.deepEqual([st.fillStyle, st.strokeStyle, st.sharpness, st.opacity, st.textAlign, st.angle, st.fontFamily], ["zigzag", "dotted", "sharp", 10, "center", 1, 2]);
  assert.throws(() => b.style({ fillStyle: "plaid" }), /fill must be one of/);
  assert.equal(mk({ style: { fillStyle: 2 } }).style().fillStyle, "solid");
  assert.equal(b.style().fillStyle, "zigzag");
});

test("setters refuse bad values and leave the style alone", () => {
  const b = mk();
  for (const [fn, bad] of [["fill", "plaid"], ["fill", 7], ["strokeStyle", "wavy"], ["sharpness", "soft"], ["font", "comic sans"], ["font", 4], ["fontSize", 0], ["fontSize", NaN], ["textAlign", "justify"], ["opacity", 101], ["opacity", -1], ["opacity", NaN], ["roughness", 3], ["strokeWidth", 0], ["angle", Infinity], ["angle", "1"]]) {
    assert.throws(() => b[fn](bad), Error, `${fn}(${String(bad)})`);
  }
  assert.deepEqual(b.style(), DEFAULT_STYLE);
});

test("sharp corners drop the roundness; round puts it back", () => {
  const b = mk();
  b.sharpness("sharp");
  const sharpRect = b.rect(0, 0, 10, 10);
  const sharpBox = b.box("x", { x: 0, y: 0 });
  b.sharpness("round");
  const roundRect = b.rect(0, 0, 10, 10);
  const roundDiamond = b.diamond(0, 0, 10, 10);
  const roundEllipse = b.ellipse(0, 0, 10, 10);
  const els = new Map(b.elements().map((e) => [e.id, e]));
  assert.equal(els.get(sharpRect).roundness, null);
  assert.equal(els.get(sharpBox).roundness, null);
  assert.deepEqual(els.get(roundRect).roundness, { type: 3 });
  assert.deepEqual(els.get(roundDiamond).roundness, { type: 2 });
  assert.equal(els.get(roundEllipse).roundness, null);
});

test("angle turns a box and its text together and leaves arrows straight", () => {
  const b = mk();
  b.angle(0.3);
  const box = b.box("hello", { x: 0, y: 0 });
  const other = b.box("other", { x: 300, y: 0 });
  b.angle(0);
  const arrow = b.arrow(box, other, { label: "x" });
  const els = b.elements();
  const byId = new Map(els.map((e) => [e.id, e]));
  const text = els.find((e) => e.type === "text" && e.containerId === box);
  assert.equal(byId.get(box).angle, 0.3);
  assert.equal(text.angle, 0.3);
  assert.equal(byId.get(arrow).angle, 0);
  assert.equal(els.find((e) => e.type === "text" && e.containerId === arrow).angle, 0);
});

test("per-call options still beat the builder style", () => {
  const b = mk();
  b.strokeStyle("dashed");
  b.opacity(50);
  b.rect(0, 0, 10, 10, { strokeStyle: "dotted", opacity: 80 });
  const el = first(b);
  assert.deepEqual([el.strokeStyle, el.opacity], ["dotted", 80]);
});

test("setters stop working once the builder is sealed", () => {
  const b = mk();
  b.rect(0, 0, 1, 1);
  b.seal();
  assert.throws(() => b.fill("solid"), /Already committed/);
  assert.throws(() => b.canvas({ theme: "dark" }), /Already committed/);
});

test("canvas keeps theme, background and grid size and validates them", () => {
  const b = mk();
  assert.deepEqual(b.canvas(), { theme: null, background: null, gridSize: null });
  assert.deepEqual(b.canvas({ theme: "dark", background: "#fff9db", gridSize: 20 }), { theme: "dark", background: "#fff9db", gridSize: 20 });
  assert.deepEqual(b.canvas({ background: "teal" }), { theme: "dark", background: "teal", gridSize: 20 });
  assert.deepEqual(b.canvas({ theme: null, gridSize: null }), { theme: null, background: "teal", gridSize: null });
  assert.throws(() => b.canvas({ theme: "sepia" }), /theme/);
  assert.throws(() => b.canvas({ background: "nope" }), /background/);
  assert.throws(() => b.canvas({ gridSize: -1 }), /gridSize/);
  assert.throws(() => b.canvas({ gridSize: NaN }), /gridSize/);
  assert.equal(b.canvas().background, "teal");
});

test("blob is a closed seeded line that follows the style", () => {
  const b = mk();
  b.fill("solid");
  b.style({ backgroundColor: "#a5d8ff" });
  const id = b.blob(10, 20, 200, 100, { seed: 3 });
  const el = b.elements().find((e) => e.id === id);
  assert.equal(el.type, "line");
  assert.deepEqual(el.points[0], [0, 0]);
  assert.equal(el.backgroundColor, "#a5d8ff");
  assert.equal(el.polygon, true);
  assert.ok(el.width > 150 && el.width <= 200 && el.height > 70 && el.height <= 100);
  const xs = el.points.map((p) => p[0]);
  const ys = el.points.map((p) => p[1]);
  assert.equal(el.width, Math.max(...xs) - Math.min(...xs));
  assert.equal(el.height, Math.max(...ys) - Math.min(...ys));
  assert.ok(el.points.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
  const again = mk();
  again.style({ backgroundColor: "#a5d8ff" });
  again.blob(10, 20, 200, 100, { seed: 3 });
  assert.deepEqual(again.elements()[0].points, el.points);
  const other = mk();
  other.blob(10, 20, 200, 100, { seed: 4 });
  assert.notDeepEqual(other.elements()[0].points, el.points);
});

test("blob refuses a flat or non-finite box", () => {
  const b = mk();
  assert.throws(() => b.blob(0, 0, 0, 10), /positive/);
  assert.throws(() => b.blob(0, 0, 10, -1), /positive/);
  assert.throws(() => b.blob(NaN, 0, 10, 10), /finite/);
  assert.deepEqual(b.ids(), []);
});

test("closing the first element: blob end point equals the start point", () => {
  const b = mk();
  b.blob(0, 0, 100, 100);
  const el = b.elements()[0];
  const last = el.points[el.points.length - 1];
  assert.deepEqual(last, [0, 0]);
});
