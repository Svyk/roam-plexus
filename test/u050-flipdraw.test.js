import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { SETTING_IDS, createSettingsPanel, readSettings } from "../src/settings.js";
import { DEFAULT_BY_ID } from "../src/model/keymap.js";
import {
  FLIP_BACK_LABELS, backBlocks, backHasText, dispatchFlip, flipBackOf, isInternalChild, notesOwner,
} from "../src/model/flip-draw.js";
import * as flipPack from "../src/packs/flip.js";
import { HOTKEY_CODES } from "../src/view/hotkeys.js";
import { activeDrawingFlip, createDrawingFlip } from "../src/view/flip-draw.js";
import { FakeDoc, FakeNode, fire } from "./helpers-fake-dom.js";

FakeNode.prototype.querySelectorAll = function querySelectorAll(sel) {
  const classes = sel.split(",").map((s) => s.trim().replace(/^\./, ""));
  const out = [];
  this.walk((n) => { if (n !== this && classes.some((c) => n.className.split(/\s+/).includes(c))) out.push(n); });
  return out;
};

function matchesSimple(node, sel) {
  const parts = String(sel ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const classes = String(node.className ?? "").split(/\s+/).filter(Boolean);
  const tag = String(node.tagName ?? "").toLowerCase();
  return parts.some((p) => (p.startsWith(".") ? classes.includes(p.slice(1)) : tag === p.toLowerCase()));
}

function closestInTree(node, sel) {
  for (let n = node; n; n = n.parentNode) if (matchesSimple(n, sel)) return n;
  return null;
}

const DRAW = "drawUid01";
const DRAW_STRING = "{{[[excalidraw]]}}";
const noPause = () => Promise.resolve();

function world({ children = [], mode = "notes", motion = false, pause = noPause, notesKids = [] } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  const store = { [DRAW]: { uid: DRAW, string: DRAW_STRING, children: [...children] } };
  for (const c of children) store[c.uid] = store[c.uid] ?? { uid: c.uid, string: c.string, children: c.string === "Notes" ? [...notesKids] : [] };
  const calls = { create: [], render: [], unmount: [], toasts: [] };
  let n = 0;
  const host = {
    graphName: () => "g",
    pullBlock: (uid) => store[uid] ?? null,
    createBlock: async ({ parentUid, string }) => {
      const uid = `new00000${++n}`;
      calls.create.push({ parentUid, string, uid });
      store[uid] = { uid, string, children: [] };
      store[parentUid].children.push({ uid, string });
      return uid;
    },
  };
  const components = {
    renderBlock: ({ uid, el }) => {
      calls.render.push(uid);
      const input = doc.createElement("div");
      input.className = "rm-block__input";
      input.id = `block-input-w-${uid}`;
      input.scrolled = 0;
      input.scrollIntoView = () => { input.scrolled += 1; };
      el.append(input);
    },
    unmountNode: ({ el }) => calls.unmount.push(el),
  };
  const state = { mode, motion };
  const flip = createDrawingFlip({
    doc, host, components, editor: () => ({ outer, drawingUid: DRAW }), toast: (m) => calls.toasts.push(m),
    mode: () => state.mode, motion: () => state.motion, pause, turnMs: 0,
  });
  return { doc, outer, store, calls, host, flip, state };
}

const NOTES = { uid: "notesUid1", string: "Notes" };

test("dispatcher: a selection goes to flipSelection, nothing selected flips the drawing, a missing or refusing flipSelection toasts", async () => {
  const log = [];
  const toast = (m) => log.push(["toast", m]);
  const base = { flipDrawing: () => { log.push(["drawing"]); return true; }, toast };
  assert.equal(dispatchFlip({ ...base, selected: 0, flipSelection: () => log.push(["selection"]) }), true);
  assert.deepEqual(log.splice(0), [["drawing"]]);
  assert.equal(dispatchFlip({ ...base, selected: 2, flipSelection: () => { log.push(["selection"]); return true; } }), true);
  assert.deepEqual(log.splice(0), [["selection"]]);
  assert.equal(dispatchFlip({ ...base, selected: 1 }), false);
  assert.deepEqual(log.splice(0), [["toast", "Select a shape to flip"]]);
  assert.equal(dispatchFlip({ ...base, selected: 1, flipSelection: () => false }), false);
  assert.deepEqual(log.splice(0), [["toast", "Select a shape to flip"]]);
  assert.equal(await dispatchFlip({ ...base, selected: 1, flipSelection: async () => false }), false);
  assert.deepEqual(log.splice(0), [["toast", "Select a shape to flip"]]);
  assert.equal(dispatchFlip({ selected: 0 }), false);
});

test("the key and the setting: Alt+Shift+F on the canvas, Drawing back shows defaults to the Notes block", () => {
  assert.equal(DEFAULT_BY_ID.get("flip").spec, "alt-shift-f");
  assert.equal(DEFAULT_BY_ID.get("flip").scope, "canvas");
  assert.equal(HOTKEY_CODES.KeyF, "flip");
  assert.equal(SETTING_IDS.flipBack, "flip-back");
  const api = (init = {}) => ({ settings: { get: (id) => init[id] } });
  assert.equal(readSettings(api()).flipBack, "Notes block");
  assert.equal(readSettings(api({ "flip-back": "All children of the drawing block" })).flipBack, "All children of the drawing block");
  assert.equal(readSettings(api({ "flip-back": "zz" })).flipBack, "Notes block");
  const row = createSettingsPanel().settings.find((x) => x.id === "flip-back");
  assert.equal(row.name, "Drawing back shows");
  assert.equal(row.action.type, "select");
  assert.deepEqual(row.action.items, ["Notes block", "All children of the drawing block"]);
  assert.equal(typeof row.action.onChange, "function");
  assert.equal(flipBackOf("All children of the drawing block"), "all");
  assert.equal(flipBackOf("Notes block"), "notes");
  assert.equal(flipBackOf(undefined), "notes");
  assert.deepEqual([...FLIP_BACK_LABELS], ["Notes block", "All children of the drawing block"]);
});

test("back blocks: the Notes block, or every child that is not a Plexus internal", () => {
  const kids = [
    { uid: "a0000000a", string: "{{[[plexus-regions]]}}" }, { uid: "b0000000b", string: "Name:: Plant" }, { uid: "c0000000c", string: "roam/meta::" },
    NOTES, { uid: "d0000000d", string: "plain note" },
  ];
  assert.deepEqual(backBlocks(kids, "notes"), [NOTES]);
  assert.deepEqual(backBlocks(kids, "all").map((b) => b.uid), ["notesUid1", "d0000000d"]);
  assert.deepEqual(backBlocks([], "notes"), []);
  assert.equal(isInternalChild("{{[[plexus-cards]]}}"), true);
  assert.equal(isInternalChild("hello"), false);
  assert.equal(isInternalChild("Print sheets"), true, "the print records' container");
  assert.equal(isInternalChild("  Print sheets "), true);
  assert.equal(isInternalChild("Print sheets of the plant"), false, "only the exact string");
  assert.deepEqual(backBlocks([{ uid: "p0000000p", string: "Print sheets" }, { uid: "d0000000d", string: "plain note" }], "all").map((b) => b.uid), ["d0000000d"]);
  assert.equal(backHasText([{ string: "  " }, { string: "" }]), false);
  assert.equal(backHasText([{ string: "" }, { string: "x" }]), true);
});

test("opening creates the Notes block lazily, as a child of the drawing block only", async () => {
  const w = world();
  assert.equal(await w.flip.open(), true);
  assert.deepEqual(w.calls.create, [{ parentUid: DRAW, string: "Notes", uid: "new000001" }]);
  assert.equal(w.store[DRAW].string, DRAW_STRING);
  assert.equal(w.flip.isFlipped(), true);
  // the empty back shows the placeholder and no block yet
  const panel = w.flip.panel();
  assert.equal(panel.findAll("plexus-flip-new")[0].textContent, "Notes about this drawing");
  assert.deepEqual(w.calls.render, []);
});

test("an existing Notes block with children is rendered as is and nothing is created", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "first" }] });
  await w.flip.open();
  assert.deepEqual(w.calls.create, []);
  assert.deepEqual(w.calls.render, ["notesUid1"]);
});

