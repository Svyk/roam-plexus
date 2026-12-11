import assert from "node:assert/strict";
import test from "node:test";

import { createEditorToolbar, syncExcalPopoverClass } from "../src/view/toolbar.js";
import { makeToolbarWorld, tick } from "./helpers-toolbar.js";

const BASE = (extra = {}) => ({ onAreaRegion() {}, onImageRegion() {}, ...extra });
const FULL_KEYS = ["region", "image", "frames", "embed", "pages", "note", "mindmap", "present", "regions", "outline", "back", "browse", "tools", "commands"];
// The 0.41 tool buttons (Snip, Fill, Pick colour) come from packs; the layout tests below run without them.
const TOOL_COMMANDS = new Set(["pack.snip.snip", "pack.colourtools.fill-tool", "pack.colourtools.pick-colour"]);
const fullOptions = (w, extra = {}) => BASE({
  doc: w.doc, onAddFrame() {}, onEmbedPicker() {}, onNote() {}, onMindMap() {}, onPresent() {}, canPresent: () => true,
  onToggleRegions() {}, regionsVisible: () => false, onToggleDock() {}, dockOpen: () => false, onBack() {}, canBack: () => true,
  runCommand() {}, hasCommand: (id) => !TOOL_COMMANDS.has(id), onCommands() {}, ...extra,
});

test("toolbar sits bottom-centered, 16px above the outer rect's bottom edge", () => {
  const w = makeToolbarWorld();
  createEditorToolbar(BASE({ doc: w.doc })).show(w.outer);
  const bar = w.bar();
  assert.equal(bar.style.left, "500px");
  assert.equal(bar.style.top, `${700 - 16 - 40}px`);
});

test("showing the toolbar twice leaves one bar, and hide removes it", () => {
  const w = makeToolbarWorld();
  const tb = createEditorToolbar(BASE({ doc: w.doc, MutationObserverImpl: class { observe() {} disconnect() {} } }));
  tb.show(w.outer);
  tb.show(w.outer);
  assert.equal(w.all().filter((n) => n.classes().includes("plexus-toolbar")).length, 1);
  tb.hide();
  assert.equal(w.bar(), null);
  assert.deepEqual(Object.keys(w.outer.handlers), []);
});

test("toolbar sets plexus-excal-popover only while the mounted editor contains a popover", () => {
  const w = makeToolbarWorld();
  const classes = new Set();
  w.body.classList = {
    toggle(name, on) { if (on) classes.add(name); else classes.delete(name); },
    remove(name) { classes.delete(name); },
  };
  let pop = null;
  w.outer.querySelector = (sel) => (sel === ".popover" ? pop : null);
  class Watch {
    constructor(cb) { this.cb = cb; Watch.last = this; }
    observe() { this.observing = true; }
    disconnect() { this.observing = false; }
  }
  const tb = createEditorToolbar(BASE({ doc: w.doc, MutationObserverImpl: Watch }));
  tb.show(w.outer);
  assert.equal(Watch.last.observing, true);
  assert.equal(classes.has("plexus-excal-popover"), false);
  pop = { className: "popover" };
  Watch.last.cb();
  assert.equal(syncExcalPopoverClass(w.outer, w.body), true);
  assert.equal(classes.has("plexus-excal-popover"), true);
  pop = null;
  Watch.last.cb();
  assert.equal(classes.has("plexus-excal-popover"), false);
  pop = { className: "popover" };
  Watch.last.cb();
  tb.hide();
  assert.equal(Watch.last.observing, false);
  assert.equal(classes.has("plexus-excal-popover"), false);
});

test("the bar is a toolbar with three groups in the agreed order", () => {
  const w = makeToolbarWorld();
  createEditorToolbar(fullOptions(w)).show(w.outer);
  const bar = w.bar();
  assert.equal(bar.attrs.role, "toolbar");
  assert.deepEqual(w.keys(), FULL_KEYS);
  const groups = w.groups();
  assert.equal(groups.length, 3);
  assert.deepEqual(groups.map((g) => g.children.map((b) => b.attrs["data-key"])), [
    ["region", "image", "frames", "embed", "pages", "note", "mindmap"],
    ["present", "regions", "outline", "back"],
    ["browse", "tools", "commands"],
  ]);
  assert.equal(bar.children.at(-1), w.more());
});

