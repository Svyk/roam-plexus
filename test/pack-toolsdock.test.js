import assert from "node:assert/strict";
import test from "node:test";

import * as pack from "../src/packs/toolsdock.js";
import { PANEL_SECTIONS } from "../src/model/tools-dock-tools.js";
import { click, el, makeWorld, pointer } from "./sbar-world.js";

const CMDS = [
  { id: "c.fontup", label: "Font size up", hint: "Makes text bigger", when: { min: 1, types: ["text"] } },
  { id: "c.link", label: "Link shapes to page…", when: { min: 1 } },
  { id: "c.fontdown", label: "Font size down", when: { min: 1, types: ["text"] } },
  { id: "c.any", label: "Sticky note", when: "any" },
];

// One command for every id the fixed sections name, so the sections have something to show.
const SECTION_CMDS = [...CMDS, ...PANEL_SECTIONS.flatMap((x) => x.ids).map((id) => ({ id, label: id === "stickyNote" ? "Sticky note" : id, hotkey: id === "stickyNote" ? "Alt+S" : undefined, when: "any" }))];

function world({ pins = ["c.link", "c.fontup"], settings = {}, ...rest } = {}) {
  const w = makeWorld({ elements: [el("a", { type: "rectangle" })], selected: ["a"], commands: CMDS, settings: { toolbarPins: JSON.stringify(pins), ...settings }, ...rest });
  const off = pack.setup(w.env);
  return { w, off };
}
const dockOf = (w) => { w.open(); return w.docks()[0]; };
const buttons = (dock, kind) => dock.all().filter((c) => c.classes.has(kind));
const section = (dock, id) => dock.children.find((c) => c.attrs["data-section"] === id);
const idsIn = (dock, id) => buttons(section(dock, id), "plexus-dock-pin").map((b) => b.attrs["data-pin"]);
const gripOf = (dock) => dock.all().find((c) => c.classes.has("plexus-dock-grip"));

test("pack shape: id, group, one toggle command; commands() tolerates an empty env", () => {
  const { w } = world();
  const rows = pack.commands(w.env);
  assert.equal(pack.id, "toolsdock");
  assert.equal(pack.group, "Select and view");
  assert.deepEqual(rows.map((r) => r.id), ["toggle", "rail", "grid"]);
  assert.equal(rows[0].label, "Tools panel");
  assert.equal(rows[0].when, "any");
  assert.ok(rows[0].hint.length <= 60);
  assert.doesNotThrow(() => pack.commands({}));
  assert.doesNotThrow(() => pack.commands(undefined));
});

test("the panel shows Pinned first in pin order, then the fixed sections, then six pens and More pens; role, label and no focus", () => {
  const { w } = world({ commands: SECTION_CMDS });
  const dock = dockOf(w);
  assert.ok(dock);
  assert.equal(dock.attrs.role, "toolbar");
  assert.equal(dock.attrs["aria-label"], "Tools");
  assert.equal(dock.style.zIndex, "100002");
  assert.deepEqual(dock.children.map((c) => c.attrs["data-section"] ?? "head"), ["head", "pinned", "insert", "arrange", "export", "view", "pens"]);
  assert.deepEqual(idsIn(dock, "pinned"), ["c.link", "c.fontup"]);
  assert.equal(buttons(dock, "plexus-dock-pen").length, 6);
  assert.equal(buttons(dock, "plexus-dock-more").length, 1);
  for (const b of dock.all().filter((c) => c.tag === "button")) assert.equal(b.attrs.tabindex, "-1");
  assert.equal(pointer(dock, "mousedown").defaultPrevented, true);
});

