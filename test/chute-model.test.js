import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { buildChute, chuteAt, chuteClicked, chuteFrameName, chuteOf, chuteSpot, chuteText, isChutePart, placeBlock, planSend, syncChutes } from "../src/model/chute.js";
import { arrow, rect } from "./helpers-chute.js";

const frame = (id, x, y, w = 400, h = 300, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: null, ...extra });
const measure = (s, f) => s.length * f * 0.5;
const ids = () => { let n = 0; return () => `c${++n}`; };

test("the pill text follows the frame name, cuts a long one and numbers an unnamed frame", () => {
  assert.equal(chuteText("  Tea\n essay "), "→ Tea essay");
  assert.equal(chuteText("x".repeat(60)).length, 42);
  const els = [frame("a", 0, 0), frame("b", 500, 0, 400, 300, { name: "Keepers" })];
  assert.equal(chuteFrameName(els, "b"), "Keepers");
  assert.equal(chuteFrameName(els, "a"), "Frame 1");
  assert.equal(chuteFrameName(els, "gone"), "");
});

test("a chute goes to the pointer, or beside the frame when the pointer is inside it or unknown", () => {
  const f = frame("a", 100, 100);
  const size = { width: 100, height: 40 };
  assert.deepEqual(chuteSpot(f, size, { x: 900, y: 700 }), { x: 850, y: 680 });
  assert.deepEqual(chuteSpot(f, size, { x: 200, y: 200 }), { x: 524, y: 100 });
  assert.deepEqual(chuteSpot(f, size), { x: 524, y: 100 });
});

test("a chute is a grouped pill and text that names its frame", () => {
  const f = frame("a", 0, 0, 400, 300, { name: "Keepers" });
  const [pill, label] = buildChute({ elements: [f], frame: f, measure, newId: ids() });
  assert.equal(pill.type, "rectangle");
  assert.equal(label.type, "text");
  assert.equal(label.text, "→ Keepers");
  assert.deepEqual(chuteOf(pill), { frame: "a" });
  assert.ok(isChutePart(pill) && isChutePart(label) && !isChutePart(f));
  assert.deepEqual(pill.groupIds, label.groupIds);
  assert.equal(pill.groupIds.length, 1);
  assert.ok(label.x > pill.x && label.x + label.width < pill.x + pill.width);
  assert.equal(pill.frameId, null);
});

test("a chute parked inside another frame joins it", () => {
  const target = frame("a", 0, 0);
  const other = frame("b", 1000, 0);
  const parts = buildChute({ elements: [target, other], frame: target, pointer: { x: 1200, y: 100 }, measure, newId: ids() });
  assert.deepEqual(parts.map((p) => p.frameId), ["b", "b"]);
});

const chuteFor = (frameId, x, y) => buildChute({ elements: [frame(frameId, -5000, -5000)], frame: frame(frameId, -5000, -5000), pointer: { x, y }, measure, newId: ids() });
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const within = (el, f) => el.x >= f.x && el.y >= f.y && el.x + el.width <= f.x + f.width && el.y + el.height <= f.y + f.height;
const apply = (elements, made) => new Map(made.next(elements).map((e) => [e.id, e]));

test("chute lookup takes the topmost pill under the point and skips dragged and hidden ones", () => {
  const [pill, label] = chuteFor("f", 100, 100);
  const other = { ...pill, id: "top" };
  assert.equal(chuteAt([pill, label, other], { x: 100, y: 100 }).id, "top");
  assert.equal(chuteAt([pill, label, other], { x: 100, y: 100 }, new Set(["top"])).id, pill.id);
  assert.equal(chuteAt([pill, label], { x: 900, y: 900 }), null);
  assert.equal(chuteAt([{ ...pill, customData: { plexus: { ...pill.customData.plexus, hidden: {} } } }], { x: 100, y: 100 }), null);
  assert.equal(chuteAt([{ ...pill, isDeleted: true }], { x: 100, y: 100 }), null);
});

test("a block takes the first free spot in reading order", () => {
  const f = frame("f", 0, 0, 600, 400);
  assert.deepEqual(placeBlock(f, [], 100, 80), { x: 24, y: 24, width: 600, height: 400, grown: false });
  const spot = placeBlock(f, [[24, 24, 124, 104], [140, 24, 240, 104]], 100, 80);
  assert.deepEqual([spot.x, spot.y, spot.grown], [256, 24, false]);
  const below = placeBlock(f, [[24, 24, 576, 104]], 100, 80);
  assert.deepEqual([below.x, below.y], [24, 120]);
});

