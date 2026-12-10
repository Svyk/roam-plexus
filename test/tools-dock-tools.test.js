import assert from "node:assert/strict";
import test from "node:test";

import {
  DOUBLE_MS, PANEL_SECTIONS, assignGlyphs, buildPanelSections, panelVisible, clampPosition, defaultPosition, dockModeOf, dockVisible, glyphOf, nextDockMode, parseStored, penClick, penSwatch, penTitle,
  pinRows, pinState, pinTitle, repin, serializeStored, unpin,
} from "../src/model/tools-dock-tools.js";

test("glyphOf: first letters of the first two significant words, an icon wins, one word gives two letters", () => {
  assert.equal(glyphOf({ label: "Font size up" }), "FS");
  assert.equal(glyphOf({ label: "Add a note to the shape…" }), "AN");
  assert.equal(glyphOf({ label: "Elbow" }), "El");
  assert.equal(glyphOf({ label: "Text to block…" }), "TB");
  assert.equal(glyphOf({ label: "Space evenly", icon: "↔" }), "↔");
  assert.equal(glyphOf({ label: "of the" }), "OT");
  assert.equal(glyphOf({ label: "" }), "?");
  assert.equal(glyphOf(null), "?");
});

test("assignGlyphs: a clash gives the second row its first and third letters, then keeps looking", () => {
  const glyphs = assignGlyphs([{ label: "Font size up" }, { label: "Font size down" }, { label: "Font size step" }, { label: "Elbow" }]);
  assert.equal(glyphs[0], "FS");
  assert.equal(glyphs[1], "FN");
  assert.equal(glyphs[2], "FT");
  assert.equal(glyphs[3], "El");
  assert.equal(new Set(glyphs).size, glyphs.length);
});

test("pinRows keeps pin order and drops an id that names no command; the stored list is not touched", () => {
  const pins = ["b", "gone", "a"];
  const rows = pinRows(pins, [{ id: "a", label: "A" }, { id: "b", label: "B" }]);
  assert.deepEqual(rows.map((r) => r.id), ["b", "a"]);
  assert.deepEqual(pins, ["b", "gone", "a"]);
  assert.deepEqual(pinRows(undefined, []), []);
});

test("pinState dims a pin that does not fit the selection and says why; title carries label, hint, key and the reason", () => {
  const row = { label: "Font size up", hint: "Makes text bigger", hotkey: "Alt+Up", when: { min: 1, types: ["text"] } };
  const none = { open: true, count: 0, byType: {} };
  const text = { open: true, count: 1, byType: { text: 1 } };
  assert.equal(pinState(row, text).dim, false);
  const st = pinState(row, none);
  assert.equal(st.dim, true);
  assert.equal(st.why, "select text");
  assert.equal(pinTitle(row, pinState(row, text)), "Font size up. Makes text bigger (Alt+Up)");
  assert.equal(pinTitle(row, st), "Font size up. Makes text bigger (Alt+Up). Needs: select text");
  assert.equal(pinState({ when: "any" }, none).dim, false);
  assert.equal(pinState({}, none).dim, false);
});

test("unpin returns the list without the id and its old place; repin puts it back there and respects the cap", () => {
  const pins = ["a", "b", "c"];
  const { next, index } = unpin(pins, "b");
  assert.deepEqual(next, ["a", "c"]);
  assert.equal(index, 1);
  assert.deepEqual(pins, ["a", "b", "c"]);
  assert.deepEqual(repin(next, "b", index), ["a", "b", "c"]);
  assert.deepEqual(repin(next, "b", 99), ["a", "c", "b"]);
  assert.deepEqual(repin(["a", "b"], "a", 0), ["a", "b"]);
  assert.equal(unpin(pins, "zz").index, -1);
  assert.equal(repin(Array.from({ length: 12 }, (_, i) => `p${i}`), "new", 0).length, 12);
});

