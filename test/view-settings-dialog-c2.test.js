import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { SETTING_FIELDS, openSettingsDialog } from "../src/view/settings-dialog.js";

function node(tag) {
  const n = {
    tag, children: [], listeners: {}, attrs: {}, className: "", style: {}, value: "", checked: false, parent: null, hidden: false,
    append(...c) { for (const x of c) { if (typeof x === "object") x.parent = this; this.children.push(x); } },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    fire(t, e = {}) { const ev = { preventDefault() { ev.prevented = true; }, stopPropagation() {}, ...e }; for (const f of [...(this.listeners[t] || [])]) f(ev); return ev; },
    setAttribute(k, v) { this.attrs[k] = v; },
    remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
    focus() { this.focused = true; },
  };
  return n;
}
function fakeDoc() {
  const body = node("body");
  return {
    body,
    createElement: (tag) => {
      const n = node(tag);
      if (tag === "dialog") { n.showModal = () => {}; n.close = () => {}; }
      return n;
    },
  };
}
const flat = (n) => [n, ...(n.children || []).flatMap((c) => (typeof c === "object" ? flat(c) : []))];
const tick = () => new Promise((r) => setImmediate(r));
const ensureOpen = (s, name) => { if (s.head(name).attrs["aria-expanded"] !== "true") s.head(name).fire("click"); };

function setup(stored = {}) {
  const doc = fakeDoc();
  const writes = [];
  const handle = openSettingsDialog({
    doc,
    get: (id) => stored[id],
    set: (id, v) => { writes.push([id, v]); stored[id] = v; },
  });
  const dlg = doc.body.children[0];
  const all = flat(dlg);
  const field = (id) => all.find((n) => (n.tag === "input" || n.tag === "select") && n.attrs["data-setting"] === id);
  const rowOf = (id) => all.find((n) => n.tag === "label" && flat(n).includes(field(id)));
  const dotOf = (id) => flat(rowOf(id)).find((n) => n.className === "plexus-settings-dot");
  const head = (name) => all.find((n) => n.className === "plexus-settings-section" && n.textContent === name);
  const wrapOf = (name) => head(name).parent;
  const resetBtn = (name) => wrapOf(name).children.find((n) => n.className === "plexus-settings-reset");
  const confirm = (name) => wrapOf(name).children.find((n) => n.className === "plexus-settings-confirm");
  const confirmButton = (name, text) => confirm(name).children.find((n) => n.tag === "button" && n.textContent === text);
  const confirmText = (name) => confirm(name).children.find((n) => n.className === "plexus-settings-confirm-text").textContent;
  const filter = all.find((n) => n.className === "plexus-settings-filter");
  return { doc, dlg, handle, writes, stored, field, rowOf, dotOf, head, resetBtn, confirm, confirmButton, confirmText, filter };
}

test("new rows read their defaults and save changes", async () => {
  const s = setup();
  assert.equal(s.rowOf("minimap").hidden, false, "Canvas is the open section the first time");
  assert.equal(s.rowOf("link-target").hidden, true);
  assert.equal(s.field("fit-zoom-max").value, "100");
  assert.equal(s.field("pen-on-open").value, "never");
  assert.equal(s.field("offer-frameworks").checked, true);
  assert.equal(s.field("canvas-find").checked, true);
  assert.equal(s.field("zoom-step").value, "");
  assert.equal(s.field("paste-url").value, "ask");
  assert.deepEqual(s.field("pen-on-open").children.map((o) => o.value), ["never", "touch", "always"]);
  assert.deepEqual(s.field("paste-multiline").children.map((o) => [o.value, o.textContent]), [["ask", "Ask"], ["one", "As one text"], ["lines", "Each line its own text"]]);
  assert.equal(s.field("gesture-keys"), undefined);
  assert.equal(s.field("marker-frames"), undefined);
  s.field("fit-zoom-max").value = "5000"; s.field("fit-zoom-max").fire("change");
  s.field("pen-on-open").value = "always"; s.field("pen-on-open").fire("change");
  s.field("paste-multiline").value = "lines"; s.field("paste-multiline").fire("change");
  await tick();
  assert.deepEqual(s.writes, [["fit-zoom-max", "3000"], ["pen-on-open", "always"], ["paste-multiline", "lines"]]);
  assert.equal(setup({ "paste-multiline": "each" }).field("paste-multiline").value, "lines", "an old stored each shows as lines");
  assert.equal(setup({ "paste-multiline": "many" }).field("paste-multiline").value, "ask");
});

