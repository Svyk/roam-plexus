import assert from "node:assert/strict";
import test from "node:test";

import { mergeScenes } from "../src/model/scene-merge.js";
import { createConflictTracker } from "../src/model/conflict.js";
import { openConflictBanner } from "../src/view/conflict-banner.js";
import { installConflictGuard } from "../src/host/conflict-guard.js";
import { SETTING_IDS, createSettingsPanel, readSettings } from "../src/settings.js";
import { openSettingsDialog } from "../src/view/settings-dialog.js";

const el = (id, version, extra = {}) => ({
  id,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 100,
  height: 60,
  version,
  versionNonce: version * 13 + 3,
  isDeleted: false,
  ...extra,
});

const live = (list) => list.filter((e) => e && !e.isDeleted);
const byId = (list, id) => list.find((e) => e && e.id === id);

function clock() {
  const c = { t: 1000, now: () => c.t, tick(ms) { c.t += ms; } };
  return c;
}

class Node {
  constructor(tag) {
    this.tag = tag;
    this.tagName = tag;
    this.children = [];
    this.className = "";
    this.textContent = "";
    this.style = {};
    this.attrs = {};
    this.listeners = {};
    this.parent = null;
    this.hidden = false;
    this.value = "";
    this.checked = false;
  }
  append(...n) { for (const x of n) { if (typeof x === "object") x.parent = this; this.children.push(x); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.listeners[t] ??= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] ?? []).filter((x) => x !== f); }
  fire(t, e = {}) { for (const f of [...(this.listeners[t] ?? [])]) f(e); }
  click() { this.fire("click"); }
  focus() { this.focused = true; }
  all() { return [this, ...this.children.flatMap((c) => (typeof c === "object" ? c.all() : []))]; }
}

const fakeDoc = () => ({
  createElement: (t) => {
    const n = new Node(t);
    if (t === "dialog") { n.showModal = () => {}; n.close = () => {}; }
    return n;
  },
  body: new Node("body"),
});

const buttons = (root) => root.all().filter((n) => n.tagName === "button");

function fakeApp(initial) {
  let list = initial;
  const subs = [];
  return {
    unmounted: false,
    onChangeEmitter: { on: (f) => { subs.push(f); return () => subs.splice(subs.indexOf(f), 1); } },
    getSceneElementsIncludingDeleted: () => list,
    updateScene({ elements }) { list = elements; for (const f of [...subs]) f(); },
    set(next) { list = next; for (const f of [...subs]) f(); },
    subs,
  };
}

test("mergeScenes: changed only by me vs only by them vs unchanged", () => {
  const base = [el("a", 1, { x: 0 }), el("b", 1, { x: 0 }), el("c", 1, { x: 0 })];
  const mine = [el("a", 2, { x: 50 }), el("b", 1, { x: 0 }), el("c", 1, { x: 0 })];
  const theirs = [el("a", 1, { x: 0 }), el("b", 3, { x: 80 }), el("c", 1, { x: 0 })];

  const out = mergeScenes({ base, mine, theirs, now: 9000 });
  assert.deepEqual(out.stats, { mine: 1, theirs: 1, both: 0, conflicts: 0 });
  assert.deepEqual(out.conflicts, []);
  assert.equal(byId(out.elements, "a").x, 50);
  assert.equal(byId(out.elements, "a").version, 3);
  assert.equal(byId(out.elements, "a").updated, 9000);
  assert.equal(byId(out.elements, "b").x, 80);
  assert.equal(byId(out.elements, "b"), theirs[1]);
  assert.equal(byId(out.elements, "c"), theirs[2]);
});

test("mergeScenes: changed by both picks higher version, tie goes to mine, counts conflicts", () => {
  const base = [el("a", 1, { x: 0 }), el("b", 1, { x: 0 }), el("c", 1, { x: 0 })];
  const mine = [
    el("a", 3, { x: 10, versionNonce: 101 }),
    el("b", 6, { x: 20, versionNonce: 102 }),
    el("c", 4, { x: 30, versionNonce: 103 }),
  ];
  const theirs = [
    el("a", 5, { x: 99, versionNonce: 201 }),
    el("b", 4, { x: 88, versionNonce: 202 }),
    el("c", 4, { x: 77, versionNonce: 203 }),
  ];

  const out = mergeScenes({ base, mine, theirs, now: 5000 });
  assert.deepEqual(out.stats, { mine: 0, theirs: 0, both: 3, conflicts: 3 });
  assert.deepEqual(out.conflicts, ["a", "b", "c"]);
  assert.equal(byId(out.elements, "a").x, 99, "theirs higher version wins");
  assert.equal(byId(out.elements, "b").x, 20, "mine higher version wins");
  assert.equal(byId(out.elements, "b").version, 7, "mine winner bumped above both");
  assert.equal(byId(out.elements, "c").x, 30, "tie goes to mine");
  assert.equal(byId(out.elements, "c").version, 5, "tie winner bumped above theirs");
  assert.notEqual(byId(out.elements, "c").versionNonce, 103);
  assert.notEqual(byId(out.elements, "c").versionNonce, 203);
});