test("each section lists its commands with an icon and a title; a command the registry lacks is left out", () => {
  const { w } = world({ pins: [], settings: { toolsDock: "always" }, commands: SECTION_CMDS.filter((c) => c.id !== "pack.align.top") });
  const dock = dockOf(w);
  assert.equal(section(dock, "pinned"), undefined);
  assert.deepEqual(idsIn(dock, "arrange"), ["pack.align.left", "pack.align.centre", "pack.align.right", "pack.align.middle", "pack.align.bottom", "pack.spacing.space-evenly", "pack.layout.auto"]);
  const [first] = buttons(section(dock, "insert"), "plexus-dock-pin");
  const icon = first.children[0];
  assert.ok(icon.classes.has("plexus-dock-icon"));
  assert.match(icon.innerHTML, /^<svg/);
  assert.equal(first.attrs.title, undefined, "no native title when fast tip is attached");
  assert.equal(first.attrs["aria-label"], "Sticky note (Alt+S)");
  pointer(first, "focus");
  const tip = w.body.children.find((c) => c.classes.has("plexus-fast-tip"));
  assert.ok(tip && !tip.hidden, "fast tip appears on dock button focus");
  assert.equal(tip.all().find((n) => n.classes.has("plexus-fast-tip-name")).textContent, "Sticky note (Alt+S)");
  assert.equal(tip.all().find((n) => n.classes.has("plexus-fast-tip-desc")), undefined, "dock tip has no description");
  pointer(first, "blur");
  const right = buttons(section(dock, "arrange"), "plexus-dock-pin").find((b) => b.attrs["data-pin"] === "pack.align.right");
  assert.equal(right.children[0].style.transform, "scaleX(-1)");
});

test("a command without an icon or a group icon shows its letters instead", () => {
  const { w } = world({ pins: ["c.link"] });
  const dock = dockOf(w);
  const [pin] = buttons(dock, "plexus-dock-pin");
  assert.equal(pin.children[0].classes.has("plexus-dock-glyph"), true);
  assert.equal(pin.children[0].textContent, "LS");
});

test("an unknown pin id is dropped from the view and not from the stored list", () => {
  const { w } = world({ pins: ["gone", "c.link"] });
  const dock = dockOf(w);
  assert.deepEqual(buttons(dock, "plexus-dock-pin").map((b) => b.attrs["data-pin"]), ["c.link"]);
  assert.equal(w.settingsNow.toolbarPins, JSON.stringify(["gone", "c.link"]));
  assert.deepEqual(w.written, []);
});

test("auto shows the dock only when something is pinned; always shows it; off and view or zen mode never", () => {
  const none = world({ pins: [] });
  none.w.open();
  assert.equal(none.w.docks().length, 0);
  const always = world({ pins: [], settings: { toolsDock: "always" } });
  const dock = dockOf(always.w);
  assert.ok(dock);
  assert.equal(buttons(dock, "plexus-dock-pin").length, 0);
  assert.equal(buttons(dock, "plexus-dock-pen").length, 6);
  assert.equal(dock.children.some((c) => c.classes.has("plexus-dock-divider")), false);
  const off = world({ settings: { toolsDock: "off" } });
  off.w.open();
  assert.equal(off.w.docks().length, 0);
  for (const flag of ["viewModeEnabled", "zenModeEnabled"]) {
    const m = world({ settings: { toolsDock: "always" }, state: { [flag]: true } });
    m.w.open();
    assert.equal(m.w.docks().length, 0, flag);
  }
});

test("entering and leaving view mode removes and restores the dock", () => {
  const { w } = world();
  dockOf(w);
  w.patch({ viewModeEnabled: true });
  assert.equal(w.docks().length, 0);
  w.patch({ viewModeEnabled: false });
  assert.equal(w.docks().length, 1);
});

test("a pin runs its command on click", async () => {
  const { w } = world();
  const dock = dockOf(w);
  click(buttons(dock, "plexus-dock-pin")[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.ran, [["c.link", {}]]);
});

test("a pin that does not fit the selection is dimmed, says why in its title, and a click only toasts the reason", async () => {
  const { w } = world();
  const dock = dockOf(w);
  const [, fontUp] = buttons(dock, "plexus-dock-pin");
  assert.ok(fontUp.classes.has("plexus-dim"));
  assert.equal(fontUp.attrs["aria-disabled"], "true");
  assert.equal(fontUp.attrs.title, undefined);
  assert.equal(fontUp.attrs["aria-label"], "Font size up. Makes text bigger. Needs: select text");
  click(fontUp);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.ran, []);
  assert.equal(w.toasts.at(-1)[0], "Font size up: select text");
  w.setElements([el("a", { type: "text" })]);
  w.select(["a"]);
  w.patch({ selectedElementIds: { a: true } });
  assert.equal(buttons(w.docks()[0], "plexus-dock-pin")[1].classes.has("plexus-dim"), true);
});