test("the empty back becomes a real block under Notes on first focus, then Roam renders it", async () => {
  const w = world({ children: [NOTES] });
  await w.flip.open();
  const row = w.flip.panel().findAll("plexus-flip-new")[0];
  fire(row, "focus");
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(w.calls.create, [{ parentUid: "notesUid1", string: "", uid: "new000001" }]);
  assert.deepEqual(w.calls.render, ["notesUid1"]);
  assert.equal(w.store[DRAW].string, DRAW_STRING);
  assert.equal(w.flip.panel().findAll("plexus-flip-new").length, 0);
});

test("the setting switches the back: all children skips Plexus internals and creates nothing", async () => {
  const kids = [{ uid: "reg000001", string: "{{[[plexus-regions]]}}" }, { uid: "nam000001", string: "Name:: X" }, NOTES, { uid: "own000001", string: "my own note" }];
  const w = world({ children: kids, mode: "all" });
  await w.flip.open();
  assert.deepEqual(w.calls.render, ["notesUid1", "own000001"]);
  assert.deepEqual(w.calls.create, []);
  await w.flip.close();
  w.state.mode = "notes";
  await w.flip.open();
  assert.deepEqual(w.calls.render.slice(2), ["notesUid1"].filter(() => false));
  const empty = world({ mode: "all" });
  await empty.flip.open();
  fire(empty.flip.panel().findAll("plexus-flip-new")[0], "click");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(empty.calls.create.map((c) => c.parentUid), [DRAW]);
});

