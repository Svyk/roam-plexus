import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { absPoints } from "../src/model/elements.js";
import { advanceOf, orderFrames, presentFrames, secondsOf, skipOf, stepOf } from "../src/model/slides.js";
import {
  STEP_EFFECTS, clearStepPatches, createSlideTimer, deckRows, dimColour, effectFrames, normaliseOptions, transitionFrames, isSlidePath, laserScale, linkBoxes, moveSlide, normaliseTimer, pathOrder,
  pathPatches, renameSlide, setAdvance, setSeconds, shiftSlide, slideExtras, slidePathProps, sorterRows, stepPatches,
  toggleSkip, withSlidePath,
} from "../src/model/slide-steps.js";

const frame = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: id, ...extra });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const arrow = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))),
  points, startBinding: null, endBinding: null, ...extra,
});
const plex = (order, extra = {}) => ({ customData: { plexus: { order, ...extra } } });
const finite = (el) => ["x", "y", "width", "height"].every((k) => Number.isFinite(el[k]));

const deck = () => [
  frame("a", 0, 0, 100, 100, plex(1)),
  frame("b", 200, 0, 100, 100, plex(2)),
  frame("c", 400, 0, 100, 100, plex(3)),
];
const apply = (elements, patches) => elements.map((el) => patches.get(el.id) ?? el);
const ids = (elements) => orderFrames(elements).map((f) => f.id);

test("deckRows lists frames in slide order with skip and seconds", () => {
  const els = [...deck()];
  els[1] = { ...els[1], customData: { plexus: { order: 2, skip: true, seconds: 12 } } };
  const rows = deckRows(els);
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c"]);
  assert.equal(rows[1].skip, true);
  assert.equal(rows[1].seconds, 12);
  assert.equal(rows[0].skip, false);
  assert.equal(rows[0].seconds, null);
  assert.deepEqual(deckRows([]), []);
});

test("moveSlide renumbers every frame and does not mutate the input", () => {
  const els = deck();
  const before = JSON.stringify(els);
  const patches = moveSlide(els, "c", 0);
  assert.equal(JSON.stringify(els), before);
  assert.deepEqual(ids(apply(els, patches)), ["c", "a", "b"]);
  assert.equal(patches.get("c").version, els[2].version + 1);
  assert.equal(moveSlide(els, "a", 0).size, 0);
  assert.equal(moveSlide(els, "zz", 0).size, 0);
  assert.deepEqual(ids(apply(els, moveSlide(els, "a", 99))), ["b", "c", "a"]);
  assert.equal(moveSlide(els, "a", NaN).size, 0);
});

test("moveSlide numbers frames that had no order yet", () => {
  const els = [frame("x", 0, 0, 10, 10), frame("y", 20, 0, 10, 10), frame("z", 40, 0, 10, 10)];
  const out = apply(els, moveSlide(els, "z", 0));
  assert.deepEqual(ids(out), ["z", "x", "y"]);
});

test("shiftSlide moves one place and stops at the ends", () => {
  const els = deck();
  assert.deepEqual(ids(apply(els, shiftSlide(els, "b", -1))), ["b", "a", "c"]);
  assert.deepEqual(ids(apply(els, shiftSlide(els, "b", 1))), ["a", "c", "b"]);
  assert.equal(shiftSlide(els, "a", -1).size, 0);
  assert.equal(shiftSlide(els, "c", 1).size, 0);
});

test("toggleSkip sets then clears; a mixed set is skipped first", () => {
  const els = deck();
  const first = toggleSkip(els, ["a"]);
  assert.equal(first.skipped, true);
  const after = apply(els, first.patches);
  assert.equal(skipOf(after[0]), true);
  assert.deepEqual(presentFrames(after).map((f) => f.id), ["b", "c"]);
  assert.deepEqual(orderFrames(after).map((f) => f.id), ["a", "b", "c"]);
  const second = toggleSkip(after, ["a"]);
  assert.equal(second.skipped, false);
  assert.equal(skipOf(apply(after, second.patches)[0]), false);
  assert.equal("skip" in apply(after, second.patches)[0].customData.plexus, false);
  const mixed = toggleSkip(after, ["a", "b"]);
  assert.equal(mixed.skipped, true);
  assert.deepEqual([...mixed.patches.keys()], ["b"]);
  assert.equal(toggleSkip(els, ["nope"]).patches.size, 0);
});