test("a pin comes back to full strength when the selection fits", () => {
  const { w } = world();
  w.setElements([el("a", { type: "text" })]);
  const dock = dockOf(w);
  assert.equal(buttons(dock, "plexus-dock-pin")[1].classes.has("plexus-dim"), false);
});

test("Alt+click and right-click unpin: the new list is written, a toast offers Undo, and Undo pins it back in the same place", async () => {
  const { w } = world({ pins: ["c.link", "c.fontup", "c.any"] });
  const dock = dockOf(w);
  click(buttons(dock, "plexus-dock-pin")[1], { altKey: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.written.at(-1), ["toolbarPins", JSON.stringify(["c.link", "c.any"])]);
  const [message, opts] = w.toasts.at(-1);
  assert.equal(message, "Unpinned Font size up");
  assert.equal(opts.action.label, "Undo");
  assert.deepEqual(buttons(w.docks()[0], "plexus-dock-pin").map((b) => b.attrs["data-pin"]), ["c.link", "c.any"]);
  opts.action.run();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.written.at(-1), ["toolbarPins", JSON.stringify(["c.link", "c.fontup", "c.any"])]);
  assert.deepEqual(buttons(w.docks()[0], "plexus-dock-pin").map((b) => b.attrs["data-pin"]), ["c.link", "c.fontup", "c.any"]);
  const ctx = pointer(buttons(w.docks()[0], "plexus-dock-pin")[0], "contextmenu");
  assert.equal(ctx.defaultPrevented, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.written.at(-1), ["toolbarPins", JSON.stringify(["c.fontup", "c.any"])]);
  assert.equal(w.toasts.at(-1)[0], "Unpinned Link shapes to page");
});

test("position: a stored place is used, a bad value falls back to the right edge centred, and it is clamped into the window", () => {
  const stored = world();
  stored.w.store.set("plexus-tools-dock", JSON.stringify({ x: 300, y: 200, min: false }));
  const a = dockOf(stored.w);
  assert.deepEqual([a.style.left, a.style.top], ["300px", "200px"]);

  const bad = world();
  bad.w.store.set("plexus-tools-dock", "{{{");
  const b = dockOf(bad.w);
  assert.equal(b.style.left, `${1400 - 120 - 8}px`);
  assert.equal(b.style.top, `${Math.round((900 - 36) / 2)}px`);

  const off = world();
  off.w.store.set("plexus-tools-dock", JSON.stringify({ x: 9000, y: -50 }));
  const c = dockOf(off.w);
  assert.equal(c.style.left, `${1400 - 120 - 8}px`);
  assert.equal(c.style.top, "8px");
});

test("default spot: right edge, left of an open sidebar or Plexus panel, follows a resize, and a dragged place is kept", () => {
  const { w } = world();
  const dock = dockOf(w);
  assert.equal(dock.style.left, `${1400 - 120 - 8}px`);
  w.editorPanels[".sidebar"] = [{ left: 1100, top: 0, right: 1400, bottom: 900 }];
  w.docPanels[".plexus-sp"] = [{ left: 1000, top: 0, right: 1400, bottom: 900 }];
  w.win.dispatchEvent(new Event("resize"));
  assert.equal(dock.style.left, `${1000 - 120 - 8}px`);
  delete w.docPanels[".plexus-sp"];
  w.win.dispatchEvent(new Event("resize"));
  assert.equal(dock.style.left, `${1100 - 120 - 8}px`);
  w.win.innerWidth = 800;
  delete w.editorPanels[".sidebar"];
  w.win.dispatchEvent(new Event("resize"));
  assert.equal(dock.style.left, `${800 - 120 - 8}px`);

  const kept = world();
  kept.w.store.set("plexus-tools-dock", JSON.stringify({ x: 300, y: 200 }));
  const d = dockOf(kept.w);
  kept.w.docPanels[".plexus-sp"] = [{ left: 1000, top: 0, right: 1400, bottom: 900 }];
  kept.w.win.dispatchEvent(new Event("resize"));
  assert.equal(d.style.left, "300px");
});