test("toggle: Drawing | Notes follows the flip, and the count dot shows only when the back has text", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  const toggle = w.flip.toggleEl();
  const [front, back] = toggle.children;
  assert.equal(front.textContent, "Drawing");
  assert.equal(back.getAttribute("title"), "Notes (has text)");
  const dot = back.findAll("plexus-flip-dot")[0];
  assert.equal(dot.hidden, false);
  assert.equal(front.getAttribute("aria-pressed"), "true");
  fire(back, "click");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(back.getAttribute("aria-pressed"), "true");
  assert.equal(front.getAttribute("aria-pressed"), "false");
  assert.ok(w.outer.classList.contains("plexus-flipped"));
  fire(front, "click");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.flip.isFlipped(), false);
  assert.equal(front.getAttribute("aria-pressed"), "true");
  assert.equal(w.outer.classList.contains("plexus-flipped"), false);
  assert.equal(w.flip.panel(), null);
  const bare = world({ children: [NOTES] });
  assert.equal(bare.flip.toggleEl().children[1].findAll("plexus-flip-dot")[0].hidden, true);
  assert.equal(bare.flip.toggleEl().children[1].getAttribute("title"), "Notes");
});

test("Escape flips back; while a block is being edited the first Escape is Roam's and the second flips back", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  await w.flip.open();
  const ta = w.doc.createElement("textarea");
  w.flip.panel().append(ta);
  const first = fire(ta, "keydown", { key: "Escape" });
  assert.equal(first.defaultPrevented, false);
  assert.equal(w.flip.isFlipped(), true);
  const second = fire(w.doc.body, "keydown", { key: "Escape" });
  assert.equal(second.defaultPrevented, true);
  assert.equal(w.flip.isFlipped(), false);
  // the guard is gone after the flip back
  assert.equal(w.doc.listeners.filter((l) => l.type === "keydown").length, 0);
});

test("while flipped the canvas does not get keys or pointer events; the panel keeps its own", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  await w.flip.open();
  const seen = [];
  w.doc.body.addEventListener("keydown", () => seen.push("body"));
  w.outer.addEventListener("keydown", () => seen.push("outer"));
  fire(w.doc.body, "keydown", { key: "Delete" });
  fire(w.outer, "keydown", { key: "z" });
  assert.deepEqual(seen, []);
  const ta = w.doc.createElement("textarea");
  w.flip.panel().append(ta);
  fire(ta, "keydown", { key: "a" });
  assert.deepEqual(seen, []);
  for (const type of ["pointerdown", "wheel", "click"]) fire(w.flip.panel(), type);
  assert.deepEqual(seen, []);
  await w.flip.close();
  fire(w.doc.body, "keydown", { key: "Delete" });
  assert.deepEqual(seen, ["body"]);
});