test("setSeconds clamps, rounds and clears", () => {
  const els = deck();
  assert.equal(secondsOf(apply(els, setSeconds(els, ["a"], 12.4))[0]), 12);
  assert.equal(secondsOf(apply(els, setSeconds(els, ["a"], 99999))[0]), 3600);
  const withSecs = apply(els, setSeconds(els, ["a"], 10));
  assert.equal(secondsOf(apply(withSecs, setSeconds(withSecs, ["a"], null))[0]), null);
  assert.equal(setSeconds(els, ["a"], 0).size, 0);
  assert.equal(setSeconds(withSecs, ["a"], 10).size, 0);
});

test("renameSlide changes the frame name only when it differs", () => {
  const els = deck();
  const patches = renameSlide(els, "a", "  Intro  ");
  assert.equal(patches.get("a").name, "Intro");
  assert.equal(renameSlide(els, "a", "a").size, 0);
  assert.equal(renameSlide(els, "nope", "x").size, 0);
  assert.equal(renameSlide(els, "a", "").get("a").name, null);
});

test("pathOrder lists frames along a path, first visit only", () => {
  const els = deck();
  const line = arrow("p", 250, 50, [[0, 0], [-200, 0], [50, 0], [150, 0], [300, 0]]);
  assert.deepEqual(pathOrder(els, line), ["b", "a", "c"]);
  assert.deepEqual(pathOrder(els, arrow("q", 1000, 1000, [[0, 0], [10, 10]])), []);
  assert.deepEqual(pathOrder([], line), []);
});

test("pathPatches orders the path first and keeps the rest after it", () => {
  const els = [...deck(), frame("d", 600, 0, 100, 100, plex(4))];
  const line = arrow("p", 450, 50, [[0, 0], [-250, 0]]);
  const found = pathPatches(els, [line]);
  assert.equal(found.count, 2);
  assert.deepEqual(ids(apply(els, found.patches)), ["c", "b", "a", "d"]);
  assert.equal(pathPatches(els, [arrow("one", 50, 50, [[0, 0], [10, 10]])]), null);
  assert.equal(pathPatches(els, []), null);
});

test("pathPatches joins several lines without repeating a frame", () => {
  const els = deck();
  const l1 = arrow("l1", 250, 50, [[0, 0], [150, 0]]);
  const l2 = arrow("l2", 50, 50, [[0, 0], [200, 0]]);
  const found = pathPatches(els, [l1, l2]);
  assert.deepEqual(ids(apply(els, found.patches)), ["b", "c", "a"]);
});

test("slidePathProps draws through the centres of presented slides, locked and dashed", () => {
  const els = deck();
  els[1] = { ...els[1], customData: { plexus: { order: 2, skip: true } } };
  const props = slidePathProps(els);
  assert.equal(props.locked, true);
  assert.equal(props.strokeStyle, "dashed");
  assert.deepEqual(props.points[0], [0, 0]);
  assert.equal(props.points.length, 2);
  assert.deepEqual(props.points[1], [400, 0]);
  assert.equal(slidePathProps([frame("only", 0, 0, 10, 10)]), null);
  assert.equal(slidePathProps([]), null);
});

test("withSlidePath adds one line and replaces an older path", () => {
  let n = 0;
  const newId = () => `line${++n}`;
  const els = deck();
  const first = withSlidePath(els, { newId });
  assert.equal(first.elements.length, 4);
  const line = first.elements.find((e) => e.id === first.id);
  assert.equal(isSlidePath(line), true);
  assert.equal(line.points[0][0], 0);
  assert.ok(finite(line));
  assert.equal(els.length, 3);
  const second = withSlidePath(first.elements, { newId });
  const old = second.elements.find((e) => e.id === first.id);
  assert.equal(old.isDeleted, true);
  assert.equal(second.elements.filter(isSlidePath).length, 1);
  assert.equal(withSlidePath([], { newId }), null);
});

test("stepPatches numbers selected shapes in reading order per frame", () => {
  const els = [
    frame("f", 0, 0, 500, 500),
    rect("lower", 10, 200, 50, 50, { frameId: "f" }),
    rect("upper", 10, 10, 50, 50, { frameId: "f" }),
    rect("right", 200, 10, 50, 50, { frameId: "f" }),
    rect("loose", 700, 10, 50, 50),
  ];
  const found = stepPatches(els, ["lower", "upper", "right", "loose", "f"]);
  assert.equal(found.frames, 1);
  assert.equal(found.count, 3);
  const out = apply(els, found.patches);
  assert.deepEqual(["upper", "right", "lower"].map((id) => stepOf(out.find((e) => e.id === id))), [1, 2, 3]);
  assert.equal(stepOf(out.find((e) => e.id === "loose")), null);
  assert.equal(stepOf(els[1]), null);
});