test("a window resize clamps the dock back inside", () => {
  const { w } = world();
  w.store.set("plexus-tools-dock", JSON.stringify({ x: 1200, y: 100 }));
  const dock = dockOf(w);
  assert.equal(dock.style.left, "1200px");
  w.win.innerWidth = 600;
  w.win.dispatchEvent(new Event("resize"));
  assert.equal(dock.style.left, `${600 - 120 - 8}px`);
});

test("the grip drags with pointer capture, clamps, and stores the place on release", () => {
  const { w } = world();
  w.store.set("plexus-tools-dock", JSON.stringify({ x: 100, y: 100 }));
  const dock = dockOf(w);
  const grip = gripOf(dock);
  pointer(grip, "pointerdown", { pointerId: 7, button: 0, clientX: 110, clientY: 110 });
  assert.equal(grip.captured, 7);
  pointer(grip, "pointermove", { clientX: 210, clientY: 160 });
  assert.deepEqual([dock.style.left, dock.style.top], ["200px", "150px"]);
  pointer(grip, "pointermove", { clientX: -500, clientY: 5000 });
  assert.deepEqual([dock.style.left, dock.style.top], ["8px", `${900 - 36 - 8}px`]);
  pointer(grip, "pointerup", { clientX: 310, clientY: 260 });
  assert.equal(grip.captured, null);
  assert.deepEqual([dock.style.left, dock.style.top], ["300px", "250px"]);
  assert.deepEqual(JSON.parse(w.store.get("plexus-tools-dock")), { x: 300, y: 250, min: false });
  pointer(grip, "pointermove", { clientX: 10, clientY: 10 });
  assert.equal(dock.style.left, "300px");
});

test("a double-click on the grip collapses the panel to the grip and the Pinned row, and a second one expands it", () => {
  const { w } = world({ commands: SECTION_CMDS });
  const dock = dockOf(w);
  pointer(gripOf(dock), "dblclick");
  const small = w.docks()[0];
  assert.deepEqual(small.children.map((c) => c.attrs["data-section"] ?? "head"), ["head", "pinned"]);
  assert.equal(small.classes.has("plexus-dock-min"), true);
  assert.equal(JSON.parse(w.store.get("plexus-tools-dock")).min, true);
  pointer(gripOf(w.docks()[0]), "dblclick");
  assert.equal(buttons(w.docks()[0], "plexus-dock-pen").length, 6);
  assert.equal(JSON.parse(w.store.get("plexus-tools-dock")).min, false);
});

test("the collapse button does what the double-click does", () => {
  const { w } = world();
  const dock = dockOf(w);
  click(buttons(dock, "plexus-dock-fold")[0]);
  assert.equal(buttons(w.docks()[0], "plexus-dock-pen").length, 0);
  click(buttons(w.docks()[0], "plexus-dock-fold")[0]);
  assert.equal(buttons(w.docks()[0], "plexus-dock-pen").length, 6);
});

test("the close button hides the panel for the session whatever the setting says, and the toggle brings it back", async () => {
  const { w } = world({ settings: { toolsDock: "always" } });
  const dock = dockOf(w);
  click(buttons(dock, "plexus-dock-close")[0]);
  assert.equal(w.docks().length, 0);
  w.close();
  w.open();
  assert.equal(w.docks().length, 0);
  await pack.commands(w.env)[0].run();
  assert.equal(w.docks().length, 1);
});

test("the panel tells the document when it appears and when it goes away, so the toolbar's Tools button follows", () => {
  const { w, off } = world({ settings: { toolsDock: "always" } });
  const seen = [];
  w.doc.addEventListener("plexus-tools-dock", (e) => seen.push(e.detail.shown));
  const dock = dockOf(w);
  assert.ok(dock);
  assert.deepEqual(seen, [true]);
  click(buttons(dock, "plexus-dock-close")[0]);
  assert.deepEqual(seen, [true, false]);
  w.close();
  assert.deepEqual(seen, [true, false], "nothing to announce when no panel was showing");
  off();
});