test("every button draws an icon, names itself in aria-label with its shortcut, drops native title, and shows a fast tip on focus", () => {
  const w = makeToolbarWorld();
  const tb = createEditorToolbar(fullOptions(w));
  tb.show(w.outer);
  for (const key of FULL_KEYS) {
    const b = w.button(key);
    assert.match(b.innerHTML, /^<svg /, key);
    assert.match(b.innerHTML, /currentColor/, key);
    assert.equal(b.title, "", `${key} has no native title`);
    assert.ok(b.attrs["aria-label"], key);
    b.fire("focus");
    const tip = w.tip();
    assert.ok(tip && !tip.hidden, `${key} shows fast tip on focus`);
    assert.equal(b.attrs["aria-describedby"], tip.attrs.id, `${key} sets aria-describedby`);
    assert.ok(tip.querySelector(".plexus-fast-tip-name").textContent, key);
    assert.ok(tip.querySelector(".plexus-fast-tip-desc").textContent, `${key} tip has description`);
    b.fire("blur");
    assert.equal(b.attrs["aria-describedby"], undefined, `${key} clears aria-describedby on blur`);
  }
  assert.equal(w.button("region").attrs["aria-label"], "Region (Shift+Option+R)");
  assert.equal(w.button("image").attrs["aria-label"], "Image region (Shift+Option+I)");
  assert.equal(w.button("embed").attrs["aria-label"], "Embed… (Shift+Option+E)");
  assert.equal(w.button("note").attrs["aria-label"], "Note (Shift+Option+N)");
  assert.equal(w.button("mindmap").attrs["aria-label"], "Mind map (Shift+Option+M)");
  assert.equal(w.button("present").attrs["aria-label"], "Present (Shift+Option+P)");
  assert.equal(w.button("outline").attrs["aria-label"], "Outline (Shift+Option+O)");
  assert.equal(w.button("back").attrs["aria-label"], "Back (Alt+←)");
  assert.equal(w.button("frames").attrs["aria-label"], "Frames");
  assert.equal(w.button("commands").attrs["aria-label"], "All commands");
  assert.match(w.button("frames").innerHTML, /plexus-tb-chev/);

  // Verify the tip renders full name, kbd shortcut, and hint for a button with a hotkey.
  w.button("region").fire("focus");
  const tip = w.tip();
  assert.equal(tip.querySelector(".plexus-fast-tip-name").textContent, "Region");
  assert.equal(tip.querySelector(".plexus-fast-tip-kbd").textContent, "Shift+Option+R");
  assert.equal(tip.querySelector(".plexus-fast-tip-desc").textContent, "Mark an area to reference from a block");
  tb.hide();
});

test("toolbarLabels: under is the default, icons shows no names, names puts a short name beside each icon", () => {
  const expectedLabels = ["Region", "Image", "Frames", "Embed", "Pages", "Note", "Mind map", "Present", "Regions", "Outline", "Back", "Browse", "Tools", "Commands"];
  const names = (value) => {
    const w = makeToolbarWorld();
    createEditorToolbar(fullOptions(w, { settings: () => ({ toolbarLabels: value }) })).show(w.outer);
    return { w, text: FULL_KEYS.map((k) => w.button(k).children.map((c) => c.textContent).join("")) };
  };
  const def = names(undefined);
  assert.deepEqual(def.text, expectedLabels);
  assert.ok(def.w.bar().className.includes("plexus-toolbar-under"));
  const under = names("under");
  assert.deepEqual(under.text, expectedLabels);
  assert.ok(under.w.bar().className.includes("plexus-toolbar-under"));
  const junk = names("junk");
  assert.deepEqual(junk.text, expectedLabels);
  assert.ok(junk.w.bar().className.includes("plexus-toolbar-under"));

  const icons = names("icons");
  assert.deepEqual(icons.text, FULL_KEYS.map(() => ""));
  assert.equal(icons.w.bar().className.includes("plexus-toolbar-under"), false);
  assert.equal(icons.w.bar().className.includes("plexus-toolbar-names"), false);

  const on = names("names");
  assert.deepEqual(on.text, expectedLabels);
  assert.ok(on.w.bar().className.includes("plexus-toolbar-names"));
  assert.equal(on.w.button("region").attrs["aria-label"], "Region (Shift+Option+R)", "aria-label keeps the full name");
  assert.equal(on.w.button("region").title, "", "no native title in names mode");
});

