import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import * as pack from "../src/packs/selectionbar.js";
import { el, makeWorld, pointer, click } from "./sbar-world.js";
import { measureObstacles } from "../src/view/selection-bar.js";

const LINK = { id: "pack.links.link-page", label: "Link shapes to page…", hint: "Links shapes to a page", when: { min: 1 } };

function world(extra = {}) {
  const w = makeWorld({ elements: [el("a"), el("b", { x: 300 })], selected: ["a"], commands: [LINK], ...extra });
  const off = pack.setup(w.env);
  return { w, off };
}
const showBar = (w) => { w.open(); w.runTimers(); return w.bars()[0]; };

test("pack shape: id, group and one toggle command with when and hint", () => {
  const { w } = world();
  assert.equal(pack.id, "selectionbar");
  assert.equal(pack.group, "Select and view");
  const rows = pack.commands(w.env);
  assert.deepEqual(rows.map((r) => r.id), ["toggle"]);
  assert.equal(rows[0].label, "Selection bar");
  assert.equal(rows[0].when, "any");
  assert.ok(rows[0].hint.length <= 60);
  assert.doesNotThrow(() => pack.commands({}));
});

test("the bar appears only after the 150 ms settle, with a toolbar role, no focus and the default actions then More", () => {
  const { w, off } = world();
  w.open();
  assert.equal(w.bars().length, 0);
  assert.equal(w.timers.length, 1);
  assert.equal(w.timers[0].ms, 150);
  w.runTimers();
  const [bar] = w.bars();
  assert.ok(bar);
  assert.equal(bar.attrs.role, "toolbar");
  assert.equal(bar.attrs["aria-label"], "Selection actions");
  assert.equal(bar.style.zIndex, "100002");
  assert.deepEqual(bar.children.map((b) => b.textContent), ["Link page", ""]);
  for (const b of bar.children) assert.equal(b.attrs.tabindex, "-1");
  assert.equal(bar.children[1].attrs.title, "More commands for this selection");
  assert.equal(pointer(bar, "mousedown").defaultPrevented, true);
  off();
});

test("provider actions come first, then pinned commands that fit, then defaults, at most five buttons and More", () => {
  const cmds = [
    LINK,
    { id: "pin.one", label: "Pinned one", when: { min: 1 } },
    { id: "pin.img", label: "Pinned image", when: { min: 1, types: ["image"] } },
    { id: "pack.connectors.nextStep", label: "Add next step…", when: { min: 1 } },
    { id: "pack.style.change-shape", label: "Change shape…" },
    { id: "pack.cards.addNote", label: "Add note behind shape…", when: { min: 1 } },
  ];
  const { w } = world({ commands: cmds, settings: { toolbarPins: JSON.stringify(["pin.img", "pin.one"]) } });
  w.env.selectionActions.add(() => [{ id: "prov.1", label: "Provided", title: "From a provider", run: () => {} }, { id: "prov.2", label: "Second", run: () => {} }]);
  const bar = showBar(w);
  assert.deepEqual(bar.children.map((b) => b.textContent), ["Provided", "Second", "Pinned one", "Next step", "Change shape", ""]);
  assert.equal(bar.children[0].attrs.title, "From a provider");
});

test("a click runs the command with an empty context, leaves the selection alone and keeps the bar", async () => {
  const { w } = world();
  const bar = showBar(w);
  const before = w.app.state.selectedElementIds;
  const e = click(bar.children[0]);
  assert.equal(e.defaultPrevented, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.ran, [["pack.links.link-page", {}]]);
  assert.equal(w.app.state.selectedElementIds, before);
  assert.equal(w.bars().length, 1);
  assert.equal(w.bars()[0].children.length, 2);
});

test("a rejecting or throwing action does not escape", async () => {
  const { w } = world();
  w.env.selectionActions.add(() => [{ id: "bad", label: "Bad", run: () => { throw new Error("boom"); } }, { id: "late", label: "Late", run: async () => { throw new Error("later"); } }]);
  const bar = showBar(w);
  const warn = console.warn;
  console.warn = () => {};
  try {
    click(bar.children[0]);
    click(bar.children[1]);
    await new Promise((r) => setTimeout(r, 0));
  } finally { console.warn = warn; }
  assert.equal(w.bars().length, 1);
});