test("stepPatches continues after steps already in the frame, or starts where asked, or goes together", () => {
  const els = [
    frame("f", 0, 0, 500, 500),
    rect("old", 10, 10, 50, 50, { frameId: "f", customData: { plexus: { step: 4 } } }),
    rect("p", 10, 100, 50, 50, { frameId: "f" }),
    rect("q", 10, 200, 50, 50, { frameId: "f" }),
  ];
  let out = apply(els, stepPatches(els, ["p", "q"]).patches);
  assert.deepEqual([stepOf(out[2]), stepOf(out[3])], [5, 6]);
  out = apply(els, stepPatches(els, ["p", "q"], { start: 2 }).patches);
  assert.deepEqual([stepOf(out[2]), stepOf(out[3])], [2, 3]);
  out = apply(els, stepPatches(els, ["p", "q"], { start: 2, together: true }).patches);
  assert.deepEqual([stepOf(out[2]), stepOf(out[3])], [2, 2]);
  const again = stepPatches(out, ["p", "q"], { start: 2, together: true });
  assert.equal(again.patches.size, 0);
  assert.equal(stepPatches(els, ["p"], { start: 0 }).patches.get("p").customData.plexus.step, 5);
});

test("stepPatches leaves bound text to its container", () => {
  const els = [
    frame("f", 0, 0, 500, 500),
    rect("box", 10, 10, 80, 80, { frameId: "f" }),
    { ...baseElement("t", "text", 20, 20, 30, 20), frameId: "f", containerId: "box" },
  ];
  const found = stepPatches(els, ["box", "t"]);
  assert.deepEqual([...found.patches.keys()], ["box"]);
  assert.equal(stepPatches([], ["x"]).patches.size, 0);
});

test("clearStepPatches removes steps only where they exist", () => {
  const els = [rect("a", 0, 0, 5, 5, { customData: { plexus: { step: 2 } } }), rect("b", 0, 0, 5, 5)];
  const out = clearStepPatches(els, ["a", "b"]);
  assert.deepEqual([...out.keys()], ["a"]);
  assert.equal(stepOf(out.get("a")), null);
});

test("linkBoxes gives fractions of the frame, frontmost first, hiding steps not yet shown", () => {
  const els = [
    frame("f", 100, 100, 400, 200),
    rect("back", 100, 100, 200, 100, { frameId: "f", link: "[[Page A]]" }),
    rect("front", 150, 120, 100, 50, { frameId: "f", link: "https://example.com/x" }),
    rect("later", 300, 200, 100, 100, { frameId: "f", link: "((abcdefghi))", customData: { plexus: { step: 1 } } }),
    rect("plain", 0, 0, 10, 10, { frameId: "f" }),
    rect("odd", 0, 0, 10, 10, { frameId: "f", link: "nonsense" }),
  ];
  const zero = linkBoxes(els, els[0], 0);
  assert.deepEqual(zero.map((b) => b.link), ["https://example.com/x", "[[Page A]]"]);
  [zero[0].x, zero[0].y, zero[0].w, zero[0].h].forEach((v, i) => assert.ok(Math.abs(v - [0.125, 0.1, 0.25, 0.25][i]) < 1e-9));
  const one = linkBoxes(els, els[0], 1);
  assert.equal(one.length, 3);
  assert.equal(linkBoxes(els, frame("e", 0, 0, 0, 0), 0).length, 0);
  assert.ok(one.every((b) => [b.x, b.y, b.w, b.h].every(Number.isFinite)));
});

test("slideExtras follows one slide per reveal step and hides links not yet shown", () => {
  const els = [
    frame("f", 0, 0, 100, 100, plex(1)),
    rect("now", 0, 0, 20, 20, { frameId: "f", link: "[[A]]" }),
    rect("later", 50, 50, 20, 20, { frameId: "f", link: "[[B]]", customData: { plexus: { step: 2 } } }),
    frame("g", 200, 0, 100, 100, plex(2)),
  ];
  const extras = slideExtras(els, [{ frameId: "f", build: 0 }, { frameId: "f", build: 1 }, { frameId: "f", build: 2 }, { frameId: "g", build: 0 }]);
  assert.deepEqual(extras.map((e) => e.group), ["f", "f", "f", "g"]);
  assert.deepEqual(extras.map((e) => e.links.length), [1, 1, 2, 0]);
});