test("a button whose callback is missing is left out", () => {
  const w = makeToolbarWorld();
  createEditorToolbar(BASE({ doc: w.doc })).show(w.outer);
  assert.deepEqual(w.keys(), ["region", "image", "embed", "present"]);
  assert.equal(w.groups().length, 2);
});

test("Embed falls back to the clipboard action when there is no picker", async () => {
  const w = makeToolbarWorld();
  let clip = 0;
  createEditorToolbar(BASE({ doc: w.doc, onEmbed() { clip += 1; } })).show(w.outer);
  const b = w.button("embed");
  assert.equal(b.title, "");
  assert.equal(b.attrs["aria-label"], "Embed block (Shift+Option+E)");
  b.fire("focus");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-name").textContent, "Embed block");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-kbd").textContent, "Shift+Option+E");
  b.fire("click");
  await tick();
  assert.equal(clip, 1);
});

test("buttons never take focus or leak pointer events to the canvas", () => {
  const w = makeToolbarWorld();
  createEditorToolbar(fullOptions(w)).show(w.outer);
  const b = w.button("region");
  assert.equal(b.type, "button");
  let prevented = 0;
  let stopped = 0;
  b.fire("mousedown", { preventDefault() { prevented += 1; } });
  b.fire("pointerdown", { stopPropagation() { stopped += 1; } });
  assert.equal(prevented, 1);
  assert.equal(stopped, 1);
});

test("a click runs the callback once and a throwing callback only warns", async () => {
  const w = makeToolbarWorld();
  const calls = [];
  const warn = console.warn;
  const warned = [];
  console.warn = (...a) => warned.push(a);
  try {
    createEditorToolbar(BASE({ doc: w.doc, onAreaRegion: () => calls.push("region"), onImageRegion() { throw new Error("boom"); } })).show(w.outer);
    w.button("region").fire("click");
    w.button("image").fire("click");
    await tick();
  } finally { console.warn = warn; }
  assert.deepEqual(calls, ["region"]);
  assert.equal(warned.length, 1);
});

test("Present is disabled until the drawing has frames, with aria-disabled, and follows pointerup and keyup", async () => {
  const w = makeToolbarWorld();
  let frames = false;
  const tb = createEditorToolbar(BASE({ doc: w.doc, onPresent() {}, canPresent: () => frames }));
  tb.show(w.outer);
  const b = w.button("present");
  assert.equal(b.disabled, true);
  assert.equal(b.attrs["aria-disabled"], "true");
  frames = true;
  w.outer.handlers.pointerup();
  await tick();
  assert.equal(b.disabled, false);
  assert.equal(b.attrs["aria-disabled"], "false");
  frames = false;
  w.outer.handlers.keyup();
  await tick();
  assert.equal(b.disabled, true);
  tb.hide();
  assert.deepEqual(Object.keys(w.outer.handlers), []);
});

test("Present with no canPresent callback stays disabled, and Back follows canBack", () => {
  const w = makeToolbarWorld();
  let back = false;
  createEditorToolbar(BASE({ doc: w.doc, onPresent() {}, onBack() {}, canBack: () => back })).show(w.outer);
  assert.equal(w.button("present").disabled, true);
  assert.equal(w.button("back").disabled, true);
  assert.equal(w.button("back").attrs["aria-disabled"], "true");
  assert.equal(back, false);
});

test("Regions, Outline and Tools show aria-pressed and update after their action", async () => {
  const w = makeToolbarWorld();
  let regions = false;
  let dock = false;
  const tb = createEditorToolbar(fullOptions(w, {
    onToggleRegions: () => { regions = !regions; }, regionsVisible: () => regions,
    onToggleDock: () => { dock = !dock; }, dockOpen: () => dock,
  }));
  tb.show(w.outer);
  assert.equal(w.button("regions").attrs["aria-pressed"], "false");
  assert.equal(w.button("outline").attrs["aria-pressed"], "false");
  assert.equal(w.button("tools").attrs["aria-pressed"], "false");
  assert.equal(w.button("region").attrs["aria-pressed"], undefined, "plain buttons are not toggles");
  w.button("regions").fire("click");
  w.button("outline").fire("click");
  await tick();
  assert.equal(w.button("regions").attrs["aria-pressed"], "true");
  assert.equal(w.button("outline").attrs["aria-pressed"], "true");
  tb.hide();
});