test("a collapsed panel stays collapsed the next time it opens", () => {
  const { w } = world();
  w.store.set("plexus-tools-dock", JSON.stringify({ x: 50, y: 60, min: true }));
  const dock = dockOf(w);
  assert.equal(buttons(dock, "plexus-dock-pen").length, 0);
  assert.deepEqual(idsIn(dock, "pinned"), ["c.link", "c.fontup"]);
});

test("right-click on a section button pins it: it moves to Pinned and leaves its section; Undo moves it back", async () => {
  const { w } = world({ pins: ["c.link"], commands: SECTION_CMDS });
  const dock = dockOf(w);
  assert.ok(idsIn(dock, "insert").includes("note"));
  const target = buttons(section(dock, "insert"), "plexus-dock-pin").find((b) => b.attrs["data-pin"] === "note");
  const ctx = pointer(target, "contextmenu");
  assert.equal(ctx.defaultPrevented, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.written.at(-1), ["toolbarPins", JSON.stringify(["c.link", "note"])]);
  const now = w.docks()[0];
  assert.deepEqual(idsIn(now, "pinned"), ["c.link", "note"]);
  assert.equal(idsIn(now, "insert").includes("note"), false);
  const [message, opts] = w.toasts.at(-1);
  assert.equal(message, "Pinned note");
  opts.action.run();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(idsIn(w.docks()[0], "pinned"), ["c.link"]);
  assert.ok(idsIn(w.docks()[0], "insert").includes("note"));
});

test("right-click on a pinned button unpins it and the button goes back to its section", async () => {
  const { w } = world({ pins: ["note", "c.link"], commands: SECTION_CMDS });
  const dock = dockOf(w);
  assert.equal(idsIn(dock, "insert").includes("note"), false);
  pointer(buttons(section(dock, "pinned"), "plexus-dock-pin")[0], "contextmenu");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(idsIn(w.docks()[0], "pinned"), ["c.link"]);
  assert.ok(idsIn(w.docks()[0], "insert").includes("note"));
});

test("a section button whose command needs another selection is dimmed with the reason, and a click only toasts it", async () => {
  const cmds = [...SECTION_CMDS.filter((c) => c.id !== "stickyNote"), { id: "stickyNote", label: "Sticky note", when: { min: 1, types: ["text"] } }];
  const { w } = world({ pins: [], settings: { toolsDock: "always" }, commands: cmds });
  const dock = dockOf(w);
  const sticky = buttons(section(dock, "insert"), "plexus-dock-pin")[0];
  assert.ok(sticky.classes.has("plexus-dim"));
  assert.equal(sticky.attrs["aria-disabled"], "true");
  assert.equal(sticky.attrs.title, undefined);
  assert.match(sticky.attrs["aria-label"], /Needs: select text/);
  click(sticky);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.ran, []);
  assert.equal(w.toasts.at(-1)[0], "Sticky note: select text");
  const other = buttons(section(dock, "insert"), "plexus-dock-pin")[1];
  click(other);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.ran.map((r) => r[0]), ["note"]);
});

// ---- pens ----

function penWorld(extra = {}) {
  const r = world({ pins: [], settings: { toolsDock: "always" }, ...extra });
  let clock = 1000;
  r.w.win.performance = { now: () => clock };
  r.tick = (ms) => { clock += ms; };
  r.w.open();
  r.dock = () => r.w.docks()[0];
  r.pen = (id) => r.dock().all().find((c) => c.attrs["data-pen"] === id);
  return r;
}

test("pens: six built-in pens with round swatches, then More pens", () => {
  const { dock, pen } = penWorld();
  const pens = buttons(dock(), "plexus-dock-pen");
  assert.deepEqual(pens.map((p) => p.attrs["data-pen"]), ["fine", "pen", "marker", "brush", "pencil", "highlighter"]);
  const swatch = pen("highlighter").children[0];
  assert.equal(swatch.style.background, "#ffd43b");
  assert.equal(swatch.style.opacity, "0.4");
  assert.equal(swatch.style.height, "14px");
  assert.equal(swatch.style.width, "14px");
  assert.equal(pen("fine").attrs["aria-pressed"], "false");
  assert.equal(pen("marker").attrs.title, undefined);
  assert.match(pen("marker").attrs["aria-label"], /Marker \(width 4\)/);
});