test("mergeScenes: added on either side are both kept", () => {
  const base = [el("a", 1)];
  const mine = [el("a", 1), el("m1", 1, { x: 10 })];
  const theirs = [el("a", 1), el("t1", 1, { x: 20 })];

  const out = mergeScenes({ base, mine, theirs, now: 7000 });
  assert.deepEqual(out.stats, { mine: 1, theirs: 1, both: 0, conflicts: 0 });
  assert.deepEqual(live(out.elements).map((e) => e.id).sort(), ["a", "m1", "t1"]);
  assert.equal(byId(out.elements, "m1").version, 2);
  assert.equal(byId(out.elements, "t1").x, 20);
});

test("mergeScenes: deleted on one side and untouched on the other is deleted", () => {
  const base = [el("a", 1), el("b", 1), el("c", 1)];
  const mine = [el("a", 2, { isDeleted: true }), el("b", 1), el("c", 1)];
  const theirs = [el("a", 1), el("b", 2, { isDeleted: true }), el("c", 1)];

  const out = mergeScenes({ base, mine, theirs, now: 8000 });
  assert.deepEqual(out.stats, { mine: 1, theirs: 1, both: 0, conflicts: 0 });
  assert.deepEqual(live(out.elements).map((e) => e.id), ["c"]);
  const aOut = byId(out.elements, "a");
  assert.equal(aOut.isDeleted, true, "mine delete over live theirs emits bumped tombstone");
  assert.equal(aOut.version, 3);
});

test("mergeScenes: deleted on one side and changed on the other keeps the changed one", () => {
  const base = [el("a", 1, { x: 0 }), el("b", 1, { x: 0 })];
  const mine = [el("a", 3, { x: 40 })]; // changed a, deleted b
  const theirs = [el("b", 2, { x: 70 })]; // deleted a, changed b

  const out = mergeScenes({ base, mine, theirs, now: 4000 });
  assert.deepEqual(out.stats, { mine: 1, theirs: 1, both: 0, conflicts: 0 });
  assert.equal(byId(out.elements, "a").x, 40);
  assert.equal(byId(out.elements, "a").isDeleted, false);
  assert.equal(byId(out.elements, "a").version, 4);
  assert.equal(byId(out.elements, "b").x, 70);
  assert.equal(byId(out.elements, "b").isDeleted, false);
});

test("mergeScenes: keeps bound text paired with its container's chosen side", () => {
  const box = (v, extra = {}) => el("box", v, { boundElements: [{ id: "lbl", type: "text" }], ...extra });
  const lbl = (v, text, extra = {}) => el("lbl", v, { type: "text", containerId: "box", text, originalText: text, ...extra });

  // Container from mine, even though theirs bumped bound text to a higher version
  const outMine = mergeScenes({
    base: [box(1, { x: 0 }), lbl(1, "old", { x: 10 })],
    mine: [box(3, { x: 200 }), lbl(2, "mine", { x: 210 })],
    theirs: [box(1, { x: 0 }), lbl(9, "theirs", { x: 10 })],
    now: 1234,
  });
  assert.equal(byId(outMine.elements, "box").x, 200);
  assert.equal(byId(outMine.elements, "lbl").text, "mine");
  assert.equal(byId(outMine.elements, "lbl").x, 210);
  assert.ok(byId(outMine.elements, "lbl").version > 9, "bound text from mine bumped above theirs");

  // Container from theirs, even though mine bumped bound text
  const outTheirs = mergeScenes({
    base: [box(1, { x: 0 }), lbl(1, "old")],
    mine: [box(1, { x: 0 }), lbl(8, "mine")],
    theirs: [box(4, { x: 300 }), lbl(2, "theirs")],
    now: 1234,
  });
  assert.equal(byId(outTheirs.elements, "box").x, 300);
  assert.equal(byId(outTheirs.elements, "lbl").text, "theirs");

  // Container deleted by mine -> bound text deleted too
  const outDeleted = mergeScenes({
    base: [box(1), lbl(1, "old")],
    mine: [],
    theirs: [box(1), lbl(1, "old")],
    now: 1234,
  });
  assert.deepEqual(live(outDeleted.elements), []);

  // Container untouched on both sides -> mine's bound text edit still survives
  const outLabelOnly = mergeScenes({
    base: [box(1), lbl(1, "old")],
    mine: [box(1), lbl(2, "edited")],
    theirs: [box(1), lbl(1, "old")],
    now: 1234,
  });
  assert.equal(byId(outLabelOnly.elements, "lbl").text, "edited");
  assert.equal(outLabelOnly.stats.mine, 1);
});

