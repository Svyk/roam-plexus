import assert from "node:assert/strict";
import test from "node:test";

import { openSettingsDialog } from "../src/view/settings-dialog.js";

function node(tag) {
  const n = {
    tag, children: [], listeners: {}, attrs: {}, className: "", style: {}, value: "", checked: false, parent: null, hidden: false,
    append(...c) { for (const x of c) { if (typeof x === "object") x.parent = this; this.children.push(x); } },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    fire(t, e = {}) { for (const f of [...(this.listeners[t] || [])]) f(e); },
    setAttribute(k, v) { this.attrs[k] = v; },
    remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
    focus() { this.focused = true; },
  };
  return n;
}
function fakeDoc({ modal = true } = {}) {
  const body = node("body");
  return {
    body,
    createElement: (tag) => {
      const n = node(tag);
      if (tag === "dialog") {
        if (modal) n.showModal = () => { n.modalShown = true; };
        n.close = () => { n.closedCalled = true; };
      }
      return n;
    },
  };
}
const flat = (n) => [n, ...(n.children || []).flatMap((c) => (typeof c === "object" ? flat(c) : []))];
const inputs = (dlg) => flat(dlg).filter((n) => n.tag === "input" || n.tag === "select");
const field = (dlg, id) => inputs(dlg).find((n) => n.attrs["data-setting"] === id);
const filterOf = (dlg) => flat(dlg).find((n) => n.className === "plexus-settings-filter");
const tick = () => new Promise((r) => setImmediate(r));

function setup(stored = {}, opts = {}) {
  const doc = fakeDoc(opts);
  const writes = [];
  let changed = 0;
  const handle = openSettingsDialog({
    doc,
    get: (id) => stored[id],
    set: (id, v) => { writes.push([id, v]); stored[id] = v; },
    onChanged: () => { changed++; },
    ...opts,
  });
  return { doc, dlg: doc.body.children[0], handle, writes, stored, changed: () => changed };
}

test("opens a modal dialog with fields bound to stored values", () => {
  const { dlg } = setup({ "figure-height": "300", "inline-display": "link", "dark-crops": false, "open-in-sidebar": true });
  assert.equal(dlg.modalShown, true);
  assert.match(dlg.className, /plexus-portal plexus-settings/);
  assert.equal(field(dlg, "figure-height").value, "300");
  assert.equal(field(dlg, "thumb-height").value, "72");
  assert.equal(field(dlg, "inline-display").value, "link");
  assert.equal(field(dlg, "dark-crops").checked, false);
  assert.equal(field(dlg, "open-in-sidebar").checked, true);
});

test("dark option adds the dark class; zIndex applies only without showModal", () => {
  assert.match(setup({}, { dark: true }).dlg.className, /plexus-settings--dark/);
  const { dlg } = setup({}, { modal: false, zIndex: 555 });
  assert.equal(dlg.attrs.open, "");
  assert.equal(dlg.style.zIndex, "555");
  assert.equal(setup({}).dlg.style.zIndex, undefined);
});

test("change saves clamped integer strings, booleans, and select values, then calls onChanged", async () => {
  const { dlg, writes, changed } = setup();
  const fig = field(dlg, "figure-height");
  const thumb = field(dlg, "thumb-height");
  const inline = field(dlg, "inline-display");
  const dark = field(dlg, "dark-crops");
  fig.value = "5000"; fig.fire("change");
  thumb.value = "abc"; thumb.fire("change");
  inline.value = "link"; inline.fire("change");
  dark.checked = false; dark.fire("change");
  await tick();
  assert.deepEqual(writes, [["figure-height", "1200"], ["inline-display", "link"], ["dark-crops", false]]);
  assert.equal(changed(), 3);
});

test("second open focuses the filter box of the existing dialog instead of opening another", () => {
  const doc = fakeDoc();
  const a = openSettingsDialog({ doc });
  const filter = filterOf(doc.body.children[0]);
  filter.focused = false;
  const b = openSettingsDialog({ doc });
  assert.equal(doc.body.children.length, 1);
  assert.equal(a, b);
  assert.equal(filter.focused, true);
});

test("close commits unsaved edits once, removes the dialog and its listeners, and allows reopening", async () => {
  const { doc, dlg, handle, writes, changed } = setup();
  field(dlg, "figure-height").value = "400";
  handle.close();
  handle.close();
  await tick();
  assert.deepEqual(writes, [["figure-height", "400"]]);
  assert.equal(changed(), 1);
  assert.equal(dlg.closedCalled, true);
  assert.equal(dlg.removed, true);
  assert.equal(doc.body.children.length, 0);
  for (const list of Object.values(dlg.listeners)) assert.equal(list.length, 0);
  assert.equal(filterOf(dlg).listeners.input.length, 0);
  openSettingsDialog({ doc });
  assert.equal(doc.body.children.length, 1);
});