test("pens: a click on a pen that is not active applies it at once and switches to freehand", () => {
  const r = penWorld();
  r.w.app.state.currentItemStrokeWidth = 3;
  r.w.app.state.currentItemOpacity = 90;
  r.w.app.state.currentItemStrokeColor = "#111111";
  click(r.pen("marker"));
  assert.deepEqual(r.w.app.tools, [{ type: "freedraw" }]);
  assert.equal(r.w.states.at(-1).currentItemStrokeWidth, 4);
  assert.equal(r.pen("marker").attrs["aria-pressed"], "true");
  assert.equal(r.w.timers.length, 0);
  r.w.change();
  assert.equal(r.pen("marker").attrs["aria-pressed"], "true");
  assert.equal(r.pen("fine").attrs["aria-pressed"], "false");
});

test("pens: a click on the active pen puts the earlier style back and stays on freehand", () => {
  const r = penWorld();
  r.w.app.state.currentItemStrokeWidth = 3;
  r.w.app.state.currentItemOpacity = 90;
  r.w.app.state.currentItemStrokeColor = "#111111";
  click(r.pen("marker"));
  r.w.change();
  r.tick(2000);
  click(r.pen("marker"));
  assert.deepEqual(r.w.states.at(-1), { currentItemStrokeWidth: 3, currentItemOpacity: 90, currentItemStrokeColor: "#111111" });
  assert.equal(r.w.app.state.activeTool.type, "freedraw");
  assert.equal(r.pen("marker").attrs["aria-pressed"], "false");
  assert.equal(r.w.app.tools.length, 1);
});

test("pens: a second click on the same pen inside 500 ms opens the pen list with it first and keeps the first click's effect", async () => {
  const r = penWorld();
  click(r.pen("marker"));
  r.w.change();
  r.tick(300);
  click(r.pen("marker"));
  await new Promise((res) => setTimeout(res, 0));
  assert.equal(r.w.picks.length, 1);
  assert.equal(r.w.picks[0].items[0].id, "marker");
  assert.equal(r.w.app.state.currentItemStrokeWidth, 4);
  assert.equal(r.w.app.state.activeTool.type, "freedraw");
});

test("pens: a second click after 500 ms is an ordinary click on the active pen", () => {
  const r = penWorld();
  click(r.pen("marker"));
  r.w.change();
  r.tick(501);
  click(r.pen("marker"));
  assert.equal(r.w.picks.length, 0);
  assert.equal(r.pen("marker").attrs["aria-pressed"], "false");
});

const INK = { id: "custom-ink", label: "Ink", strokeWidth: 3, opacity: 80, color: "#112233" };

test("pens: a saved pen comes first on the strip, ahead of the built-in ones, six in all", () => {
  const r = world({ pins: [], settings: { toolsDock: "always" } });
  r.w.store.set("plexus-pens", JSON.stringify([INK]));
  r.w.open();
  const ids = buttons(r.w.docks()[0], "plexus-dock-pen").map((c) => c.attrs["data-pen"]);
  assert.deepEqual(ids, ["custom-ink", "fine", "pen", "marker", "brush", "pencil"]);
});

test("pens: a quick second click on a saved pen opens its settings form and saves the change", async () => {
  const r = world({ pins: [], settings: { toolsDock: "always" } });
  let clock = 1000;
  r.w.win.performance = { now: () => clock };
  r.w.store.set("plexus-pens", JSON.stringify([INK]));
  r.w.open();
  const ink = () => r.w.docks()[0].all().find((c) => c.attrs["data-pen"] === "custom-ink");
  click(ink());
  r.w.change();
  clock += 200;
  r.w.answers.push({ name: "Ink two", width: 5, opacity: 70, colour: "#abcdef" });
  click(ink());
  await new Promise((res) => setTimeout(res, 0));
  assert.equal(r.w.forms[0].title, "Pen settings");
  assert.deepEqual(r.w.forms[0].fields.map((f) => f.key), ["name", "width", "opacity", "colour"]);
  assert.deepEqual(JSON.parse(r.w.store.get("plexus-pens")), [{ id: "custom-ink", label: "Ink two", strokeWidth: 5, opacity: 70, color: "#abcdef" }]);
  assert.equal(r.w.toasts.at(-1)[0], "Saved pen Ink two");
  assert.equal(r.w.app.state.currentItemStrokeWidth, 5);
});