test("mergeScenes: drops arrow bindings to deleted targets and cleans container boundElements", () => {
  const rectA = (v, extra = {}) => el("rectA", v, { boundElements: [{ id: "arr", type: "arrow" }], ...extra });
  const rectB = (v) => el("rectB", v, { boundElements: [{ id: "arr", type: "arrow" }] });
  const arrow = (v, extra = {}) => el("arr", v, {
    type: "arrow",
    startBinding: { elementId: "rectA", focus: 0, gap: 4 },
    endBinding: { elementId: "rectB", focus: 0, gap: 4 },
    ...extra,
  });

  const out = mergeScenes({
    base: [rectA(1), rectB(1), arrow(1)],
    mine: [rectA(1), arrow(1)], // mine deleted rectB
    theirs: [rectA(1), rectB(1), arrow(2, { x: 15 })], // theirs moved arrow
    now: 3333,
  });

  const mergedArrow = byId(out.elements, "arr");
  assert.deepEqual(mergedArrow.startBinding, { elementId: "rectA", focus: 0, gap: 4 });
  assert.equal(mergedArrow.endBinding, null, "binding to deleted rectB dropped");
  assert.ok(mergedArrow.version > 2, "arrow bumped so Excalidraw accepts binding cleanup");

  // Also test container boundElements drops a deleted arrow
  const outBound = mergeScenes({
    base: [rectA(1), rectB(1), arrow(1)],
    mine: [rectA(1), rectB(1)], // mine deleted arrow
    theirs: [rectA(2, { x: 50 }), rectB(1), arrow(1)],
    now: 3333,
  });
  assert.equal(byId(outBound.elements, "rectA").boundElements, null);
  assert.ok(byId(outBound.elements, "rectA").version > 2);
});

test("mergeScenes: bumps mine version above theirs even when mine had a lower version", () => {
  const base = [el("a", 1, { x: 0 })];
  const mine = [el("a", 2, { x: 50, versionNonce: 11 })];
  const theirs = [el("a", 10, { isDeleted: true, versionNonce: 22 })];

  const out = mergeScenes({ base, mine, theirs, now: 7777 });
  const a = byId(out.elements, "a");
  assert.equal(a.x, 50);
  assert.equal(a.isDeleted, false);
  assert.equal(a.version, 11);
  assert.notEqual(a.versionNonce, 11);
  assert.notEqual(a.versionNonce, 22);
  assert.equal(a.updated, 7777);
});

test("mergeScenes: preserves theirs order and inserts mine added elements at their relative positions", () => {
  const base = [el("a", 1), el("b", 1)];
  const mine = [el("m0", 1), el("a", 1), el("m1", 1), el("m2", 1), el("b", 1), el("m3", 1)];
  const theirs = [el("a", 1), el("t1", 1), el("b", 1), el("t2", 1)];

  const out = mergeScenes({ base, mine, theirs });
  const ids = live(out.elements).map((e) => e.id);
  assert.deepEqual(ids, ["m0", "a", "m1", "m2", "t1", "b", "m3", "t2"]);
});

