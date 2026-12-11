import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { createLayersTab } from "../src/view/layers-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });

function rig(initial, { selected = [] } = {}) {
  const doc = new FakeDoc();
  doc.defaultView = { innerWidth: 1200 };
  const s = { elements: initial, selected: new Set(selected), subs: new Set(), writes: [], selects: [], toasts: [], frames: [] };
  const ed = { app: { state: { width: 1000, height: 600 } } };
  let gid = 0;
  const deps = {
    doc,
    editor: () => ed,
    elements: () => s.elements,
    selected: () => s.selected,
    onScene: (e, cb) => { s.subs.add(cb); return () => s.subs.delete(cb); },
    write: (label, next, opts) => {
      s.writes.push({ label, opts });
      s.elements = next(s.elements);
      if (opts?.select) s.selected = new Set(opts.select);
      for (const cb of [...s.subs]) cb();
      return true;
    },
    select: (ids) => { s.selects.push(ids); s.selected = new Set(ids); },
    setView: () => {},
    state: () => ed.app.state,
    focusCanvas: () => true,
    newId: () => `grp${(gid += 1)}`,
    toast: (m) => s.toasts.push(m),
    schedule: (cb) => { s.frames.push(cb); return () => { s.frames = s.frames.filter((f) => f !== cb); }; },
  };
  const tab = createLayersTab(deps);
  const pane = doc.createElement("div");
  pane.className = "plexus-sp-pane";
  doc.body.append(pane);
  const before = doc.listeners.length;
  tab.render(pane, { isActive: () => true });
  const flush = () => { const f = s.frames.splice(0); for (const cb of f) cb(); };
  const q = (cls) => pane.findAll(cls);
  const rowOf = (key) => q("plexus-lp-row").find((r) => r.getAttribute("data-key") === key);
  const btn = (id) => q(`plexus-lp-action--${id}`)[0];
  return { s, doc, tab, pane, q, rowOf, btn, flush, before, list: q("plexus-lp-list")[0] };
}

const four = () => [el("a", "rectangle"), el("b", "ellipse"), el("c", "diamond"), el("d", "rectangle")];
const order = (r) => r.s.elements.map((e) => e.id);

test("the action bar enables only what the selection allows", () => {
  const r = rig(four());
  for (const id of ["group", "ungroup", "forward", "delete", "lock"]) assert.equal(r.btn(id).disabled, true, id);
  r.s.selected = new Set(["a"]);
  r.s.subs.forEach((cb) => cb());
  r.flush();
  assert.equal(r.btn("delete").disabled, false);
  assert.equal(r.btn("group").disabled, true);
  assert.equal(r.btn("ungroup").disabled, true);
  r.s.selected = new Set(["a", "b"]);
  r.s.subs.forEach((cb) => cb());
  r.flush();
  assert.equal(r.btn("group").disabled, false);
  r.tab.dispose();
});

test("Group then Ungroup: one write each, the group row appears and goes away", () => {
  const r = rig(four(), { selected: ["a", "b"] });
  fire(r.btn("group"), "click");
  assert.equal(r.s.writes.length, 1);
  assert.equal(r.s.writes[0].label, "Group layers");
  const made = r.s.elements[0].groupIds[0];
  assert.ok(made);
  assert.deepEqual(r.s.elements.slice(0, 2).map((e) => e.groupIds), [[made], [made]]);
  r.flush();
  assert.ok(r.rowOf(`g:${made}`));
  r.s.selected = new Set(["a", "b"]);
  r.s.subs.forEach((cb) => cb());
  r.flush();
  fire(r.btn("ungroup"), "click");
  assert.equal(r.s.writes.length, 2);
  assert.equal(r.s.writes[1].label, "Ungroup layers");
  assert.deepEqual(r.s.elements.map((e) => e.groupIds), [[], [], [], []]);
  r.tab.dispose();
});

test("Delete removes the selection and clears it; Lock toggles and says Unlock after", () => {
  const r = rig(four(), { selected: ["b"] });
  fire(r.btn("lock"), "click");
  assert.equal(r.s.elements[1].locked, true);
  r.flush();
  assert.equal(r.btn("lock").textContent, "Unlock");
  fire(r.btn("delete"), "click");
  assert.equal(r.s.elements[1].isDeleted, true);
  assert.deepEqual(r.s.writes.at(-1).opts, { select: [] });
  r.tab.dispose();
});

