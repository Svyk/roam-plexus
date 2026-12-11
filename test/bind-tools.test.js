import assert from "node:assert/strict";
import test from "node:test";

import {
  BIND_KEY, BIND_TONES, DEFAULT_ATTR, applyBindSync, bindLabel, bindTargets, boundDotItems, boundShapes, boundUids,
  cleanAttrName, colourForValue, createEchoFence, effectiveColourMap, extractAttrValue, formatBindBlocksMarkdown,
  formatColourMap, isBindable, isBound, normalizePulledBlock, parseColourMap, placeBindDots, planBindSync,
  planStatusColoursOption, planStatusWrite, planWriteBack, readBind, readOutlineAttribute, readStatusColoursOption,
  resolveTone, shapeText, statusMenuItems, withBind, withoutBind,
} from "../src/model/bind-tools.js";
import { baseElement } from "../src/model/embeds.js";
import { drawingCarrierRefs, withRefCarrier } from "../src/model/ref-carrier.js";

const UID1 = "blk000001";
const UID2 = "blk000002";
const UID3 = "blk000003";
const measure = (s, f) => String(s).length * (f || 20) * 0.5;
const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 10, 20, 160, 80), ...extra });
const boundText = (id, containerId, body, extra = {}) => ({
  ...baseElement(id, "text", 20, 30, 100, 25),
  containerId,
  text: body,
  originalText: body,
  fontSize: 20,
  lineHeight: 1.25,
  ...extra,
});

// ---- 1. Markup-to-label conversion ----

test("bindLabel turns Roam markup into plain words and omits components", () => {
  assert.equal(bindLabel("**Bold** and __italic__ ^^hi^^ ~~old~~ `code`"), "Bold and italic hi old code");
  assert.equal(bindLabel("Review [[Launch Plan]] with #[[Team Alpha]] #urgent"), "Review Launch Plan with #Team Alpha #urgent");
  assert.equal(bindLabel("{{[[TODO]]}} Ship **v2** to [[Prod]]"), "Ship v2 to Prod");
  assert.equal(bindLabel("{{[[DONE]]}} [docs](https://example.com) and [spec]([[Design]])"), "docs and spec");
  const lookup = (u) => (u === UID2 ? "nested **words**" : null);
  assert.equal(bindLabel(`See ((${UID2})) now`, { lookup }), "See nested words now");
  assert.equal(bindLabel("{{[[TODO]]}} "), "");
  assert.equal(bindLabel(null), "");
});

// ---- 2. Reading status from outline (text, page-ref, Better Tasks, TODO/DONE) ----

test("extractAttrValue unwraps plain text, page refs, tags, aliases and task macros", () => {
  assert.equal(extractAttrValue("Done"), "Done");
  assert.equal(extractAttrValue("  In progress  "), "In progress");
  assert.equal(extractAttrValue("[[Done]]"), "Done");
  assert.equal(extractAttrValue("#[[In progress]]"), "In progress");
  assert.equal(extractAttrValue("#Blocked"), "Blocked");
  assert.equal(extractAttrValue("[done]([[Complete]])"), "Complete");
  assert.equal(extractAttrValue("{{[[DONE]]}}"), "Done");
  assert.equal(extractAttrValue("{{[[TODO]]}}"), "Todo");
  assert.equal(extractAttrValue("   "), null);
});

