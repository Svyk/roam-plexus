import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  ACCENT_FILL, MAX_CARDS, answerMasks, answerText, baseElements, buildPlan, cardArea, cardText, cardsOf, cleanTag, isMask, maskSets,
  maskedSvg, newMask, planAdd, questionMasks, readOptions, recordCards, removalPlan, tagMasks, toggleMasks,
} from "../src/model/occlusion-tools.js";

const mask = (id, x, y, w = 40, h = 20, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), customData: { plexus: { mask: true } }, ...extra });
const rect = (id, x, y, w = 40, h = 20) => baseElement(id, "rectangle", x, y, w, h);
const finite = (el) => ["x", "y", "width", "height"].every((k) => Number.isFinite(el[k]));

test("newMask: solid, no stroke, tagged, degenerate box gets the default size", () => {
  const m = newMask([10, 20, 110, 70], { newId: () => "m1" });
  assert.equal(m.id, "m1");
  assert.deepEqual([m.x, m.y, m.width, m.height], [10, 20, 100, 50]);
  assert.equal(m.fillStyle, "solid");
  assert.equal(m.strokeColor, "transparent");
  assert.equal(m.customData.plexus.mask, true);
  assert.ok(isMask(m));
  const d = newMask([5, 5, 5, 5]);
  assert.ok(d.width > 0 && d.height > 0 && finite(d));
  assert.ok(finite(newMask(null)));
});

test("planAdd: one per shape sized to it, else one at the centre scaled by zoom", () => {
  const shapes = [rect("a", 0, 0, 30, 10), rect("b", 50, 60, 20, 20), mask("m", 0, 0), { ...rect("l", 0, 0), locked: true }, baseElement("t", "text", 0, 0, 10, 10)];
  const out = planAdd(shapes, { x: 0, y: 0 });
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].x, out[0].y, out[0].width, out[0].height], [0, 0, 30, 10]);
  const one = planAdd([], { x: 100, y: 100 }, 2);
  assert.equal(one.length, 1);
  assert.equal(one[0].x + one[0].width / 2, 100);
  assert.equal(one[0].width, 80);
  assert.equal(planAdd(null, null, 0)[0].width > 0, true);
});

test("tagMasks: rectangles and ellipses become masks, others and locked are skipped, input untouched", () => {
  const r = rect("r", 0, 0);
  const e = { ...baseElement("e", "ellipse", 0, 0, 10, 10), customData: { keep: 1 } };
  const before = JSON.stringify([r, e]);
  const out = tagMasks([r, e, { ...rect("x", 0, 0), locked: true }, baseElement("d", "diamond", 0, 0, 5, 5), { ...rect("g", 0, 0), isDeleted: true }]);
  assert.deepEqual([...out.keys()], ["r", "e"]);
  assert.equal(out.get("e").customData.keep, 1);
  assert.equal(out.get("e").customData.plexus.mask, true);
  assert.equal(out.get("r").strokeColor, "transparent");
  assert.equal(JSON.stringify([r, e]), before);
  assert.equal(tagMasks(null).size, 0);
});

test("toggleMasks hides with the opacity remembered, then restores it", () => {
  const els = [mask("a", 0, 0, 10, 10, { opacity: 80 }), mask("b", 20, 0), rect("r", 0, 0), mask("l", 0, 0, 5, 5, { locked: true })];
  const hide = toggleMasks(els);
  assert.equal(hide.hiding, true);
  assert.deepEqual([...hide.patches.keys()], ["a", "b"]);
  assert.ok(hide.patches.get("a").opacity < 80);
  const shown = [...els].map((e) => hide.patches.get(e.id) ?? e);
  const show = toggleMasks(shown);
  assert.equal(show.hiding, false);
  assert.equal(show.patches.get("a").opacity, 80);
  assert.equal(show.patches.get("b").opacity, 100);
  assert.equal(toggleMasks([rect("r", 0, 0)]).patches.size, 0);
  assert.equal(toggleMasks([]).hiding, false);
});

test("maskSets: selected masks, the selected frame's masks, all masks", () => {
  const frame = { ...baseElement("f", "frame", 0, 0, 200, 100), name: "Heart" };
  const els = [frame, mask("a", 10, 10), mask("b", 500, 10), mask("c", 20, 20, 10, 10, { frameId: "f" }), rect("r", 0, 0), { ...mask("d", 0, 0), isDeleted: true }];
  const s = maskSets(els, ["a"]);
  assert.deepEqual(s.selected.map((m) => m.id), ["a"]);
  assert.equal(s.frame, null);
  assert.deepEqual(s.all.map((m) => m.id), ["a", "b", "c"]);
  const f = maskSets(els, ["f"]);
  assert.deepEqual(f.inside.map((m) => m.id), ["a", "c"]);
  assert.deepEqual(maskSets([], null).all, []);
});