test("Esc (cancel event) and the Close button commit and close; no write when nothing changed", async () => {
  const a = setup();
  a.dlg.fire("cancel");
  await tick();
  assert.equal(a.dlg.removed, true);
  assert.equal(a.writes.length, 0);
  assert.equal(a.changed(), 0);
  const b = setup();
  field(b.dlg, "dark-crops").checked = false;
  flat(b.dlg).find((n) => n.tag === "button" && n.textContent === "Close").fire("click", { stopPropagation() {} });
  await tick();
  assert.deepEqual(b.writes, [["dark-crops", false]]);
});

test("keyboard, pointer, wheel, paste and click events stop propagating", () => {
  const { dlg } = setup();
  for (const type of ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut", "mousedown", "pointerdown", "wheel", "click"]) {
    let stopped = false;
    dlg.fire(type, { stopPropagation() { stopped = true; } });
    assert.ok(stopped, type);
  }
});

test("a throwing set does not break close", async () => {
  const doc = fakeDoc();
  const h = openSettingsDialog({ doc, get: () => undefined, set: () => { throw new Error("boom"); } });
  field(doc.body.children[0], "figure-height").value = "333";
  const warn = console.warn; console.warn = () => {};
  try { h.close(); await tick(); } finally { console.warn = warn; }
  assert.equal(doc.body.children.length, 0);
});

test("an out-of-range number is rewritten on screen to the stored clamped value", async () => {
  const { dlg, writes } = setup();
  const fig = field(dlg, "figure-height");
  const thumb = field(dlg, "thumb-height");
  fig.value = "9999"; fig.fire("change");
  assert.equal(fig.value, "1200");
  thumb.value = ""; thumb.fire("change");
  assert.equal(thumb.value, "72");
  await tick();
  assert.deepEqual(writes, [["figure-height", "1200"]]);
});

test("show backlinks checkbox defaults on and saves a boolean; every setting has one control", async () => {
  const { dlg, writes } = setup();
  assert.equal(inputs(dlg).length, 58);
  const box = field(dlg, "show-backlinks");
  assert.equal(box.checked, true);
  box.checked = false; box.fire("change");
  await tick();
  assert.deepEqual(writes, [["show-backlinks", false]]);
  assert.equal(field(setup({ "show-backlinks": false }).dlg, "show-backlinks").checked, false);
});

test("caption and pin fields show stored values, unknown values show the default, and changes save option strings", async () => {
  const { dlg, writes } = setup({ "caption-display": "bogus", "caption-mode": "ask", "pin-size": 12, "number-pins": true });
  const display = field(dlg, "caption-display");
  const mode = field(dlg, "caption-mode");
  const pin = field(dlg, "pin-size");
  const numbered = field(dlg, "number-pins");
  assert.equal(display.value, "written");
  assert.equal(mode.value, "ask");
  assert.equal(pin.value, "12");
  assert.equal(numbered.checked, true);
  assert.deepEqual(display.children.map((o) => o.value), ["written", "always", "never"]);
  assert.deepEqual(pin.children.map((o) => o.value), ["4", "8", "12"]);
  display.value = "never"; display.fire("change");
  pin.value = "4"; pin.fire("change");
  numbered.checked = false; numbered.fire("change");
  await tick();
  assert.deepEqual(writes, [["caption-display", "never"], ["pin-size", "4"], ["number-pins", false]]);
  assert.equal(field(setup({ "pin-size": "nope" }).dlg, "pin-size").value, "8");
});

test("P8 fields: zoom limit, animation, region landing read defaults and save changes", async () => {
  const { dlg, writes } = setup();
  const zoom = field(dlg, "zoom-cap");
  const anim = field(dlg, "animation");
  const landing = field(dlg, "region-landing");
  assert.deepEqual([zoom.value, anim.value, landing.checked], ["100", "system", false]);
  const labels = flat(dlg).filter((n) => n.tag === "span").map((n) => n.textContent);
  for (const l of ["Zoom limit", "Animation", "Open region links in the drawing"]) assert.ok(labels.includes(l), l);
  zoom.value = "150"; zoom.fire("change");
  anim.value = "off"; anim.fire("change");
  landing.checked = true; landing.fire("change");
  await tick();
  assert.deepEqual(writes, [["zoom-cap", "150"], ["animation", "off"], ["region-landing", true]]);
  const bad = setup({ "zoom-cap": "999", animation: "zz" });
  assert.deepEqual([field(bad.dlg, "zoom-cap").value, field(bad.dlg, "animation").value], ["100", "system"]);
});