test("readOutlineAttribute reads plain Status::, page-ref, Better Tasks, and TODO/DONE without :harc", () => {
  // Plain text Status::
  const plain = readOutlineAttribute({
    string: "Ship release",
    children: [{ uid: "c10000001", string: "Status:: In progress", order: 0 }],
  }, "Status");
  assert.deepEqual(plain, { value: "In progress", source: "attr", childUid: "c10000001", rawName: "Status", isPageRef: false });

  // Page-ref Status:: [[Done]]
  const pageRef = readOutlineAttribute({
    string: "Ship release",
    children: [{ uid: "c10000002", string: "status:: [[Done]]", order: 0 }],
  }, "Status");
  assert.deepEqual(pageRef, { value: "Done", source: "attr", childUid: "c10000002", rawName: "status", isPageRef: true });

  // Better Tasks BT_attrStatus
  const bt = readOutlineAttribute({
    string: "{{[[TODO]]}} Fix pump",
    children: [{ uid: "c10000003", string: "BT_attrStatus:: [[Blocked]]", order: 0 }],
  }, "Status");
  assert.deepEqual(bt, { value: "Blocked", source: "bt", childUid: "c10000003", rawName: "BT_attrStatus", isPageRef: true });

  // Plain Status:: takes precedence over BT_attrStatus and TODO macro
  const precedence = readOutlineAttribute({
    string: "{{[[TODO]]}} Fix pump",
    children: [
      { uid: "c10000003", string: "BT_attrStatus:: Blocked", order: 0 },
      { uid: "c10000004", string: "Status:: Doing", order: 1 },
    ],
  }, "Status");
  assert.equal(precedence.value, "Doing");
  assert.equal(precedence.source, "attr");

  // {{[[TODO]]}} and {{[[DONE]]}} count as status
  assert.equal(readOutlineAttribute({ string: "{{[[TODO]]}} Buy milk", children: [] }, "Status")?.value, "Todo");
  assert.equal(readOutlineAttribute({ string: "{{[[DONE]]}} Buy milk", children: [] }, "Status")?.value, "Done");

  // BT_attrCompleted implies Done when no Status / task macro
  const completed = readOutlineAttribute({
    string: "Archive logs",
    children: [{ uid: "c10000005", string: "BT_attrCompleted:: [[December 10th, 2026]]", order: 0 }],
  }, "Status");
  assert.equal(completed?.value, "Done");
  assert.equal(completed?.source, "bt");

  // Other attribute names (e.g. Priority + BT_attrPriority)
  const prio = readOutlineAttribute({
    string: "Task",
    children: [{ uid: "c10000006", string: "BT_attrPriority:: High", order: 0 }],
  }, "Priority");
  assert.equal(prio?.value, "High");
  assert.equal(prio?.source, "bt");

  // Non-status attribute does not fall back to TODO/DONE
  assert.equal(readOutlineAttribute({ string: "{{[[TODO]]}} Task", children: [] }, "Priority"), null);

  // Never reads :harc or :block/props
  assert.equal(readOutlineAttribute({ string: "Plain", children: [], ":harc/status": "Done" }, "Status"), null);
});

// ---- 3. Colour map ----

test("default colour map maps Done/Complete/Yes, In progress/Doing, Blocked/No, Todo/Not started and leaves others unchanged", () => {
  const map = effectiveColourMap();
  for (const v of ["Done", "done", "Complete", "YES"]) {
    assert.deepEqual(colourForValue(v, map), BIND_TONES.green, v);
  }
  for (const v of ["In progress", "in  progress", "Doing"]) {
    assert.deepEqual(colourForValue(v, map), BIND_TONES.yellow, v);
  }
  for (const v of ["Blocked", "NO", "no"]) {
    assert.deepEqual(colourForValue(v, map), BIND_TONES.red, v);
  }
  for (const v of ["Todo", "TODO", "Not started"]) {
    assert.deepEqual(colourForValue(v, map), BIND_TONES.grey, v);
  }
  assert.equal(colourForValue("Someday", map), null);
  assert.equal(colourForValue("", map), null);
  assert.equal(colourForValue(null, map), null);
});

test("colour map parses drawing option overrides, hex pairs, removals, and integrates with drawing-options", () => {
  const custom = effectiveColourMap("Waiting=purple, Done=blue, No=none, Review=c5f6fa/1098ad");
  assert.deepEqual(colourForValue("Waiting", custom), BIND_TONES.purple);
  assert.deepEqual(colourForValue("Done", custom), BIND_TONES.blue);
  assert.equal(colourForValue("No", custom), null);
  assert.deepEqual(colourForValue("Review", custom), { fill: "#c5f6fa", stroke: "#1098ad", name: "c5f6fa/1098ad" });
  assert.deepEqual(colourForValue("Blocked", custom), BIND_TONES.red, "untouched defaults stay");

  const serialized = formatColourMap(custom.entries);
  assert.ok(!serialized.includes("#"), "no # so Roam never creates tag pages");
  const optPlan = planStatusColoursOption({ found: [], metaUid: null, metaChildren: null }, "Done=green, Waiting=purple");
  assert.deepEqual(optPlan, { action: "create-meta", string: "roam/meta::", child: "Status colours:: Done=green, Waiting=purple" });
  assert.equal(planStatusColoursOption({ found: [], metaUid: null, metaChildren: null }, "Bad=#ff0000").action, "refuse");
  const fakePull = (u) => (u === "drw"
    ? { uid: "drw", children: [{ uid: "m0", string: "roam/meta::" }] }
    : u === "m0"
      ? { uid: "m0", children: [{ uid: "m1", string: "Status colours:: Waiting=purple" }] }
      : null);
  const read = readStatusColoursOption(fakePull, "drw");
  assert.equal(read.value, "Waiting=purple");
  assert.deepEqual(planStatusColoursOption(read, null), { action: "delete", uids: ["m1"], deleteMeta: "m0" });

  const items = statusMenuItems(custom, "Waiting");
  const waitRow = items.find((i) => i.id === "Waiting");
  assert.equal(waitRow.label, "Waiting (current)");
  assert.equal(waitRow.detail, "purple");

  assert.equal(parseColourMap("bad line, ::nope, Ok=green").length, 1);
  assert.deepEqual(resolveTone("#aabbcc"), { fill: "#aabbcc", stroke: "#1e1e1e", name: "aabbcc" });
  assert.equal(resolveTone("invalid"), null);
});