test("order buttons move the selection and keep it selected", () => {
  const r = rig(four(), { selected: ["b"] });
  fire(r.btn("front"), "click");
  assert.deepEqual(order(r), ["a", "c", "d", "b"]);
  assert.equal(r.s.writes[0].label, "Bring layers to front");
  assert.deepEqual(r.s.writes[0].opts, { select: ["b"] });
  fire(r.btn("backward"), "click");
  assert.deepEqual(order(r), ["a", "c", "b", "d"]);
  fire(r.btn("back"), "click");
  assert.deepEqual(order(r), ["b", "a", "c", "d"]);
  fire(r.btn("forward"), "click");
  assert.deepEqual(order(r), ["a", "b", "c", "d"]);
  r.tab.dispose();
});

test("keys on the list: G, U, F, B, Shift+F, L and Delete", () => {
  const r = rig(four(), { selected: ["b"] });
  fire(r.list, "keydown", { key: "F" });
  assert.deepEqual(order(r), ["a", "c", "d", "b"]);
  fire(r.list, "keydown", { key: "l" });
  assert.equal(r.s.elements.find((e) => e.id === "b").locked, true);
  fire(r.list, "keydown", { key: "Delete" });
  assert.equal(r.s.elements.find((e) => e.id === "b").isDeleted, true);
  const n = r.s.writes.length;
  fire(r.list, "keydown", { key: "g", ctrlKey: true });
  assert.equal(r.s.writes.length, n);
  r.tab.dispose();
});

test("Move to: the drop-down lists frames and named groups and sends the selection there", () => {
  const els = [el("f", "frame", { name: "Plan" }), el("x", "rectangle"), el("y", "rectangle")];
  const r = rig(els, { selected: ["x"] });
  const select = r.q("plexus-lp-move")[0];
  const values = select.children.map((o) => o.value);
  assert.deepEqual(values, ["", "root", "e:f"]);
  select.value = "e:f";
  fire(select, "change");
  assert.equal(r.s.elements.find((e) => e.id === "x").frameId, "f");
  assert.equal(r.s.writes[0].label, "Move layers");
  assert.equal(select.value, "");
  r.tab.dispose();
});

test("an action that cannot run toasts the reason and writes nothing", () => {
  const r = rig(four(), { selected: ["a"] });
  r.btn("group").disabled = false;
  fire(r.btn("group"), "click");
  assert.equal(r.s.writes.length, 0);
  assert.equal(r.s.toasts.length, 1);
  r.tab.dispose();
});

test("the row menu opens from the dots, runs an action on that row, and closes", () => {
  const r = rig(four(), { selected: [] });
  const dots = r.rowOf("e:c").findAll("plexus-lp-more")[0];
  fire(dots, "click");
  const menu = r.q("plexus-lp-menu")[0];
  assert.equal(menu.hidden, false);
  const labels = menu.children.filter((c) => c.className.includes("plexus-lp-menu-item")).map((c) => c.textContent);
  assert.deepEqual(labels, ["Group", "Ungroup", "Forward", "Back", "To front", "To back", "Lock", "Delete"]);
  const front = menu.children.find((c) => c.textContent === "To front");
  fire(front, "click");
  assert.deepEqual(order(r), ["a", "b", "d", "c"]);
  assert.equal(menu.hidden, true);
  assert.equal(menu.children.length, 0);
  r.tab.dispose();
});

test("Escape closes the row menu; a click on a row closes it too", () => {
  const r = rig(four());
  fire(r.rowOf("e:a").findAll("plexus-lp-more")[0], "click");
  const menu = r.q("plexus-lp-menu")[0];
  fire(menu, "keydown", { key: "Escape" });
  assert.equal(menu.hidden, true);
  fire(r.rowOf("e:a").findAll("plexus-lp-more")[0], "click");
  fire(r.rowOf("e:b").findAll("plexus-lp-name")[0], "click");
  assert.equal(menu.hidden, true);
  r.tab.dispose();
});

test("dispose removes every listener the actions added", () => {
  const r = rig(four(), { selected: ["a"] });
  fire(r.rowOf("e:a").findAll("plexus-lp-more")[0], "click");
  r.tab.dispose();
  assert.equal(r.doc.listeners.length, r.before);
  assert.equal(countListeners(r.pane), 0);
});
