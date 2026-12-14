import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import * as toolsdock from "../src/packs/toolsdock.js";
import { openSidePanel } from "../src/view/side-panel.js";
import { createToolsPopout } from "../src/view/tools-dock.js";
import {
  GRID_SECTIONS,
  RAIL_PRIMARY_IDS,
  buildQuickGridSections,
  buildRailGroups,
  popoutPosition,
} from "../src/model/tools-dock-tools.js";
import { commandIcon, iconTransform } from "../src/model/command-icons.js";
import { click, el, makeWorld, pointer } from "./sbar-world.js";

const GRID_AND_RAIL_CMDS = [
  { id: "pack.files.insert-file", label: "Insert file…", group: "Insert", when: "any" },
  { id: "embed", label: "Embed page or block", group: "Insert", when: "any" },
  { id: "pack.browser.browse", label: "Browse…", group: "Browse", when: "any" },
  { id: "stickyNote", label: "Sticky note", group: "Insert", when: "any" },
  { id: "note", label: "Note card", group: "Cards", when: "any" },
  { id: "insertImage", label: "Insert image", group: "Insert", when: "any" },
  { id: "pack.svg.insertIcon", label: "Insert icon…", group: "Insert", when: "any" },
  { id: "pack.extras.latex", label: "LaTeX formula…", group: "Insert", when: "any" },
  { id: "exportDrawing", label: "Export PNG", group: "Export", when: "any" },
  { id: "pack.options.export-svg", label: "Export SVG", group: "Export", when: "any" },
  { id: "copyMarkdown", label: "Copy Markdown", group: "Export", when: "any" },
  { id: "pack.gestures.find", label: "Find on canvas", group: "View", when: "any" },
  { id: "pack.align.left", label: "Align left", group: "Arrange", when: { min: 2 } },
  { id: "pack.layout.auto", label: "Auto layout", group: "Arrange", when: "any" },
  { id: "present", label: "Present", group: "View", when: "any" },
];

const tick = () => new Promise((r) => setTimeout(r, 0));

test("rail popout model: popoutPosition anchors left of rail and clamps inside viewport", () => {
  const vp = { width: 1200, height: 800 };
  assert.deepEqual(
    popoutPosition({ width: 186, height: 260 }, { x: 1164, y: 200 }, { width: 36, height: 400 }, vp),
    { x: 1164 - 186 - 8, y: 200 },
  );
  // Rail shifted left by an open Browse sidebar: popout follows beside the rail.
  assert.deepEqual(
    popoutPosition({ width: 186, height: 260 }, { x: 824, y: 200 }, { width: 36, height: 400 }, vp),
    { x: 824 - 186 - 8, y: 200 },
  );
  // Clamps vertically when tall popout would spill past bottom edge.
  assert.deepEqual(
    popoutPosition({ width: 186, height: 300 }, { x: 1164, y: 650 }, { width: 36, height: 140 }, vp),
    { x: 970, y: 800 - 300 - 8 },
  );
  // Narrow viewport clamps left edge to margin.
  assert.deepEqual(
    popoutPosition({ width: 186, height: 200 }, { x: 120, y: 50 }, { width: 36, height: 200 }, { width: 220, height: 400 }),
    { x: 8, y: 50 },
  );
});

