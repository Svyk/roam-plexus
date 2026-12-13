// Item 4: two-way outline <-> drawing flip. Page/Parent notes scope on the flipped drawing (heading, dots, race guard,
// watch lifecycle) and the "Flip note to drawing" command across the real Roam cases.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { FLIP_BACK_LABELS, findChildDrawing, siblingBackBlocks } from "../src/model/flip-draw.js";
import { setBackOpener } from "../src/model/back-uses.js";
import * as flipPack from "../src/packs/flip.js";
import { activeDrawingFlip, createDrawingFlip } from "../src/view/flip-draw.js";
import { FakeDoc, FakeNode, fire } from "./helpers-fake-dom.js";

FakeNode.prototype.querySelectorAll ??= function querySelectorAll(sel) {
  const classes = sel.split(",").map((s) => s.trim().replace(/^\./, ""));
  const out = [];
  this.walk((n) => { if (n !== this && classes.some((c) => n.className.split(/\s+/).includes(c))) out.push(n); });
  return out;
};

const DRAW = "{{[[excalidraw]]}}";
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A tiny Roam: blocks and pages by uid, each with its parent. Pages carry a title.
function graph(spec) {
  const map = new Map();
  for (const [uid, b] of Object.entries(spec)) map.set(uid, { uid, string: b.string ?? "", title: b.title ?? null, parent: b.parent ?? null, kids: [] });
  for (const b of map.values()) if (b.parent) map.get(b.parent).kids.push(b.uid);
  let n = 0;
  const g = {
    map,
    pullBlock: (uid) => {
      const b = map.get(uid);
      if (!b) return null;
      return { uid, string: b.string, children: b.kids.map((k) => ({ uid: k, string: map.get(k).string })) };
    },
    blockInfo: (uid) => {
      const b = map.get(uid);
      if (!b || b.title != null) return null;
      const p = map.get(b.parent);
      return { uid, string: b.string, parentUid: b.parent, parentString: p?.title == null ? p?.string ?? "" : "", parentIsPage: p?.title != null, pageTitle: p?.title ?? null };
    },
    parentOf: (uid) => {
      const b = map.get(uid);
      if (!b || b.title != null || !b.parent) return null;
      const p = map.get(b.parent);
      return { uid: p.uid, isPage: p.title != null };
    },
    created: [],
    createBlock: async ({ parentUid, order = "last", string = "" }) => {
      const uid = `new${String(++n).padStart(6, "0")}`;
      g.created.push({ parentUid, string, uid });
      map.set(uid, { uid, string, title: null, parent: parentUid, kids: [] });
      const kids = map.get(parentUid).kids;
      if (order === 0) kids.unshift(uid); else kids.push(uid);
      return uid;
    },
    add(uid, parent, string) {
      map.set(uid, { uid, string, title: null, parent, kids: [] });
      map.get(parent).kids.push(uid);
    },
    move(uid, parent) {
      const b = map.get(uid);
      const old = map.get(b.parent);
      old.kids = old.kids.filter((k) => k !== uid);
      b.parent = parent;
      map.get(parent).kids.push(uid);
    },
  };
  return g;
}

// Records every pull watch; fire(uid) calls its handlers, live() lists the ones not removed.
function watcher() {
  const watches = [];
  const fn = (uid, pattern, onChange) => {
    const w = { uid, pattern, onChange, on: true };
    watches.push(w);
    return () => { w.on = false; };
  };
  return {
    fn,
    watches,
    live: () => watches.filter((w) => w.on).map((w) => w.uid),
    fire: (uid) => { for (const w of watches) if (w.on && w.uid === uid) w.onChange(); },
  };
}

function mountFlip(g, drawingUid, { mode = "notes", watch = null, host: extra = {} } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  const rendered = [];
  const toasts = [];
  const opened = [];
  const host = {
    graphName: () => "g", pullBlock: g.pullBlock, blockInfo: g.blockInfo, parentOf: g.parentOf,
    createBlock: (args) => g.createBlock(args),
    openBlock: async (uid, opts) => { opened.push([uid, opts]); },
    ...extra,
  };
  const state = { mode };
  const flip = createDrawingFlip({
    doc, host, editor: () => ({ outer, drawingUid }), toast: (m) => toasts.push(m),
    components: { renderBlock: ({ uid, el }) => { rendered.push(uid); el.append(doc.createElement("div")); }, unmountNode: () => {} },
    mode: () => state.mode, motion: () => false, pause: () => Promise.resolve(), turnMs: 0, watchChildren: watch?.fn ?? null,
  });
  return { doc, outer, flip, rendered, toasts, opened, host, state };
}

