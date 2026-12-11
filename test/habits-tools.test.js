import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { newestIds, idsByAge } from "../src/model/behaviour-tools.js";
import {
  ARROW_END_HIT_PX, STICKY_COLORS, STICKY_FONT_MAX, STICKY_FONT_MIN, STICKY_SIZE,
  advanceListMarker, arrowEndpoints, buildStickyElements, byCreationAge, createdStamp, detectDuplicateTexts,
  extendSelectionIds, fitStickyFontSize, formatStickyDate, fromAlpha, fromRoman, hitArrowEnd, isStickyBox,
  isStickyFooter, newestByCreation, nextFlowTarget, nextStickyColor, orderByCreation, parseListMarker,
  planCreationStamps, planDuplicateNumbering, planMakeSticky, planStickyAutoFit, planStickyColour,
  planStickyDateToggle, stickyColorChoices, toAlpha, toRoman, toggleArrowEndHead,
} from "../src/model/habits-tools.js";

let seq = 0;
const newId = () => `h${++seq}`;
const measure = (s, fs) => String(s).length * fs * 0.55;

const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({
  ...baseElement(id, "rectangle", x, y, w, h),
  backgroundColor: "#ffffff",
  ...extra,
});

const textEl = (id, x, y, text, extra = {}) => ({
  ...baseElement(id, "text", x, y, Math.max(10, text.length * 10), 25),
  text,
  originalText: text,
  fontSize: 20,
  fontFamily: 5,
  lineHeight: 1.25,
  textAlign: "left",
  verticalAlign: "top",
  containerId: null,
  autoResize: true,
  ...extra,
});

const arrowEl = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))),
  points,
  startBinding: null,
  endBinding: null,
  startArrowhead: null,
  endArrowhead: "arrow",
  ...extra,
});

// ============================================================================
// FORK-19: Sticky notes & font-fit search
// ============================================================================

test("fitStickyFontSize: steps down as text grows, steps back up as text shrinks, respects 12..36 bounds", () => {
  const short = fitStickyFontSize("Hi", 200, 200, { measure });
  assert.equal(short.fontSize, STICKY_FONT_MAX);

  const medium = fitStickyFontSize("Check the batch seals before the afternoon shift starts", 200, 200, { measure });
  assert.ok(medium.fontSize < STICKY_FONT_MAX && medium.fontSize > STICKY_FONT_MIN, `got ${medium.fontSize}`);
  assert.ok(medium.height <= 200 - 32 + 0.5);

  const longText = "This is a much longer sticky note paragraph that carries many words and sentences so the font must step all the way down to the minimum bound of twelve pixels to fit inside the fixed square box without overflowing the padding area at all.";
  const longFit = fitStickyFontSize(longText, 200, 200, { measure });
  assert.equal(longFit.fontSize, STICKY_FONT_MIN);

  // Removing text steps back up
  const trimmed = fitStickyFontSize("Short again", 200, 200, { measure });
  assert.ok(trimmed.fontSize > medium.fontSize);

  // Empty text stays at max bound
  assert.equal(fitStickyFontSize("", 200, 200, { measure }).fontSize, STICKY_FONT_MAX);

  // Footer reduces available height so border-case text steps down when footer is enabled
  const nearLimit = "Line one\nLine two\nLine three\nLine four\nLine five";
  const noFooter = fitStickyFontSize(nearLimit, 200, 200, { measure, hasFooter: false });
  const withFooter = fitStickyFontSize(nearLimit, 200, 200, { measure, hasFooter: true });
  assert.ok(withFooter.fontSize <= noFooter.fontSize);
});

test("buildStickyElements: fixed 200x200 flat look, tagged plexusSticky, optional creation-date footer in group", () => {
  const created = Date.UTC(2026, 11, 10, 12, 0, 0);
  const plain = buildStickyElements({ x: 10, y: 20, text: "Idea", created, newId, measure });
  assert.equal(plain.length, 2);
  const [box, lbl] = plain;
  assert.equal(box.width, STICKY_SIZE);
  assert.equal(box.height, STICKY_SIZE);
  assert.equal(box.roughness, 0);
  assert.equal(box.strokeColor, "transparent");
  assert.equal(box.strokeWidth, 0);
  assert.equal(box.roundness, null);
  assert.equal(box.backgroundColor, STICKY_COLORS[0].fill);
  assert.ok(isStickyBox(box));
  assert.equal(box.customData.plexusCreated, created);
  assert.equal(lbl.containerId, box.id);

  const dated = buildStickyElements({ x: 10, y: 20, text: "Dated", showDate: true, created, newId, measure });
  assert.equal(dated.length, 3);
  const [dBox, dLbl, footer] = dated;
  assert.ok(isStickyFooter(footer));
  assert.equal(footer.customData.plexusStickyFooter, dBox.id);
  assert.equal(footer.text, formatStickyDate(created));
  assert.equal(dBox.groupIds.length, 1);
  assert.deepEqual(dLbl.groupIds, dBox.groupIds);
  assert.deepEqual(footer.groupIds, dBox.groupIds);
});