test("every row has plain help of 80 characters or fewer, and every field id is unique", () => {
  for (const f of SETTING_FIELDS) assert.ok(f.help && f.help.length <= 80, `${f.id}: ${f.help}`);
  assert.equal(new Set(SETTING_FIELDS.map((f) => f.id)).size, SETTING_FIELDS.length);
  assert.ok(SETTING_FIELDS.every((f) => !/vault|frontmatter|\bfiles?\b|\bpanes?\b/i.test(`${f.label} ${f.help}`)), "Roam words only");
});

test("sections fold: only the open one shows its rows, a click moves the open section, and it is remembered for the next open", () => {
  const s = setup();
  ensureOpen(s, "Canvas");
  assert.equal(s.rowOf("minimap").hidden, false);
  assert.equal(s.rowOf("link-target").hidden, true);
  assert.equal(s.head("Canvas").attrs["aria-expanded"], "true");
  assert.equal(s.head("Links").attrs["aria-expanded"], "false");
  assert.equal(s.resetBtn("Canvas").hidden, false);
  assert.equal(s.resetBtn("Links").hidden, true);
  s.head("Links").fire("click");
  assert.equal(s.rowOf("minimap").hidden, true);
  assert.equal(s.rowOf("link-target").hidden, false);
  assert.equal(s.head("Links").attrs["aria-expanded"], "true");
  s.handle.close();
  const again = setup();
  assert.equal(again.rowOf("link-target").hidden, false, "Links is still the open section");
  assert.equal(again.rowOf("minimap").hidden, true);
  again.head("Links").fire("click");
  assert.equal(again.rowOf("link-target").hidden, true, "a click on the open section folds it");
  again.head("Canvas").fire("click");
  assert.equal(again.rowOf("minimap").hidden, false);
});

test("Enter and Space on a heading fold and unfold it; other keys do nothing", () => {
  const s = setup();
  ensureOpen(s, "Canvas");
  const before = s.rowOf("minimap").hidden;
  s.head("Canvas").fire("keydown", { key: "a" });
  assert.equal(s.rowOf("minimap").hidden, before);
  const ev = s.head("Canvas").fire("keydown", { key: "Enter" });
  assert.equal(ev.prevented, true);
  assert.equal(s.rowOf("minimap").hidden, true);
  s.head("Canvas").fire("keydown", { key: " " });
  assert.equal(s.rowOf("minimap").hidden, false);
});

test("the filter reaches rows in folded sections through their help lines, and clearing it folds them again", () => {
  const s = setup();
  ensureOpen(s, "Canvas");
  s.head("Canvas").fire("click");
  assert.equal(s.rowOf("minimap").hidden, true);
  s.filter.value = "reduced-motion";
  s.filter.fire("input");
  assert.equal(s.rowOf("animation").hidden, false);
  assert.equal(s.rowOf("minimap").hidden, true);
  assert.equal(s.resetBtn("Canvas").hidden, true, "no reset while a filter is active");
  s.filter.value = "address";
  s.filter.fire("input");
  assert.equal(s.rowOf("paste-url").hidden, false, "a row in the folded Links section");
  s.filter.value = "";
  s.filter.fire("input");
  assert.equal(s.rowOf("paste-url").hidden, true);
});

test("a dot shows on rows that differ from the default and follows edits", () => {
  const s = setup({ "wheel-invert": true, "zoom-max": "500" });
  assert.equal(s.dotOf("wheel-invert").hidden, false);
  assert.equal(s.dotOf("zoom-max").hidden, false);
  assert.equal(s.dotOf("minimap").hidden, true);
  assert.equal(s.dotOf("pen-on-open").hidden, true);
  s.field("wheel-invert").checked = false;
  s.field("wheel-invert").fire("change");
  assert.equal(s.dotOf("wheel-invert").hidden, true);
  s.field("zoom-step").value = "10";
  s.field("zoom-step").fire("input");
  assert.equal(s.dotOf("zoom-step").hidden, false);
  s.field("zoom-step").value = "";
  s.field("zoom-step").fire("input");
  assert.equal(s.dotOf("zoom-step").hidden, true);
  assert.ok(s.dotOf("minimap").attrs["aria-hidden"], "the dot is decoration for assistive tech");
});