const scopeBtns = (flip) => flip.panel().findAll("plexus-flip-scope-btn");
const dotOf = (btn) => btn.findAll("plexus-flip-dot")[0];
const head = (flip) => flip.panel().findAll("plexus-flip-parent-head")[0] ?? null;

test("model: sibling backs skip the drawing, other drawings and Plexus internals; findChildDrawing finds a direct child drawing", () => {
  const kids = [
    { uid: "a", string: "text" }, { uid: "me", string: DRAW }, { uid: "other", string: "{{excalidraw}}" },
    { uid: "reg", string: "{{[[plexus-regions]]}}" }, { uid: "nm", string: "Name:: X" }, { uid: "meta", string: "roam/meta::" }, { uid: "b", string: "" },
    null, { uid: "", string: "x" },
  ];
  assert.deepEqual(siblingBackBlocks(kids, "me").map((b) => b.uid), ["a", "b"]);
  assert.deepEqual(siblingBackBlocks(undefined, "me"), []);
  assert.equal(findChildDrawing(kids)?.uid, "me");
  assert.equal(findChildDrawing([{ uid: "a", string: "text" }]), null);
  assert.equal(findChildDrawing(null), null);
  assert.deepEqual([...FLIP_BACK_LABELS], ["Notes block", "All children of the drawing block"]);
});

test("Parent notes on a block whose only child is the drawing: a read-only heading with the parent's text, no recursion, no write", async () => {
  const g = graph({
    page1: { title: "Logistics" },
    ship: { string: "The Shipping Container Method", parent: "page1" },
    drw: { string: DRAW, parent: "ship" },
  });
  const w = mountFlip(g, "drw");
  await w.flip.open();
  assert.deepEqual(g.created.map((c) => [c.parentUid, c.string]), [["drw", "Notes"]], "only the drawing's own Notes block");
  const [mine, theirs] = scopeBtns(w.flip);
  assert.equal(theirs.textContent, "Parent notes");
  assert.equal(mine.getAttribute("aria-pressed"), "true");
  fire(theirs, "click");
  await tick();
  assert.equal(w.flip.scope(), "parent");
  assert.equal(theirs.getAttribute("aria-pressed"), "true");
  const h = head(w.flip);
  assert.ok(h, "the heading shows");
  assert.equal(h.findAll("plexus-flip-parent-kind")[0].textContent, "Parent block");
  assert.equal(h.findAll("plexus-flip-parent-text")[0].textContent, "The Shipping Container Method");
  assert.ok(!w.rendered.includes("ship") && !w.rendered.includes("drw"), "neither the parent nor the drawing is rendered as a block");
  assert.equal(w.flip.panel().findAll("plexus-flip-new")[0].textContent, "Notes beside this drawing");
  assert.equal(g.created.length, 1, "switching scope writes nothing");
  fire(h.findAll("plexus-flip-parent-open")[0], "click");
  await tick();
  assert.deepEqual(w.opened, [["ship", { sidebar: true, page: false }]]);
  // The placeholder writes a sibling only when the user focuses it.
  fire(w.flip.panel().findAll("plexus-flip-new")[0], "focus");
  await tick();
  assert.deepEqual(g.created.at(-1), { parentUid: "ship", string: "", uid: "new000002" });
  assert.deepEqual(w.rendered, ["new000002"]);
  assert.ok(head(w.flip), "the heading stays after the re-render");
  w.flip.dispose();
});

test("Page notes: the heading names the page and opens it in the sidebar as a page; long titles are clipped with the full text as title", async () => {
  const long = "P".repeat(300);
  const g = graph({ pg: { title: long }, intro: { string: "Intro", parent: "pg" }, drw: { string: DRAW, parent: "pg" } });
  const w = mountFlip(g, "drw");
  await w.flip.open({ scope: "parent" });
  assert.equal(w.flip.scope(), "parent");
  assert.equal(scopeBtns(w.flip)[1].textContent, "Page notes");
  const text = head(w.flip).findAll("plexus-flip-parent-text")[0];
  assert.equal(head(w.flip).findAll("plexus-flip-parent-kind")[0].textContent, "Page");
  assert.equal(text.getAttribute("title"), long);
  assert.ok(text.textContent.length <= 160 && text.textContent.endsWith("…"));
  assert.deepEqual(w.rendered, ["intro"]);
  fire(head(w.flip).findAll("plexus-flip-parent-open")[0], "click");
  await tick();
  assert.deepEqual(w.opened, [["pg", { sidebar: true, page: true }]]);
  w.flip.dispose();
});