test("More calls the command list when the host has one, else falls back to a pick of the commands", async () => {
  const { w } = world();
  let opened = 0;
  w.env.openCommands = () => { opened += 1; };
  click(showBar(w).children.at(-1));
  assert.equal(opened, 1);
  const f = world();
  delete f.w.env.openCommands;
  f.w.answers.push("pack.links.link-page");
  click(showBar(f.w).children.at(-1));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(f.w.picks.length, 1);
  assert.deepEqual(f.w.ran, [["pack.links.link-page", {}]]);
});

for (const [name, cfg] of Object.entries({
  "the setting is off": { settings: { selectionBar: false } },
  "the tool is not the selection tool": { state: { activeTool: { type: "freedraw" } } },
  "view mode is on": { state: { viewModeEnabled: true } },
  "zen mode is on": { state: { zenModeEnabled: true } },
  "the pointer is down": { state: { cursorButton: "down" } },
  "an element is being dragged": { state: { selectedElementsAreBeingDragged: true } },
  "an element is being resized": { state: { isResizing: true } },
  "an element is being rotated": { state: { isRotating: true } },
  "text is being edited": { state: { editingTextElement: { id: "t" } } },
  "nothing is selected": { selected: [] },
})) {
  test(`no bar when ${name}`, () => {
    const { w } = world(cfg);
    w.open();
    w.runTimers();
    assert.equal(w.bars().length, 0);
  });
}

test("no bar while a Plexus dialog or list is open", () => {
  const { w } = world();
  w.doc.dialog = { open: true };
  w.open();
  w.runTimers();
  assert.equal(w.bars().length, 0);
});

test("a selection change takes the bar away at once and a new one comes back after the settle delay", () => {
  const { w } = world();
  showBar(w);
  w.select(["b"]);
  assert.equal(w.bars().length, 0);
  w.runTimers();
  assert.equal(w.bars().length, 1);
  w.select([]);
  assert.equal(w.bars().length, 0);
  assert.equal(w.timers.length, 0);
});

test("a tool change hides the bar at once; choosing the selection tool again brings it back", () => {
  const { w } = world();
  showBar(w);
  w.patch({ activeTool: { type: "rectangle" } });
  assert.equal(w.bars().length, 0);
  assert.equal(w.timers.length, 0);
  w.patch({ activeTool: { type: "selection" } });
  w.runTimers();
  assert.equal(w.bars().length, 1);
});

test("pointer down on the canvas hides the bar at once; pointer up brings it back after the delay; a press on the bar does nothing", () => {
  const { w } = world();
  const bar = showBar(w);
  const down = new Event("pointerdown");
  Object.defineProperty(down, "target", { value: {} });
  w.doc.dispatchEvent(down);
  assert.equal(w.bars().length, 0);
  w.doc.dispatchEvent(new Event("pointerup"));
  assert.equal(w.timers.length, 1);
  w.runTimers();
  assert.equal(w.bars().length, 1);
});

test("a press on the bar itself is not a canvas press", () => {
  const { w } = world();
  const bar = showBar(w);
  const down = new Event("pointerdown");
  Object.defineProperty(down, "target", { value: bar.children[0] });
  w.doc.dispatchEvent(down);
  assert.equal(w.bars().length, 1);
});

test("a drag changes the flags: the bar is gone while dragging and back after the drop at the new place", () => {
  const { w } = world();
  const bar = showBar(w);
  const top = bar.style.top;
  w.patch({ selectedElementsAreBeingDragged: true, cursorButton: "down" });
  assert.equal(w.bars().length, 0);
  w.setElements([el("a", { y: 400 }), el("b", { x: 300 })]);
  w.patch({ selectedElementsAreBeingDragged: false, cursorButton: "up" });
  w.runTimers();
  const [again] = w.bars();
  assert.ok(again);
  assert.notEqual(again.style.top, top);
});

test("the bar sits above the selection and below it when there is no room", () => {
  const { w } = world();
  assert.equal(showBar(w).style.transform, "translate(-50%, -100%)");
  const f = world({ elements: [el("a", { y: 10 })] });
  assert.equal(showBar(f.w).style.transform, "translate(-50%, 0)");
});