test("sticky colour cycle: 6 soft fills, wraps around, choices start with next colour", () => {
  assert.equal(STICKY_COLORS.length, 6);
  let cur = STICKY_COLORS[0].fill;
  const seen = [cur];
  for (let i = 0; i < 6; i += 1) {
    cur = nextStickyColor(cur).fill;
    seen.push(cur);
  }
  assert.equal(seen[0], seen[6]);
  assert.equal(new Set(seen.slice(0, 6)).size, 6);

  const choices = stickyColorChoices(STICKY_COLORS[0].fill);
  assert.equal(choices.length, 6);
  assert.equal(choices[0].fill, STICKY_COLORS[1].fill);
  assert.equal(choices[0].detail, "Next");
  assert.equal(choices[5].fill, STICKY_COLORS[0].fill);
  assert.equal(choices[5].detail, "Current");
});

test("planStickyAutoFit: changes only fontSize and text geometry, never resizes the box, no-ops when already fitted", () => {
  const [box, lbl] = buildStickyElements({ x: 0, y: 0, text: "Hi", newId, measure });
  // Simulate user editing the text to a longer paragraph
  const edited = { ...lbl, text: "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen", originalText: "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen", fontSize: 36 };
  const patches = planStickyAutoFit([box, edited], { measure });
  assert.equal(patches.size, 1);
  assert.ok(patches.has(lbl.id));
  assert.ok(!patches.has(box.id));
  const nextLbl = patches.get(lbl.id);
  assert.ok(nextLbl.fontSize < 36 && nextLbl.fontSize >= 12);

  // Second pass on already-fitted scene writes nothing
  const second = planStickyAutoFit([box, nextLbl], { measure });
  assert.equal(second.size, 0);
});

test("planMakeSticky, planStickyColour, and planStickyDateToggle convert, recolour and toggle footer", () => {
  const r = rect("r1", 10, 20, 180, 180, { strokeColor: "#1e1e1e", strokeWidth: 2, roughness: 1, boundElements: [{ id: "t1", type: "text" }] });
  const t = textEl("t1", 50, 80, "Convert me", { containerId: "r1" });
  const made = planMakeSticky([r, t], ["r1"], { newId, measure, now: 1700000000000 });
  assert.ok(made);
  const sBox = made.changed.get("r1");
  const sTxt = made.changed.get("t1");
  assert.ok(isStickyBox(sBox));
  assert.equal(sBox.strokeColor, "transparent");
  assert.equal(sBox.roughness, 0);
  assert.equal(sBox.backgroundColor, STICKY_COLORS[0].fill);
  assert.equal(sBox.customData.plexusCreated, 1700000000000);
  assert.ok(sTxt.fontSize >= 12 && sTxt.fontSize <= 36);

  // Plain rectangle without bound text is ignored
  assert.equal(planMakeSticky([rect("plain", 0, 0)], ["plain"], { newId, measure }), null);

  // Recolour
  const col = planStickyColour([sBox, sTxt], ["r1"], STICKY_COLORS[2].fill);
  assert.equal(col.changed.get("r1").backgroundColor, STICKY_COLORS[2].fill);
  assert.equal(planStickyColour([col.changed.get("r1"), sTxt], ["r1"], STICKY_COLORS[2].fill), null);

  // Toggle date ON then OFF
  const withDate = planStickyDateToggle([sBox, sTxt], ["r1"], true, { newId, measure, now: 1700000000000 });
  assert.equal(withDate.added.length, 1);
  const footer = withDate.added[0];
  assert.ok(isStickyFooter(footer));
  const sceneWithFooter = [withDate.changed.get("r1") ?? sBox, withDate.changed.get("t1") ?? sTxt, footer];
  assert.deepEqual(sceneWithFooter[0].groupIds, footer.groupIds);

  const withoutDate = planStickyDateToggle(sceneWithFooter, ["r1"], false, { newId, measure });
  assert.equal(withoutDate.changed.get(footer.id).isDeleted, true);
});

// ============================================================================
// FORK-16: Marker advance (every form) and duplicate numbering
// ============================================================================