test("pens: a bad name or colour in the settings form saves nothing", async () => {
  const { penControls } = await import("../src/packs/pens.js");
  const r = world({ pins: [], settings: { toolsDock: "always" } });
  r.w.store.set("plexus-pens", JSON.stringify([INK]));
  const controls = penControls(r.w.env);
  for (const answer of [{ name: "  ", width: 5, opacity: 70, colour: "" }, { name: "Fine liner", width: 5, opacity: 70, colour: "" }, { name: "Ok", width: 5, opacity: 70, colour: "red" }]) {
    r.w.answers.push(answer);
    await controls.settings(r.w.ed, "custom-ink");
  }
  assert.equal(JSON.parse(r.w.store.get("plexus-pens"))[0].label, "Ink");
  assert.deepEqual(r.w.toasts.map((t) => t[0]), ["Give the pen a name", "That name belongs to a built-in pen", "Use a colour like #e03131, or leave it blank"]);
});

test("pens: More pens opens the existing pen list; choosing one applies it", async () => {
  const r = penWorld();
  r.w.answers.push("brush");
  click(buttons(r.dock(), "plexus-dock-more")[0]);
  await new Promise((res) => setTimeout(res, 0));
  assert.equal(r.w.picks[0].title, "Pen preset");
  assert.equal(r.w.app.state.currentItemStrokeWidth, 8);
  assert.deepEqual(r.w.app.tools, [{ type: "freedraw" }]);
});

test("pens: switching to another tool clears the pressed mark", () => {
  const r = penWorld();
  click(r.pen("pen"));
  r.w.change();
  assert.equal(r.pen("pen").attrs["aria-pressed"], "true");
  r.w.patch({ activeTool: { type: "selection" } });
  assert.equal(r.pen("pen").attrs["aria-pressed"], "false");
});

// ---- toggle, speed, cleanup ----

test("the toggle command shows or hides the panel at once whatever the setting says, and writes nothing", async () => {
  for (const mode of ["auto", "always", "off"]) {
    const { w } = world({ pins: [], settings: { toolsDock: mode } });
    w.open();
    const [toggle] = pack.commands(w.env);
    const startedShown = w.docks().length === 1;
    await toggle.run();
    assert.equal(w.docks().length, startedShown ? 0 : 1, mode);
    await toggle.run();
    assert.equal(w.docks().length, startedShown ? 1 : 0, mode);
    assert.deepEqual(w.written, [], mode);
    assert.deepEqual(w.toasts, [], mode);
  }
});

test("the toggle keeps its choice across drawings for the session; view mode still hides the panel and says so", async () => {
  const { w } = world({ pins: [], settings: { toolsDock: "off" } });
  w.open();
  await pack.commands(w.env)[0].run();
  assert.equal(w.docks().length, 1);
  w.close();
  w.open();
  assert.equal(w.docks().length, 1);
  w.patch({ viewModeEnabled: true });
  assert.equal(w.docks().length, 0);
  w.patch({ viewModeEnabled: false });
  assert.equal(w.docks().length, 1);
  await pack.commands(w.env)[0].run();
  assert.equal(w.docks().length, 0);
  w.patch({ viewModeEnabled: true });
  await pack.commands(w.env)[0].run();
  assert.equal(w.docks().length, 0);
  assert.equal(w.toasts.at(-1)[0], "Tools panel on");
});

test("without a running panel the toggle flips the setting and says what it did", async () => {
  const none = world({ pins: [] });
  const env = { ...none.w.env };
  const [toggle] = pack.commands(env);
  await toggle.run();
  assert.deepEqual(none.w.written.at(-1), ["toolsDock", "always"]);
  assert.equal(none.w.toasts.at(-1)[0], "Tools panel on");
  await toggle.run();
  assert.deepEqual(none.w.written.at(-1), ["toolsDock", "off"]);
  assert.equal(none.w.toasts.at(-1)[0], "Tools panel off");
  env.setSetting = async () => false;
  await toggle.run();
  assert.equal(none.w.toasts.at(-1)[0], "Could not change that setting");
});

