import assert from "node:assert/strict";
import test from "node:test";

import * as canvasprefs from "../src/packs/canvasprefs.js";
import * as toolsdock from "../src/packs/toolsdock.js";
import * as text from "../src/packs/text.js";
import { applies, whyNot } from "../src/model/command-rank.js";
import { createToolsDock } from "../src/view/tools-dock.js";
import { FakeEl, el, makeWorld, pointer } from "./sbar-world.js";

// ---- D5: the dock view forgets the listeners of the buttons it replaces
class CountEl extends FakeEl {
  addEventListener(type, fn, opts) { CountEl.live += 1; super.addEventListener(type, fn, opts); }
  removeEventListener(type, fn, opts) { CountEl.live -= 1; super.removeEventListener(type, fn, opts); }
}
CountEl.live = 0;

test("D5: after ten renders the dock holds as many listeners as after one; remove drops them all", () => {
  CountEl.live = 0;
  const doc = { createElement: (tag) => new CountEl(tag) };
  const dock = createToolsDock({ doc, win: {} });
  const view = {
    minimised: false, morePens: true,
    sections: [{ id: "pinned", title: "Pinned", buttons: [{ id: "a", icon: null, glyph: "A", title: "A", dim: false, pinned: true }, { id: "b", icon: "link", glyph: "", title: "B", dim: false, pinned: true }] }],
    pens: [{ id: "p", title: "P", swatch: { thickness: 2, color: "#000", opacity: 1 }, pressed: false }],
  };
  dock.render(view);
  const afterOne = CountEl.live;
  assert.ok(afterOne > 0);
  for (let i = 0; i < 9; i += 1) dock.render(view);
  assert.equal(CountEl.live, afterOne);
  dock.render({ ...view, minimised: true });
  assert.ok(CountEl.live < afterOne);
  dock.remove();
  assert.equal(CountEl.live, 1); // the root's own mousedown guard, which never changed
});

// ---- D5 and D8: the pack
const CMDS = [
  { id: "c.link", label: "Link shapes to page…", when: { min: 1 } },
  { id: "c.any", label: "Sticky note", when: "any" },
];
function world(extra = {}) {
  const w = makeWorld({ elements: [el("a", { type: "rectangle" })], selected: ["a"], commands: CMDS, settings: { toolbarPins: JSON.stringify(["c.link"]) }, ...extra });
  return w;
}

test("D5: pointerenter with an unchanged selection never walks the scene again", () => {
  const w = world();
  let walks = 0;
  const live = w.env.live;
  w.env.live = (...a) => { walks += 1; return live(...a); };
  const off = toolsdock.setup(w.env);
  w.open();
  const dock = w.docks()[0];
  const first = walks;
  assert.ok(first >= 1);
  for (let i = 0; i < 10; i += 1) pointer(dock, "pointerenter");
  assert.equal(walks, first);
  w.select(["a", "a2"]);
  assert.ok(walks > first);
  off();
});

// ---- D8: the dock follows the side panel through a ResizeObserver
function fakeObservers(win) {
  const made = [];
  win.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.targets = []; this.disconnected = false; made.push(this); }
    observe(t) { this.targets.push(t); }
    disconnect() { this.disconnected = true; }
  };
  return made;
}

test("D8: a ResizeObserver on the outer container moves a default-placed dock left of a new panel", () => {
  const w = world();
  const made = fakeObservers(w.win);
  const outer = new FakeEl("div");
  w.container.closest = (sel) => (sel === ".excalidraw-outer-container" ? outer : null);
  const off = toolsdock.setup(w.env);
  w.open();
  const dock = w.docks()[0];
  assert.equal(dock.style.left, `${1400 - 120 - 8}px`);
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].targets, [outer]);
  w.docPanels[".plexus-sp"] = [{ left: 1080, top: 0, right: 1400, bottom: 900 }];
  made[0].cb();
  assert.equal(dock.style.left, `${1080 - 120 - 8}px`);
  delete w.docPanels[".plexus-sp"];
  made[0].cb();
  assert.equal(dock.style.left, `${1400 - 120 - 8}px`);
  off();
  assert.equal(made[0].disconnected, true);
});

test("D8: a user-placed dock keeps its x; closing the editor disconnects; no observer is fine", () => {
  const w = world();
  const made = fakeObservers(w.win);
  w.store.set("plexus-tools-dock", JSON.stringify({ x: 300, y: 200 }));
  const off = toolsdock.setup(w.env);
  w.open();
  const dock = w.docks()[0];
  w.docPanels[".plexus-sp"] = [{ left: 1080, top: 0, right: 1400, bottom: 900 }];
  made[0].cb();
  assert.equal(dock.style.left, "300px");
  w.close();
  assert.equal(made[0].disconnected, true);
  off();

  const bare = world();
  const offBare = toolsdock.setup(bare.env);
  assert.doesNotThrow(() => bare.open());
  offBare();
});

// ---- D6: font size rows apply to a text or a box that has a label
test("D6: the six font rows count a selected box with a label, not a plain box", () => {
  const rows = text.commands({}).filter((r) => r.id.startsWith("font-"));
  assert.equal(rows.length, 6);
  const box = { id: "c", type: "rectangle", boundElements: [{ id: "t", type: "text" }] };
  const bare = { id: "d", type: "rectangle", boundElements: [] };
  const t = { id: "t", type: "text" };
  const sel = (els) => ({ open: true, count: els.length, selected: els, byType: Object.fromEntries(els.map((e) => [e.type, 1])) });
  for (const row of rows) {
    assert.equal(applies(row.when, sel([box])), "yes", row.id);
    assert.equal(applies(row.when, sel([t])), "yes", row.id);
    assert.equal(applies(row.when, sel([bare])), "no", row.id);
    assert.ok(whyNot(row.when, sel([bare])).length <= 28, row.id);
  }
});

// ---- D7: persist waits for the write
test("D7: a write that resolves false keeps the session value and says so; one that resolves true drops it", async () => {
  canvasprefs.resetSessionOverrides();
  const toasts = [];
  const settings = {};
  let result = false;
  const env = {
    settings: () => settings,
    setSetting: (id, value) => Promise.resolve().then(() => { if (result) settings[id] = value; return result; }),
    toast: (m) => toasts.push(m),
  };
  const row = canvasprefs.commands(env).find((r) => r.id === "fit-on-resize");
  await row.run();
  assert.match(toasts.at(-1), /Fit on resize: on.*until Roam reloads/);
  await row.run();
  assert.match(toasts.at(-1), /Fit on resize: off/);
  canvasprefs.resetSessionOverrides();
  result = true;
  await row.run();
  assert.equal(toasts.at(-1), "Fit on resize: on");
  assert.equal(settings["fit-on-resize"], true);
  canvasprefs.resetSessionOverrides();
});