// ---- 4. Write-back plan keeps TODO prefix and attribute children ----

test("planWriteBack keeps {{[[TODO]]}} / {{[[DONE]]}} prefix and skips unchanged markup", () => {
  assert.deepEqual(planWriteBack("{{[[TODO]]}} Buy milk", "Buy oat milk"), {
    changed: true,
    string: "{{[[TODO]]}} Buy oat milk",
  });
  assert.deepEqual(planWriteBack("{{[[DONE]]}} Ship v1", "Ship v2"), {
    changed: true,
    string: "{{[[DONE]]}} Ship v2",
  });
  // Unchanged visible label preserves original Roam links and bold markers!
  assert.deepEqual(planWriteBack("{{[[TODO]]}} Review [[Spec]] **now**", "Review Spec now"), {
    changed: false,
    string: "{{[[TODO]]}} Review [[Spec]] **now**",
  });
  assert.deepEqual(planWriteBack("Plain block", "Updated block"), {
    changed: true,
    string: "Updated block",
  });
  assert.deepEqual(planWriteBack("{{[[TODO]]}} Buy milk", ""), {
    changed: true,
    string: "{{[[TODO]]}}",
  });
});

test("planWriteBack puts page, tag, alias and block refs back by their shown words", () => {
  const lookup = (uid) => (uid === "abcdefghi" ? "Kickoff notes" : null);
  assert.deepEqual(planWriteBack("{{[[TODO]]}} Review [[Spec A]] with #team", "Review Spec A today with #team"), {
    changed: true,
    string: "{{[[TODO]]}} Review [[Spec A]] today with #team",
  });
  assert.deepEqual(planWriteBack("See #[[Big Plan]] and [plan]([[Plan Page]])", "See #Big Plan and the plan"), {
    changed: true,
    string: "See #[[Big Plan]] and the [plan]([[Plan Page]])",
  });
  assert.deepEqual(planWriteBack("From ((abcdefghi))", "Taken from Kickoff notes", { lookup }), {
    changed: true,
    string: "Taken from ((abcdefghi))",
  });
  // A ref whose words were deleted drops out; a word match inside a longer word does not count.
  assert.deepEqual(planWriteBack("Ask [[Al]] now", "Ask Alice now"), { changed: true, string: "Ask Alice now" });
});

test("planWriteBack refuses blocks with markup the shape cannot show", () => {
  for (const s of ["Ship **now**", "{{[[TODO]]}} Read {{embed: ((abcdefghi))}}", "Fix `code`", "See [site](https://x.com)", "^^hi^^ there"]) {
    const plan = planWriteBack(s, "Something else");
    assert.equal(plan.refused, true, s);
    assert.equal(plan.changed, false, s);
    assert.equal(plan.string, s, s);
  }
});

test("planStatusWrite rewrites existing Status:: child in place, preserves page refs, creates when absent, never edits BT_attr", () => {
  assert.deepEqual(
    planStatusWrite([{ uid: "c1", string: "Status:: In progress", order: 0 }], "Status", "Done"),
    { action: "update", uid: "c1", string: "Status:: Done" },
  );
  assert.deepEqual(
    planStatusWrite([{ uid: "c1", string: "Status:: [[In progress]]", order: 0 }], "Status", "Done"),
    { action: "update", uid: "c1", string: "Status:: [[Done]]" },
  );
  assert.deepEqual(
    planStatusWrite([{ uid: "c1", string: "Status:: Done", order: 0 }], "Status", "Done"),
    { action: "none", uid: "c1", string: "Status:: Done" },
  );
  // Ignores BT_attrStatus and creates a plain Status:: child instead of mutating Better Tasks private attribute
  assert.deepEqual(
    planStatusWrite([{ uid: "c1", string: "BT_attrStatus:: Blocked", order: 0 }], "Status", "Done"),
    { action: "create", string: "Status:: Done" },
  );
  assert.deepEqual(
    planStatusWrite([], "Status", "Blocked"),
    { action: "create", string: "Status:: Blocked" },
  );
});