test("Tools is pressed while the tools panel is in the document and not hidden", async () => {
  const w = makeToolbarWorld();
  const tb = createEditorToolbar(fullOptions(w, { runCommand() {} }));
  tb.show(w.outer);
  assert.equal(w.button("tools").attrs["aria-pressed"], "false");
  const island = w.mk("div");
  island.className = "plexus-portal plexus-dock-island";
  w.body.append(island);
  w.button("tools").fire("click");
  await tick(200);
  assert.equal(w.button("tools").attrs["aria-pressed"], "true");
  island.hidden = true;
  tb.refresh();
  await tick();
  assert.equal(w.button("tools").attrs["aria-pressed"], "false");
  tb.hide();
});

test("Tools follows the panel when it opens with the drawing or closes by its own button (panel event, no click)", () => {
  const w = makeToolbarWorld();
  const tb = createEditorToolbar(fullOptions(w, { runCommand() {} }));
  tb.show(w.outer);
  assert.equal(w.docListeners["plexus-tools-dock"].length, 1);
  const island = w.mk("div");
  island.className = "plexus-portal plexus-dock-island";
  w.body.append(island);
  for (const [f] of w.docListeners["plexus-tools-dock"]) f({ detail: { shown: true } });
  assert.equal(w.button("tools").attrs["aria-pressed"], "true");
  island.remove();
  for (const [f] of w.docListeners["plexus-tools-dock"]) f({ detail: { shown: false } });
  assert.equal(w.button("tools").attrs["aria-pressed"], "false");
  tb.hide();
  assert.equal(w.docListeners["plexus-tools-dock"].length, 0);
});

test("Snip, Fill and Pick colour sit in the create group when their commands exist, with icon and key, and run by id", async () => {
  const w = makeToolbarWorld();
  const ran = [];
  createEditorToolbar(fullOptions(w, { hasCommand: () => true, runCommand: (id) => ran.push(id) })).show(w.outer);
  assert.deepEqual(w.groups()[0].children.map((b) => b.attrs["data-key"]), ["region", "image", "frames", "embed", "pages", "note", "mindmap", "snip", "fill", "pick"]);
  assert.equal(w.button("snip").title, "");
  assert.equal(w.button("snip").attrs["aria-label"], "Snip part of drawing (Shift+Alt+S)");
  assert.equal(w.button("fill").attrs["aria-label"], "Fill (G)");
  assert.equal(w.button("pick").attrs["aria-label"], "Pick colour (Shift+Alt+D)");
  w.button("fill").fire("focus");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-name").textContent, "Fill");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-kbd").textContent, "G");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-desc").textContent, "Fill an enclosed area with colour");
  for (const key of ["snip", "fill", "pick"]) assert.match(w.button(key).innerHTML, /^<svg /, key);
  w.button("snip").fire("click");
  w.button("fill").fire("click");
  w.button("pick").fire("click");
  await tick();
  assert.deepEqual(ran, ["pack.snip.snip", "pack.colourtools.fill-tool", "pack.colourtools.pick-colour"]);
  const w2 = makeToolbarWorld();
  createEditorToolbar(fullOptions(w2, { hasCommand: (id) => id !== "pack.snip.snip" })).show(w2.outer);
  assert.equal(w2.button("snip"), null);
  assert.ok(w2.button("fill"));
});

test("Browse, Tools and All commands run the registry command by id and the command list", async () => {
  const w = makeToolbarWorld();
  const ran = [];
  let opened = 0;
  createEditorToolbar(fullOptions(w, { runCommand: (id) => ran.push(id), onCommands: () => { opened += 1; } })).show(w.outer);
  w.button("browse").fire("click");
  w.button("tools").fire("click");
  w.button("commands").fire("click");
  await tick();
  assert.deepEqual(ran, ["pack.browser.browse", "pack.toolsdock.toggle"]);
  assert.equal(opened, 1);
});

test("a command id missing from the registry hides its button, as does a missing runner", () => {
  const w = makeToolbarWorld();
  createEditorToolbar(fullOptions(w, { hasCommand: (id) => id !== "pack.browser.browse" })).show(w.outer);
  assert.equal(w.button("browse"), null);
  assert.ok(w.button("tools"));
  const w2 = makeToolbarWorld();
  createEditorToolbar(fullOptions(w2, { hasCommand: () => false })).show(w2.outer);
  assert.deepEqual(w2.keys().filter((k) => k === "browse" || k === "tools"), []);
  assert.ok(w2.button("commands"), "the command list button does not depend on the registry");
  const w3 = makeToolbarWorld();
  createEditorToolbar(fullOptions(w3, { runCommand: undefined })).show(w3.outer);
  assert.deepEqual(w3.keys().filter((k) => k === "browse" || k === "tools"), []);
  const w4 = makeToolbarWorld();
  createEditorToolbar(fullOptions(w4, { hasCommand() { throw new Error("not ready"); } })).show(w4.outer);
  assert.equal(w4.button("browse"), null);
});