test("advanceListMarker: covers every required marker form and rejects non-markers", () => {
  assert.equal(advanceListMarker("1. First"), "2. First");
  assert.equal(advanceListMarker("9. Ninth"), "10. Ninth");
  assert.equal(advanceListMarker("1."), "2.");
  assert.equal(advanceListMarker("1) First"), "2) First");
  assert.equal(advanceListMarker("(1) First"), "(2) First");
  assert.equal(advanceListMarker("a. Alpha"), "b. Alpha");
  assert.equal(advanceListMarker("z. Last"), "aa. Last");
  assert.equal(advanceListMarker("a) Alpha"), "b) Alpha");
  assert.equal(advanceListMarker("A. Heading"), "B. Heading");
  assert.equal(advanceListMarker("i. Roman"), "ii. Roman");
  assert.equal(advanceListMarker("iv. Fourth"), "v. Fourth");
  assert.equal(advanceListMarker("ix. Ninth"), "x. Ninth");
  assert.equal(advanceListMarker("I. Major"), "II. Major");
  assert.equal(advanceListMarker("IV. Major"), "V. Major");
  assert.equal(advanceListMarker("Step 1"), "Step 2");
  assert.equal(advanceListMarker("Step 1: Open valve"), "Step 2: Open valve");
  assert.equal(advanceListMarker("Step 9 - Verify"), "Step 10 - Verify");
  assert.equal(advanceListMarker("step 3 check"), "step 4 check");
  assert.equal(advanceListMarker("  2. Indented\nSecond line"), "  3. Indented\nSecond line");

  // Context disambiguation for v./x. vs alphabetic
  assert.equal(advanceListMarker("v. Fifth", 1, { romanHint: true }), "vi. Fifth");
  assert.equal(advanceListMarker("v. Letter", 1, { romanHint: false }), "w. Letter");
  assert.equal(advanceListMarker("i. Letter", 1, { romanHint: false }), "j. Letter");
  assert.equal(advanceListMarker("c. Third"), "d. Third");
  assert.equal(advanceListMarker("d. Fourth"), "e. Fourth");

  // Non-markers return null
  for (const s of ["", "Hello world", "1.5 kg", "100%", "I am here", "Step aside", "a-b", "(abc)"]) {
    assert.equal(advanceListMarker(s), null, `should not match: ${s}`);
  }

  // Roman & alpha helpers
  assert.equal(toRoman(4), "IV");
  assert.equal(fromRoman("MCMXCIV"), 1994);
  assert.equal(fromRoman("IIII"), null);
  assert.equal(toAlpha(27), "aa");
  assert.equal(fromAlpha("aa"), 27);
  assert.equal(parseListMarker("plain"), null);
});

test("planDuplicateNumbering: single copy, bound text, and multiple copies in reading order", () => {
  // Single free text duplicate
  const t1 = textEl("t1", 0, 0, "1. Alpha");
  const t2 = textEl("t2", 20, 20, "1. Alpha");
  const p1 = planDuplicateNumbering([t1], [t1, t2], { measure });
  assert.equal(p1.size, 1);
  assert.equal(p1.get("t2").originalText, "2. Alpha");

  // Multiple selected copies advance in reading order (top-to-bottom, then left-to-right)
  const b1 = rect("b1", 0, 0, 120, 50, { boundElements: [{ id: "bt1", type: "text" }] });
  const bt1 = textEl("bt1", 10, 10, "Step 1: Prep", { containerId: "b1" });
  const b2 = rect("b2", 200, 0, 120, 50, { boundElements: [{ id: "bt2", type: "text" }] });
  const bt2 = textEl("bt2", 210, 10, "Step 2: Mix", { containerId: "b2" });
  // Copies placed below: put right copy earlier in array to verify reading-order sort
  const c2 = rect("c2", 200, 120, 120, 50, { boundElements: [{ id: "ct2", type: "text" }] });
  const ct2 = textEl("ct2", 210, 130, "Step 2: Mix", { containerId: "c2" });
  const c1 = rect("c1", 0, 120, 120, 50, { boundElements: [{ id: "ct1", type: "text" }] });
  const ct1 = textEl("ct1", 10, 130, "Step 1: Prep", { containerId: "c1" });

  const prev = [b1, bt1, b2, bt2];
  const next = [b1, bt1, b2, bt2, c2, ct2, c1, ct1];
  const p2 = planDuplicateNumbering(prev, next, { measure });
  assert.equal(p2.get("ct1").originalText, "Step 3: Prep");
  assert.equal(p2.get("ct2").originalText, "Step 4: Mix");

  // Alt-drag: the original moved down, the copy stays at the old place; the moved original advances
  const o1 = textEl("o1", 0, 0, "a) Alpha");
  const moved = { ...o1, y: 200 };
  const left = textEl("o2", 0, 0, "a) Alpha");
  const p3 = planDuplicateNumbering([o1], [moved, left], { measure });
  assert.equal(p3.size, 1);
  assert.equal(p3.get("o1").originalText, "b) Alpha");

  // Alt-drag upward: the copy left behind is lower, so it advances
  const up = { ...o1, y: -200 };
  const p4 = planDuplicateNumbering([o1], [up, left], { measure });
  assert.equal(p4.get("o2").originalText, "b) Alpha");

  // Unmatched element (like pasted from another drawing with different text) is untouched
  const foreign = textEl("f1", 500, 500, "1. From another drawing");
  assert.equal(detectDuplicateTexts(prev, [...prev, foreign]).length, 0);
  assert.equal(planDuplicateNumbering(prev, [...prev, foreign], { measure }).size, 0);
});

