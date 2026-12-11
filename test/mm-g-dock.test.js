import test from "node:test";
import assert from "node:assert/strict";
import { openMmDock } from "../src/view/mm-dock.js";

class El extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.style = {}; this.className = ""; this.textContent = ""; this.value = ""; this.attrs = {}; }
  append(...n) { this.children.push(...n); }
  remove() { this.removed = true; }
  focus() { this.focused = true; }
  setAttribute(k, v) { this.attrs[k] = v; }
}
const mkDoc = () => ({ body: new El("body"), createElement: (t) => new El(t) });
const keydown = (target, init) => {
  const e = Object.assign(new Event("keydown", { cancelable: true, bubbles: false }), { key: "", shiftKey: false, isComposing: false, keyCode: 0, ...init });
  let stopped = false;
  e.stopPropagation = () => { stopped = true; };
  target.dispatchEvent(e);
  return { e, stopped: () => stopped };
};

test("the input box mounts, focuses its field and keeps the plexus- class names", () => {
  const doc = mkDoc();
  const d = openMmDock({ doc, zIndex: 77 });
  assert.equal(doc.body.children.length, 1);
  assert.match(d.el.className, /plexus-mm-dock/);
  assert.equal(d.el.style.zIndex, "77");
  assert.equal(d.input.focused, true);
  d.place({ left: 5, top: 6, width: 300 });
  assert.deepEqual([d.el.style.left, d.el.style.top, d.el.style.width], ["5px", "6px", "300px"]);
  d.close();
});

test("Enter adds a child, Tab adds a child and stays, Shift+Enter adds a sibling, and the field clears", () => {
  const doc = mkDoc();
  const got = [];
  const d = openMmDock({ doc, onSubmit: (t, m) => got.push([t, m]) });
  const type = (value, init) => { d.input.value = value; return keydown(d.input, init); };
  type("one", { key: "Enter" });
  assert.equal(d.input.value, "");
  type("two", { key: "Tab" });
  type("three", { key: "Enter", shiftKey: true });
  type("   ", { key: "Enter" });
  type("four", { key: "Enter", isComposing: true });
  assert.deepEqual(got, [["one", "child"], ["two", "child-stay"], ["three", "sibling"]]);
  d.close();
});

test("keys never leave the box, and Escape closes it and removes the listeners", () => {
  const doc = mkDoc();
  let closed = 0;
  const d = openMmDock({ doc, onClose: () => { closed += 1; } });
  const a = keydown(d.input, { key: "a" });
  assert.equal(a.stopped(), true);
  assert.equal(d.isOpen(), true);
  const esc = keydown(d.input, { key: "Escape" });
  assert.equal(esc.e.defaultPrevented, true);
  assert.equal(d.isOpen(), false);
  assert.equal(d.el.removed, true);
  assert.equal(closed, 1);
  d.close();
  assert.equal(closed, 1);
});

test("the toggle button flips docked and floating, and a missing document gives null", () => {
  const doc = mkDoc();
  let toggled = 0;
  const d = openMmDock({ doc, onToggle: () => { toggled += 1; } });
  const toggle = d.el.children.find((c) => c.className === "plexus-mm-dock-toggle");
  toggle.dispatchEvent(new Event("click"));
  assert.equal(toggled, 1);
  d.setFloating(true);
  assert.match(d.el.className, /plexus-mm-dock--floating/);
  assert.equal(toggle.textContent, "Dock");
  d.close();
  assert.equal(openMmDock({}), null);
});
