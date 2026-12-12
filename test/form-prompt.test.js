import assert from "node:assert/strict";
import test from "node:test";

import { openFormPrompt } from "../src/view/form-prompt.js";

class El extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.style = {};
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.attrs = {};
  }
  append(...nodes) { this.children.push(...nodes); }
  remove() { this.removed = true; }
  focus() { this.focused = true; }
  select() { this.selected = true; }
  setAttribute(k, v) { this.attrs[k] = v; }
}
const findAll = (root, cls, out = []) => {
  if (root.className.split(" ").includes(cls)) out.push(root);
  for (const c of root.children) findAll(c, cls, out);
  return out;
};
const find = (root, cls) => findAll(root, cls)[0] ?? null;
const buttons = (root) => { const out = []; const walk = (n) => { if (n.tag === "button") out.push(n); n.children.forEach(walk); }; walk(root); return out; };
const key = (k, target, extra = {}) => {
  const e = Object.assign(new Event("keydown", { cancelable: true, bubbles: true }), { key: k, ...extra });
  Object.defineProperty(e, "target", { value: target });
  return e;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

const FIELDS = [
  { key: "count", label: "Count", type: "number", value: 3, min: 1, max: 10, step: 1, hint: "How many" },
  { key: "name", label: "Name", type: "text", value: "abc", placeholder: "name" },
  { key: "note", label: "Note", type: "textarea", value: "n" },
  { key: "mode", label: "Mode", type: "select", value: "b", options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
  { key: "on", label: "On", type: "checkbox", value: true },
  { key: "color", label: "Colour", type: "color", value: "#ff0000" },
];

function setup(opts = {}) {
  const doc = { body: new El("body"), createElement: (t) => new El(t) };
  const submitted = [];
  const closed = [];
  const handle = openFormPrompt({
    doc, zIndex: 555, title: "Options", fields: opts.fields ?? FIELDS, buttons: opts.buttons,
    onSubmit: (v) => { submitted.push(v); return opts.onSubmit?.(v); }, onClose: () => closed.push(1),
  });
  const root = doc.body.children[0];
  const inputs = findAll(root, "plexus-form-input");
  return { doc, handle, root, inputs, byKey: (i) => inputs[i], error: find(root, "plexus-form-error"), submitted, closed };
}

test("opens with the form classes, the title, rows, hint and the first field focused and selected", () => {
  const s = setup();
  assert.match(s.root.className, /plexus-portal plexus-form-prompt/);
  assert.equal(s.root.style.zIndex, "100003");
  assert.equal(findAll(s.root, "plexus-form-row").length, 6);
  assert.equal(findAll(s.root, "plexus-form-label").length, 6);
  assert.equal(find(s.root, "plexus-form-hint").textContent, "How many");
  assert.equal(s.inputs[0].focused, true);
  assert.equal(s.inputs[0].selected, true);
  assert.equal(s.inputs[0].min, "1");
  assert.equal(s.inputs[0].max, "10");
  assert.equal(s.inputs[3].children.length, 2);
  assert.equal(s.inputs[3].value, "b");
  assert.equal(s.inputs[4].checked, true);
  assert.ok(find(s.root, "plexus-form-actions"));
  assert.ok(s.handle.isOpen());
});

test("Apply submits typed values: numbers parsed, checkbox boolean, then closes", async () => {
  const s = setup();
  s.inputs[0].value = "7";
  s.inputs[1].value = "xyz";
  s.inputs[4].checked = false;
  buttons(s.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.deepEqual(s.submitted[0], { count: 7, name: "xyz", note: "n", mode: "b", on: false, color: "#ff0000" });
  assert.equal(s.closed.length, 1);
  assert.equal(s.handle.isOpen(), false);
});

test("numbers are clamped to min and max", async () => {
  const s = setup();
  s.inputs[0].value = "99";
  buttons(s.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.equal(s.submitted[0].count, 10);
  const t = setup();
  t.inputs[0].value = "-4";
  buttons(t.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.equal(t.submitted[0].count, 1);
});

test("an empty or non-finite number shows an error and does not submit", async () => {
  const s = setup();
  s.inputs[0].value = "";
  buttons(s.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.equal(s.submitted.length, 0);
  assert.match(s.error.textContent, /Count needs a number/);
  s.inputs[0].value = "abc";
  buttons(s.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.equal(s.submitted.length, 0);
  assert.equal(s.handle.isOpen(), true);
});

test("a throwing or rejecting onSubmit keeps the prompt open with the message", async () => {
  const s = setup({ onSubmit: () => { throw new Error("no good"); } });
  buttons(s.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.equal(s.error.textContent, "no good");
  assert.equal(s.handle.isOpen(), true);
  assert.equal(s.closed.length, 0);
  const r = setup({ onSubmit: () => Promise.reject(new Error("later")) });
  buttons(r.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.equal(r.error.textContent, "later");
});

test("Enter submits from a field but not from a button or a textarea; Escape and Cancel close", async () => {
  const s = setup();
  s.inputs[1].dispatchEvent(key("Enter", s.inputs[1]));
  await tick();
  assert.equal(s.submitted.length, 1);
  const t = setup();
  t.inputs[2].dispatchEvent(key("Enter", t.inputs[2]));
  const btn = buttons(t.root)[0];
  t.root.dispatchEvent(key("Enter", btn));
  await tick();
  assert.equal(t.submitted.length, 0);
  t.root.dispatchEvent(key("Escape", t.root));
  assert.equal(t.handle.isOpen(), false);
  const u = setup();
  buttons(u.root)[1].dispatchEvent(new Event("click"));
  assert.equal(u.handle.isOpen(), false);
  assert.equal(u.closed.length, 1);
});

test("keyboard and edit events never leave the prompt", () => {
  const s = setup();
  let leaked = 0;
  s.doc.body.addEventListener?.("keydown", () => { leaked++; });
  for (const type of ["keydown", "keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"]) {
    const e = new Event(type, { bubbles: true, cancelable: true });
    let stopped = false;
    e.stopPropagation = () => { stopped = true; };
    s.inputs[1].dispatchEvent(e);
    assert.equal(stopped, true, type);
  }
  assert.equal(leaked, 0);
});

test("only one prompt is open at a time", () => {
  const doc = { body: new El("body"), createElement: (t) => new El(t) };
  const a = openFormPrompt({ doc, fields: [{ key: "k", label: "K", type: "text" }] });
  const b = openFormPrompt({ doc, fields: [{ key: "k", label: "K", type: "text" }] });
  assert.equal(a.isOpen(), false);
  assert.equal(b.isOpen(), true);
  b.close();
});

test("extra buttons sit left of submit and Cancel, run onClick and leave the form open", async () => {
  const clicks = [];
  const s = setup({ buttons: [{ label: "Open block in sidebar", onClick: () => clicks.push(1) }, { label: "", onClick: () => {} }, { label: "No handler" }, null] });
  const all = buttons(s.root);
  assert.deepEqual(all.map((b) => b.textContent), ["Open block in sidebar", "Apply", "Cancel"]);
  all[0].dispatchEvent(new Event("click"));
  await tick();
  assert.deepEqual(clicks, [1]);
  assert.equal(s.handle.isOpen(), true);
  assert.equal(s.submitted.length, 0);
  s.root.dispatchEvent(key("Enter", all[0]));
  await tick();
  assert.equal(s.submitted.length, 0);
  all[2].dispatchEvent(new Event("click"));
  assert.equal(s.handle.isOpen(), false);
});

test("an extra button that throws shows its message and does not close the form", async () => {
  const s = setup({ buttons: [{ label: "Go", onClick: () => { throw new Error("nope"); } }] });
  buttons(s.root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.equal(s.error.textContent, "nope");
  assert.equal(s.handle.isOpen(), true);
});

test("no buttons given keeps the two standard buttons", () => {
  assert.equal(buttons(setup().root).length, 2);
});

test("a form opens above the tools dock even when a lower layer asks for it, and keeps a higher layer", () => {
  const low = { body: new El("body"), createElement: (t) => new El(t) };
  openFormPrompt({ doc: low, zIndex: 1003, title: "T", fields: [{ key: "a", label: "A" }] });
  assert.equal(low.body.children[0].style.zIndex, "100003");
  const high = { body: new El("body"), createElement: (t) => new El(t) };
  openFormPrompt({ doc: high, zIndex: 100005, title: "T", fields: [{ key: "a", label: "A" }] });
  assert.equal(high.body.children[0].style.zIndex, "100005");
});
