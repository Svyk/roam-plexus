import assert from "node:assert/strict";
import test from "node:test";

import { createConflictTracker } from "../src/model/conflict.js";
import { installConflictGuard } from "../src/host/conflict-guard.js";

const el = (id, version, extra = {}) => ({
  id, type: "rectangle", x: 0, y: 0, width: 100, height: 60,
  version, versionNonce: version * 13 + 3, isDeleted: false, ...extra,
});
const byId = (list, id) => list.find((e) => e && e.id === id);

class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.style = {}; this.attrs = {}; this.listeners = {}; this.parent = null; this.textContent = ""; this.className = ""; }
  append(...n) { for (const x of n) { if (typeof x === "object") x.parent = this; this.children.push(x); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, f) { (this.listeners[t] ??= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] ?? []).filter((x) => x !== f); }
  click() { for (const f of [...(this.listeners.click ?? [])]) f({}); }
  focus() {}
  all() { return [this, ...this.children.flatMap((c) => (typeof c === "object" ? c.all() : []))]; }
}
const fakeDoc = () => ({
  createElement: (t) => { const n = new Node(t); if (t === "dialog") { n.showModal = () => {}; n.close = () => {}; } return n; },
  body: new Node("body"),
});
const buttons = (root) => root.all().filter((n) => n.tagName === "button");

function fakeApp(initial) {
  let list = initial;
  const subs = [];
  return {
    onChangeEmitter: { on: (f) => { subs.push(f); return () => subs.splice(subs.indexOf(f), 1); } },
    getSceneElementsIncludingDeleted: () => list,
    updateScene({ elements }) { list = elements; for (const f of [...subs]) f(); },
    set(next) { list = next; for (const f of [...subs]) f(); },
  };
}

function setup(savedList) {
  const doc = fakeDoc();
  const app = fakeApp([]);
  let props = { ":excalidraw/elements-json": JSON.stringify(savedList) };
  const api = {
    data: {
      pull: () => ({ ":block/props": props }),
      addPullWatch: (p, i, h) => { api.h = h; },
      removePullWatch() {},
    },
  };
  const toasts = [];
  const guard = {
    guardedWrite: (a, o) => { a.updateScene({ elements: o.next }); return true; },
    remember() { return true; },
  };
  installConflictGuard({ app, api, doc, container: doc.body, drawingUid: "UID", guard, toaster: { show: (m) => toasts.push(m) } });
  return {
    doc, app, api, toasts,
    saveProps: (list) => { props = { ":excalidraw/elements-json": JSON.stringify(list) }; },
  };
}

test("tracker: an empty first observation does not fix the base", () => {
  const tr = createConflictTracker();
  tr.observe([]);
  const loaded = [el("a", 1), el("b", 1)];
  tr.observe(loaded);
  assert.deepEqual(tr.base().map((e) => e.id), ["a", "b"]);
  assert.equal(byId(tr.base(), "a").version, 1);
});

test("guard installed on an empty scene: Merge both counts one of mine and one of theirs", () => {
  const baseList = [el("a", 1, { x: 0 }), el("b", 1, { x: 0 })];
  const t = setup(baseList);
  t.app.set(baseList);
  t.app.set([el("a", 2, { x: 40 }), el("b", 1, { x: 0 })]);
  const theirs = [el("a", 1, { x: 0 }), el("b", 2, { x: 80 })];
  t.saveProps(theirs);
  t.api.h();
  t.app.set(theirs);

  buttons(t.doc.body.children[0])[0].click();
  const final = t.app.getSceneElementsIncludingDeleted();
  assert.equal(byId(final, "a").x, 40, "mine kept");
  assert.equal(byId(final, "b").x, 80, "theirs kept");
  assert.equal(t.toasts[0], "Merged: 1 of yours, 1 of theirs");
});

test("guard: the saved scene is the base, so my change survives a higher-version unchanged copy", () => {
  const saved = [el("a", 5, { x: 0 }), el("b", 1, { x: 0 }), el("c", 1, { x: 0 })];
  const t = setup(saved);
  t.app.set([el("a", 2, { x: 0 }), el("b", 1, { x: 0 }), el("c", 1, { x: 0 })]);
  t.app.set([el("a", 3, { x: 40 }), el("b", 2, { x: 80 }), el("c", 1, { x: 0 })]);
  const theirs = [el("a", 5, { x: 0 }), el("b", 1, { x: 0 }), el("c", 2, { x: 9 })];
  t.saveProps(theirs);
  t.api.h();
  t.app.set(theirs);

  buttons(t.doc.body.children[0])[0].click();
  const final = t.app.getSceneElementsIncludingDeleted();
  assert.equal(byId(final, "a").x, 40, "my edit to a kept although theirs has the higher version");
  assert.equal(byId(final, "b").x, 80);
  assert.equal(byId(final, "c").x, 9);
  assert.equal(t.toasts[0], "Merged: 2 of yours, 1 of theirs");
});