// ============================================================================
// FORK-41: Arrow end-hit detection & toggle
// ============================================================================

test("hitArrowEnd: hits start or end within 10 px, misses middle and unselected arrows, handles rotation", () => {
  const a = arrowEl("a1", 100, 200, [[0, 0], [200, 0]]);
  const ends = arrowEndpoints(a);
  assert.deepEqual(ends.start, [100, 200]);
  assert.deepEqual(ends.end, [300, 200]);

  // Within 10 px of start & end
  assert.equal(hitArrowEnd([a], ["a1"], [106, 205], ARROW_END_HIT_PX).end, "start");
  assert.equal(hitArrowEnd([a], ["a1"], [295, 204], ARROW_END_HIT_PX).end, "end");
  // Middle of arrow -> null (keeps Excalidraw's label edit)
  assert.equal(hitArrowEnd([a], ["a1"], [200, 200], ARROW_END_HIT_PX), null);
  // Just outside 10 px -> null
  assert.equal(hitArrowEnd([a], ["a1"], [111, 200], ARROW_END_HIT_PX), null);
  // Unselected arrow -> null
  assert.equal(hitArrowEnd([a], [], [100, 200], ARROW_END_HIT_PX), null);
  // Locked arrow -> null
  assert.equal(hitArrowEnd([{ ...a, locked: true }], ["a1"], [100, 200], ARROW_END_HIT_PX), null);

  // Rotated arrow (90 deg around midpoint [200, 200] -> start [200, 100], end [200, 300])
  const rot = { ...a, angle: Math.PI / 2 };
  const rotEnds = arrowEndpoints(rot);
  assert.ok(Math.hypot(rotEnds.start[0] - 200, rotEnds.start[1] - 100) < 1e-6);
  assert.ok(Math.hypot(rotEnds.end[0] - 200, rotEnds.end[1] - 300) < 1e-6);
  assert.equal(hitArrowEnd([rot], ["a1"], [202, 298], ARROW_END_HIT_PX).end, "end");
});

test("toggleArrowEndHead: toggles between none and last-used arrowhead, remembering custom heads", () => {
  const a = arrowEl("a1", 0, 0, [[0, 0], [100, 0]], { startArrowhead: null, endArrowhead: "triangle" });
  // Turn off end head -> remembers "triangle"
  const off = toggleArrowEndHead(a, "end", "arrow");
  assert.deepEqual(off.patch, { endArrowhead: null });
  assert.equal(off.remembered, "triangle");
  // Turn on start head using remembered "triangle"
  const on = toggleArrowEndHead({ ...a, ...off.patch }, "start", off.remembered);
  assert.deepEqual(on.patch, { startArrowhead: "triangle" });
  // Default head is "arrow"
  const def = toggleArrowEndHead({ ...a, startArrowhead: null }, "start");
  assert.deepEqual(def.patch, { startArrowhead: "arrow" });
});

// ============================================================================
// FORK-44: Direction picking (connected first, then 45 deg cone)
// ============================================================================