test("scope dots: Drawing notes when its notes have text, Page notes when the siblings have text, updated on switch and on watch", async () => {
  const g = graph({
    pg: { title: "P" }, drw: { string: DRAW, parent: "pg" }, notes: { string: "Notes", parent: "drw" }, n1: { string: "drawing note", parent: "notes" },
    sib: { string: "", parent: "pg" },
  });
  const watch = watcher();
  const w = mountFlip(g, "drw", { watch });
  await w.flip.open();
  let [mine, theirs] = scopeBtns(w.flip);
  assert.equal(dotOf(mine).hidden, false);
  assert.equal(dotOf(theirs).hidden, true, "an empty sibling is no text");
  fire(theirs, "click");
  await tick();
  assert.deepEqual(watch.live(), ["pg"]);
  g.add("sib2", "pg", "page text");
  watch.fire("pg");
  await sleep(300);
  assert.equal(dotOf(theirs).hidden, false);
  assert.deepEqual(w.rendered.slice(-2), ["sib", "sib2"]);
  // Relabeling the parent button keeps its dot.
  [mine, theirs] = scopeBtns(w.flip);
  assert.equal(theirs.children.filter((c) => c.className === "plexus-flip-dot").length, 1);
  w.flip.dispose();
});

test("open({ scrollTo }): a block under the drawing forces Drawing notes; a sibling block opens Page notes; scope parent alone opens Page notes", async () => {
  const g = graph({
    pg: { title: "P" }, drw: { string: DRAW, parent: "pg" }, notes: { string: "Notes", parent: "drw" }, n1: { string: "a", parent: "notes" },
    sib: { string: "beside", parent: "pg" }, deep: { string: "deeper", parent: "sib" },
  });
  const w = mountFlip(g, "drw");
  await w.flip.open({ scope: "parent", scrollTo: "n1" });
  assert.equal(w.flip.scope(), "drawing");
  await w.flip.close();
  await w.flip.open({ scrollTo: "deep" });
  assert.equal(w.flip.scope(), "parent");
  await w.flip.close();
  await w.flip.open({ scope: "parent" });
  assert.equal(w.flip.scope(), "parent");
  await w.flip.close();
  await w.flip.open();
  assert.equal(w.flip.scope(), "drawing", "a plain open always starts on the drawing's notes");
  await w.flip.close();
  // No parent at all (the host cannot say): no scope bar, drawing notes only.
  const lone = graph({ drw: { string: DRAW } });
  const w2 = mountFlip(lone, "drw");
  await w2.flip.open({ scope: "parent" });
  assert.equal(w2.flip.scope(), "drawing");
  assert.equal(w2.flip.panel().findAll("plexus-flip-scope").length, 0);
  w.flip.dispose();
  w2.flip.dispose();
});

test("rapid scope clicks cannot race: a slow Drawing notes resolve that finishes after a Page notes click renders nothing", async () => {
  const g = graph({ pg: { title: "P" }, drw: { string: DRAW, parent: "pg" }, sib: { string: "beside", parent: "pg" } });
  let release;
  const gate = new Promise((r) => { release = r; });
  const w = mountFlip(g, "drw", {
    host: { createBlock: async (args) => { await gate; return g.createBlock(args); } },
  });
  await w.flip.open({ scope: "parent" });
  assert.deepEqual(w.rendered, ["sib"]);
  const [mine, theirs] = scopeBtns(w.flip);
  fire(mine, "click");
  await tick();
  fire(theirs, "click");
  await tick();
  assert.equal(w.flip.scope(), "parent");
  release();
  await tick(10);
  assert.equal(w.flip.scope(), "parent");
  assert.equal(theirs.getAttribute("aria-pressed"), "true");
  assert.deepEqual(w.rendered, ["sib", "sib"], "the stale drawing render never mounted the Notes block");
  assert.ok(head(w.flip), "the page heading is still there");
  w.flip.dispose();
});