// ---- 5. Echo fence ----

test("createEchoFence suppresses matching echoes within TTL and allows external changes or expired writes", () => {
  let t = 1000;
  const fence = createEchoFence({ ttlMs: 3000, now: () => t });

  fence.markText(UID1, "{{[[TODO]]}} Updated");
  assert.equal(fence.isTextEcho(UID1, "{{[[TODO]]}} Updated"), true);
  // Different string is an external edit -> not ignored and clears fence
  assert.equal(fence.isTextEcho(UID1, "{{[[TODO]]}} External"), false);
  assert.equal(fence.isTextEcho(UID1, "{{[[TODO]]}} Updated"), false, "cleared after external change");

  // TTL expiration
  fence.markText(UID1, "Hello");
  t += 3001;
  assert.equal(fence.isTextEcho(UID1, "Hello"), false);

  // Attribute echo fence (case-insensitive)
  fence.markAttr(UID1, "Status", "Done");
  assert.equal(fence.isAttrEcho(UID1, "status", "done"), true);
  assert.equal(fence.isAttrEcho(UID1, "Status", "Blocked"), false);

  fence.markText(UID2, "X");
  fence.markAttr(UID2, "Status", "Todo");
  assert.equal(fence.size(), 2);
  fence.clear(UID2);
  assert.equal(fence.size(), 0);
});

// ---- 6. Binding storage, targets, carrier refs, scene sync, bulk markdown & dots ----

test("binding metadata stores, reads, removes, and rides in drawingCarrierRefs", () => {
  const s = rect("s1");
  assert.equal(isBindable(s), true);
  assert.equal(isBound(s), false);
  assert.equal(cleanAttrName("Status"), "Status");
  assert.equal(cleanAttrName("Bad::Name"), null);

  const bound = withBind(s, { uid: UID1, label: "text", colour: DEFAULT_ATTR });
  assert.deepEqual(bound.customData[BIND_KEY], { uid: UID1, label: "text", colour: "Status" });
  assert.deepEqual(readBind(bound), { uid: UID1, label: "text", colour: "Status" });
  assert.equal(isBound(bound), true);

  // Carrier includes bound block ref, deduplicated across shapes
  const bound2 = withBind(rect("s2"), { uid: UID1, label: "none", colour: null });
  const bound3 = withBind(rect("s3"), { uid: UID2, label: "text", colour: "Status" });
  assert.deepEqual(drawingCarrierRefs([bound, bound2, bound3]), [`((${UID1}))`, `((${UID2}))`]);
  assert.equal(
    withRefCarrier("{{[[excalidraw]]}}", drawingCarrierRefs([bound, bound3])),
    `{{[[excalidraw]]}} {{-: Refs in drawing: ((${UID1})) ((${UID2}))}}`,
  );

  // Unbinding removes binding and drops carrier ref
  const unbound = withoutBind(bound);
  assert.equal(readBind(unbound), null);
  assert.equal(unbound.customData, undefined);
  assert.deepEqual(drawingCarrierRefs([unbound]), []);
  assert.equal(
    withRefCarrier(`{{[[excalidraw]]}} {{-: Refs in drawing: ((${UID1}))}}`, drawingCarrierRefs([unbound])),
    "{{[[excalidraw]]}}",
  );
});

test("bindTargets resolves selected bound text to its container and handles ellipses, diamonds and stickies", () => {
  const e = { ...baseElement("e1", "ellipse", 0, 0, 100, 60) };
  const d = { ...baseElement("d1", "diamond", 0, 0, 100, 60) };
  const r = rect("r1");
  const t = boundText("t1", "r1", "Inside");
  const locked = rect("l1", { locked: true });
  const free = baseElement("f1", "text", 0, 0, 50, 20);
  const all = [e, d, r, t, locked, free];

  const found = bindTargets(all, [e, d, t, locked, free]);
  assert.deepEqual(found.targets.map((x) => x.id), ["e1", "d1", "r1"]);
  assert.equal(found.locked, 1);
  assert.equal(shapeText(all, r), "Inside");
  assert.deepEqual(boundUids([withBind(e, { uid: UID1 }), withBind(d, { uid: UID1 }), withBind(r, { uid: UID2 })]), [UID1, UID2]);
});