test("cardArea: the frame when every mask sits in it, else the masks plus 24 px", () => {
  const frame = baseElement("f", "frame", 0, 0, 300, 200);
  const inF = [mask("a", 10, 10, 20, 20, { frameId: "f" }), mask("b", 50, 50, 20, 20, { frameId: "f" })];
  assert.deepEqual(cardArea(inF, [frame, ...inF]), { x: 0, y: 0, w: 300, h: 200 });
  const free = [mask("a", 100, 100, 50, 30), mask("b", 200, 150, 50, 30)];
  assert.deepEqual(cardArea(free, free), { x: 76, y: 76, w: 150 + 48, h: 80 + 48 });
  assert.equal(cardArea([], []), null);
  assert.equal(cardArea(null, null), null);
});

test("baseElements: what touches the area, not masks or frames, with bound text", () => {
  const area = { x: 0, y: 0, w: 100, h: 100 };
  const text = { ...baseElement("t", "text", 500, 500, 10, 10), containerId: "in" };
  const els = [rect("in", 10, 10), rect("out", 400, 400), mask("m", 20, 20), baseElement("f", "frame", 0, 0, 100, 100), text, { ...rect("gone", 10, 10), isDeleted: true }];
  assert.deepEqual(baseElements(els, area).map((e) => e.id), ["in", "t"]);
  assert.deepEqual(baseElements(els, null), []);
});

test("questions and answers per mode", () => {
  const ms = [mask("a", 0, 0), mask("b", 50, 0), mask("c", 100, 0)];
  assert.deepEqual(questionMasks(ms, "b", "one").map((d) => [d.mask.id, d.accent]), [["b", true]]);
  assert.deepEqual(questionMasks(ms, "b", "all").map((d) => [d.mask.id, d.accent]), [["a", false], ["b", true], ["c", false]]);
  assert.deepEqual(answerMasks(ms, "b", "one"), []);
  assert.deepEqual(answerMasks(ms, "b", "all").map((d) => d.mask.id), ["a", "c"]);
  assert.deepEqual(questionMasks(ms, "b", "nonsense").map((d) => d.mask.id), ["b"]);
  assert.deepEqual(questionMasks(null, "b", "all"), []);
});

test("buildPlan: reading order, cap of 60 for 75 masks, empty input", () => {
  const ms = Array.from({ length: 75 }, (_, i) => mask(`m${i}`, (i % 5) * 50, Math.floor(i / 5) * 30));
  const plan = buildPlan([...ms].reverse());
  assert.equal(plan.total, 75);
  assert.equal(plan.count, MAX_CARDS);
  assert.equal(plan.capped, true);
  assert.equal(plan.masks[0].id, "m0");
  assert.equal(plan.masks[4].id, "m4");
  const small = buildPlan(ms.slice(0, 3));
  assert.equal(small.capped, false);
  assert.equal(small.count, 3);
  assert.deepEqual(buildPlan(null), { total: 0, count: 0, capped: false, masks: [] });
  assert.equal(buildPlan(ms, { cap: 5 }).count, 5);
});

test("card text and tag", () => {
  assert.equal(cardText("https://x/y.png", ""), "![](https://x/y.png)");
  assert.equal(cardText("https://x/y.png", "  #card "), "![](https://x/y.png) #card");
  assert.equal(cardText("u", "#a\n#b"), "![](u) #a #b");
  assert.equal(answerText("u"), "![](u)");
  assert.equal(cleanTag(null), "");
  assert.equal(cleanTag("x".repeat(200)).length, 80);
});