test("watch lifecycle: parent watch replaces the drawing watch and back; close and dispose leave none, and a pending timer never renders", async () => {
  const g = graph({ pg: { title: "P" }, drw: { string: DRAW, parent: "pg" }, own: { string: "own", parent: "drw" }, sib: { string: "beside", parent: "pg" } });
  const watch = watcher();
  const w = mountFlip(g, "drw", { mode: "all", watch });
  await w.flip.open();
  assert.deepEqual(watch.live(), ["drw"]);
  const [mine, theirs] = scopeBtns(w.flip);
  fire(theirs, "click");
  await tick();
  assert.deepEqual(watch.live(), ["pg"]);
  assert.ok(watch.watches.at(-1).pattern.includes(":node/title"), "the parent watch also follows the parent's own text");
  fire(mine, "click");
  await tick();
  assert.deepEqual(watch.live(), ["drw"]);
  // A mark that is still waiting when the panel closes must not render afterwards.
  g.add("own2", "drw", "late");
  watch.fire("drw");
  const before = w.rendered.length;
  await w.flip.close();
  assert.deepEqual(watch.live(), []);
  await sleep(300);
  assert.equal(w.rendered.length, before);
  // In notes mode the drawing scope has no watch; parent scope has one; dispose clears it.
  w.state.mode = "notes";
  await w.flip.open({ scope: "parent" });
  assert.deepEqual(watch.live(), ["pg"]);
  w.flip.dispose();
  assert.deepEqual(watch.live(), []);
  assert.equal(activeDrawingFlip(), null);
  assert.equal(w.doc.body.listeners.length + w.doc.listeners.filter((l) => l.type === "keydown").length, 0);
});

test("parent watch: a rename updates only the heading; a move follows the drawing to its new parent", async () => {
  const g = graph({
    pg: { title: "P" }, a: { string: "Old title", parent: "pg" }, drw: { string: DRAW, parent: "a" }, sib: { string: "beside", parent: "a" },
    b: { string: "Other parent", parent: "pg" }, bkid: { string: "b kid", parent: "b" },
  });
  const watch = watcher();
  const w = mountFlip(g, "drw", { watch });
  await w.flip.open({ scope: "parent" });
  assert.deepEqual(w.rendered, ["sib"]);
  g.map.get("a").string = "New title";
  watch.fire("a");
  await sleep(300);
  assert.equal(head(w.flip).findAll("plexus-flip-parent-text")[0].textContent, "New title");
  assert.deepEqual(w.rendered, ["sib"], "rows were not re-mounted");
  g.move("drw", "b");
  watch.fire("a");
  await sleep(300);
  await tick();
  assert.deepEqual(w.rendered, ["sib", "bkid"]);
  assert.deepEqual(watch.live(), ["b"]);
  assert.equal(head(w.flip).findAll("plexus-flip-parent-text")[0].textContent, "Other parent");
  w.flip.dispose();
});

// The command, with a fake public API whose whenOpen mounts the flip the way the editor-open event does.
function commandWorld(g, { mode = "notes", pub: pubExtra = {}, focused = null, openPage = null } = {}) {
  const calls = { whenOpen: [], open: [], create: [], toasts: [] };
  const mounted = [];
  const pub = {
    whenOpen: async (uid) => {
      calls.whenOpen.push(uid);
      mounted.push(mountFlip(g, uid));
      return {};
    },
    open: async (uid) => { calls.open.push(uid); return true; },
    create: async (args) => {
      calls.create.push(args);
      const uid = `drw${calls.create.length}`;
      g.add(uid, args.parentUid, DRAW);
      return { uid };
    },
    ...pubExtra,
  };
  const env = {
    host: { pullBlock: g.pullBlock, blockInfo: g.blockInfo, parentOf: g.parentOf },
    plexus: () => pub,
    settings: () => ({ flipBack: mode === "all" ? FLIP_BACK_LABELS[1] : FLIP_BACK_LABELS[0] }),
    api: { ui: { getFocusedBlock: () => (focused ? { "block-uid": focused } : null), mainWindow: { getOpenPageOrBlockUid: async () => openPage } } },
    toast: (m, opts) => calls.toasts.push(opts?.kind ? `${opts.kind}: ${m}` : m),
  };
  const row = flipPack.commands(env).find((c) => c.id === "flip-to-drawing");
  const done = () => { for (const m of mounted) m.flip.dispose(); };
  return { env, row, calls, mounted, done };
}