test("Reset this section: one confirm line inside the dialog, Keep writes nothing, Reset restores the defaults and writes them", async () => {
  const s = setup({ "wheel-invert": true, "zoom-max": "500", "figure-height": "300" });
  ensureOpen(s, "Canvas");
  assert.equal(s.confirm("Canvas").hidden, true);
  s.resetBtn("Canvas").fire("click");
  assert.equal(s.confirm("Canvas").hidden, false);
  assert.equal(s.confirmText("Canvas"), "Put 2 settings in Canvas back to their defaults?");
  s.confirmButton("Canvas", "Keep").fire("click");
  assert.equal(s.confirm("Canvas").hidden, true);
  await tick();
  assert.deepEqual(s.writes, []);
  s.resetBtn("Canvas").fire("click");
  s.confirmButton("Canvas", "Reset").fire("click");
  await tick();
  assert.deepEqual(s.writes, [["wheel-invert", false], ["zoom-max", "3000"]], "only this section, only what differed");
  assert.equal(s.field("wheel-invert").checked, false);
  assert.equal(s.field("zoom-max").value, "3000");
  assert.equal(s.field("figure-height").value, "300", "other sections stay as they were");
  assert.equal(s.dotOf("wheel-invert").hidden, true);
  assert.equal(s.confirm("Canvas").hidden, true);
});

test("Reset this section with one change says setting, and with none says everything is already default", () => {
  const one = setup({ "wheel-invert": true });
  ensureOpen(one, "Canvas");
  one.resetBtn("Canvas").fire("click");
  assert.equal(one.confirmText("Canvas"), "Put 1 setting in Canvas back to its default?");
  const none = setup();
  ensureOpen(none, "Canvas");
  none.resetBtn("Canvas").fire("click");
  assert.equal(none.confirmText("Canvas"), "Everything in Canvas is already at its default.");
  assert.equal(none.confirmButton("Canvas", "Reset").hidden, true);
});

test("Escape on the confirm line closes only that line", () => {
  const s = setup({ "wheel-invert": true });
  ensureOpen(s, "Canvas");
  s.resetBtn("Canvas").fire("click");
  const ev = s.confirm("Canvas").fire("keydown", { key: "Escape" });
  assert.equal(ev.prevented, true);
  assert.equal(s.confirm("Canvas").hidden, true);
  assert.equal(s.doc.body.children.length, 1, "the dialog is still open");
});

test("resetting a text row also writes it, and folding a section hides its confirm line", async () => {
  const s = setup({ "drawing-name": "Mine {date}" });
  ensureOpen(s, "New drawings");
  s.resetBtn("New drawings").fire("click");
  assert.equal(s.confirm("New drawings").hidden, false);
  ensureOpen(s, "Canvas");
  assert.equal(s.confirm("New drawings").hidden, true);
  ensureOpen(s, "New drawings");
  assert.equal(s.confirm("New drawings").hidden, true);
  s.resetBtn("New drawings").fire("click");
  s.confirmButton("New drawings", "Reset").fire("click");
  await tick();
  assert.deepEqual(s.writes, [["drawing-name", "Drawing {date}"]]);
  assert.equal(s.field("drawing-name").value, "Drawing {date}");
});

test("the dialog is at most 560 px wide and the new CSS keeps dark rules under :root.bp3-dark", () => {
  const css = readFileSync(new URL("../src/packs/settingsdialog.css", import.meta.url), "utf8");
  assert.match(css, /width: 560px/);
  assert.match(css, /max-width: min\(560px/);
  assert.doesNotMatch(css, /prefers-color-scheme/);
  assert.match(css, /:root\.bp3-dark \.plexus-settings/);
  assert.doesNotMatch(css, /motion|transition|animation/);
});