test("the Pages button shows only when its command exists, and runs it", async () => {
  const w = makeToolbarWorld();
  const ran = [];
  createEditorToolbar(fullOptions(w, { runCommand: (id) => ran.push(id) })).show(w.outer);
  w.button("pages").fire("click");
  await tick();
  assert.deepEqual(ran, ["pack.pages.bring-in"]);
  const w2 = makeToolbarWorld();
  createEditorToolbar(fullOptions(w2, { hasCommand: (id) => id !== "pack.pages.bring-in" })).show(w2.outer);
  assert.equal(w2.button("pages"), null);
  assert.ok(w2.button("browse"));
  const w3 = makeToolbarWorld();
  createEditorToolbar(fullOptions(w3, { runCommand: undefined })).show(w3.outer);
  assert.equal(w3.button("pages"), null);
});

test("the three selection actions are no longer on the bar", () => {
  const w = makeToolbarWorld();
  createEditorToolbar(fullOptions(w, { onFrameRegion() {}, onCropRegion() {}, onEditEmbed() {} })).show(w.outer);
  assert.deepEqual(w.keys(), FULL_KEYS);
});

test("Outline follows dockOpen, and place() centres on the canvas minus the dock inset", async () => {
  const w = makeToolbarWorld();
  let open = false;
  let inset = 0;
  let toggled = 0;
  const tb = createEditorToolbar(BASE({ doc: w.doc, onToggleDock() { toggled += 1; open = !open; }, dockOpen: () => open, dockInset: () => inset }));
  tb.show(w.outer);
  const ob = w.button("outline");
  assert.equal(ob.attrs["aria-pressed"], "false");
  assert.equal(ob.title, "");
  assert.match(ob.attrs["aria-label"], /Shift\+.*O/);
  ob.fire("click");
  await tick();
  assert.equal(toggled, 1);
  assert.equal(ob.attrs["aria-pressed"], "true");
  inset = 320;
  tb.place();
  assert.equal(w.bar().style.left, "340px");
  inset = 0;
  tb.place();
  assert.equal(w.bar().style.left, "500px");
  tb.hide();
});

test("place() caps the bar at the visible canvas width minus 24px, dock inset included", () => {
  const w = makeToolbarWorld();
  let inset = 0;
  const tb = createEditorToolbar(BASE({ doc: w.doc, dockInset: () => inset }));
  tb.show(w.outer);
  assert.equal(w.bar().style.maxWidth, "976px");
  inset = 320;
  tb.place();
  assert.equal(w.bar().style.maxWidth, `${1000 - 320 - 24}px`);
  inset = 5000;
  tb.place();
  assert.equal(w.bar().style.maxWidth, "0px");
  tb.hide();
});

test("the bar never wraps: it is one flex row", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const rule = css.match(/\.plexus-portal\.plexus-toolbar \{([^}]*)\}/)[1];
  assert.match(rule, /flex-wrap:\s*nowrap/);
  assert.match(rule, /border-radius:\s*11px/);
  const btn = css.match(/\.plexus-portal \.plexus-tb-btn \{([^}]*)\}/)[1];
  assert.match(btn, /min-width:\s*30px/);
  assert.match(btn, /height:\s*30px/);
  assert.match(btn, /border-radius:\s*7px/);
  assert.match(css, /\.plexus-tb-btn:disabled,[^{]*\{[^}]*opacity:\s*0\.35/);
  assert.match(css, /\.plexus-tb-btn\[aria-pressed="true"\] \{[^}]*20%/);
  assert.match(css, /prefers-reduced-motion: no-preference\) \{\s*\.plexus-portal \.plexus-tb-btn \{\s*transition:[^}]*100ms/);
});

// ---- overflow -------------------------------------------------------------------------------------------------------