const outline = () => graph({
  pg: { title: "Notes page" },
  drw: { string: DRAW, parent: "pg" },
  notes: { string: "Notes", parent: "drw" },
  n1: { string: "a note", parent: "notes" },
  name: { string: "Name:: Plant", parent: "drw" },
  meta: { string: "roam/meta::", parent: "drw" },
  regions: { string: "{{[[plexus-regions]]}}", parent: "drw" },
  rkid: { string: "region 1", parent: "regions" },
  plain: { string: "plain child", parent: "drw" },
  text: { string: "Text with a drawing", parent: "pg" },
  kid: { string: DRAW, parent: "text" },
  bare: { string: "The Shipping Container Method", parent: "pg" },
  nest: { string: "nested bullet", parent: "bare" },
  page2: { title: "Empty page" },
});

test("Flip note to drawing: a full-screen drawing toggles; a drawing block opens full-screen through whenOpen, never by zooming", async () => {
  const g = outline();
  const t = commandWorld(g, { focused: "drw" });
  await t.row.run({});
  assert.deepEqual(t.calls.whenOpen, ["drw"]);
  assert.deepEqual(t.calls.open, []);
  const flip = activeDrawingFlip();
  assert.equal(flip?.drawingUid, "drw");
  assert.equal(flip.isFlipped(), false, "a plain open leaves the drawing face up");
  await t.row.run({ focusedUid: "text" });
  assert.equal(flip.isFlipped(), true, "with a drawing full-screen the command turns it over");
  await t.row.run({});
  assert.equal(flip.isFlipped(), false);
  assert.deepEqual(t.calls.whenOpen, ["drw"]);
  t.done();
});

test("Flip note to drawing: a block under the drawing's Notes opens that drawing turned over to it, with no index needed", async () => {
  const g = outline();
  const t = commandWorld(g);
  await t.row.run({ focusedUid: "n1" });
  assert.deepEqual(t.calls.whenOpen, ["drw"]);
  assert.deepEqual(t.calls.create, []);
  const flip = activeDrawingFlip();
  assert.equal(flip.isFlipped(), true);
  assert.equal(flip.scope(), "drawing");
  t.done();
});

test("Flip note to drawing: Name::, roam/meta::, plexus-* containers and their children open the owning drawing instead of nesting one", async () => {
  for (const uid of ["name", "meta", "regions", "rkid", "notes"]) {
    const g = outline();
    const t = commandWorld(g);
    await t.row.run({ focusedUid: uid });
    assert.deepEqual(t.calls.whenOpen, ["drw"], uid);
    assert.deepEqual(t.calls.create, [], uid);
    t.done();
  }
  // A plain child of the drawing: opened face up in notes mode, turned over to it in "all children" mode.
  const g = outline();
  const notesMode = commandWorld(g);
  await notesMode.row.run({ focusedUid: "plain" });
  assert.equal(activeDrawingFlip().isFlipped(), false);
  notesMode.done();
  const allMode = commandWorld(outline(), { mode: "all" });
  await allMode.row.run({ focusedUid: "plain" });
  assert.equal(activeDrawingFlip().isFlipped(), true);
  allMode.done();
});

test("Flip note to drawing: a text block or an open page with a child drawing opens it; a block on a drawing as a card opens there", async () => {
  const g = outline();
  const t = commandWorld(g);
  await t.row.run({ focusedUid: "text" });
  assert.deepEqual(t.calls.whenOpen, ["kid"]);
  t.done();
  const page = commandWorld(g, { openPage: "pg" });
  await page.row.run({});
  assert.deepEqual(page.calls.whenOpen, ["drw"], "the page's first child drawing");
  page.done();
  const seen = [];
  const off = setBackOpener((uid) => { seen.push(uid); return uid === "bare" ? "card" : null; });
  try {
    const card = commandWorld(g);
    assert.equal(await card.row.run({ focusedUid: "bare" }), true);
    assert.deepEqual(seen, ["bare"]);
    assert.deepEqual(card.calls.create, []);
    card.done();
  } finally { off(); }
});