test("planBindSync updates label and colour, adds missing bound text, respects options, and is idempotent", () => {
  const s1 = withBind(rect("s1"), { uid: UID1, label: "text", colour: "Status" });
  const t1 = boundText("t1", "s1", "Old text");
  const s2 = withBind(rect("s2", { backgroundColor: "#ffffff", strokeColor: "#111111" }), { uid: UID2, label: "text", colour: "Status" });
  const s3 = withBind(rect("s3", { backgroundColor: "#a5d8ff", strokeColor: "#1971c2" }), { uid: UID3, label: "none", colour: "Status" });
  const scene = [s1, t1, s2, s3];

  const blockMap = new Map([
    [UID1, { uid: UID1, string: "{{[[DONE]]}} Launch **site**", children: [] }],
    [UID2, { uid: UID2, string: "Needs work", children: [{ uid: "c1", string: "Status:: Blocked", order: 0 }] }],
    [UID3, { uid: UID3, string: "Ignored label", children: [{ uid: "c2", string: "Status:: CustomUnknown", order: 0 }] }],
  ]);

  let seq = 0;
  const plan = planBindSync(scene, blockMap, { measure, newId: () => `new${++seq}` });
  assert.equal(plan.hasChanges, true);
  const next = applyBindSync(scene, plan);

  const ns1 = next.find((e) => e.id === "s1");
  const nt1 = next.find((e) => e.id === "t1");
  const ns2 = next.find((e) => e.id === "s2");
  const nt2 = next.find((e) => e.containerId === "s2");
  const ns3 = next.find((e) => e.id === "s3");

  assert.equal(nt1.originalText, "Launch site");
  assert.equal(ns1.backgroundColor, BIND_TONES.green.fill);
  assert.equal(ns1.strokeColor, BIND_TONES.green.stroke);

  assert.ok(nt2, "creates bound text for shape without one");
  assert.equal(nt2.originalText, "Needs work");
  assert.equal(ns2.backgroundColor, BIND_TONES.red.fill);
  assert.equal(ns2.strokeColor, BIND_TONES.red.stroke);
  assert.ok(ns2.boundElements.some((b) => b.id === nt2.id && b.type === "text"));

  // Unknown status leaves shape colour unchanged, and label: "none" does not create text
  assert.equal(ns3.backgroundColor, "#a5d8ff");
  assert.equal(ns3.strokeColor, "#1971c2");
  assert.equal(next.find((e) => e.containerId === "s3"), undefined);

  // Second pass is idempotent (0 changes)
  const again = planBindSync(next, blockMap, { measure, newId: () => `new${++seq}` });
  assert.equal(again.hasChanges, false);
  assert.equal(applyBindSync(next, again), next);
});

test("formatBindBlocksMarkdown, boundDotItems, placeBindDots and normalizePulledBlock", () => {
  assert.equal(
    formatBindBlocksMarkdown([{ text: "Line 1\nLine 2" }, { text: "", fallback: "Shape 2" }]),
    "- Line 1 Line 2\n- Shape 2",
  );

  const s = withBind(rect("s1", { x: 100, y: 50, width: 80, height: 40 }), { uid: UID1, colour: "Status" });
  const hidden = withBind(rect("s2", { opacity: 0 }), { uid: UID2 });
  const items = boundDotItems([s, hidden]);
  assert.equal(items.length, 1);
  assert.equal(items[0].x, 180);
  assert.equal(items[0].y, 50);

  const state = { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 800, height: 600 };
  const spots = placeBindDots(items, state);
  assert.equal(spots.length, 1);
  assert.equal(spots[0].left, 182);
  assert.equal(spots[0].top, 34);

  const norm = normalizePulledBlock({
    ":block/uid": UID1,
    ":block/string": "Hello",
    ":edit/time": 42,
    ":block/children": [
      { ":block/uid": "b2", ":block/string": "Second", ":block/order": 2 },
      { ":block/uid": "b1", ":block/string": "First", ":block/order": 0 },
    ],
  });
  assert.deepEqual(norm.children.map((c) => c.uid), ["b1", "b2"]);
  assert.equal(boundShapes([s]).length, 1);
});