test("overflow: a narrow canvas moves groups from the right into the More menu, a wider one brings them back", () => {
  const w = makeToolbarWorld({ canvasWidth: 1000 });
  const tb = createEditorToolbar(fullOptions(w));
  tb.show(w.outer);
  const hiddenKeys = () => FULL_KEYS.filter((k) => w.button(k).hidden);
  assert.deepEqual(hiddenKeys(), [], "13 icons fit 976 px");
  assert.equal(w.more().hidden, true);
  // Needs 13 x 30 + gaps; keep room for 10 buttons, so the panels group (3) goes.
  w.canvasWidth = 460;
  tb.place();
  assert.deepEqual(hiddenKeys(), ["browse", "tools", "commands"]);
  assert.equal(w.more().hidden, false);
  assert.equal(w.groups()[2].hidden, true);
  assert.equal(w.groups()[1].hidden, false);
  w.canvasWidth = 400;
  tb.place();
  assert.deepEqual(hiddenKeys(), ["present", "regions", "outline", "back", "browse", "tools", "commands"]);
  assert.equal(w.groups()[1].hidden, true);
  w.canvasWidth = 250;
  tb.place();
  assert.ok(hiddenKeys().includes("mindmap"), "then the tail of Create goes one button at a time");
  assert.equal(w.button("region").hidden, false);
  assert.equal(w.more().hidden, false);
  w.canvasWidth = 1000;
  tb.place();
  assert.deepEqual(hiddenKeys(), []);
  assert.equal(w.more().hidden, true);
  assert.equal(w.groups().every((g) => !g.hidden), true);
  tb.hide();
});

test("overflow: names and under modes use real measured widths, so they overflow where icons do not", () => {
  const widthOf = (b) => {
    const label = b.children[0]?.textContent ?? "";
    if (!label) return 30;
    return b.parentNode?.parentNode?.classes?.().includes("plexus-toolbar-under")
      ? Math.max(34, label.length * 6 + 12)
      : 90;
  };
  const w = makeToolbarWorld({ canvasWidth: 700, widthOf });
  createEditorToolbar(fullOptions(w, { settings: () => ({ toolbarLabels: "names" }) })).show(w.outer);
  assert.ok(FULL_KEYS.some((k) => w.button(k).hidden));
  const under = makeToolbarWorld({ canvasWidth: 680, widthOf });
  createEditorToolbar(fullOptions(under, { settings: () => ({ toolbarLabels: "under" }) })).show(under.outer);
  assert.ok(FULL_KEYS.some((k) => under.button(k).hidden), "under mode overflows using measured per-button widths");
  const icons = makeToolbarWorld({ canvasWidth: 700, widthOf });
  createEditorToolbar(fullOptions(icons, { settings: () => ({ toolbarLabels: "icons" }) })).show(icons.outer);
  assert.equal(FULL_KEYS.some((k) => icons.button(k).hidden), false);
});

test("More button and More menu rows use fast tip with name and shortcut only (no description, no native title)", async () => {
  const w = makeToolbarWorld({ canvasWidth: 400 });
  const tb = createEditorToolbar(fullOptions(w));
  tb.show(w.outer);
  assert.equal(w.more().title, "");
  assert.equal(w.more().attrs["aria-label"], "More");
  w.more().fire("focus");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-name").textContent, "More");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-desc"), null);
  w.more().fire("click");
  await tick();
  const rows = w.popover().children.filter((n) => n.tag === "button");
  const outlineRow = rows.find((r) => r.children[1]?.textContent === "Outline");
  assert.ok(outlineRow);
  assert.equal(outlineRow.title, "");
  outlineRow.fire("focus");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-name").textContent, "Outline");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-kbd").textContent, "Shift+Option+O");
  assert.equal(w.tip().querySelector(".plexus-fast-tip-desc"), null, "More menu row tip has name and shortcut only");
  tb.hide();
});

test("More opens a menu of the hidden buttons with icon and name, runs one, and closes", async () => {
  const w = makeToolbarWorld({ canvasWidth: 460 });
  const ran = [];
  let back = false;
  const tb = createEditorToolbar(fullOptions(w, { runCommand: (id) => ran.push(id), onCommands: () => ran.push("list"), canBack: () => back }));
  tb.show(w.outer);
  w.more().fire("click");
  await tick();
  const pop = w.popover();
  assert.ok(pop, "menu opens");
  assert.equal(pop.attrs.role, "menu");
  assert.equal(w.more().attrs["aria-expanded"], "true");
  const rows = pop.children.filter((n) => n.tag === "button");
  assert.deepEqual(rows.map((r) => r.children[1].textContent), ["Browse", "Tools", "All commands"]);
  assert.ok(rows.every((r) => /^<svg /.test(r.children[0].innerHTML)));
  rows[2].fire("click");
  await tick();
  assert.deepEqual(ran, ["list"]);
  assert.equal(pop.removed, true);
  assert.equal(w.more().attrs["aria-expanded"], "false");
  // Hidden Back is greyed in the menu when there is nothing to go back to, and a hidden toggle shows pressed.
  w.canvasWidth = 400;
  tb.place();
  w.more().fire("click");
  await tick();
  const rows2 = w.popover().children.filter((n) => n.tag === "button");
  const backRow = rows2.find((r) => r.children[1].textContent === "Back");
  assert.equal(backRow.disabled, true);
  w.docListeners = null;
  tb.hide();
  assert.equal(w.popover(), null);
});