test("nextFlowTarget: prefers connected shape in direction, falls back to 45 deg cone, ignores frames and excluded", () => {
  const s = rect("s", 0, 0);
  const near = rect("near", 250, 0);
  const far = rect("far", 650, 0);
  const outsideCone = rect("out", 100, 300); // > 45 deg from right
  const frame = { ...baseElement("fr", "frame", -50, -50, 900, 500), name: "Lane" };
  const els = [frame, s, near, far, outsideCone];

  // Without arrow: picks nearest in 45 deg cone, skips frame
  assert.equal(nextFlowTarget(els, "s", "right").id, "near");
  assert.equal(nextFlowTarget(els, "s", "down").id, "out");
  assert.equal(nextFlowTarget(els, "s", "left"), null);

  // With arrow to `far`: connected wins over nearer unconnected `near`
  const link = arrowEl("ar", 100, 30, [[0, 0], [550, 0]], { startBinding: { elementId: "s" }, endBinding: { elementId: "far" } });
  assert.equal(nextFlowTarget([...els, link], "s", "right").id, "far");

  // With wide-branch arrow (50 deg down-right) and no connected box in 45 deg cone, connected branch still wins
  const branch = rect("br", 120, 145);
  const bLink = arrowEl("ar2", 100, 30, [[0, 0], [20, 115]], { startBinding: { elementId: "s" }, endBinding: { elementId: "br" } });
  assert.equal(nextFlowTarget([s, near, branch, bLink], "s", "right").id, "br");

  // Exclude already-selected ids (for Alt+Shift+Arrow chaining)
  assert.equal(nextFlowTarget(els, "s", "right", { excludeIds: new Set(["near"]) }).id, "far");
  assert.deepEqual(extendSelectionIds(els, ["s"], near).sort(), ["near", "s"]);
});

// ============================================================================
// FORK-20: Creation timestamps and age ordering
// ============================================================================

test("planCreationStamps: never touches knownIds (clean on open), stamps new elements and cloned-old duplicates", () => {
  const existing = rect("old", 0, 0, 100, 60, { updated: 1000 });
  const known = new Set(["old"]);

  // On open / no new elements -> zero changes
  const onOpen = planCreationStamps([existing], known, 50000);
  assert.equal(onOpen.changed.size, 0);
  assert.equal(onOpen.stampedIds.length, 0);

  // New element added while open gets stamped
  const added = rect("new1", 200, 0, 100, 60, { updated: 50000 });
  const plan = planCreationStamps([existing, added], known, 50000);
  assert.equal(plan.changed.size, 1);
  assert.equal(plan.changed.get("new1").customData.plexusCreated, 50000);
  assert.ok(!plan.changed.has("old"));

  // Element still being drawn (skipIds) is deferred
  const drawing = rect("wip", 300, 0);
  const deferred = planCreationStamps([existing, drawing], known, 51000, { skipIds: new Set(["wip"]) });
  assert.equal(deferred.changed.size, 0);
  assert.equal(deferred.seenIds.length, 0);

  // Cloned duplicate that inherited an old plexusCreated gets refreshed to now
  const dup = rect("dup1", 250, 0, 100, 60, { customData: { plexusCreated: 1000 } });
  const dupPlan = planCreationStamps([existing, dup], known, 60000, { prevCreatedStamps: new Set([1000]) });
  assert.equal(dupPlan.changed.get("dup1").customData.plexusCreated, 60000);
});

test("age ordering & Select newest / Select by age prefer customData.plexusCreated over updated", () => {
  // `oldEdited` was created earlier (1000) but edited most recently (updated: 99000)
  // `createdLast` was created later (50000) and never edited again (updated: 50000)
  const oldEdited = rect("oldEdited", 0, 0, 10, 10, { updated: 99000, customData: { plexusCreated: 1000 } });
  const mid = rect("mid", 0, 0, 10, 10, { updated: 20000, customData: { plexusCreated: 20000 } });
  const createdLast = rect("createdLast", 0, 0, 10, 10, { updated: 50000, customData: { plexusCreated: 50000 } });
  const legacy = rect("legacy", 0, 0, 10, 10, { updated: 15000 });

  assert.equal(createdStamp(oldEdited), 1000);
  assert.equal(createdStamp(legacy), 15000);

  assert.deepEqual(
    orderByCreation([oldEdited, mid, createdLast, legacy]).map((el) => el.id),
    ["createdLast", "mid", "legacy", "oldEdited"],
  );

  // Both habits-tools and behaviour-tools (Select newest / Select by age…) pick `createdLast`
  assert.deepEqual(newestByCreation([oldEdited, mid, createdLast]), ["createdLast"]);
  assert.deepEqual(newestIds([oldEdited, mid, createdLast]), ["createdLast"]);

  // Created in the last 1 minute from now=70000 -> since=10000 -> picks createdLast, mid, legacy (NOT oldEdited!)
  assert.deepEqual(byCreationAge([oldEdited, mid, createdLast, legacy], 70000, 1).sort(), ["createdLast", "legacy", "mid"]);
  assert.deepEqual(idsByAge([oldEdited, mid, createdLast, legacy], 70000, 1).sort(), ["createdLast", "legacy", "mid"]);
});
