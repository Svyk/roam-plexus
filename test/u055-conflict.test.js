import assert from "node:assert/strict";
import test from "node:test";

import { createConflictTracker, planBringBack } from "../src/model/conflict.js";
import { openConflictBanner } from "../src/view/conflict-banner.js";
import { createWriteGuard } from "../src/host/guard.js";
import { installConflictGuard } from "../src/host/conflict-guard.js";
import { SETTING_IDS, readSettings } from "../src/settings.js";

const el = (id, version, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, version, versionNonce: version * 7, isDeleted: false, ...extra });

function clock() {
  const c = { t: 1000, now: () => c.t, tick(ms) { c.t += ms; } };
  return c;
}

test("a lower-version replace within the window of a props change is one lost element, my object", () => {
  const c = clock();
  const lost = [];
  const tr = createConflictTracker({ now: c.now, onConflict: (l) => lost.push(l) });
  const mine = el("a", 5, { x: 90 });
  tr.observe([mine, el("b", 1)]);
  c.tick(300);
  tr.propsChanged();
  tr.observe([el("a", 3, { x: 60 }), el("b", 2)]);
  assert.equal(lost.length, 1);
  assert.equal(lost[0].length, 1);
  assert.equal(lost[0][0], mine);
  assert.equal(tr.pending()[0], mine);
});

test("a rollback seen before the props change still counts when the change follows inside the window", () => {
  const c = clock();
  const lost = [];
  const tr = createConflictTracker({ now: c.now, onConflict: (l) => lost.push(l) });
  const mine = el("a", 5);
  tr.observe([mine]);
  tr.observe([el("a", 3)]);
  assert.equal(lost.length, 0);
  c.tick(1200);
  tr.propsChanged();
  assert.equal(lost.length, 1);
  assert.equal(lost[0][0], mine);
});

test("an element that vanished is lost", () => {
  const c = clock();
  const tr = createConflictTracker({ now: c.now });
  const added = el("n", 1);
  tr.observe([el("a", 1)]);
  tr.observe([el("a", 1), added]);
  tr.propsChanged();
  tr.observe([el("a", 1)]);
  assert.deepEqual(tr.pending(), [added]);
});

test("equal version with a different nonce on a different object is a rollback", () => {
  const c = clock();
  const tr = createConflictTracker({ now: c.now });
  const mine = el("a", 4);
  tr.observe([mine]);
  tr.propsChanged();
  tr.observe([{ ...mine, versionNonce: 999, x: 5 }]);
  assert.deepEqual(tr.pending(), [mine]);
});

test("the same object edited in place is not a rollback", () => {
  const c = clock();
  const tr = createConflictTracker({ now: c.now });
  const a = el("a", 1);
  tr.observe([a]);
  tr.propsChanged();
  a.version = 2;
  a.versionNonce = 11;
  tr.observe([a]);
  assert.deepEqual(tr.pending(), []);
});

test("a rollback with no props change nearby is not a conflict", () => {
  const c = clock();
  const lost = [];
  const tr = createConflictTracker({ now: c.now, onConflict: (l) => lost.push(l) });
  tr.observe([el("a", 5)]);
  tr.observe([el("a", 2)]);
  c.tick(10000);
  tr.propsChanged();
  assert.equal(lost.length, 0);
  assert.deepEqual(tr.pending(), []);
  tr.observe([el("a", 3)]);
  tr.observe([el("a", 4)]);
  assert.deepEqual(tr.pending(), []);
});

test("props change first, then the rollback, is a conflict", () => {
  const c = clock();
  const tr = createConflictTracker({ now: c.now });
  const mine = el("a", 5);
  tr.observe([mine]);
  tr.propsChanged();
  c.tick(500);
  tr.observe([el("a", 1)]);
  assert.deepEqual(tr.pending(), [mine]);
});

test("a rollback far outside the window is not a conflict", () => {
  const c = clock();
  const tr = createConflictTracker({ now: c.now, windowMs: 3000 });
  tr.observe([el("a", 5)]);
  tr.propsChanged();
  c.tick(5000);
  tr.observe([el("a", 1)]);
  assert.deepEqual(tr.pending(), []);
});