test("Flip note to drawing: a plain bullet, a nested bullet or an empty page get a new child drawing, opened full-screen", async () => {
  const g = outline();
  const t = commandWorld(g);
  await t.row.run({ focusedUid: "nest" });
  activeDrawingFlip()?.dispose();
  await t.row.run({ focusedUid: "bare" });
  activeDrawingFlip()?.dispose();
  const page = commandWorld(g, { openPage: "page2" });
  await page.row.run({});
  assert.deepEqual(t.calls.create, [{ parentUid: "nest", order: "last" }, { parentUid: "bare", order: "last" }]);
  assert.deepEqual(page.calls.create, [{ parentUid: "page2", order: "last" }]);
  assert.deepEqual(t.calls.whenOpen, ["drw1", "drw2"]);
  assert.deepEqual(page.calls.whenOpen, ["drw1"]);
  assert.deepEqual(t.calls.toasts, ["Created a drawing for this note", "Created a drawing for this note"]);
  t.done();
  page.done();
  // The second run on the same bullet opens the drawing made the first time.
  const again = commandWorld(g);
  await again.row.run({ focusedUid: "nest" });
  assert.deepEqual(again.calls.create, []);
  assert.equal(again.calls.whenOpen.length, 1);
  again.done();
});

test("Flip note to drawing: fallbacks and failures", async () => {
  const g = outline();
  // No whenOpen (older public API): open() is used.
  const old = commandWorld(g, { pub: { whenOpen: undefined } });
  await old.row.run({ focusedUid: "text" });
  assert.deepEqual(old.calls.open, ["kid"]);
  // whenOpen refuses (another drawing busy): open() still shows the block.
  const busy = commandWorld(g, { pub: { whenOpen: async () => { throw new Error("Busy opening x"); } } });
  await busy.row.run({ focusedUid: "text" });
  assert.deepEqual(busy.calls.open, ["kid"]);
  // Nothing can open it: one error toast.
  const none = commandWorld(g, { pub: { whenOpen: undefined, open: undefined } });
  assert.equal(await none.row.run({ focusedUid: "text" }), false);
  assert.deepEqual(none.calls.toasts, ["error: Could not open the drawing"]);
  // Create fails: one error toast, nothing opened.
  const bad = commandWorld(g, { pub: { create: async () => { throw new Error("refused"); } } });
  assert.equal(await bad.row.run({ focusedUid: "bare" }), false);
  assert.deepEqual(bad.calls.toasts, ["error: Could not create a drawing"]);
  assert.deepEqual(bad.calls.whenOpen, []);
  // No focus and no open page.
  const nothing = commandWorld(g);
  await nothing.row.run({});
  assert.deepEqual(nothing.calls.toasts, ["Focus a block or open a page first"]);
  for (const t of [old, busy, none, bad, nothing]) t.done();
});

test("drawingAbove: stops at the page, caps the walk, and reports flipTo only for blocks shown on the back", () => {
  const g = outline();
  assert.equal(flipPack.drawingAbove("text", g), null);
  assert.equal(flipPack.drawingAbove("pg", g), null);
  assert.deepEqual(flipPack.drawingAbove("n1", g), { drawingUid: "drw", flipTo: "n1" });
  assert.deepEqual(flipPack.drawingAbove("rkid", g, { mode: "all" }), { drawingUid: "drw", flipTo: null });
  assert.deepEqual(flipPack.drawingAbove("plain", g, { mode: "all" }), { drawingUid: "drw", flipTo: "plain" });
  // blockInfo-only host (no parentOf) works the same.
  assert.deepEqual(flipPack.drawingAbove("name", { pullBlock: g.pullBlock, blockInfo: g.blockInfo }), { drawingUid: "drw", flipTo: null });
  assert.equal(flipPack.drawingAbove("name", {}), null);
});

test("CSS: the scope bar and parent heading are scoped to the flip panel, capped at 860px, with dark variants", () => {
  const css = readFileSync(new URL("../src/packs/flip.css", import.meta.url), "utf8");
  const section = css.slice(css.indexOf("/* Drawing notes | Page/Parent notes switcher"));
  const selectors = section.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\{[^}]*\}/g, "\n").split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  assert.ok(selectors.length > 10);
  for (const sel of selectors) assert.match(sel, /^(body\.bt-theme-dark )?\.plexus-flip-panel \.plexus-flip-/, sel);
  for (const cls of ["plexus-flip-scope", "plexus-flip-scope-btn", "plexus-flip-scope-on", "plexus-flip-parent-head", "plexus-flip-parent-text", "plexus-flip-parent-open"]) {
    assert.ok(section.includes(`body.bt-theme-dark .plexus-flip-panel .${cls} `), `dark ${cls}`);
  }
  assert.equal((section.match(/max-width: 860px/g) ?? []).length, 2);
});