test("rail primary group includes Insert file, Embed, and unified Browse; separatePinned=false keeps Utility/Export/Insert intact", () => {
  assert.deepEqual(RAIL_PRIMARY_IDS, ["pack.files.insert-file", "embed", "pack.browser.browse"]);
  const groups = buildRailGroups({
    pins: ["stickyNote", "pack.align.left"],
    commands: GRID_AND_RAIL_CMDS,
    selection: { open: true, count: 0, byType: {} },
    iconOf: commandIcon,
    transformOf: iconTransform,
  });
  assert.equal(groups[0].id, "browse");
  assert.deepEqual(groups[0].buttons.map((b) => b.id), ["pack.files.insert-file", "embed", "pack.browser.browse"]);
  assert.equal(groups[1].id, "pinned");
  assert.deepEqual(groups[1].buttons.map((b) => b.id), ["stickyNote", "pack.align.left"]);

  const separated = buildQuickGridSections({
    pins: ["stickyNote"],
    commands: GRID_AND_RAIL_CMDS,
    selection: { open: true, count: 0, byType: {} },
    iconOf: commandIcon,
    transformOf: iconTransform,
    separatePinned: true,
  });
  assert.deepEqual(separated.map((s) => s.id), ["pinned", "utility", "export", "insert"]);
  assert.equal(separated.find((s) => s.id === "insert").buttons.some((b) => b.id === "stickyNote"), false);

  const unified = buildQuickGridSections({
    pins: ["stickyNote"],
    commands: GRID_AND_RAIL_CMDS,
    selection: { open: true, count: 0, byType: {} },
    iconOf: commandIcon,
    transformOf: iconTransform,
    separatePinned: false,
  });
  assert.deepEqual(unified.map((s) => s.id), GRID_SECTIONS.map((s) => s.id));
  const sticky = unified.find((s) => s.id === "insert").buttons.find((b) => b.id === "stickyNote");
  assert.ok(sticky);
  assert.equal(sticky.pinned, true);
});