test("two conflicts before an answer merge, newest copy per id", () => {
  const c = clock();
  const calls = [];
  const tr = createConflictTracker({ now: c.now, onConflict: (l) => calls.push(l.length) });
  const a5 = el("a", 5);
  tr.observe([a5, el("b", 2)]);
  tr.propsChanged();
  tr.observe([el("a", 1), el("b", 2)]);
  const a7 = el("a", 7);
  tr.observe([a7, el("b", 2)]);
  tr.propsChanged();
  tr.observe([el("a", 2), el("b", 1)]);
  const out = tr.pending();
  assert.equal(out.length, 2);
  assert.ok(out.includes(a7));
  assert.ok(!out.includes(a5));
  assert.deepEqual(calls, [1, 2]);
  tr.resolve();
  assert.deepEqual(tr.pending(), []);
});

test("planBringBack replaces, appends and leaves others alone", () => {
  const a = el("a", 5, { x: 90 });
  const n = el("n", 1);
  const current = [el("a", 3, { x: 60 }), el("b", 9)];
  const out = planBringBack({ current, lost: [a, n], now: 4242 });
  assert.equal(out.count, 2);
  assert.equal(out.next.length, 3);
  assert.equal(out.next[0].x, 90);
  assert.equal(out.next[0].version, 6);
  assert.notEqual(out.next[0].versionNonce, a.versionNonce);
  assert.equal(out.next[0].updated, 4242);
  assert.equal(out.next[1], current[1]);
  assert.equal(out.next[2].id, "n");
  assert.equal(out.next[2].version, 2);
  const high = planBringBack({ current: [el("a", 20)], lost: [a], now: 1 });
  assert.equal(high.next[0].version, 21);
});