test("a full frame grows downward, and sideways for a wide block", () => {
  const f = frame("f", 0, 0, 300, 200);
  const spot = placeBlock(f, [[24, 24, 276, 176]], 500, 80);
  assert.deepEqual([spot.x, spot.y, spot.width, spot.height, spot.grown], [24, 192, 548, 296, true]);
});

test("a send moves the drop into the frame, keeps its layout and sets membership with labels", () => {
  const f = frame("f", 1000, 1000);
  const box = rect("a", 0, 0);
  const note = { ...baseElement("t", "text", 10, 10, 40, 20), containerId: "a", text: "note" };
  const other = rect("b", 130, 40);
  const resident = rect("r", 1024, 1024, { frameId: "f" });
  const elements = [f, box, note, other, resident];
  const made = planSend(elements, { selected: ["a", "b"], frameId: "f" });
  assert.deepEqual(made.sent, ["a", "b"]);
  const out = apply(elements, made);
  for (const id of ["a", "t", "b"]) assert.equal(out.get(id).frameId, "f", id);
  assert.equal(out.get("b").x - out.get("a").x, 130);
  assert.equal(out.get("b").y - out.get("a").y, 40);
  assert.equal(out.get("t").x - out.get("a").x, 10);
  for (const id of ["a", "b"]) {
    assert.ok(within(out.get(id), out.get("f")), id);
    assert.ok(!overlaps(out.get(id), resident), id);
  }
  assert.equal(out.get("f").width, 400);
});

test("a send grows a frame that has no room", () => {
  const elements = [frame("f", 1000, 1000, 150, 130), rect("r", 1010, 1010, { frameId: "f" }), rect("a", 0, 0)];
  const out = apply(elements, planSend(elements, { selected: ["a"], frameId: "f" }));
  assert.ok(within(out.get("a"), out.get("f")));
  assert.ok(!overlaps(out.get("a"), out.get("r")));
  assert.ok(out.get("f").height > 130);
  const locked = planSend([{ ...elements[0], locked: true }, elements[1], elements[2]], { selected: ["a"], frameId: "f" });
  assert.deepEqual(locked, { reason: "full" });
});

test("refusals: missing frame, the frame itself, frames, chutes, locked and already inside", () => {
  const f = frame("f", 1000, 1000);
  const [pill, label] = chuteFor("f", 0, 0);
  const elements = [f, frame("g", 2000, 0), rect("in", 1010, 1010, { frameId: "f" }), rect("lock", 0, 300, { locked: true }), pill, label, rect("a", 0, 500)];
  const why = (selected) => planSend(elements, { selected, frameId: "f" }).reason;
  assert.equal(planSend(elements, { selected: ["a"], frameId: "gone" }).reason, "broken");
  assert.equal(why(["f"]), "frame");
  assert.equal(why(["g"]), "frame");
  assert.equal(why([pill.id, label.id]), "chute");
  assert.equal(why(["lock"]), "locked");
  assert.equal(why(["in"]), "inside");
  assert.equal(why([]), "nothing");
  const mixed = planSend(elements, { selected: ["a", "lock", "in", pill.id, label.id], frameId: "f" });
  assert.deepEqual(mixed.sent, ["a"]);
  const out = apply(elements, mixed);
  assert.deepEqual([out.get("lock").x, out.get("lock").y, out.get(pill.id).x], [0, 300, pill.x]);
});

test("children of a dragged frame stay with their frame", () => {
  const elements = [frame("f", 1000, 1000), frame("g", 0, 0), rect("k", 10, 10, { frameId: "g" }), rect("a", 900, 0)];
  const made = planSend(elements, { selected: ["g", "k", "a"], frameId: "f" });
  assert.deepEqual(made.sent, ["a"]);
  assert.equal(apply(elements, made).get("k").frameId, "g");
});

test("a group counts once and moves whole", () => {
  const elements = [frame("f", 1000, 1000), rect("a", 0, 0, { groupIds: ["g1"] }), rect("b", 200, 0, { groupIds: ["g1"] })];
  const made = planSend(elements, { selected: ["a"], frameId: "f" });
  assert.equal(made.sent.length, 1);
  const out = apply(elements, made);
  assert.equal(out.get("b").frameId, "f");
  assert.equal(out.get("b").x - out.get("a").x, 200);
});