test("rail popout: top Tools grid button opens 5-column Utility/Export/Insert popup beside rail, supports run/pin/drag/reset, and dismisses cleanly", async () => {
  const w = makeWorld({
    elements: [el("a", { type: "rectangle" })],
    selected: ["a"],
    commands: GRID_AND_RAIL_CMDS,
    settings: { toolsDock: "always", toolsDockLayout: "rail", toolbarPins: JSON.stringify(["pack.align.left"]) },
  });
  const off = toolsdock.setup(w.env);
  const popoutOf = () => w.body.children.find((c) => c.classes.has("plexus-dock-popout"));
  const toggleBtnOf = (dock) => dock.all().find((c) => c.classes.has("plexus-dock-popout-toggle"));

  try {
    w.open();
    const dock = w.docks()[0];
    assert.ok(dock);
    assert.equal(dock.attrs["data-layout"], "rail");
    assert.equal(popoutOf(), undefined, "popout starts closed");

    // Top of rail has the Tools grid popout toggle; primary group has Insert file, Embed, Browse; bottom has layout & close.
    assert.ok(dock.children[0].classes.has("plexus-dock-rail-head"));
    const toggleBtn = toggleBtnOf(dock);
    assert.ok(toggleBtn);
    assert.equal(toggleBtn.parent, dock.children[0]);
    assert.equal(toggleBtn.attrs["aria-expanded"], "false");
    assert.equal(toggleBtn.attrs["aria-pressed"], "false");
    assert.match(toggleBtn.children[0].innerHTML, /^<svg/);
    const foot = dock.children.at(-1);
    assert.ok(foot.classes.has("plexus-dock-rail-foot"));
    assert.ok(foot.all().some((c) => c.classes.has("plexus-dock-layout")));
    assert.ok(foot.all().some((c) => c.classes.has("plexus-dock-close")));

    const browseSection = dock.children.find((c) => c.attrs["data-section"] === "browse");
    assert.deepEqual(
      browseSection.all().filter((c) => c.classes.has("plexus-dock-pin")).map((b) => b.attrs["data-pin"]),
      ["pack.files.insert-file", "embed", "pack.browser.browse"],
    );

    // Right-click on rail Insert file / Embed still pins/unpins them, while unified Browse stays non-pinnable.
    const railEmbedBtn = browseSection.all().find((c) => c.attrs["data-pin"] === "embed");
    const railBrowseForPin = browseSection.all().find((c) => c.attrs["data-pin"] === "pack.browser.browse");
    pointer(railBrowseForPin, "contextmenu");
    await tick();
    assert.deepEqual(JSON.parse(w.settingsNow.toolbarPins), ["pack.align.left"], "Browse is not pinnable on rail");
    pointer(railEmbedBtn, "contextmenu");
    await tick();
    assert.deepEqual(JSON.parse(w.settingsNow.toolbarPins), ["pack.align.left", "embed"], "Embed can be pinned from rail");
    pointer(dock.all().find((c) => c.attrs["data-pin"] === "embed"), "contextmenu");
    await tick();
    assert.deepEqual(JSON.parse(w.settingsNow.toolbarPins), ["pack.align.left"], "Embed can be unpinned from rail");

    // Click top Tools grid button -> opens 5-column Utility/Export/Insert popout anchored to the left of the rail.
    click(toggleBtn);
    const popout = popoutOf();
    assert.ok(popout, "popout opened");
    assert.ok(popout.classes.has("plexus-dock-quickgrid"));
    assert.equal(popout.attrs.role, "dialog");
    assert.equal(popout.attrs["aria-label"], "Tools grid");
    assert.equal(toggleBtnOf(dock).attrs["aria-expanded"], "true");
    assert.equal(toggleBtnOf(dock).attrs["aria-pressed"], "true");
    assert.deepEqual(
      popout.children.filter((c) => c.attrs["data-section"]).map((c) => c.attrs["data-section"]),
      ["utility", "export", "insert"],
    );
    const railLeft = parseFloat(dock.style.left);
    const popoutLeft = parseFloat(popout.style.left);
    assert.ok(popoutLeft < railLeft, `popout (${popoutLeft}) sits to the left of rail (${railLeft})`);

    // Clicking a command inside the popout runs it; popout stays open for rapid multi-tool use and prevents focus steal.
    assert.equal(pointer(popout, "mousedown").defaultPrevented, true);
    const exportBtn = popout.all().find((c) => c.attrs["data-pin"] === "exportDrawing");
    assert.ok(exportBtn);
    click(exportBtn);
    await tick();
    assert.deepEqual(w.ran, [["exportDrawing", {}]]);
    assert.ok(popoutOf(), "popout remains open after clicking a grid tool");

    // Right-clicking a button in the popout pins it to the rail right beside it without dropping it from the popout grid.
    const stickyBtn = popout.all().find((c) => c.attrs["data-pin"] === "stickyNote");
    assert.ok(stickyBtn);
    pointer(stickyBtn, "contextmenu");
    await tick();
    assert.deepEqual(JSON.parse(w.settingsNow.toolbarPins), ["pack.align.left", "stickyNote"]);
    assert.ok(popoutOf().all().some((c) => c.attrs["data-pin"] === "stickyNote"));

    // Repositioning: dragging the popout grip moves it; double-clicking the grip snaps it back beside the rail.
    const grip = popoutOf().all().find((c) => c.classes.has("plexus-dock-grip"));
    assert.ok(grip);
    const origLeft = popoutOf().style.left;
    const origTop = popoutOf().style.top;
    pointer(grip, "pointerdown", { pointerId: 3, button: 0, clientX: parseFloat(origLeft) + 10, clientY: parseFloat(origTop) + 10 });
    pointer(grip, "pointermove", { clientX: 210, clientY: 160 });
    pointer(grip, "pointerup", { clientX: 210, clientY: 160 });
    assert.deepEqual([popoutOf().style.left, popoutOf().style.top], ["200px", "150px"]);
    pointer(grip, "dblclick");
    assert.equal(popoutOf().style.left, origLeft);

    // When a right sidebar opens (Browse), resize reflows BOTH the rail and the anchored popout cleanly.
    w.docPanels[".plexus-sp"] = [{ left: 900, top: 0, right: 1400, bottom: 900 }];
    w.win.dispatchEvent(new Event("resize"));
    assert.ok(parseFloat(dock.style.left) <= 900 - 120);
    assert.ok(parseFloat(popoutOf().style.left) < parseFloat(dock.style.left));
    delete w.docPanels[".plexus-sp"];
    w.win.dispatchEvent(new Event("resize"));

    // Dismiss 1: pointerdown on toggle button does NOT double-close; click on toggle button closes popout cleanly.
    const pdToggle = new Event("pointerdown");
    Object.defineProperty(pdToggle, "target", { value: toggleBtnOf(dock) });
    w.doc.dispatchEvent(pdToggle);
    assert.ok(popoutOf(), "pointerdown on toggle button leaves popout open until click toggles it");
    click(toggleBtnOf(dock));
    assert.equal(popoutOf(), undefined, "toggle button closed popout");
    assert.equal(toggleBtnOf(dock).attrs["aria-expanded"], "false");
    assert.equal(w.docks().length, 1, "rail stays anchored");

    // Dismiss 2: click-outside (pointerdown on canvas or on another rail button) dismisses popout WITHOUT tearing down
    // the rail's buttons, so clicking a rail button like Browse while the popout is open both closes popout and runs Browse.
    click(toggleBtnOf(dock));
    assert.ok(popoutOf());
    const pdInside = new Event("pointerdown");
    Object.defineProperty(pdInside, "target", { value: popoutOf() });
    w.doc.dispatchEvent(pdInside);
    assert.ok(popoutOf(), "pointerdown inside popout does not dismiss");
    const railBrowseBtn = dock.all().find((c) => c.attrs["data-pin"] === "pack.browser.browse");
    assert.ok(railBrowseBtn);
    const pdRailBrowse = new Event("pointerdown");
    Object.defineProperty(pdRailBrowse, "target", { value: railBrowseBtn });
    w.doc.dispatchEvent(pdRailBrowse);
    assert.equal(popoutOf(), undefined, "pointerdown on another rail button dismissed popout");
    assert.equal(railBrowseBtn.removed, false, "rail button node stayed intact for the ensuing click");
    click(railBrowseBtn);
    await tick();
    assert.equal(w.ran.at(-1)[0], "pack.browser.browse", "ensuing click on rail button still fired");

    click(toggleBtnOf(dock));
    assert.ok(popoutOf());
    const pdOutside = new Event("pointerdown");
    Object.defineProperty(pdOutside, "target", { value: w.container });
    w.doc.dispatchEvent(pdOutside);
    assert.equal(popoutOf(), undefined, "click-outside dismissed popout");
    assert.equal(w.docks().length, 1);

    // Dismiss 3: Escape dismisses popout (yields while a modal dialog or flipped Drawing Notes is open,
    // and ignores Blueprint tooltips carrying .bp3-popover.bp3-tooltip).
    click(toggleBtnOf(dock));
    assert.ok(popoutOf());
    w.body.classList.add("plexus-flipped");
    const escFlipped = new Event("keydown", { cancelable: true });
    Object.defineProperty(escFlipped, "key", { value: "Escape" });
    w.doc.dispatchEvent(escFlipped);
    assert.equal(escFlipped.defaultPrevented, false, "Escape does not steal key while flipped to Drawing Notes");
    assert.ok(popoutOf());
    w.body.classList.remove("plexus-flipped");

    const origQs = w.doc.querySelector;
    w.doc.querySelector = (sel) => (sel.includes("dialog[open]") && w.doc.dialog ? w.doc.dialog : null);
    w.doc.dialog = { open: true };
    const escModal = new Event("keydown", { cancelable: true });
    Object.defineProperty(escModal, "key", { value: "Escape" });
    w.doc.dispatchEvent(escModal);
    assert.ok(popoutOf(), "Escape yields while a dialog is open");
    w.doc.dialog = null;
    w.doc.querySelector = origQs;

    const esc = new Event("keydown", { cancelable: true });
    Object.defineProperty(esc, "key", { value: "Escape" });
    w.doc.dispatchEvent(esc);
    assert.equal(esc.defaultPrevented, true);
    assert.equal(popoutOf(), undefined, "Escape dismissed popout");

    // Closing/disposing while popout is open removes popout and all capture dismiss listeners cleanly.
    click(toggleBtnOf(dock));
    assert.ok(popoutOf());
    w.close();
    assert.equal(popoutOf(), undefined);
    assert.equal(w.listeners.get("pointerdown") ?? 0, 0, "close removes capture pointerdown listener");
    assert.equal(w.listeners.get("keydown") ?? 0, 0, "close removes capture keydown listener");
    w.open();
    assert.equal(w.docks().length, 1);

    // Dismiss 4: close button inside popout closes only the popout.
    click(toggleBtnOf(w.docks()[0]));
    assert.ok(popoutOf());
    const popClose = popoutOf().all().find((c) => c.classes.has("plexus-dock-close"));
    click(popClose);
    assert.equal(popoutOf(), undefined);
    assert.equal(w.docks().length, 1);

    // Switching layout away from rail (to standalone grid or island) closes popout and works standalone.
    click(toggleBtnOf(w.docks()[0]));
    assert.ok(popoutOf());
    await toolsdock.commands(w.env).find((c) => c.id === "grid").run({});
    await tick();
    assert.equal(popoutOf(), undefined, "switching to standalone grid removes popout");
    assert.equal(w.docks()[0].attrs["data-layout"], "grid");
    assert.ok(w.docks()[0].classes.has("plexus-dock-quickgrid"));

    await toolsdock.commands(w.env).find((c) => c.id === "grid").run({});
    await tick();
    assert.equal(w.docks()[0].attrs["data-layout"], "island");
    assert.equal(popoutOf(), undefined);
  } finally {
    off();
    assert.equal(popoutOf(), undefined);
    assert.equal(w.listeners.get("pointerdown") ?? 0, 0, "no leaked pointerdown listeners");
    assert.equal(w.listeners.get("keydown") ?? 0, 0, "no leaked keydown listeners");
  }
});