test("slideExtras matches by frame id, so another drawing with the same slide count gets nothing", () => {
  const els = [frame("f", 0, 0, 100, 100, plex(1, { seconds: 8 })), rect("r", 10, 10, 20, 20, { frameId: "f", link: "[[P]]" })];
  const extras = slideExtras(els, [{ frameId: "f", build: 0 }]);
  assert.equal(extras[0].seconds, 8);
  assert.equal(extras[0].advance, null, "timer seconds are not auto-advance");
  assert.equal(extras[0].group, "f");
  assert.equal(extras[0].links.length, 1);
  assert.deepEqual(slideExtras(els, [{ frameId: "other", build: 0 }]), [null]);
  assert.deepEqual(slideExtras(els, [{ name: "no frame id" }, null]), [null, null]);
  assert.deepEqual(slideExtras(els, undefined), []);
});

test("slideExtras decorates only the slides it knows and never mixes two decks", () => {
  const els = [
    frame("f", 0, 0, 100, 100, plex(1)), rect("r", 10, 10, 20, 20, { frameId: "f", link: "[[P]]" }),
    frame("g", 200, 0, 100, 100, plex(2, { seconds: 5 })),
  ];
  const out = slideExtras(els, [{ frameId: "g", build: 0 }, { frameId: "gone", build: 0 }, { frameId: "f", build: 0 }]);
  assert.equal(out[0].seconds, 5);
  assert.equal(out[1], null);
  assert.equal(out[2].links.length, 1);
});

test("slideExtras carries the effect of the first element of each step", () => {
  const els = [
    frame("f", 0, 0, 200, 200, plex(1)),
    rect("p", 100, 100, 20, 20, { frameId: "f", customData: { plexus: { step: 1, stepFx: "zoom", stepMs: 480 } } }),
    rect("q", 10, 10, 20, 20, { frameId: "f", customData: { plexus: { step: 1, stepFx: "fade", stepMs: 120 } } }),
    rect("r", 10, 150, 20, 20, { frameId: "f", customData: { plexus: { step: 2 } } }),
  ];
  const out = slideExtras(els, [0, 1, 2].map((build) => ({ frameId: "f", build })));
  assert.equal(out[0].effect, null);
  assert.deepEqual([out[1].effect, out[1].ms], ["fade", 120], "reading order picks the top-left element");
  assert.equal(out[2].effect, null);
});

test("stepPatches stores an effect and a speed beside the step; clearing removes all three", () => {
  const els = [frame("f", 0, 0, 200, 200, plex(1)), rect("p", 10, 10, 20, 20, { frameId: "f" })];
  const set = stepPatches(els, ["p"], { effect: "slide-left", duration: "slow" }).patches.get("p");
  assert.deepEqual(set.customData.plexus, { step: 1, stepFx: "slide-left", stepMs: 480 });
  const again = apply(els, new Map([["p", set]]));
  assert.equal(stepPatches(again, ["p"], { effect: "slide-left", duration: "slow" }).patches.size, 0);
  assert.equal(stepPatches(again, ["p"], { effect: "zoom", duration: "slow" }).patches.size, 1);
  assert.equal(stepPatches(again, ["p"], { effect: "nonsense" }).patches.size, 0, "an unknown effect is ignored");
  const cleared = clearStepPatches(again, ["p"]).get("p");
  assert.equal(cleared.customData.plexus?.stepFx, undefined);
  assert.equal(stepOf(cleared), null);
});