test("arrows bound inside the drop travel; one tied to something left behind is re-aimed and freed", () => {
  const bind = (elementId) => ({ elementId, focus: 0, gap: 4 });
  const elements = [
    frame("f", 3000, 0), frame("g", -10, -10, 800, 500),
    rect("a", 0, 0, { frameId: "g", boundElements: [{ id: "ab", type: "arrow" }, { id: "ac", type: "arrow" }] }),
    rect("b", 300, 0, { frameId: "g", boundElements: [{ id: "ab", type: "arrow" }] }),
    rect("c", 0, 300, { frameId: "g", boundElements: [{ id: "ac", type: "arrow" }] }),
    arrow("ab", 104, 40, 192, 0, { frameId: "g", startBinding: bind("a"), endBinding: bind("b") }),
    { ...baseElement("abt", "text", 180, 30, 40, 20), containerId: "ab", text: "to", frameId: "g" },
    arrow("ac", 50, 84, 0, 212, { frameId: "g", startBinding: bind("a"), endBinding: bind("c") }),
  ];
  const out = apply(elements, planSend(elements, { selected: ["a", "b", "ac"], frameId: "f" }));
  const dx = out.get("a").x - 0;
  assert.equal(out.get("ab").frameId, "f");
  assert.equal(out.get("abt").frameId, "f");
  assert.equal(out.get("ab").x, 104 + dx);
  assert.equal(out.get("abt").x, 180 + dx);
  assert.equal(out.get("c").x, 0);
  assert.equal(out.get("ac").frameId, null);
  const end = out.get("ac").points.at(-1);
  assert.ok(Math.abs(out.get("ac").x + end[0] - 50) < 80, "the far end still reaches c");
  assert.ok(out.get("ac").x > 2000, "the near end followed a");
});

test("an arrow dragged alone moves unless it is tied to something", () => {
  const free = [frame("f", 1000, 1000), arrow("l", 0, 0, 100, 50)];
  assert.deepEqual(planSend(free, { selected: ["l"], frameId: "f" }).sent, ["l"]);
  const tied = [frame("f", 1000, 1000), rect("a", 0, 0), arrow("l", 100, 40, 100, 0, { startBinding: { elementId: "a" } })];
  assert.equal(planSend(tied, { selected: ["l"], frameId: "f" }).reason, "nothing");
});

test("pills follow their frame's name, and only when it differs", () => {
  const f = frame("f", -5000, -5000, 400, 300, { name: "Tea" });
  const [pill, label] = buildChute({ elements: [f], frame: f, pointer: { x: 0, y: 0 }, measure, newId: ids() });
  assert.equal(syncChutes([f, pill, label], measure).size, 0);
  const renamed = { ...f, name: "Notes on bridges" };
  const out = syncChutes([renamed, pill, label], measure);
  assert.equal(out.get(label.id).text, "→ Notes on bridges");
  assert.equal(out.get(label.id).originalText, "→ Notes on bridges");
  assert.ok(out.get(pill.id).width > pill.width);
  assert.equal(out.get(pill.id).x, pill.x);
  assert.equal(syncChutes([renamed, out.get(pill.id), out.get(label.id)], measure).size, 0);
});

test("a click finds the chute by its pill or text, not through something above it", () => {
  const [pill, label] = chuteFor("f", 100, 100);
  assert.equal(chuteClicked([pill, label], { x: 100, y: 100 }).id, pill.id);
  assert.equal(chuteClicked([pill, label], { x: pill.x + 2, y: 100 }).id, pill.id);
  assert.equal(chuteClicked([pill, label, frame("over", 0, 0), arrow("l", 0, 0, 300, 300)], { x: 100, y: 100 }).id, pill.id);
  assert.equal(chuteClicked([pill, label, rect("cover", 80, 80)], { x: 100, y: 100 }), null);
});

test("a chute whose frame is gone looks broken, keeps the name, and recovers when the frame returns", () => {
  const f = frame("f", -5000, -5000, 400, 300, { name: "Tea" });
  const [pill, label] = buildChute({ elements: [f], frame: f, pointer: { x: 0, y: 0 }, measure, newId: ids() });
  const gone = { ...f, isDeleted: true };
  const broken = syncChutes([gone, pill, label], measure);
  const [p, l] = [broken.get(pill.id), broken.get(label.id)];
  assert.equal(p.strokeStyle, "dashed");
  assert.equal(l.text, "→ Tea (deleted)");
  assert.notEqual(l.strokeColor, label.strokeColor);
  assert.ok(!p.isDeleted && !l.isDeleted);
  assert.equal(chuteOf(p).frame, "f");
  assert.equal(syncChutes([gone, p, l], measure).size, 0, "marked once");
  const back = syncChutes([f, p, l], measure);
  assert.equal(back.get(pill.id).strokeStyle, "solid");
  assert.equal(chuteOf(back.get(pill.id)).broken, undefined);
  assert.equal(back.get(label.id).text, "→ Tea");
  assert.equal(back.get(label.id).strokeColor, label.strokeColor);
  assert.equal(back.get(pill.id).width, pill.width);
});