test("penClick: first click applies, click on the active pen restores, a second click inside 500 ms opens settings", () => {
  const first = penClick({ penId: "pen", activeId: null, last: null, now: 1000 });
  assert.deepEqual(first, { action: "apply", last: { id: "pen", at: 1000 } });
  const active = penClick({ penId: "pen", activeId: "pen", last: null, now: 5000 });
  assert.equal(active.action, "restore");
  const dbl = penClick({ penId: "pen", activeId: "pen", last: first.last, now: 1000 + DOUBLE_MS });
  assert.deepEqual(dbl, { action: "settings", last: null });
  const slow = penClick({ penId: "pen", activeId: "pen", last: first.last, now: 1000 + DOUBLE_MS + 1 });
  assert.equal(slow.action, "restore");
  const other = penClick({ penId: "marker", activeId: "pen", last: first.last, now: 1100 });
  assert.equal(other.action, "apply");
  assert.equal(other.last.id, "marker");
  const back = penClick({ penId: "pen", activeId: null, last: { id: "pen", at: 2000 }, now: 1000 });
  assert.equal(back.action, "apply");
});

test("penSwatch and penTitle read width, opacity and colour safely", () => {
  assert.deepEqual(penSwatch({ strokeWidth: 8, opacity: 40, color: "#ffd43b" }), { thickness: 8, opacity: 0.4, color: "#ffd43b" });
  assert.deepEqual(penSwatch({ strokeWidth: 100, opacity: 0, color: "red" }), { thickness: 10, opacity: 0.1, color: "currentColor" });
  assert.deepEqual(penSwatch(null), { thickness: 2, opacity: 1, color: "currentColor" });
  assert.equal(penTitle({ label: "Highlighter", strokeWidth: 8, opacity: 40 }), "Highlighter (width 8, 40% opacity)");
  assert.equal(penTitle({ label: "Pen", strokeWidth: 2, opacity: 100 }), "Pen (width 2)");
});

test("dock modes: auto needs a pin, always and off decide alone, view and zen hide it, the toggle flips what is shown", () => {
  assert.equal(dockVisible("auto", 0, {}), false);
  assert.equal(dockVisible("auto", 1, {}), true);
  assert.equal(dockVisible("always", 0, {}), true);
  assert.equal(dockVisible("off", 3, {}), false);
  assert.equal(dockVisible("always", 3, { viewModeEnabled: true }), false);
  assert.equal(dockVisible("always", 3, { zenModeEnabled: true }), false);
  assert.equal(dockModeOf("bogus"), "auto");
  assert.equal(dockModeOf("off"), "off");
  assert.equal(nextDockMode("auto", 2), "off");
  assert.equal(nextDockMode("auto", 0), "always");
  assert.equal(nextDockMode("always", 0), "off");
  assert.equal(nextDockMode("off", 5), "always");
});

test("clampPosition keeps the dock 8 px inside the viewport; defaultPosition is right edge, centred, left of a panel", () => {
  const view = { width: 1000, height: 600 };
  const size = { width: 40, height: 200 };
  assert.deepEqual(clampPosition({ x: -50, y: -50 }, size, view), { x: 8, y: 8 });
  assert.deepEqual(clampPosition({ x: 5000, y: 5000 }, size, view), { x: 952, y: 392 });
  assert.deepEqual(clampPosition({ x: NaN, y: undefined }, size, view), { x: 8, y: 8 });
  assert.deepEqual(clampPosition({ x: 20, y: 20 }, { width: 5000, height: 5000 }, view), { x: 8, y: 8 });
  assert.deepEqual(defaultPosition(size, view), { x: 952, y: 200 });
  assert.deepEqual(defaultPosition(size, view, 700), { x: 652, y: 200 });
  assert.deepEqual(defaultPosition(size, view, null), { x: 952, y: 200 });
  assert.deepEqual(defaultPosition(size, view, 5000), { x: 952, y: 200 });
  assert.deepEqual(defaultPosition(size, { width: 100, height: 100 }), { x: 52, y: 8 });
  assert.deepEqual(defaultPosition(size, { width: 30, height: 100 }, 20), { x: 8, y: 8 });
  assert.deepEqual(defaultPosition(undefined, view), { x: 992, y: 300 });
  assert.deepEqual(defaultPosition(size, undefined), { x: 8, y: 8 });
});