test("reduced motion puts no turn class on the panel; with motion the panel turns and then goes", async () => {
  const still = world({ children: [NOTES], motion: false });
  await still.flip.open();
  assert.equal(/plexus-flip-(in|out)/.test(still.flip.panel().className), false);
  await still.flip.close();
  assert.equal(still.flip.panel(), null);

  let release;
  const gate = new Promise((r) => { release = r; });
  const moving = world({ children: [NOTES], motion: true, pause: () => gate });
  await moving.flip.open();
  assert.ok(moving.flip.panel().className.includes("plexus-flip-in"));
  const closing = moving.flip.close();
  assert.ok(moving.flip.panel().className.includes("plexus-flip-out"));
  release();
  await closing;
  assert.equal(moving.flip.panel(), null);
});

test("the drawing block's own string is never written, and a failed create toasts without breaking the flip state", async () => {
  const w = world();
  w.host.createBlock = async () => { throw new Error("refused"); };
  assert.equal(await w.flip.open(), false);
  assert.equal(w.flip.isFlipped(), false);
  assert.deepEqual(w.calls.toasts, ["Could not add notes"]);
  assert.equal(w.store[DRAW].string, DRAW_STRING);
  assert.equal(w.outer.children.filter((c) => c.className.includes("plexus-flip-panel")).length, 0);
});

test("open with scrollTo scrolls the block into view; the controller is the active one and dispose removes everything", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  assert.equal(activeDrawingFlip(), w.flip);
  await w.flip.open({ scrollTo: "notesUid1" });
  const hit = w.flip.panel().querySelectorAll(".rm-block__input")[0];
  for (let i = 0; i < 6 && hit.scrolled === 0; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(hit.scrolled, 1);
  assert.ok(hit.className.includes("plexus-flip-found"));
  w.flip.dispose();
  assert.equal(activeDrawingFlip(), null);
  assert.equal(w.outer.children.length, 0);
  assert.equal(w.doc.listeners.filter((l) => l.type === "keydown").length, 0);
});

test("notesOwner: a block under a drawing's Notes block finds the drawing, anything else is null", () => {
  const tree = {
    page0001: { string: "", parent: null }, drw000001: { string: DRAW_STRING, parent: "page0001" }, notes0001: { string: "Notes", parent: "drw000001" },
    note00001: { string: "a note", parent: "notes0001" }, deep00001: { string: "deeper", parent: "note00001" },
    other0001: { string: "Notes", parent: "page0001" }, child0001: { string: "x", parent: "other0001" }, plain0001: { string: "x", parent: "drw000001" },
  };
  const read = {
    pullBlock: (u) => (tree[u] ? { string: tree[u].string } : null),
    parentOf: (u) => (tree[u]?.parent ? { uid: tree[u].parent, isPage: tree[u].parent === "page0001" } : null),
  };
  assert.deepEqual(notesOwner("note00001", read), { drawingUid: "drw000001", notesUid: "notes0001" });
  assert.deepEqual(notesOwner("deep00001", read), { drawingUid: "drw000001", notesUid: "notes0001" });
  assert.deepEqual(notesOwner("notes0001", read), { drawingUid: "drw000001", notesUid: "notes0001" });
  assert.equal(notesOwner("child0001", read), null);
  assert.equal(notesOwner("plain0001", read), null);
  assert.equal(notesOwner("nothere01", read), null);
});

test("openDrawing with flipTo opens the drawing, then turns it over scrolled to the block; actions.flip dispatches", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  w.flip.dispose();
  const toasts = [];
  const state = { editor: null };
  const host = { openBlock: async () => { state.editor = { app: { state: {} }, drawingUid: DRAW }; }, pullBlock: (u) => w.store[u] ?? null, parentOf: () => null };
  const actions = createActions({
    host, cache: {}, cold: {}, spotlight() {}, getSettings: () => ({}), toaster: { show: (m) => toasts.push(m) }, api: {},
    doc: { querySelectorAll: () => [] },
    native: { activeEditor: () => state.editor, selectedElementIds: () => (state.selected ?? []) },
  });
  assert.equal(actions.flipDrawing(), false);
  assert.deepEqual(toasts.splice(0), ["Open a drawing full-screen first"]);
  const opening = actions.openDrawing(DRAW, { flipTo: "notesUid1" });
  await new Promise((r) => setTimeout(r, 20));
  const flip = createDrawingFlip({
    doc: w.doc, host: w.host, components: { renderBlock: () => {} }, editor: () => ({ outer: w.outer, drawingUid: DRAW }),
    mode: () => "notes", motion: () => false, pause: noPause,
  });
  assert.ok(await opening);
  assert.equal(flip.isFlipped(), true);
  assert.equal(await actions.flip(), true);
  assert.equal(flip.isFlipped(), false);
  // turned back: a selection with no flipSelection toasts instead of flipping the drawing
  state.selected = ["e1"];
  assert.equal(actions.flip(), false);
  assert.deepEqual(toasts.splice(0), ["Select a shape to flip"]);
  assert.equal(flip.isFlipped(), false);
  state.selected = [];
  assert.equal(await actions.flip(), true);
  assert.equal(flip.isFlipped(), true);
  flip.dispose();
});