test("effectFrames and transitionFrames are off under reduced motion", () => {
  for (const fx of STEP_EFFECTS) assert.equal(effectFrames(fx, true), null, fx);
  assert.equal(effectFrames("appear"), null);
  assert.equal(effectFrames(null), null);
  assert.ok(effectFrames("fade").length === 2);
  assert.match(effectFrames("slide-left")[0].transform, /translateX\(-/);
  assert.match(effectFrames("slide-up")[0].transform, /translateY\(-/);
  assert.match(effectFrames("slide-down")[0].transform, /translateY\(/);
  assert.match(effectFrames("zoom")[0].transform, /scale/);
  assert.equal(transitionFrames("slide", 1, true), null);
  assert.equal(transitionFrames("none"), null);
  assert.equal(transitionFrames("fade").exit, null);
  assert.match(transitionFrames("slide", -1).enter[0].transform, /-100%/);
});

test("normaliseOptions clamps and falls back; dimColour spans the range", () => {
  assert.deepEqual(normaliseOptions(undefined), { transition: "none", transitionMs: 240, dim: 100, maxZoom: 0, maskReveal: true });
  assert.deepEqual(normaliseOptions({ transition: "slide", transitionMs: "9000", dim: "-5", maxZoom: "300" }), { transition: "slide", transitionMs: 2000, dim: 0, maxZoom: 300, maskReveal: true });
  assert.equal(normaliseOptions({ transition: "spin", maxZoom: 10 }).transition, "none");
  assert.equal(normaliseOptions({ maxZoom: 10 }).maxZoom, 0, "a cap below 25 percent is no cap");
  assert.equal(dimColour(100), "#0b0d0f");
  assert.match(dimColour(0), /^#[0-9a-f]{6}$/);
  assert.notEqual(dimColour(40), dimColour(100));
  assert.equal(dimColour("junk"), "#0b0d0f");
});

test("sorterRows keys follow contents, not order, skip or name", () => {
  const els = [frame("f", 0, 0, 160, 90, plex(1)), rect("r", 1, 1, 5, 5, { frameId: "f" })];
  const a = sorterRows(els)[0];
  assert.equal(a.aspect, 160 / 90);
  const reordered = apply(els, moveSlide(els, "f", 0));
  const skipped = apply(els, toggleSkip(els, ["f"]).patches);
  assert.equal(sorterRows(skipped)[0].key, a.key);
  assert.equal(sorterRows(reordered)[0].key, a.key);
  const edited = els.map((e) => (e.id === "r" ? { ...e, version: e.version + 1 } : e));
  assert.notEqual(sorterRows(edited)[0].key, a.key);
  assert.equal(sorterRows([frame("z", 0, 0, 0, 0)])[0].aspect, 16 / 9);
});

test("laserScale and normaliseTimer", () => {
  assert.equal(laserScale("short"), 0.5);
  assert.equal(laserScale("medium"), 1);
  assert.equal(laserScale("long"), 2);
  assert.equal(laserScale("huge"), 1);
  assert.equal(laserScale(undefined), 1);
  assert.deepEqual(normaliseTimer({ seconds: 12.6, loop: true }), { seconds: 13, loop: true });
  assert.deepEqual(normaliseTimer({ seconds: 99999 }), { seconds: 3600, loop: false });
  assert.equal(normaliseTimer({ seconds: 0 }), null);
  assert.equal(normaliseTimer({ seconds: "x" }), null);
  assert.equal(normaliseTimer(null), null);
});

test("the slide timer counts, pauses and resumes", () => {
  const t = createSlideTimer();
  t.start(1000, 0);
  assert.deepEqual(t.tick(250), { progress: 0.25, done: false });
  t.pause(500);
  assert.equal(t.isPaused(), true);
  assert.equal(t.tick(5000).progress, 0.5);
  t.resume(5000);
  assert.equal(t.tick(5400).progress, 0.9);
  assert.deepEqual(t.tick(5600), { progress: 1, done: true });
  t.start(0, 0);
  assert.deepEqual(t.tick(100), { progress: 0, done: false });
});

test("a 5,000 element scene stays fast", () => {
  const els = [];
  for (let i = 0; i < 40; i++) els.push(frame(`f${i}`, i * 300, 0, 200, 100, plex(i + 1)));
  for (let i = 0; i < 4960; i++) els.push(rect(`r${i}`, (i % 40) * 300 + 5, 5, 10, 10, { frameId: `f${i % 40}`, link: i % 7 === 0 ? "[[Page]]" : null }));
  const best = (fn) => {
    let min = Infinity;
    for (let i = 0; i < 3; i++) { const t = performance.now(); fn(); min = Math.min(min, performance.now() - t); }
    return min;
  };
  assert.ok(best(() => sorterRows(els)) < budget(50));
  const wanted = Array.from({ length: 40 }, (_, i) => ({ frameId: `f${i}`, build: 0 }));
  assert.ok(best(() => slideExtras(els, wanted)) < budget(50));
  assert.ok(best(() => stepPatches(els, els.slice(40, 400).map((e) => e.id))) < budget(50));
});

test("absPoints of a new path stay finite", () => {
  const props = slidePathProps(deck());
  assert.ok(absPoints({ x: props.x, y: props.y, points: props.points }).flat().every(Number.isFinite));
});

test("setAdvance writes its own field and leaves the sorter seconds alone", () => {
  const els = [frame("a", 0, 0, 100, 100, plex(1, { seconds: 20 }))];
  const next = apply(els, setAdvance(els, ["a"], 6.4));
  assert.equal(advanceOf(next[0]), 6);
  assert.equal(secondsOf(next[0]), 20);
  assert.equal(slideExtras(next, [{ frameId: "a", build: 0 }])[0].advance, 6);
  assert.equal(advanceOf(apply(next, setAdvance(next, ["a"], null))[0]), null);
  assert.equal(secondsOf(apply(next, setAdvance(next, ["a"], null))[0]), 20);
});