test("readOptions: defaults, page needed, bad input", () => {
  const has = { selected: true, frame: false, all: true };
  assert.deepEqual(readOptions({}, { has }).options, { which: "selected", mode: "one", where: "drawing", page: "", tag: "", review: false });
  assert.equal(readOptions({ which: "frame" }, { has }).options.which, "selected");
  assert.equal(readOptions({ where: "page", page: "  " }, { has }).error, "Type the page title");
  assert.equal(readOptions({ where: "page", page: "A [[b]]" }, { has }).error, "That page title does not work");
  assert.deepEqual(readOptions({ where: "page", page: " Heart  cards ", mode: "all", tag: "#memo" }, { has }).options, { which: "selected", mode: "all", where: "page", page: "Heart cards", tag: "#memo", review: false });
  assert.ok(readOptions({}, { has: {} }).error);
  assert.ok(readOptions(null, { has: { all: true } }).options);
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><g stroke-width="2"><rect width="5" height="5"/></g></svg>';

test("maskedSvg: crops, puts a page under it, draws masks on top, accent colour for the asked one", () => {
  const area = { x: 110, y: 120, w: 100, h: 50 };
  const out = maskedSvg(SVG, { base: [100, 100, 400, 300], area, draw: [{ mask: mask("a", 120, 130, 30, 10), accent: true }, { mask: { ...mask("b", 160, 130, 30, 10, { backgroundColor: "#123456", opacity: 50 }), angle: Math.PI / 2 }, accent: false }] });
  assert.match(out, /width="100" height="50" viewBox="10 20 100 50"/);
  assert.equal((out.match(/viewBox=/g) ?? []).length, 1);
  assert.equal((out.match(/stroke-width="2"/g) ?? []).length, 1);
  assert.ok(out.includes(`fill="${ACCENT_FILL}"`));
  assert.ok(out.includes('x="20" y="30" width="30" height="10"'));
  assert.ok(out.includes('fill="#123456" fill-opacity="0.5" transform="rotate(90'));
  assert.ok(out.indexOf('fill="#ffffff"') < out.indexOf("<g stroke-width"));
  assert.ok(out.endsWith("</svg>"));
  assert.equal(out.lastIndexOf("</svg>"), out.indexOf("</svg>"));
});

test("maskedSvg: ellipse mask, hostile colour, bad input", () => {
  const e = { ...baseElement("e", "ellipse", 100, 100, 40, 20), backgroundColor: '"><script>', customData: { plexus: { mask: true } } };
  const out = maskedSvg(SVG, { base: [100, 100], area: { x: 100, y: 100, w: 40, h: 20 }, draw: [{ mask: e, accent: false }] });
  assert.match(out, /<ellipse cx="20" cy="10" rx="20" ry="10"/);
  assert.ok(!out.includes("<script>"));
  assert.equal(maskedSvg("nope", { base: [0, 0], area: { x: 0, y: 0, w: 1, h: 1 } }), null);
  assert.equal(maskedSvg(SVG, { base: [0, 0], area: { x: 0, y: 0, w: 0, h: 5 } }), null);
  assert.equal(maskedSvg(SVG, { base: null, area: { x: 0, y: 0, w: 5, h: 5 } }), null);
  assert.equal(maskedSvg("<svg>", { base: [0, 0], area: { x: 0, y: 0, w: 5, h: 5 } }), null);
});

test("recordCards and removalPlan: only recorded uids, clearing keeps other data", () => {
  const a = mask("a", 0, 0, 10, 10, { customData: { plexus: { mask: true }, firebaseUrl: "x" } });
  const b = mask("b", 20, 0);
  const rec = recordCards([a, b], new Map([["a", ["u1"]], ["zzz", ["u9"]]]));
  assert.deepEqual([...rec.keys()], ["a"]);
  assert.deepEqual(cardsOf(rec.get("a")), ["u1"]);
  assert.equal(rec.get("a").customData.firebaseUrl, "x");
  const again = recordCards([rec.get("a")], new Map([["a", ["u1", "u2"]]]));
  assert.deepEqual(cardsOf(again.get("a")), ["u1", "u2"]);
  const plan = removalPlan([rec.get("a"), b, { ...mask("c", 0, 0), customData: { plexus: { mask: true, cards: ["u1", "u3"] } } }]);
  assert.deepEqual(plan.uids, ["u1", "u3"]);
  assert.deepEqual([...plan.patches.keys()], ["a", "c"]);
  assert.deepEqual(cardsOf(plan.patches.get("a")), []);
  assert.equal(plan.patches.get("a").customData.plexus.mask, true);
  assert.deepEqual(removalPlan([]).uids, []);
  assert.deepEqual(cardsOf(null), []);
});

test("60 masks over a 5,000 element scene plan and draw well under 50 ms", () => {
  const els = Array.from({ length: 5000 }, (_, i) => (i < 60 ? mask(`m${i}`, (i % 10) * 50, Math.floor(i / 10) * 30) : rect(`r${i}`, (i % 100) * 20, Math.floor(i / 100) * 20)));
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    const sets = maskSets(els, []);
    const plan = buildPlan(sets.all);
    const area = cardArea(plan.masks, els);
    baseElements(els, area);
    for (const m of plan.masks) { questionMasks(plan.masks, m.id, "all"); answerMasks(plan.masks, m.id, "all"); }
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best}`);
});