test("the pack: one command named Flip drawing with the key, and no write when no drawing is open", () => {
  const env = { toast: (m) => toasts.push(m) };
  const toasts = [];
  const [row] = flipPack.commands(env);
  assert.equal(flipPack.id, "flip");
  assert.equal(row.label, "Flip drawing");
  assert.equal(row.hotkey, "Shift+Alt+F");
  row.run();
  assert.deepEqual(toasts, ["Open a drawing full-screen first"]);
});

test("toggle: sits at the end of the crumb bar when the editor has one, and in the corner when it does not", () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  const bar = doc.createElement("div");
  bar.className = "plexus-portal plexus-crumbs plexus-crumbs-nav";
  outer.append(bar);
  const host = { graphName: () => "g", pullBlock: () => ({ uid: DRAW, string: DRAW_STRING, children: [] }), createBlock: async () => "x" };
  const flip = createDrawingFlip({ doc, host, components: { renderBlock: () => {}, unmountNode: () => {} }, editor: () => ({ outer, drawingUid: DRAW }), turnMs: 0, pause: noPause });
  assert.equal(flip.toggleEl().parentNode, bar);
  assert.ok(flip.toggleEl().className.includes("plexus-flip-toggle-inbar"));
  const bare = world({ children: [NOTES] });
  assert.equal(bare.flip.toggleEl().parentNode, bare.outer);
  assert.equal(bare.flip.toggleEl().className.includes("plexus-flip-toggle-inbar"), false);
});

test("flipped: the canvas overlays that live on the body (minimap, embed cards, dock, popout, library tab, link marks, regions, dog-ears) hide", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/packs/flip.css", import.meta.url), "utf8");
  for (const cls of ["plexus-minimap", "plexus-embed", "plexus-dock-island", "plexus-dock-popout", "plexus-lib-tab", "plexus-linkmarks", "plexus-regions-layer", "plexus-flip-badges"]) {
    assert.ok(css.includes(`body.plexus-flipped .plexus-portal.${cls}`), cls);
  }
});

test("Escape typed in a Notes block reaches Roam above the panel, so the block is left; other keys stay in the panel", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  await w.flip.open();
  const seen = [];
  w.doc.body.addEventListener("keydown", (e) => seen.push(e.key));
  const ta = w.doc.createElement("textarea");
  w.flip.panel().append(ta);
  fire(ta, "keydown", { key: "Escape" });
  fire(ta, "keydown", { key: "a" });
  assert.deepEqual(seen, ["Escape"]);
  assert.equal(w.flip.isFlipped(), true);
});

test("pointerup always bubbles out of Notes and mouseup falls back to bubbling without MouseEvent; mousedown/click stay stopped", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  await w.flip.open();
  const seenBody = [];
  const seenOuter = [];
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "wheel"]) {
    w.doc.body.addEventListener(type, () => seenBody.push(type));
    w.outer.addEventListener(type, () => seenOuter.push(type));
  }
  const block = w.doc.createElement("div");
  block.className = "rm-block";
  w.flip.panel().append(block);
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "wheel"]) fire(block, type);
  assert.deepEqual(seenBody, ["pointerup", "mouseup"]);
  assert.deepEqual(seenOuter, ["pointerup", "mouseup"]);
});

