import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { createColoursTab } from "../src/view/colour-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const rect = (id, stroke, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 40, 30), strokeColor: stroke, ...extra });

function make({ scene = [], selected = [], canvas = "#ffffff", result = { ok: true, elements: 1, pictures: 0 } } = {}) {
  const doc = new FakeDoc();
  const s = { scene, selected, canvas, applies: [], toasts: [], subs: new Set(), frames: [] };
  const ed = { id: "ed" };
  const tab = createColoursTab({
    doc,
    editor: () => ed,
    scope: () => (s.selected.length ? { elements: s.scene.filter((e) => s.selected.includes(e.id)), selected: true } : { elements: s.scene, selected: false }),
    all: () => s.scene,
    files: () => ({}),
    canvas: () => s.canvas,
    onScene: (_ed, cb) => { s.subs.add(cb); return () => s.subs.delete(cb); },
    toast: (m) => s.toasts.push(m),
    apply: (mapping) => { s.applies.push([...mapping]); return result; },
    schedule: (cb) => { s.frames.push(cb); return () => { s.frames = s.frames.filter((f) => f !== cb); }; },
  });
  const pane = doc.createElement("div");
  doc.body.append(pane);
  tab.render(pane, { isActive: () => true });
  return { tab, pane, s, doc };
}

const find = (pane, cls) => pane.findAll(cls);

test("lists each colour with a swatch, a count and a picker, and a before/after preview", () => {
  const { pane } = make({ scene: [rect("a", "#1e1e1e"), rect("b", "#1e1e1e"), rect("c", "#e03131")] });
  const rows = find(pane, "plexus-cp-row");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].getAttribute("data-colour"), "#1e1e1e");
  assert.equal(find(pane, "plexus-cp-count")[0].textContent, "2");
  assert.equal(find(pane, "plexus-cp-picker").length, 2);
  assert.match(find(pane, "plexus-cp-scope")[0].textContent, /Whole drawing: 2 colours/);
  assert.match(find(pane, "plexus-cp-view")[0].innerHTML, /^<svg/);
  assert.equal(find(pane, "plexus-cp-apply")[0].hidden, true);
});

test("a selection narrows the list and the scope label", () => {
  const { pane } = make({ scene: [rect("a", "#1e1e1e"), rect("c", "#e03131")], selected: ["c"] });
  assert.equal(find(pane, "plexus-cp-row").length, 1);
  assert.match(find(pane, "plexus-cp-scope")[0].textContent, /^Selection: 1 colour$/);
});

test("the picker shows the change in the After preview while dragging and commits once on change", () => {
  const { pane, s } = make({ scene: [rect("a", "#1e1e1e")] });
  const picker = find(pane, "plexus-cp-picker")[0];
  const before = find(pane, "plexus-cp-view")[1].innerHTML;
  picker.value = "#00ff00";
  fire(picker, "input");
  assert.ok(find(pane, "plexus-cp-view")[1].innerHTML.includes("#00ff00"));
  assert.notEqual(find(pane, "plexus-cp-view")[1].innerHTML, before);
  assert.deepEqual(s.applies, []);
  fire(picker, "change");
  assert.deepEqual(s.applies, [[["#1e1e1e", "#00ff00"]]]);
});

test("Swap for dark canvas proposes colours, Apply commits them in one write, Reset drops them", () => {
  const { pane, s } = make({ scene: [rect("a", "#1e1e1e"), rect("b", "#e03131")], canvas: "#121212" });
  fire(find(pane, "plexus-cp-swap")[0], "click");
  assert.match(find(pane, "plexus-cp-hex")[0].textContent, /#1e1e1e to #e9ecef/);
  assert.equal(find(pane, "plexus-cp-apply")[0].hidden, false);
  fire(find(pane, "plexus-cp-reset")[0], "click");
  assert.equal(find(pane, "plexus-cp-apply")[0].hidden, true);
  fire(find(pane, "plexus-cp-swap")[0], "click");
  fire(find(pane, "plexus-cp-apply")[0], "click");
  assert.deepEqual(s.applies, [[["#1e1e1e", "#e9ecef"]]]);
  assert.equal(find(pane, "plexus-cp-apply")[0].hidden, true);
});

test("Swap says so when every colour already reads", () => {
  const { pane, s } = make({ scene: [rect("a", "#1e1e1e")], canvas: "#ffffff" });
  fire(find(pane, "plexus-cp-swap")[0], "click");
  assert.deepEqual(s.toasts, ["Every colour reads on this canvas"]);
  assert.deepEqual(s.applies, []);
});

test("Use canvas palette shows the drawing's colours; a chip remaps the chosen colour", () => {
  const { pane, s } = make({ scene: [rect("a", "#1e1e1e"), rect("b", "#e03131")] });
  fire(find(pane, "plexus-cp-palette-btn")[0], "click");
  const chips = find(pane, "plexus-cp-chip");
  assert.equal(chips.length, 2);
  fire(chips[1], "click");
  assert.deepEqual(s.toasts, ["Choose a colour in the list first"]);
  fire(find(pane, "plexus-cp-swatch")[0], "click");
  const armed = find(pane, "plexus-cp-chip");
  fire(armed[1], "click");
  assert.deepEqual(s.applies, [[["#1e1e1e", "#e03131"]]]);
  assert.equal(find(pane, "plexus-cp-palette")[0].hidden, false);
});

test("scene changes refresh the list on the next frame; nothing redraws when nothing changed", () => {
  const { pane, s } = make({ scene: [rect("a", "#1e1e1e")] });
  assert.equal(s.subs.size, 1);
  s.scene = [rect("a", "#1e1e1e"), rect("b", "#228be6")];
  for (const cb of s.subs) { cb(); cb(); }
  assert.equal(s.frames.length, 1);
  s.frames.shift()();
  assert.equal(find(pane, "plexus-cp-row").length, 2);
  const row = find(pane, "plexus-cp-row")[0];
  for (const cb of s.subs) cb();
  s.frames.shift()();
  assert.equal(find(pane, "plexus-cp-row")[0], row, "same rows, no redraw");
});

test("an empty drawing shows the empty line; dispose removes every listener and subscription", () => {
  const { tab, pane, s } = make({ scene: [] });
  assert.equal(find(pane, "plexus-cp-empty")[0].hidden, false);
  const withRows = make({ scene: [rect("a", "#1e1e1e")] });
  assert.ok(countListeners(withRows.pane) > 0);
  withRows.tab.dispose();
  assert.equal(withRows.s.subs.size, 0);
  assert.equal(withRows.pane.children.length, 0);
  tab.dispose();
  assert.equal(s.subs.size, 0);
});

test("a failed apply toasts and a no-op apply says so", () => {
  for (const [result, message] of [[false, "Could not change the colours"], [{ ok: true, elements: 0, pictures: 0 }, "Nothing to change"]]) {
    const f = make({ scene: [rect("a", "#1e1e1e")], result });
    const picker = find(f.pane, "plexus-cp-picker")[0];
    picker.value = "#00ff00";
    fire(picker, "change");
    assert.deepEqual(f.s.toasts, [message]);
  }
});