test("the More menu closes on Escape and on an outside click, keeps an inside click, and removes its listeners", async () => {
  const w = makeToolbarWorld({ canvasWidth: 460 });
  const tb = createEditorToolbar(fullOptions(w));
  tb.show(w.outer);
  const open = async () => { w.more().fire("click"); await tick(); return w.popover(); };
  let pop = await open();
  w.fireDoc("pointerdown", { target: pop.children[0] });
  assert.equal(pop.removed, false, "inside click keeps it");
  w.fireDoc("pointerdown", { target: w.body });
  assert.equal(pop.removed, true);
  assert.deepEqual([w.docListeners.pointerdown, w.docListeners.keydown].map((l) => l.length), [0, 0]);
  pop = await open();
  let prevented = 0;
  w.fireDoc("keydown", { key: "a" });
  assert.equal(pop.removed, false);
  w.fireDoc("keydown", { key: "Escape", preventDefault() { prevented += 1; } });
  assert.equal(pop.removed, true);
  assert.equal(prevented, 1);
  pop = await open();
  w.more().fire("click");
  await tick();
  assert.equal(pop.removed, true, "a second click on More closes it");
  pop = await open();
  tb.hide();
  assert.equal(pop.removed, true);
  assert.deepEqual([w.docListeners.pointerdown, w.docListeners.keydown].map((l) => l.length), [0, 0]);
});

test("the More menu isolates keys and pointer events from the page", async () => {
  const w = makeToolbarWorld({ canvasWidth: 460 });
  createEditorToolbar(fullOptions(w)).show(w.outer);
  w.more().fire("click");
  await tick();
  const pop = w.popover();
  for (const type of ["keydown", "keyup", "keypress", "pointerdown", "pointerup", "mousedown", "click", "wheel"]) {
    let stopped = 0;
    pop.fire(type, { stopPropagation() { stopped += 1; } });
    assert.equal(stopped, 1, type);
  }
});

test("arrow keys move through the menu rows and Escape puts focus back on the canvas", async () => {
  const w = makeToolbarWorld({ canvasWidth: 460 });
  let focused = 0;
  w.outer.querySelector = (sel) => (sel === ".excalidraw-container" ? { focus() { focused += 1; } } : null);
  createEditorToolbar(fullOptions(w)).show(w.outer);
  w.more().fire("click");
  await tick();
  const pop = w.popover();
  const rows = pop.children.filter((n) => n.tag === "button");
  w.fireDoc("keydown", { key: "ArrowDown" });
  assert.equal(w.doc.activeElement, rows[0]);
  w.fireDoc("keydown", { key: "ArrowDown" });
  assert.equal(w.doc.activeElement, rows[1]);
  w.fireDoc("keydown", { key: "ArrowUp" });
  w.fireDoc("keydown", { key: "ArrowUp" });
  assert.equal(w.doc.activeElement, rows[2], "wraps to the last row");
  w.fireDoc("keydown", { key: "Escape" });
  assert.equal(pop.removed, true);
  assert.equal(focused, 1);
});

test("a hidden Frames button still opens the flyout from the More menu", async () => {
  const w = makeToolbarWorld({ canvasWidth: 150 });
  const added = [];
  const tb = createEditorToolbar(fullOptions(w, { onAddFrame: (p) => added.push(p) }));
  tb.show(w.outer);
  assert.equal(w.button("frames").hidden, true);
  w.more().fire("click");
  await tick();
  const row = w.popover().children.filter((n) => n.tag === "button").find((r) => r.children[1]?.textContent === "Frames");
  assert.ok(row);
  row.fire("click");
  await tick();
  const frames = w.popover();
  assert.ok(frames, "the flyout opens");
  frames.children.filter((n) => n.tag === "button")[3].fire("click");
  await tick();
  assert.deepEqual(added, ["4:3"]);
  tb.hide();
});