test("P11 fields: print size select, margin number, laser color and decay read defaults, clamp and save", async () => {
  const { dlg, writes } = setup();
  const size = field(dlg, "print-size");
  const margin = field(dlg, "print-margin");
  const color = field(dlg, "laser-color");
  const decay = field(dlg, "laser-decay");
  assert.deepEqual([size.value, margin.value, color.value, decay.value], ["letter", "10", "#e03131", "1000"]);
  assert.equal(color.type, "color");
  assert.deepEqual(size.children.map((o) => [o.value, o.textContent]), [["letter", "Letter"], ["a4", "A4"], ["16:9", "16:9 slide"]]);
  const labels = flat(dlg).filter((n) => n.tag === "span").map((n) => n.textContent);
  for (const l of ["Print page size", "Print margin (mm)", "Laser pointer color", "Laser fade (ms)"]) assert.ok(labels.includes(l), l);
  size.value = "a4"; size.fire("change");
  margin.value = "99"; margin.fire("change");
  color.value = "#00AAFF"; color.fire("change");
  decay.value = "10"; decay.fire("change");
  assert.equal(margin.value, "30");
  assert.equal(decay.value, "300");
  await tick();
  assert.deepEqual(writes, [["print-size", "a4"], ["print-margin", "30"], ["laser-color", "#00aaff"], ["laser-decay", "300"]]);
});

test("P11 color field: an invalid stored color shows the default and is not rewritten; empty input falls back, no drawing-name path", async () => {
  const { dlg, writes } = setup({ "laser-color": "not-a-color", "print-size": "tabloid" });
  const color = field(dlg, "laser-color");
  assert.equal(color.value, "#e03131");
  assert.equal(field(dlg, "print-size").value, "letter");
  color.value = ""; color.fire("change");
  await tick();
  assert.deepEqual(writes, []);
  assert.doesNotMatch(color.value, /Drawing/);
  const upper = setup({ "laser-color": "#ABCDEF" });
  assert.equal(field(upper.dlg, "laser-color").value, "#abcdef");
  upper.handle.close();
  await tick();
  assert.deepEqual(upper.writes, []);
});

test("card key boxes default checked, and unchecking the first writes card-alt-arrows false", async () => {
  const { dlg, writes } = setup();
  const boxes = ["card-alt-arrows", "card-parent", "card-copy", "card-sidebar", "card-quick-look"].map((id) => field(dlg, id));
  assert.ok(boxes.every((b) => b.type === "checkbox" && b.checked));
  const preview = field(dlg, "preview-modifier");
  assert.equal(preview.type, "checkbox");
  assert.equal(preview.checked, false);
  const minimap = field(dlg, "minimap");
  assert.equal(minimap.type, "checkbox");
  assert.equal(minimap.checked, true);
  const labels = flat(dlg).filter((n) => n.tag === "span").map((n) => n.textContent);
  for (const l of ["Card Alt+arrows", "Card Shift+Tab", "Card copy link", "Card open in sidebar", "Card quick look"]) assert.ok(labels.includes(l), l);
  boxes[0].checked = false;
  boxes[0].fire("change");
  await tick();
  assert.deepEqual(writes, [["card-alt-arrows", false]]);
});

test("Compass checkbox defaults on and saves false", async () => {
  const { dlg, writes } = setup();
  const box = field(dlg, "compass");
  assert.equal(box.type, "checkbox");
  assert.equal(box.checked, true);
  const labels = flat(dlg).filter((n) => n.tag === "span").map((n) => n.textContent);
  assert.ok(labels.includes("Compass"));
  box.checked = false;
  box.fire("change");
  await tick();
  assert.deepEqual(writes, [["compass", false]]);
  assert.equal(field(setup({ compass: false }).dlg, "compass").checked, false);
});

test("rows sit under six section headings in a fixed order, and the title says Plexus settings", () => {
  const { dlg } = setup();
  const heads = flat(dlg).filter((n) => n.className === "plexus-settings-section").map((n) => n.textContent);
  assert.deepEqual(heads, ["Canvas", "Links", "Embeds", "Presenting", "New drawings", "Advanced", "Shortcuts"]);
  assert.equal(flat(dlg).find((n) => n.className === "plexus-settings-title").textContent, "Plexus settings");
});