test("createConflictTracker: keeps base before unsaved edits, advances base on our own save, no false conflict", () => {
  const c = clock();
  const hits = [];
  const tr = createConflictTracker({ now: c.now, onConflict: (l) => hits.push(l) });

  // Initial load
  tr.observe([el("a", 1, { x: 0 }), el("b", 1, { x: 0 })]);
  // Local edit to a
  c.tick(1000);
  tr.observe([el("a", 2, { x: 50 }), el("b", 1, { x: 0 })]);
  // Our own save (propsChanged with no rollback)
  c.tick(7000);
  tr.propsChanged();
  assert.equal(hits.length, 0, "no false conflict on our own save");

  // Later (> windowMs), edit b locally
  c.tick(4000);
  tr.observe([el("a", 2, { x: 50 }), el("b", 2, { x: 90 })]);
  assert.equal(byId(tr.base(), "a").version, 2, "base advanced to last saved scene");
  assert.equal(byId(tr.base(), "b").version, 1, "base stays before new unsaved edit to b");

  // Another window saves over b with its own edit to a
  c.tick(500);
  tr.propsChanged();
  tr.observe([el("a", 3, { x: 120 }), el("b", 1, { x: 0 })]);
  assert.equal(hits.length, 1);

  const merged = mergeScenes({
    base: tr.base(),
    mine: tr.mine(),
    theirs: [el("a", 3, { x: 120 }), el("b", 1, { x: 0 })],
  });
  assert.deepEqual(merged.stats, { mine: 1, theirs: 1, both: 0, conflicts: 0 });
  assert.equal(byId(merged.elements, "a").x, 120);
  assert.equal(byId(merged.elements, "b").x, 90);
});

test("openConflictBanner puts Merge both first when onMerge is passed", () => {
  const doc = fakeDoc();
  const calls = [];
  openConflictBanner({
    doc,
    count: 2,
    onMerge: () => calls.push("merge"),
    onBringBack: () => calls.push("back"),
    onKeep: () => calls.push("keep"),
    onCompare: () => calls.push("compare"),
  });
  const root = doc.body.children[0];
  assert.deepEqual(buttons(root).map((b) => b.textContent), ["Merge both", "Bring mine back", "Keep theirs", "Compare"]);
  buttons(root)[0].click();
  assert.deepEqual(calls, ["merge"]);
  assert.equal(doc.body.children.length, 0);
});

test("installConflictGuard: Merge both applies three-way merge through guard and shows merge toast", () => {
  const doc = fakeDoc();
  const app = fakeApp([el("a", 1, { x: 0 }), el("b", 1, { x: 0 }), el("c", 1, { x: 0 })]);
  const api = { data: { addPullWatch: (p, i, h) => { api.h = h; }, removePullWatch() {} } };
  const toasts = [];
  const writes = [];
  const guard = {
    guardedWrite: (a, o) => { writes.push(o); a.updateScene({ elements: o.next }); return true; },
    remember() { return true; },
  };
  let compareCalled = 0;

  installConflictGuard({
    app, api, doc, container: doc.body, drawingUid: "UID", guard,
    toaster: { show: (m, opts) => toasts.push([m, opts]) },
    compare: () => () => { compareCalled++; },
  });

  // My unsaved edits: edit a, edit c (v3)
  app.set([el("a", 2, { x: 40 }), el("b", 1, { x: 0 }), el("c", 3, { x: 10 })]);
  // Another window saves: edits b, edits c (v5), drops my edit to a
  api.h();
  app.set([el("a", 1, { x: 0 }), el("b", 2, { x: 80 }), el("c", 5, { x: 99 })]);

  const banner = doc.body.children[0];
  assert.deepEqual(buttons(banner).map((b) => b.textContent), ["Merge both", "Bring mine back", "Keep theirs", "Compare"]);
  // Compare still works before merging
  buttons(banner)[3].click();
  assert.equal(compareCalled, 1);
  assert.equal(doc.body.children.length, 1, "Compare leaves banner open");

  // Click Merge both
  buttons(banner)[0].click();
  assert.equal(doc.body.children.length, 0);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].force, true);
  assert.equal(writes[0].captureUpdate, "IMMEDIATELY");

  const final = app.getSceneElementsIncludingDeleted();
  assert.equal(byId(final, "a").x, 40, "kept my change to a");
  assert.equal(byId(final, "b").x, 80, "kept their change to b");
  assert.equal(byId(final, "c").x, 99, "picked newest version on conflict c");
  assert.equal(toasts[0][0], "Merged: 1 of yours, 1 of theirs, 1 picked by newest");
});

