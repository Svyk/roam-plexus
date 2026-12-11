import assert from "node:assert/strict";
import test from "node:test";

import { clampWidth, closeAllSidePanels, closeSidePanel, openSidePanel, passKeys, registerPanelTab, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

function tabSpec(id, log, extra = {}) {
  return {
    id, title: id.toUpperCase(),
    render: (pane, ctx) => { log.push(`render:${id}`); pane.textContent = id; pane.ctx = ctx; },
    dispose: () => log.push(`dispose:${id}`),
    ...extra,
  };
}

function setup() {
  const doc = new FakeDoc();
  const host = doc.createElement("div");
  host.className = "excalidraw-outer-container full-screen";
  doc.body.append(host);
  const canvas = doc.createElement("canvas");
  host.append(canvas);
  const log = [];
  const offs = [registerPanelTab(tabSpec("one", log)), registerPanelTab(tabSpec("two", log))];
  const cleanup = () => { closeSidePanel(); for (const off of offs) off(); };
  return { doc, host, canvas, log, offs, cleanup };
}

test("a tab needs an id, a title and render", () => {
  assert.throws(() => registerPanelTab({ id: "x" }), /needs an id/);
  assert.throws(() => registerPanelTab(null), /needs an id/);
});

test("open shows the panel with one tab rendered; the other renders only when shown, and only once", () => {
  const s = setup();
  const handle = openSidePanel({ doc: s.doc, host: s.host });
  assert.ok(handle.isOpen());
  assert.equal(s.doc.body.children.filter((c) => c.className.split(" ").includes("plexus-sp")).length, 1);
  assert.deepEqual(s.log, ["render:one"]);
  assert.equal(handle.activeTab(), "one");
  handle.show("two");
  handle.show("one");
  handle.show("two");
  assert.deepEqual(s.log, ["render:one", "render:two"]);
  assert.equal(handle.el.findAll("plexus-sp-tab").length, 2);
  assert.equal(handle.show("missing"), false);
  s.cleanup();
});

test("opening again focuses the same panel and can switch tab; it never adds a second one", () => {
  const s = setup();
  const a = openSidePanel({ doc: s.doc, host: s.host });
  const b = openSidePanel({ doc: s.doc, tab: "two", host: s.host });
  assert.equal(a, b);
  assert.equal(b.activeTab(), "two");
  assert.equal(s.doc.body.children.filter((c) => c.className.split(" ").includes("plexus-sp")).length, 1);
  assert.equal(sidePanelHandle(), a);
  s.cleanup();
});

test("close removes the node, disposes only rendered tabs, un-narrows the host and drops every listener", () => {
  const s = setup();
  const before = countListeners(s.doc);
  const handle = openSidePanel({ doc: s.doc, host: s.host, rightOffset: 10 });
  assert.ok(s.host.classList.contains("plexus-sp-narrowed"));
  assert.equal(s.host.style["--plexus-sp-w"], "330px");
  handle.close();
  assert.equal(handle.isOpen(), false);
  assert.equal(s.doc.body.children.filter((c) => c.className.split(" ").includes("plexus-sp")).length, 0);
  assert.deepEqual(s.log, ["render:one", "dispose:one"]);
  assert.equal(s.host.classList.contains("plexus-sp-narrowed"), false);
  assert.equal(s.host.style["--plexus-sp-w"], undefined);
  assert.equal(countListeners(s.doc), before);
  assert.equal(sidePanelHandle(), null);
  handle.close();
  assert.deepEqual(s.log, ["render:one", "dispose:one"]);
  s.cleanup();
});

test("a tab registered while the panel is open appears; removing it disposes it", () => {
  const s = setup();
  const handle = openSidePanel({ doc: s.doc, host: s.host });
  const off = registerPanelTab(tabSpec("three", s.log));
  assert.deepEqual(handle.tabIds(), ["one", "two", "three"]);
  handle.show("three");
  off();
  assert.deepEqual(handle.tabIds(), ["one", "two"]);
  assert.ok(s.log.includes("dispose:three"));
  assert.equal(handle.activeTab(), "one");
  s.cleanup();
});

test("a tab that throws in render shows a short message and the other tabs still work", () => {
  const s = setup();
  const off = registerPanelTab({ id: "bad", title: "Bad", render: () => { throw new Error("boom"); } });
  const handle = openSidePanel({ doc: s.doc, tab: "bad", host: s.host });
  assert.equal(handle.el.findAll("plexus-sp-pane")[0].textContent, "This tab could not load.");
  assert.equal(handle.show("one"), true);
  off();
  s.cleanup();
});

test("tabs passed to open belong to that panel only", () => {
  const s = setup();
  const handle = openSidePanel({ doc: s.doc, host: s.host, tabs: [tabSpec("mine", s.log)] });
  assert.deepEqual(handle.tabIds(), ["one", "two", "mine"]);
  handle.close();
  const next = openSidePanel({ doc: s.doc, host: s.host });
  assert.deepEqual(next.tabIds(), ["one", "two"]);
  s.cleanup();
});

test("typing inside the panel never reaches the page; Escape from inside goes to the canvas, a second Escape closes", () => {
  const s = setup();
  const reached = [];
  s.doc.addEventListener("keydown", (e) => reached.push(e.key));
  s.doc.addEventListener("input", () => reached.push("input"));
  let focusedCanvas = 0;
  const handle = openSidePanel({ doc: s.doc, host: s.host, focusCanvas: () => { focusedCanvas += 1; s.canvas.focus(); return true; } });
  const input = s.doc.createElement("input");
  handle.el.findAll("plexus-sp-pane")[0].append(input);
  fire(input, "keydown", { key: "a" });
  fire(input, "input", {});
  fire(input, "keyup", { key: "a" });
  assert.deepEqual(reached, []);
  const first = fire(input, "keydown", { key: "Escape" });
  assert.equal(first.defaultPrevented, true);
  assert.equal(focusedCanvas, 1);
  assert.ok(handle.isOpen());
  assert.deepEqual(reached, []);
  fire(s.canvas, "keydown", { key: "Escape" });
  assert.equal(handle.isOpen(), false);
  s.cleanup();
});

test("Escape in a text box with text reaches the box and leaves the panel alone; an empty box behaves as before", () => {
  const s = setup();
  let focusedCanvas = 0;
  const handle = openSidePanel({ doc: s.doc, host: s.host, focusCanvas: () => { focusedCanvas += 1; s.canvas.focus(); return true; } });
  const input = s.doc.createElement("input");
  handle.el.findAll("plexus-sp-pane")[0].append(input);
  const seen = [];
  input.addEventListener("keydown", (e) => seen.push(e.key));
  input.value = "abc";
  const first = fire(input, "keydown", { key: "Escape", target: input });
  assert.deepEqual(seen, ["Escape"]);
  assert.equal(first.defaultPrevented, false);
  assert.equal(focusedCanvas, 0);
  input.value = "";
  const second = fire(input, "keydown", { key: "Escape", target: input });
  assert.equal(second.defaultPrevented, true);
  assert.equal(focusedCanvas, 1);
  assert.deepEqual(seen, ["Escape"]);
  s.cleanup();
});

test("closeAllSidePanels closes this document's panel, removes its document listeners and is safe with none open", () => {
  const s = setup();
  closeAllSidePanels(s.doc);
  const handle = openSidePanel({ doc: s.doc, host: s.host });
  const count = () => s.doc.listeners.filter((l) => l.type === "keydown" || l.type === "pointerdown").length;
  assert.ok(count() > 0);
  closeAllSidePanels(new FakeDoc());
  assert.ok(handle.isOpen());
  closeAllSidePanels(s.doc);
  assert.equal(handle.isOpen(), false);
  assert.equal(count(), 0);
  assert.equal(sidePanelHandle(), null);
  assert.equal(s.doc.body.children.filter((c) => c.className.split(" ").includes("plexus-sp")).length, 0);
  s.cleanup();
});

test("Escape on the canvas alone does not close the panel; typing a key or clicking between the two Escapes disarms the second", () => {
  const s = setup();
  const handle = openSidePanel({ doc: s.doc, host: s.host, focusCanvas: () => true });
  fire(s.canvas, "keydown", { key: "Escape" });
  assert.ok(handle.isOpen());
  const input = s.doc.createElement("input");
  handle.el.append(input);
  fire(input, "keydown", { key: "Escape" });
  fire(s.canvas, "keydown", { key: "a" });
  fire(s.canvas, "keydown", { key: "Escape" });
  assert.ok(handle.isOpen());
  fire(input, "keydown", { key: "Escape" });
  fire(s.canvas, "pointerdown", {});
  fire(s.canvas, "keydown", { key: "Escape" });
  assert.ok(handle.isOpen());
  s.cleanup();
});

test("the width follows a drag, is clamped, is remembered by the next panel and moves with the arrow keys", () => {
  const s = setup();
  const handle = openSidePanel({ doc: s.doc, host: s.host });
  const grip = handle.el.findAll("plexus-sp-grip")[0];
  fire(grip, "pointerdown", { button: 0, clientX: 880 });
  fire(s.doc, "pointermove", { clientX: 800 });
  assert.equal(handle.width(), 400);
  assert.equal(handle.el.style.width, "400px");
  assert.equal(s.host.style["--plexus-sp-w"], "400px");
  fire(s.doc, "pointermove", { clientX: 5 });
  assert.equal(handle.width(), 640);
  fire(s.doc, "pointermove", { clientX: 1190 });
  assert.equal(handle.width(), 240);
  fire(s.doc, "pointerup", {});
  const after = countListeners(s.doc);
  fire(s.doc, "pointermove", { clientX: 700 });
  assert.equal(handle.width(), 240);
  fire(grip, "keydown", { key: "ArrowLeft" });
  assert.equal(handle.width(), 256);
  handle.close();
  const again = openSidePanel({ doc: s.doc, host: s.host });
  assert.equal(again.width(), 256);
  assert.ok(after >= 0);
  assert.equal(clampWidth("junk"), 320);
  assert.equal(clampWidth(100), 240);
  assert.equal(clampWidth(5000, 800), 480);
  s.cleanup();
});

test("collapse shrinks to a thin strip and the host follows; the strip opens it again", () => {
  const s = setup();
  const handle = openSidePanel({ doc: s.doc, host: s.host });
  handle.el.findAll("plexus-sp-collapse")[0].listeners.find((l) => l.type === "click").fn({});
  assert.equal(handle.isCollapsed(), true);
  assert.ok(handle.el.classList.contains("plexus-sp--collapsed"));
  assert.equal(handle.el.style.width, "28px");
  assert.equal(s.host.style["--plexus-sp-w"], "28px");
  fire(handle.el.findAll("plexus-sp-strip")[0], "click", {});
  assert.equal(handle.isCollapsed(), false);
  assert.equal(s.host.style["--plexus-sp-w"], `${handle.width()}px`);
  handle.collapse(false);
  s.cleanup();
});

test("setHost moves the narrowing to a new editor and removes it from the old one", () => {
  const s = setup();
  const other = s.doc.createElement("div");
  const handle = openSidePanel({ doc: s.doc, host: s.host });
  handle.setHost(other, 0);
  assert.equal(s.host.classList.contains("plexus-sp-narrowed"), false);
  assert.ok(other.classList.contains("plexus-sp-narrowed"));
  handle.setHost(null);
  assert.equal(other.classList.contains("plexus-sp-narrowed"), false);
  s.cleanup();
});

test("the close button closes and refresh reaches rendered tabs only", () => {
  const s = setup();
  const seen = [];
  const off = registerPanelTab({ id: "live", title: "Live", render: () => {}, refresh: () => seen.push("live") });
  const handle = openSidePanel({ doc: s.doc, tab: "live", host: s.host });
  handle.refresh();
  assert.deepEqual(seen, ["live"]);
  fire(handle.el.findAll("plexus-sp-close")[0], "click", {});
  assert.equal(handle.isOpen(), false);
  off();
  s.cleanup();
});

test("open without a document returns null", () => {
  assert.equal(openSidePanel({}), null);
});

test("keys in a text box under data-plexus-passkeys reach Roam's document handlers; Escape and other targets stay in", () => {
  const s = setup();
  const reached = [];
  s.doc.addEventListener("keydown", (e) => reached.push(`down:${e.key}`));
  s.doc.addEventListener("input", () => reached.push("input"));
  s.doc.addEventListener("keyup", (e) => reached.push(`up:${e.key}`));
  const handle = openSidePanel({ doc: s.doc, host: s.host, focusCanvas: () => true });
  const pane = handle.el.findAll("plexus-sp-pane")[0];
  const wrap = s.doc.createElement("div");
  wrap.setAttribute("data-plexus-passkeys", "");
  const area = s.doc.createElement("textarea");
  const button = s.doc.createElement("button");
  wrap.append(area, button);
  pane.append(wrap);
  fire(area, "keydown", { key: "z", metaKey: true });
  fire(area, "keydown", { key: "Enter" });
  fire(area, "input", {});
  fire(area, "keyup", { key: "Enter" });
  assert.deepEqual(reached, ["down:z", "down:Enter", "input", "up:Enter"]);
  reached.length = 0;
  fire(button, "keydown", { key: "Delete" });
  fire(area, "keydown", { key: "Escape" });
  assert.deepEqual(reached, [], "a button in the subtree and Escape never leave the panel");
  const other = s.doc.createElement("textarea");
  pane.append(other);
  fire(other, "keydown", { key: "a" });
  assert.deepEqual(reached, [], "a text box outside the marked subtree keeps its keys");
  s.cleanup();
});

test("passKeys needs a text box inside a marked node below the panel root", () => {
  const s = setup();
  const root = s.doc.createElement("div");
  root.setAttribute("data-plexus-passkeys", "");
  const area = s.doc.createElement("textarea");
  root.append(area);
  assert.equal(passKeys(root, area), false, "the root itself does not count");
  const wrap = s.doc.createElement("div");
  wrap.setAttribute("data-plexus-passkeys", "");
  const input = s.doc.createElement("input");
  input.type = "checkbox";
  const text = s.doc.createElement("input");
  wrap.append(input, text);
  root.append(wrap);
  assert.equal(passKeys(root, input), false);
  assert.equal(passKeys(root, text), true);
  const editable = s.doc.createElement("div");
  editable.isContentEditable = true;
  wrap.append(editable);
  assert.equal(passKeys(root, editable), true);
  assert.equal(passKeys(null, text), false);
  s.cleanup();
});

test("by a drawing the panel records its right offset as --plexus-sp-offset, so the sidebar room can shift it", () => {
  const s = setup();
  const handle = openSidePanel({ doc: s.doc, host: s.host });
  const root = s.doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
  assert.equal(root.style.right, "0px");
  assert.equal(root.style["--plexus-sp-offset"], "0px");
  handle.close?.();
  s.cleanup();
});