test("canvas preference rows read their defaults and save changes", async () => {
  const { dlg, writes } = setup();
  const defaults = {
    "dblclick-text": true, "canvas-menu": true, "wheel-invert": false, "fit-on-open": false, "fit-on-resize": false,
    "selection-bar": true, "auto-shape": false, "embed-strip-quote": false, "link-ctrl-click": true, "link-dbl-click": true, "link-long-press": true,
  };
  for (const [id, want] of Object.entries(defaults)) {
    const box = field(dlg, id);
    assert.equal(box.type, "checkbox", id);
    assert.equal(box.checked, want, id);
  }
  const numbers = { "zoom-min": "10", "zoom-max": "3000", "embed-wrap": "0", "embed-limit": "200" };
  for (const [id, want] of Object.entries(numbers)) assert.equal(field(dlg, id).value, want, id);
  const selects = { "dynamic-style": "none", "laser-length": "medium", "link-target": "main", "thumb-rename": "always", "open-mode": "edit", "paste-multiline": "ask" };
  for (const [id, want] of Object.entries(selects)) assert.equal(field(dlg, id).value, want, id);
  assert.deepEqual(field(dlg, "dynamic-style").children.map((o) => o.value), ["none", "colourful", "grey"]);
  const labels = flat(dlg).filter((n) => n.tag === "span").map((n) => n.textContent);
  for (const l of [
    "Double-click empty canvas adds text", "Show the canvas right-click menu", "Reverse zoom direction", "Fit drawing when it opens",
    "Fit drawing when the window resizes", "Smallest zoom (%)", "Largest zoom (%)", "Tint the toolbar from the canvas colour",
  ]) assert.ok(labels.includes(l), l);
  field(dlg, "dblclick-text").checked = false; field(dlg, "dblclick-text").fire("change");
  field(dlg, "zoom-min").value = "5"; field(dlg, "zoom-min").fire("change");
  field(dlg, "zoom-max").value = "9999"; field(dlg, "zoom-max").fire("change");
  field(dlg, "dynamic-style").value = "grey"; field(dlg, "dynamic-style").fire("change");
  field(dlg, "fit-on-resize").checked = true; field(dlg, "fit-on-resize").fire("change");
  await tick();
  assert.deepEqual(writes, [["dblclick-text", false], ["dynamic-style", "grey"], ["fit-on-resize", true]], "out-of-range zoom entries clamp back to the stored value");
  assert.equal(field(dlg, "zoom-min").value, "10");
  assert.equal(field(dlg, "zoom-max").value, "3000");
});

test("toolbar pins are stored only: the dialog has no row for them", () => {
  assert.equal(field(setup().dlg, "toolbar-pins"), undefined);
});

test("the filter narrows rows as you type, hides empty sections and the shortcut note, and restores on clear", () => {
  const { dlg } = setup();
  const filter = filterOf(dlg);
  const rowFor = (label) => flat(dlg).find((n) => n.tag === "label" && flat(n).some((c) => c.textContent === label));
  const heads = () => flat(dlg).filter((n) => n.className === "plexus-settings-section");
  const empty = flat(dlg).find((n) => n.className === "plexus-settings-empty");
  const note = flat(dlg).find((n) => n.className === "plexus-settings-note");
  assert.equal(empty.hidden, true);
  filter.value = "zoom";
  filter.fire("input");
  assert.equal(rowFor("Reverse zoom direction").hidden, false);
  assert.equal(rowFor("Smallest zoom (%)").hidden, false);
  assert.equal(rowFor("Zoom limit").hidden, false);
  assert.equal(rowFor("Minimap").hidden, true);
  assert.equal(heads().find((h) => h.textContent === "Presenting").hidden, true);
  assert.equal(heads().find((h) => h.textContent === "Canvas").hidden, false);
  assert.equal(note.hidden, true);
  filter.value = "LASER  trail";
  filter.fire("input");
  assert.equal(rowFor("Laser trail length").hidden, false);
  assert.equal(rowFor("Laser fade (ms)").hidden, true);
  filter.value = "nothing matches this";
  filter.fire("input");
  assert.equal(empty.hidden, false);
  assert.ok(heads().every((h) => h.hidden));
  filter.value = "";
  filter.fire("input");
  assert.equal(empty.hidden, true);
  assert.ok(heads().every((h) => !h.hidden));
  assert.equal(note.hidden, false);
  assert.equal(rowFor("Minimap").hidden, false);
});

test("the filter also finds shortcuts and help lines", () => {
  const { dlg } = setup();
  const filter = filterOf(dlg);
  filter.value = "command list";
  filter.fire("input");
  const rowFor = (label) => flat(dlg).find((n) => n.tag === "label" && flat(n).some((c) => c.textContent === label));
  assert.equal(rowFor("Show the canvas right-click menu").hidden, false);
  assert.equal(rowFor("Reverse zoom direction").hidden, true);
  filter.value = "present";
  filter.fire("input");
  const kbdRows = flat(dlg).filter((n) => String(n.className).includes("plexus-settings-shortcut"));
  assert.equal(kbdRows.filter((r) => !r.hidden).length, 1);
});

test("every setting row has one help line of at most 80 characters", () => {
  const { dlg } = setup();
  const helps = flat(dlg).filter((n) => n.className === "plexus-settings-help").map((n) => n.textContent);
  assert.equal(helps.length, 57);
  assert.ok(helps.every((t) => t && t.length <= 80), helps.filter((t) => !t || t.length > 80).join("|"));
});