test("installConflictGuard: Merge both toast omits conflict suffix when conflicts === 0", () => {
  const doc = fakeDoc();
  const app = fakeApp([el("a", 1, { x: 0 }), el("b", 1, { x: 0 })]);
  const api = { data: { addPullWatch: (p, i, h) => { api.h = h; }, removePullWatch() {} } };
  const toasts = [];
  const guard = {
    guardedWrite: (a, o) => { a.updateScene({ elements: o.next }); return true; },
    remember() { return true; },
  };
  installConflictGuard({
    app, api, doc, container: doc.body, drawingUid: "UID", guard,
    toaster: { show: (m) => toasts.push(m) },
  });

  app.set([el("a", 2, { x: 40 }), el("b", 1, { x: 0 })]);
  api.h();
  app.set([el("a", 1, { x: 0 }), el("b", 2, { x: 80 })]);

  buttons(doc.body.children[0])[0].click();
  assert.equal(toasts[0], "Merged: 1 of yours, 1 of theirs");
});

test("conflict-auto-merge setting defaults off, has exact label, and appears in settings dialog", async () => {
  assert.equal(SETTING_IDS.conflictAutoMerge, "conflict-auto-merge");
  assert.equal(readSettings({ settings: { get: () => undefined, getAll: () => ({}) } }).conflictAutoMerge, false);
  assert.equal(readSettings({ settings: { get: (id) => (id === "conflict-auto-merge" ? true : undefined), getAll: () => ({}) } }).conflictAutoMerge, true);

  const panelRow = createSettingsPanel().settings.find((s) => s.id === "conflict-auto-merge");
  assert.ok(panelRow);
  assert.equal(panelRow.name, "Merge automatically when another window saves over my changes");
  assert.equal(panelRow.action.type, "switch");

  const doc = fakeDoc();
  const writes = [];
  openSettingsDialog({ doc, get: () => undefined, set: (id, v) => writes.push([id, v]) });
  const dlg = doc.body.children[0];
  const box = dlg.all().find((n) => n.attrs["data-setting"] === "conflict-auto-merge");
  assert.ok(box);
  assert.equal(box.type, "checkbox");
  assert.equal(box.checked, false);
  box.checked = true;
  box.fire("change");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(writes, [["conflict-auto-merge", true]]);
});

test("installConflictGuard with autoMerge merges at once without banner and offers Undo on toast", () => {
  const doc = fakeDoc();
  const app = fakeApp([el("a", 1, { x: 0 }), el("b", 1, { x: 0 })]);
  const api = { data: { addPullWatch: (p, i, h) => { api.h = h; }, removePullWatch() {} } };
  const toasts = [];
  const writes = [];
  const remembered = [];
  const guard = {
    guardedWrite: (a, o) => { writes.push(o); a.updateScene({ elements: o.next }); return true; },
    remember: (uid, entry) => { remembered.push([uid, entry]); return true; },
  };

  installConflictGuard({
    app, api, doc, container: doc.body, drawingUid: "UID", guard,
    toaster: { show: (m, opts) => toasts.push([m, opts]) },
    autoMerge: () => true,
  });

  // My edit: move a and add m1
  app.set([el("a", 2, { x: 40 }), el("b", 1, { x: 0 }), el("m1", 1, { x: 10 })]);
  // Their save: move b, revert a, omit m1
  api.h();
  app.set([el("a", 1, { x: 0 }), el("b", 2, { x: 80 })]);

  assert.equal(doc.body.children.length, 0, "no banner shown when autoMerge is on");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].force, true);
  assert.equal(writes[0].captureUpdate, "IMMEDIATELY");

  const merged = app.getSceneElementsIncludingDeleted();
  assert.equal(byId(merged, "a").x, 40);
  assert.equal(byId(merged, "b").x, 80);
  assert.equal(byId(merged, "m1").isDeleted, false);

  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][0], "Merged: 2 of yours, 1 of theirs");
  assert.equal(toasts[0][1]?.action?.label, "Undo");
  assert.equal(typeof toasts[0][1]?.action?.run, "function");

  // Running Undo reverts to theirs cleanly without re-triggering a conflict or banner
  toasts[0][1].action.run();
  assert.equal(doc.body.children.length, 0, "Undo does not trigger a false conflict");
  assert.equal(writes.length, 2);
  const undone = app.getSceneElementsIncludingDeleted();
  assert.equal(byId(undone, "a").x, 0);
  assert.equal(byId(undone, "b").x, 80);
  assert.equal(byId(undone, "m1").isDeleted, true);
  assert.equal(remembered.length, 1, "lost changes remembered for Restore an earlier version");
});