test("parseStored: a good value, a minimised one without a place, and every kind of bad value", () => {
  assert.deepEqual(parseStored(serializeStored({ x: 30, y: 40, min: true })), { x: 30, y: 40, min: true });
  assert.deepEqual(parseStored('{"x":1,"y":2}'), { x: 1, y: 2, min: false });
  assert.deepEqual(parseStored('{"min":true}'), { x: null, y: null, min: true });
  for (const bad of ["", "not json", "null", "[]", "42", '{"x":"a","y":1}', '{"x":1}', '{}']) assert.equal(parseStored(bad), null, bad);
});

test("panelVisible: an override wins over the mode, view and zen mode win over the override", () => {
  assert.equal(panelVisible({ mode: "off", pinCount: 0, state: {}, override: true }), true);
  assert.equal(panelVisible({ mode: "always", pinCount: 3, state: {}, override: false }), false);
  assert.equal(panelVisible({ mode: "auto", pinCount: 0, state: {}, override: null }), false);
  assert.equal(panelVisible({ mode: "auto", pinCount: 1, state: {} }), true);
  assert.equal(panelVisible({ mode: "off", pinCount: 0, state: { viewModeEnabled: true }, override: true }), false);
  assert.equal(panelVisible({ mode: "always", pinCount: 0, state: { zenModeEnabled: true }, override: true }), false);
  assert.equal(panelVisible({ mode: "bogus", pinCount: 0, state: null, override: true }), true);
});

test("PANEL_SECTIONS: four sections of 6 to 10 unique ids each, no id in two sections", () => {
  assert.deepEqual(PANEL_SECTIONS.map((x) => x.title), ["Insert", "Arrange", "Export", "View"]);
  const all = [];
  for (const section of PANEL_SECTIONS) {
    assert.ok(section.ids.length >= 6 && section.ids.length <= 10, section.id);
    all.push(...section.ids);
  }
  assert.equal(new Set(all).size, all.length);
});

test("buildPanelSections: Pinned first, a pinned id leaves its section, an unknown id is dropped, an empty section is not made", () => {
  const commands = [
    { id: "a", label: "Alpha", group: "G", when: "any" },
    { id: "b", label: "Beta one", when: { min: 1 } },
    { id: "c", label: "Gamma" },
  ];
  const sections = [{ id: "s1", title: "One", ids: ["a", "b", "zz"] }, { id: "s2", title: "Two", ids: ["zz"] }];
  const none = { open: true, count: 0, byType: {} };
  const iconOf = (id, group) => (id === "a" ? "link" : group === "G" ? "star" : null);
  const out = buildPanelSections({ pins: ["c", "gone", "a"], commands, selection: none, iconOf, transformOf: (id) => (id === "c" ? "scaleX(-1)" : ""), sections });
  assert.deepEqual(out.map((x) => x.id), ["pinned", "s1"]);
  assert.deepEqual(out[0].buttons.map((b) => b.id), ["c", "a"]);
  assert.deepEqual(out[1].buttons.map((b) => b.id), ["b"]);
  const [c, a] = out[0].buttons;
  assert.deepEqual([c.icon, c.glyph, c.transform, c.pinned], [null, "Ga", "scaleX(-1)", true]);
  assert.deepEqual([a.icon, a.glyph, a.pinned], ["link", "", true]);
  assert.equal(out[1].buttons[0].dim, true);
  assert.equal(out[1].buttons[0].pinned, false);
  assert.match(out[1].buttons[0].title, /Needs: select a shape/);
  const noPins = buildPanelSections({ pins: [], commands, selection: none, sections });
  assert.deepEqual(noPins.map((x) => x.id), ["s1"]);
  assert.deepEqual(buildPanelSections({ pins: undefined, commands: undefined, selection: none, sections }), []);
});