// ---- Frames flyout ---------------------------------------------------------------------------------------------------

test("Frames flyout: presets, gated Reformat group, layouts with the last preset, and popover lifecycle", async () => {
  const w = makeToolbarWorld();
  const calls = [];
  let canR = false;
  const tb = createEditorToolbar(BASE({
    doc: w.doc,
    onAddFrame: (p) => calls.push(["add", p]), onReformatFrame: (p) => calls.push(["reformat", p]), canReformat: () => canR,
    onMakeSlide: () => calls.push(["slide"]), onLayout: (k, p) => calls.push(["layout", k, p]),
  }));
  tb.show(w.outer);
  const btn = () => w.button("frames");
  const openIt = async () => { btn().fire("click"); await tick(); return w.popover(); };
  let pop = await openIt();
  assert.ok(pop, "popover opens");
  assert.equal(pop.style.zIndex, "52");
  assert.equal(btn().attrs["aria-expanded"], "true");
  assert.equal(btn().attrs["aria-haspopup"], "menu");
  const rows = () => pop.children.filter((n) => n.tag === "button");
  assert.deepEqual(rows().map((r) => r.textContent), [
    "A4", "Letter", "16:9", "4:3", "1:1", "Mobile", "A4", "Letter", "16:9", "4:3", "1:1", "Mobile", "Slide", "2x2 · 16:9", "Strip · 16:9",
  ]);
  assert.deepEqual(rows().slice(6, 12).map((r) => r.disabled), Array(6).fill(true));
  rows()[6].fire("click");
  await tick();
  assert.deepEqual(calls, []);
  assert.equal(pop.removed, false);
  rows()[3].fire("click");
  await tick();
  assert.deepEqual(calls, [["add", "4:3"]]);
  assert.equal(pop.removed, true, "closes after an action");
  assert.equal(btn().attrs["aria-expanded"], "false");
  canR = true;
  pop = await openIt();
  assert.deepEqual(rows().slice(6, 12).map((r) => r.disabled), Array(6).fill(false));
  assert.equal(rows()[13].textContent, "2x2 · 4:3");
  rows()[13].fire("click");
  await tick();
  pop = await openIt();
  rows()[10].fire("click");
  await tick();
  pop = await openIt();
  assert.equal(rows()[14].textContent, "Strip · 1:1");
  rows()[14].fire("click");
  pop = await openIt();
  rows()[12].fire("click");
  await tick();
  assert.deepEqual(calls.slice(1), [["layout", "2x2", "4:3"], ["reformat", "1:1"], ["layout", "strip", "1:1"], ["slide"]]);
  tb.hide();
});

test("Frames flyout closes on outside pointerdown, Esc and hide; inside pointerdown keeps it; listeners removed", async () => {
  const w = makeToolbarWorld();
  const tb = createEditorToolbar(BASE({ doc: w.doc, onAddFrame() {} }));
  tb.show(w.outer);
  const btn = () => w.button("frames");
  const open = async () => { btn().fire("click"); await tick(); return w.popover(); };
  let pop = await open();
  w.fireDoc("pointerdown", { target: pop.children[0] });
  assert.equal(pop.removed, false);
  w.fireDoc("pointerdown", { target: w.body });
  assert.equal(pop.removed, true);
  assert.deepEqual([w.docListeners.pointerdown, w.docListeners.keydown].map((l) => l.length), [0, 0]);
  pop = await open();
  let prevented = false;
  w.fireDoc("keydown", { key: "a" });
  assert.equal(pop.removed, false);
  w.fireDoc("keydown", { key: "Escape", preventDefault() { prevented = true; } });
  assert.equal(pop.removed, true);
  assert.equal(prevented, true);
  pop = await open();
  btn().fire("click");
  await tick();
  assert.equal(pop.removed, true, "second click on the button toggles it closed");
  pop = await open();
  tb.hide();
  assert.equal(pop.removed, true);
  assert.deepEqual([w.docListeners.pointerdown, w.docListeners.keydown].map((l) => l.length), [0, 0]);
});

test("Frames button and Reformat group are absent without their callbacks", () => {
  const w = makeToolbarWorld();
  createEditorToolbar(BASE({ doc: w.doc })).show(w.outer);
  assert.equal(w.button("frames"), null);
});