test("scroll and zoom move the bar, at most once per animation frame, and the bounds are not recomputed", () => {
  const { w } = world();
  const frames = [];
  w.win.requestAnimationFrame = (fn) => { frames.push(fn); return frames.length; };
  w.win.cancelAnimationFrame = () => {};
  const bar = showBar(w);
  let scans = 0;
  const live = w.env.live;
  w.env.live = (app) => { scans += 1; return live(app); };
  const top = bar.style.top;
  w.app.state.scrollY = -60;
  w.scroll();
  w.scroll();
  w.scroll();
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.notEqual(bar.style.top, top);
  assert.equal(scans, 0);
  w.app.state.zoom = { value: 2 };
  w.scroll();
  frames.shift()();
  assert.equal(scans, 0);
});

test("the bar fades after four seconds and returns on hover", () => {
  const { w } = world();
  const bar = showBar(w);
  assert.equal(w.timers.at(-1).ms, 4000);
  w.runTimers();
  assert.ok(bar.classes.has("plexus-faded"));
  bar.dispatchEvent(new Event("pointerenter"));
  assert.ok(!bar.classes.has("plexus-faded"));
  bar.dispatchEvent(new Event("pointerleave"));
  assert.equal(w.timers.length, 1);
});

test("closing the editor removes the bar and any waiting timer", () => {
  const { w } = world();
  showBar(w);
  w.close();
  assert.equal(w.bars().length, 0);
  assert.equal(w.timers.length, 0);
  const f = world();
  f.w.open();
  f.w.close();
  assert.equal(f.w.timers.length, 0);
});

test("cleanup leaves no node, timer or listener", () => {
  const { w, off } = world();
  showBar(w);
  w.select(["b"]);
  off();
  assert.equal(w.body.children.length, 0);
  assert.equal(w.timers.length, 0);
  assert.equal(w.handlerCount(), 0);
  assert.equal(w.listeners.get("pointerdown"), 0);
  assert.equal(w.listeners.get("pointerup"), 0);
});

test("the toggle command stores the opposite of the current value and says which", async () => {
  const { w } = world();
  const [toggle] = pack.commands(w.env);
  await toggle.run();
  assert.deepEqual(w.written.at(-1), ["selectionBar", false]);
  assert.equal(w.toasts.at(-1)[0], "Selection bar off");
  await toggle.run();
  assert.deepEqual(w.written.at(-1), ["selectionBar", true]);
  assert.equal(w.toasts.at(-1)[0], "Selection bar on");
  w.env.setSetting = async () => false;
  await toggle.run();
  assert.equal(w.toasts.at(-1)[0], "Could not change that setting");
});

test("two listeners share one editor subscription", async () => {
  const { w } = world();
  const dock = await import("../src/packs/toolsdock.js");
  const offDock = dock.setup(w.env);
  w.open();
  assert.equal(w.handlerCount(), 4);
  offDock();
  assert.equal(w.handlerCount(), 4);
});

test("the change listener does constant work: 1,000 events on the same selection of 200 in a 5,000 element scene stay under 20 ms", () => {
  const elements = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, { x: (i % 100) * 60, y: Math.floor(i / 100) * 50 }));
  const ids = elements.slice(0, 200).map((e) => e.id);
  const w = makeWorld({ elements, selected: ids, commands: [LINK] });
  let scans = 0;
  const live = w.env.live;
  w.env.live = (app) => { scans += 1; return live(app); };
  pack.setup(w.env);
  w.open();
  w.runTimers();
  assert.equal(w.bars().length, 1);
  const scansBefore = scans;
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    for (let i = 0; i < 1000; i += 1) w.change();
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(20), `took ${best} ms`);
  assert.equal(scans, scansBefore);
  assert.equal(w.timers.length, 1);
});

test("a changed object with the same ids does not rebuild the bar or restart the delay either", () => {
  const w = makeWorld({ elements: [el("a")], selected: ["a"], commands: [LINK] });
  pack.setup(w.env);
  const bar = showBar(w);
  for (let i = 0; i < 50; i += 1) { w.app.state = { ...w.app.state, selectedElementIds: { a: true } }; w.change(); }
  assert.equal(w.bars()[0], bar);
  assert.equal(w.timers.length, 1);
});

test("mousedown is prevented on the bar, its buttons and More, and pointerdown is left alone", () => {
  const { w } = world();
  const bar = showBar(w);
  for (const target of [bar, ...bar.children]) assert.equal(pointer(target, "mousedown").defaultPrevented, true);
  assert.equal(pointer(bar.children[0], "pointerdown").defaultPrevented, false);
});