test("the dock does not rebuild its nodes for events that change nothing it shows", () => {
  const { w } = world();
  const dock = dockOf(w);
  const first = dock.children.slice();
  for (let i = 0; i < 100; i += 1) { w.app.state = { ...w.app.state, scrollX: i }; w.change(); w.scroll(); }
  w.patch({ cursorButton: "down" });
  w.patch({ cursorButton: "up" });
  assert.deepEqual(w.docks()[0].children, first);
  assert.equal(w.timers.length, 0);
});

test("closing the editor removes the dock; cleanup leaves no node, timer or listener", () => {
  const { w, off } = world();
  dockOf(w);
  w.close();
  assert.equal(w.docks().length, 0);
  w.open();
  assert.equal(w.docks().length, 1);
  off();
  assert.equal(w.body.children.length, 0);
  assert.equal(w.timers.length, 0);
  assert.equal(w.handlerCount(), 0);
  assert.equal(w.winListeners.get("resize"), 0);
});

test("a setting change while the editor is open updates the dock", async () => {
  const { w } = world({ pins: ["c.link"] });
  dockOf(w);
  await w.env.setSetting("toolbarPins", JSON.stringify(["c.link", "c.any"]));
  assert.equal(buttons(w.docks()[0], "plexus-dock-pin").length, 2);
  await w.env.setSetting("toolsDock", "off");
  assert.equal(w.docks().length, 0);
});

test("mousedown is prevented on the panel, a pin, a pen, the grip, the head buttons and More; pointerdown is not", () => {
  const { w } = world({ pins: ["c.link"], settings: { toolsDock: "always" } });
  const dock = dockOf(w);
  const targets = [dock, gripOf(dock), ...dock.all().filter((c) => c.tag === "button")];
  assert.ok(targets.some((t) => t.classes?.has("plexus-dock-pen")));
  assert.ok(targets.some((t) => t.classes?.has("plexus-dock-more")));
  assert.ok(targets.some((t) => t.classes?.has("plexus-dock-close")));
  for (const t of targets) assert.equal(pointer(t, "mousedown").defaultPrevented, true);
  assert.equal(pointer(gripOf(dock), "pointerdown", { pointerId: 1, button: 0 }).defaultPrevented, false);
});

test("a pen click puts focus back on the canvas container", () => {
  const r = penWorld();
  r.w.doc.activeElement = r.w.body;
  click(r.pen("marker"));
  assert.equal(r.w.container.focused.length, 1);
  assert.deepEqual(r.w.container.focused[0], { preventScroll: true });
  assert.equal(r.w.doc.activeElement, r.w.container);
});

test("a pin click refocuses after the command finishes, not while a dialog is open or an input holds focus", async () => {
  const { w } = world({ pins: ["c.link"] });
  const dock = dockOf(w);
  const pin = buttons(dock, "plexus-dock-pin")[0];
  w.doc.activeElement = w.body;
  click(pin);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.container.focused.length, 1);
  w.doc.dialog = { open: true };
  click(pin);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.container.focused.length, 1);
  w.doc.dialog = null;
  w.doc.activeElement = { tag: "input" };
  click(pin);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.container.focused.length, 1);
});

test("a full-screen drawing that leaves room for the right sidebar keeps the dock inside the drawing", () => {
  const { w } = world();
  w.store.set("plexus-tools-dock", JSON.stringify({ x: 1200, y: 100 }));
  let room = false;
  w.container.closest = (sel) => (room && sel.includes("[data-plexus-fs-room]") ? { getBoundingClientRect: () => ({ left: 0, top: 0, right: 700, bottom: 900, width: 700, height: 900 }) } : null);
  const dock = dockOf(w);
  assert.equal(dock.style.left, "1200px");
  room = true;
  w.win.dispatchEvent(new Event("resize"));
  assert.equal(dock.style.left, `${700 - 120 - 8}px`);

  const fresh = world();
  fresh.w.container.closest = (sel) => (sel.includes("[data-plexus-fs-room]") ? { getBoundingClientRect: () => ({ left: 0, top: 0, right: 900, bottom: 900, width: 900, height: 900 }) } : null);
  assert.equal(dockOf(fresh.w).style.left, `${900 - 120 - 8}px`);
});