test("toolsdock CSS & selection bar contracts: 5-column quickgrid fits without clipping and popout is avoided", () => {
  const css = readFileSync(new URL("../src/packs/toolsdock.css", import.meta.url), "utf8");
  const widthMatch = css.match(/\.plexus-dock-quickgrid\s*\{[^}]*width:\s*(\d+)px/);
  assert.ok(widthMatch, "quickgrid defines explicit width");
  assert.ok(Number(widthMatch[1]) >= 184, `quickgrid width ${widthMatch[1]}px must fit 5x30px + 4x4px + padding + border`);
  assert.ok(css.includes(".plexus-portal.plexus-dock-popout"), "popout portal styles present");
  assert.ok(css.includes("body.bt-theme-dark .plexus-portal.plexus-dock-popout"), "dark theme popout styles present");
  const sbar = readFileSync(new URL("../src/view/selection-bar.js", import.meta.url), "utf8");
  assert.ok(sbar.includes(".plexus-dock-popout"), "selection bar avoids popout");
  const w = makeWorld();
  const pop = createToolsPopout({ doc: w.doc });
  assert.equal("setPopoutOpen" in pop, false, "createToolsPopout exposes no stray setPopoutOpen method");
  pop.remove();
});

test("rail reflows after onSidePanelChange including deferred sibling obstacle updates", async () => {
  const w = makeWorld({
    elements: [el("a", { type: "rectangle" })],
    selected: ["a"],
    commands: GRID_AND_RAIL_CMDS,
    settings: { toolsDock: "always", toolsDockLayout: "rail", toolbarPins: "[]" },
  });
  const off = toolsdock.setup(w.env);
  try {
    w.open();
    const dock = w.docks()[0];
    const startLeft = parseFloat(dock.style.left);

    // Simulate Browse opening (floating/docked) and then closing while a sibling obstacle (.plexus-lib-tab)
    // moves back right after toolsdock's synchronous onSidePanelChange listener runs.
    w.docPanels[".plexus-sp"] = [{ left: 820, top: 72, right: 1180, bottom: 552 }];
    const handle = openSidePanel({ doc: w.doc, tabs: [{ id: "t", title: "T", render: () => {} }], restore: false });
    await tick();
    assert.ok(parseFloat(dock.style.left) <= 820 - 120, `rail shifted left of side panel (${dock.style.left})`);

    delete w.docPanels[".plexus-sp"];
    // Stale lib-tab position during synchronous emit, updated right after in same tick (like library-edge-tab).
    w.docPanels[".plexus-lib-tab"] = [{ left: 820, top: 300, right: 848, bottom: 380 }];
    handle.close({ keepState: true });
    delete w.docPanels[".plexus-lib-tab"];
    await tick();
    assert.equal(parseFloat(dock.style.left), startLeft, "microtask reflow snapped rail back to right edge");
  } finally {
    off();
  }
});