test("after an action finishes the canvas container gets focus back", async () => {
  const { w } = world();
  const bar = showBar(w);
  w.doc.activeElement = w.body;
  click(bar.children[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.container.focused.length, 1);
  assert.deepEqual(w.container.focused[0], { preventScroll: true });
  assert.equal(w.doc.activeElement, w.container);
});

test("focus goes through app.focusContainer when the editor has it; a button holding focus counts as ours", async () => {
  const { w } = world();
  let called = 0;
  w.app.focusContainer = () => { called += 1; };
  const bar = showBar(w);
  w.doc.activeElement = bar;
  click(bar.children[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(called, 1);
  assert.equal(w.container.focused.length, 0);
});

test("focus stays put when a dialog is open, an input holds it, or another drawing is active", async () => {
  const { w } = world();
  const bar = showBar(w);
  w.doc.dialog = { open: true };
  click(bar.children[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.container.focused.length, 0);
  w.doc.dialog = null;
  w.doc.activeElement = { tag: "input" };
  click(bar.children[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.container.focused.length, 0);
  w.doc.activeElement = null;
  const real = w.env.editor;
  w.env.editor = () => ({ app: {}, drawingUid: "other" });
  click(bar.children[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.container.focused.length, 0);
  w.env.editor = real;
});

test("the bar moves out from under the panels: below, then shifted right, else today's spot", () => {
  const near = world();
  near.w.editorPanels[".App-menu_top .Island"] = [{ left: 0, top: 0, right: 1000, bottom: 100 }];
  const below = showBar(near.w);
  assert.deepEqual([below.style.left, below.style.top, below.style.transform], ["125px", "148px", "translate(-50%, 0)"]);

  const left = world();
  left.w.editorPanels[".App-menu__left .Island"] = [{ left: 40, top: 40, right: 400, bottom: 200 }];
  const shifted = showBar(left.w);
  assert.deepEqual([shifted.style.left, shifted.style.top, shifted.style.transform], ["468px", "92px", "translate(-50%, -100%)"]);

  const boxed = world();
  boxed.w.docPanels[".plexus-toolbar"] = [{ left: 0, top: 0, right: 1400, bottom: 900 }];
  const kept = showBar(boxed.w);
  assert.deepEqual([kept.style.left, kept.style.top, kept.style.transform], ["125px", "92px", "translate(-50%, -100%)"]);

  const free = world();
  const plain = showBar(free.w);
  assert.deepEqual([plain.style.left, plain.style.top], ["125px", "92px"]);
});

test("hidden panels (zero size) are ignored when measuring", () => {
  const { w } = world();
  w.editorPanels[".App-menu__left .Island"] = [{ left: 40, top: 40, right: 40, bottom: 40 }];
  assert.deepEqual([showBar(w).style.left, showBar(w).style.top], ["125px", "92px"]);
});

test("measureObstacles reads the properties panel, the top-right island, the minimap and the breadcrumbs", () => {
  const box = (left, top, right, bottom) => ({ getBoundingClientRect: () => ({ left, top, right, bottom, width: right - left, height: bottom - top }) });
  const table = (rows) => ({ querySelectorAll: (sel) => rows[sel] ?? [] });
  const root = table({ ".Island.App-menu__left": [box(14, 66, 189, 601)], ".layer-ui__wrapper__top-right": [box(829, 14, 1082, 50)], ".App-menu__left .Island": [] });
  const doc = table({ ".plexus-minimap": [box(923, 58, 1083, 168)], ".plexus-crumbs": [box(8, 48, 300, 70), box(0, 0, 0, 0)] });
  const got = measureObstacles({ doc, root });
  assert.deepEqual(got.map((r) => [r.left, r.top]), [[14, 66], [829, 14], [923, 58], [8, 48]]);
});

test("in a full-screen drawing that leaves room for the right sidebar, the bar stays left of the drawing's right edge", () => {
  const spots = [];
  for (const room of [false, true]) {
    const w = makeWorld({ elements: [el("a", { x: 880, y: 400 })], selected: ["a"], commands: [LINK] });
    w.container.closest = (sel) => (room && sel.includes("[data-plexus-fs-room]") ? { getBoundingClientRect: () => ({ left: 0, top: 0, right: 700, bottom: 900, width: 700, height: 900 }) } : null);
    pack.setup(w.env);
    spots.push(parseFloat(showBar(w).style.left));
  }
  assert.ok(spots[0] > 700, `window clamp ${spots[0]}`);
  assert.ok(spots[1] < 700, `room clamp ${spots[1]}`);
});