test("clicking empty space or pressing Escape in Notes while .block-highlight-blue is active clears highlight even when outer lives inside Roam's ancestor .rm-block", async () => {
  const w = world({ children: [NOTES], notesKids: [{ uid: "kid000001", string: "text" }] });
  w.doc.defaultView = {
    MouseEvent: class FakeMouseEvent {
      constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; this.cancelable = !!init.cancelable; }
      preventDefault() { this.defaultPrevented = true; }
      stopPropagation() { this.stopped = true; }
      stopImmediatePropagation() { this.stopped = true; }
    },
  };
  w.doc.body.dispatchEvent = (ev) => { fire(w.doc.body, ev.type, ev); return true; };

  // Mirror real Roam DOM: outer (.excalidraw-outer-container) sits inside the drawing's .rm-block/.roam-block-container
  // and inside Roam's React wrapper <div> that stops mousedown/mouseup/click before they reach document.body.
  const drawingBlock = w.doc.createElement("div");
  drawingBlock.className = "roam-block-container rm-block";
  const drawingMain = w.doc.createElement("div");
  drawingMain.className = "rm-block-main";
  const roamWrapper = w.doc.createElement("div");
  for (const type of ["mousedown", "mouseup", "click"]) roamWrapper.addEventListener(type, (e) => e.stopPropagation());
  w.outer.className = "excalidraw-outer-container full-screen";
  drawingBlock.append(drawingMain);
  drawingMain.append(roamWrapper);
  roamWrapper.append(w.outer);
  w.doc.body.append(drawingBlock);

  await w.flip.open();
  const panel = w.flip.panel();
  assert.equal(panel.getAttribute("tabindex"), "-1");
  const attachClosest = (node) => { node.walk((n) => { n.closest = (sel) => closestInTree(n, sel); }); };
  const hl = w.doc.createElement("div");
  hl.className = "rm-block block-highlight-blue";
  panel.append(hl);
  attachClosest(w.doc.body);

  const bodyEvents = [];
  const outerDowns = [];
  const outerKeys = [];
  w.doc.body.addEventListener("mousedown", () => bodyEvents.push("mousedown"));
  w.doc.body.addEventListener("mouseup", () => bodyEvents.push("mouseup"));
  w.outer.addEventListener("mousedown", () => outerDowns.push("mousedown"));
  w.outer.addEventListener("keydown", (e) => outerKeys.push(e.key));

  // Sanity check: e.target.closest(".rm-block") on panel itself climbs to the drawing's ancestor .rm-block.
  assert.equal(panel.closest(".rm-block, .roam-block-container"), drawingBlock);

  // Escape clears the highlight through body without hitting outer, closing the panel, or leaking to Excalidraw.
  const esc = fire(panel, "keydown", { key: "Escape" });
  assert.equal(esc.defaultPrevented, true);
  assert.deepEqual(outerKeys, []);
  assert.equal(w.flip.isFlipped(), true);
  assert.deepEqual(outerDowns, []);
  assert.deepEqual(bodyEvents, ["mousedown", "mouseup"]);

  // Clicking empty panel whitespace clears highlight even though an ancestor .rm-block wraps outer.
  bodyEvents.length = 0;
  fire(panel, "mousedown");
  assert.deepEqual(outerDowns, []);
  assert.deepEqual(bodyEvents, ["mousedown", "mouseup"]);

  // Clicking a .rm-block INSIDE panel does NOT trigger empty-space highlight clearing.
  bodyEvents.length = 0;
  fire(hl, "mousedown");
  assert.deepEqual(bodyEvents, []);

  // mouseup on a Notes block (and on outer/toggle while flipped) is relayed past roamWrapper directly to doc.body
  // so Roam's document bubble mouseup listener always disarms block drag-selection.
  bodyEvents.length = 0;
  fire(hl, "mouseup");
  assert.deepEqual(bodyEvents, ["mouseup"]);

  bodyEvents.length = 0;
  fire(w.flip.toggleEl(), "mouseup");
  assert.deepEqual(bodyEvents, ["mouseup"]);

  // Closing the flipped panel clears any active highlight and stops relaying outer mouseup.
  bodyEvents.length = 0;
  await w.flip.close();
  assert.deepEqual(bodyEvents, ["mousedown", "mouseup"]);
  assert.equal(w.flip.isFlipped(), false);

  bodyEvents.length = 0;
  fire(w.outer, "mouseup");
  assert.deepEqual(bodyEvents, [], "once unflipped, outer mouseup is left to Excalidraw/Roam");
});