class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.className = ""; this.textContent = ""; this.style = {}; this.listeners = {}; this.parent = null; }
  append(...n) { for (const x of n) { x.parent = this; this.children.push(x); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  setAttribute() {}
  addEventListener(t, f) { (this.listeners[t] ??= []).push(f); }
  click() { for (const f of this.listeners.click ?? []) f({}); }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
}
const fakeDoc = () => ({ createElement: (t) => new Node(t), body: new Node("body") });
const buttons = (root) => root.all().filter((n) => n.tagName === "button");

test("banner texts, singular and plural, update and close", () => {
  const doc = fakeDoc();
  const calls = [];
  const b = openConflictBanner({ doc, count: 1, onBringBack: () => calls.push("back"), onKeep: () => calls.push("keep") });
  const root = doc.body.children[0];
  assert.equal(root.children[0].textContent, "Another window saved over 1 of your changes");
  b.update(3);
  assert.equal(root.children[0].textContent, "Another window saved over 3 of your changes");
  assert.deepEqual(buttons(root).map((x) => x.textContent), ["Bring mine back", "Keep theirs"]);
  buttons(root)[1].click();
  assert.deepEqual(calls, ["keep"]);
  assert.equal(doc.body.children.length, 0);
});

test("banner shows Compare only with onCompare and stays open after it", () => {
  const doc = fakeDoc();
  let n = 0;
  openConflictBanner({ doc, count: 2, onCompare: () => n++ });
  const root = doc.body.children[0];
  assert.deepEqual(buttons(root).map((x) => x.textContent), ["Bring mine back", "Keep theirs", "Compare"]);
  buttons(root)[2].click();
  assert.equal(n, 1);
  assert.equal(doc.body.children.length, 1);
  const bare = openConflictBanner({ doc: fakeDoc(), count: 2 });
  assert.equal(buttons(bare.el).length, 2);
});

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

test("guard.remember puts my copies in the ring and restoreTo brings them back", () => {
  const shown = [];
  const guard = createWriteGuard({ toaster: { show: (m) => shown.push(m) } });
  const mine = el("a", 5, { x: 90 });
  assert.equal(guard.remember("UID", { label: "My changes before another window saved", before: [mine], added: [] }), true);
  assert.equal(guard.list("UID")[0].count, 1);
  const app = fakeApp([el("a", 3, { x: 60 })]);
  assert.equal(guard.restoreTo(app, "UID", 0), 1);
  assert.equal(app.getSceneElementsIncludingDeleted()[0].x, 90);
  assert.equal(app.getSceneElementsIncludingDeleted()[0].version, 4);
});

test("installConflictGuard: conflict opens the banner and Bring mine back writes through the guard", () => {
  const doc = fakeDoc();
  const mine = el("a", 5, { x: 90 });
  const app = fakeApp([mine]);
  const watches = [];
  const api = { data: { addPullWatch: (p, i, h) => watches.push({ p, i, h }), removePullWatch: (p, i, h) => { watches.splice(watches.findIndex((w) => w.h === h), 1); } } };
  const toasts = [];
  const writes = [];
  const guard = { guardedWrite: (a, o) => { writes.push(o); a.updateScene({ elements: o.next }); return true; }, remember() { return true; } };
  const off = installConflictGuard({ app, api, doc, container: doc.body, zIndex: 10, drawingUid: "UID", guard, toaster: { show: (m) => toasts.push(m) }, mac: true });
  assert.equal(watches.length, 1);
  assert.equal(watches[0].p, "[:block/props]");
  assert.equal(watches[0].i, '[:block/uid "UID"]');
  watches[0].h();
  app.set([el("a", 2, { x: 60 })]);
  assert.equal(doc.body.children.length, 1);
  buttons(doc.body.children[0])[0].click();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Bring back my changes");
  assert.equal(writes[0].force, true);
  assert.equal(app.getSceneElementsIncludingDeleted()[0].x, 90);
  assert.equal(toasts[0], "Brought back 1 change · Cmd+Z undoes");
  off();
  assert.equal(watches.length, 0);
  assert.equal(app.subs.length, 0);
});

test("installConflictGuard: Keep theirs remembers my copies and Compare is wired only when set", () => {
  const doc = fakeDoc();
  const mine = el("a", 5, { x: 90 });
  const app = fakeApp([mine]);
  const api = { data: { addPullWatch: (p, i, h) => { api.h = h; }, removePullWatch() {} } };
  const toasts = [];
  const kept = [];
  const guard = { guardedWrite: () => true, remember: (uid, e) => kept.push([uid, e]) };
  let compare = null;
  installConflictGuard({ app, api, doc, container: doc.body, drawingUid: "UID", guard, toaster: { show: (m) => toasts.push(m) }, compare: () => compare });
  api.h();
  app.set([el("a", 2)]);
  assert.equal(buttons(doc.body.children[0]).length, 2);
  buttons(doc.body.children[0])[1].click();
  assert.equal(kept[0][0], "UID");
  assert.deepEqual(kept[0][1].before, [mine]);
  assert.equal(toasts[0], "Kept theirs · Restore an earlier version brings yours back");
  const seen = [];
  compare = (x) => seen.push(x);
  app.set([mine]);
  api.h();
  app.set([el("a", 1)]);
  const banner = doc.body.children[0];
  assert.equal(buttons(banner).length, 3);
  buttons(banner)[2].click();
  assert.equal(seen[0].drawingUid, "UID");
  assert.equal(seen[0].mine[0].x, 90);
  assert.equal(seen[0].theirs[0].version, 1);
});

test("the setting is on by default and reads off", () => {
  assert.equal(SETTING_IDS.conflictGuard, "conflict-guard");
  assert.equal(readSettings({ settings: { get: () => undefined, getAll: () => ({}) } }).conflictGuard, true);
  assert.equal(readSettings({ settings: { get: (id) => (id === "conflict-guard" ? false : undefined), getAll: () => ({}) } }).conflictGuard, false);
});

test("observing 5,000 elements 200 times stays cheap", () => {
  const els = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, 1));
  const tr = createConflictTracker();
  tr.observe(els);
  const start = performance.now();
  for (let i = 0; i < 200; i++) {
    els[i].version += 1;
    tr.observe(els);
  }
  const ms = performance.now() - start;
  console.log(`# conflict observe 5000x200: ${ms.toFixed(1)} ms`);
  assert.ok(ms < 150, `took ${ms}ms`);
});

test("the banner keeps its buttons on one line below the drawing tabs", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const rule = css.slice(css.indexOf(".plexus-portal.plexus-conflict {"), css.indexOf("}", css.indexOf(".plexus-portal.plexus-conflict {")));
  assert.match(rule, /width:\s*max-content/);
  assert.match(rule, /white-space:\s*nowrap/);
  assert.match(rule, /top:\s*96px/);
});
