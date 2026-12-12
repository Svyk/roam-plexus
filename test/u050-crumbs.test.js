import assert from "node:assert/strict";
import test from "node:test";

import { breadcrumbRows, isDailyTitle } from "../src/model/nesting.js";
import { createCrumbNav } from "../src/model/crumb-nav.js";
import { createCrumbController } from "../src/host/crumb-nav.js";
import { mountBreadcrumb } from "../src/view/tray.js";
import { showBackChip } from "../src/view/back-chip.js";

function node(tag = "div") {
  return {
    tag, className: "", textContent: "", type: "", value: "", title: "", style: {}, attrs: {}, children: [], listeners: {}, parent: null,
    append(...kids) { for (const kid of kids) { kid.parent = this; this.children.push(kid); } },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; },
    replaceChildren() { this.children = []; },
    remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
    focus() { this.focused = true; },
    select() {},
  };
}
function fakeDoc() {
  const body = node("body");
  return { body, querySelectorAll: () => [], createElement: (tag) => node(tag) };
}
const walk = (n) => [n, ...n.children.flatMap(walk)];
const ev = (extra = {}) => ({ preventDefault() {}, stopPropagation() {}, ...extra });
const fire = (n, type, extra) => n.listeners[type]?.forEach((fn) => fn(ev(extra)));
const byTitle = (root, title) => walk(root).find((n) => n.title === title);
const text = (n) => walk(n).map((c) => c.textContent).join("|");

const ROWS = [
  { uid: "page000001", label: "December 12th, 2026", page: true, drawing: false, daily: true },
  { uid: "block00001", label: "Plant notes", page: false, drawing: false },
  { uid: "draw00001", label: "Root", page: false, drawing: true },
  { uid: "draw00002", label: "Drawing", page: false, drawing: true, unnamed: true },
];

test("breadcrumb rows flag a daily page and an unnamed drawing", () => {
  assert.equal(isDailyTitle("December 12th, 2026"), true);
  assert.equal(isDailyTitle("December 12, 2026"), false);
  assert.equal(isDailyTitle("Maps"), false);
  const pages = { page000001: { isPage: true, title: "December 12th, 2026" }, draw00001: { string: "{{[[excalidraw]]}}", parentUid: "page000001", name: "", isPage: false } };
  const rows = breadcrumbRows("draw00001", (uid) => pages[uid] || null);
  assert.deepEqual(rows, [
    { uid: "page000001", label: "December 12th, 2026", page: true, drawing: false, daily: true },
    { uid: "draw00001", label: "Drawing", page: false, drawing: true, unnamed: true },
  ]);
  const plain = breadcrumbRows("draw00001", (uid) => ({ ...pages, page000001: { isPage: true, title: "Maps" }, draw00001: { ...pages.draw00001, name: "Plant" } })[uid] || null);
  assert.deepEqual(plain.map((r) => Object.keys(r).sort().join()), ["drawing,label,page,uid", "drawing,label,page,uid"]);
});

test("history keeps order, restores each view, and clears forward on a new open", () => {
  const nav = createCrumbNav();
  nav.mounted("aaaaaaaaa");
  const v1 = { scrollX: 1, scrollY: 2, zoom: 1 };
  const e1 = nav.leave(v1);
  assert.equal(e1.uid, "aaaaaaaaa");
  nav.mounted("bbbbbbbbb");
  nav.leave({ scrollX: 5, scrollY: 6, zoom: 2 });
  nav.mounted("ccccccccc");
  assert.deepEqual(nav.size(), { back: 2, forward: 0 });
  const back = nav.back({ scrollX: 9, scrollY: 9, zoom: 3 });
  assert.deepEqual([back.kind, back.uid, back.view], ["drawing", "bbbbbbbbb", { scrollX: 5, scrollY: 6, zoom: 2 }]);
  nav.mounted("bbbbbbbbb");
  const fwd = nav.forward({ scrollX: 5, scrollY: 6, zoom: 2 });
  assert.deepEqual([fwd.uid, fwd.view], ["ccccccccc", { scrollX: 9, scrollY: 9, zoom: 3 }]);
  nav.mounted("ccccccccc");
  nav.back({});
  nav.mounted("bbbbbbbbb");
  nav.leave({});
  nav.mounted("ddddddddd");
  assert.equal(nav.canForward(), false);
  assert.deepEqual(nav.recent().slice(0, 2), ["ddddddddd", "bbbbbbbbb"]);
});

test("back with no earlier drawing goes to the origin page, and a fresh open starts clean", () => {
  const nav = createCrumbNav();
  nav.mounted("aaaaaaaaa");
  assert.equal(nav.canBack(), false);
  assert.equal(nav.back({}), null);
  nav.setOrigin({ uid: "page000001", title: "Maps" });
  assert.equal(nav.canBack(), true);
  assert.deepEqual(nav.back({}), { kind: "page", page: { uid: "page000001", title: "Maps" } });
  nav.mounted("aaaaaaaaa");
  assert.equal(nav.canBack(), false);
});

function rig({ openPageNow = "page000001" } = {}) {
  const log = [];
  const apps = { aaaaaaaaa: { state: { scrollX: 10, scrollY: 20, zoom: { value: 1.5 } }, updates: [] }, bbbbbbbbb: { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 } }, updates: [] } };
  for (const app of Object.values(apps)) app.updateScene = (u) => app.updates.push(u.appState);
  let editor = { drawingUid: "aaaaaaaaa", app: apps.aaaaaaaaa };
  const timers = [];
  const chips = [];
  const c = createCrumbController({
    host: { openPageUid: async () => openPageNow, pageTitleOf: (u) => (u === "page000001" ? "Maps" : null), blockInfo: () => null, drawingsOn: () => ["aaaaaaaaa", "ccccccccc"] },
    doc: fakeDoc(),
    getEditor: () => editor,
    closeEditor: async () => { log.push("close"); editor = null; return true; },
    openDrawing: async (uid, opts) => {
      log.push(["draw", uid, opts?.history]);
      if (opts?.history !== false) c.beforeOpen(uid);
      editor = { drawingUid: uid, app: apps[uid] || { state: {}, updateScene() {} } };
      c.onMount(uid);
      return editor;
    },
    openPage: async (uid, o) => log.push(["page", uid, !!o.sidebar]),
    openBlock: async (uid, o) => log.push(["block", uid, !!o.sidebar]),
    captureView: (app) => ({ scrollX: app.state.scrollX, scrollY: app.state.scrollY, zoom: app.state.zoom.value }),
    titleOf: (uid) => (uid === "aaaaaaaaa" ? "Plant" : "Other"),
    showChip: (opts) => { chips.push(opts); return { close() { opts.closed = true; opts.onClose?.(); } }; },
    toast: (m) => log.push(["toast", m]),
    setTimer: (fn) => timers.push(fn),
  });
  return { c, log, apps, chips, timers, setEditor: (e) => { editor = e; } };
}

test("back with no earlier drawing but an origin closes the drawing, opens the page and offers the way back", async () => {
  const r = rig({ openPageNow: "page000001" });
  await r.c.onMount("aaaaaaaaa");
  assert.equal(r.c.nav.canBack(), true);
  r.log.length = 0;
  // Main window already shows another page: Back must go to the origin page.
  r.c.nav.setOrigin({ uid: "page000009", title: "Elsewhere" });
  assert.equal(await r.c.back(), true);
  assert.deepEqual(r.log, ["close", ["page", "page000009", false]]);
  assert.equal(r.chips.length, 1);
  assert.match(r.chips[0].name, /Plant/);
});

test("a drawing open records history, and Back and Forward restore each saved view", async () => {
  const r = rig();
  await r.c.onMount("aaaaaaaaa");
  await r.c.open({ uid: "bbbbbbbbb", drawing: true });
  assert.deepEqual(r.c.nav.size(), { back: 1, forward: 0 });
  assert.equal(await r.c.back(), true);
  const restored = r.apps.aaaaaaaaa.updates.at(-1);
  assert.deepEqual([restored.scrollX, restored.scrollY, restored.zoom.value], [10, 20, 1.5]);
  assert.deepEqual(r.c.nav.size(), { back: 0, forward: 1 });
  assert.equal(await r.c.forward(), true);
  assert.equal(r.log.filter((x) => x[0] === "draw").map((x) => x[1]).join(), "bbbbbbbbb,aaaaaaaaa,bbbbbbbbb");
});

test("a page crumb closes then opens; shift opens the sidebar and keeps the drawing", async () => {
  const r = rig();
  await r.c.onMount("aaaaaaaaa");
  r.log.length = 0;
  await r.c.open({ uid: "page000001", page: true }, { sidebar: true });
  assert.deepEqual(r.log, [["page", "page000001", true]]);
  assert.equal(r.chips.length, 0);
  r.log.length = 0;
  await r.c.open({ uid: "block00001", page: false, drawing: false });
  assert.deepEqual(r.log, ["close", ["block", "block00001", false]]);
  assert.equal(r.chips.length, 1);
});

test("the chip reopens the drawing at its saved view, and a dismissed chip is gone", async () => {
  const r = rig();
  await r.c.onMount("aaaaaaaaa");
  await r.c.open({ uid: "block00001" });
  const chip = r.chips[0];
  r.log.length = 0;
  await chip.onOpen();
  assert.deepEqual(r.log[0], ["draw", "aaaaaaaaa", false]);
  assert.deepEqual(r.apps.aaaaaaaaa.updates.at(-1).scrollX, 10);
  assert.equal(r.c.chipOpen(), false);
  r.c.noteLeft("aaaaaaaaa", { scrollX: 1, scrollY: 1, zoom: 1 });
  assert.equal(r.c.chipOpen(), true);
  r.c.onMount("bbbbbbbbb");
  assert.equal(r.c.chipOpen(), false);
  assert.equal(r.chips.at(-1).closed, true);
});

test("the switcher lists visited drawings and drawings on the page, filtered, without the open one", async () => {
  const r = rig();
  await r.c.onMount("aaaaaaaaa");
  await r.c.open({ uid: "bbbbbbbbb", drawing: true });
  const rows = r.c.switcherRows("", "page000001");
  assert.deepEqual(rows.map((x) => x.uid), ["aaaaaaaaa", "ccccccccc"]);
  assert.deepEqual(r.c.switcherRows("plan", "page000001").map((x) => x.uid), ["aaaaaaaaa"]);
});

function bar(extra = {}) {
  const doc = fakeDoc();
  const calls = [];
  const state = { back: true, forward: false, switcher: [{ uid: "draw00009", label: "Spare" }] };
  const handle = mountBreadcrumb({
    doc,
    rows: ROWS,
    onOpen: (row, opts) => calls.push(["open", row.uid, !!opts.sidebar]),
    nav: {
      canBack: () => state.back,
      canForward: () => state.forward,
      onBack: () => calls.push(["back"]),
      onForward: () => calls.push(["forward"]),
      onRename: async (value) => { calls.push(["rename", value]); return "update"; },
      switcherRows: (q) => state.switcher.filter((r) => r.label.toLowerCase().includes(q.toLowerCase())),
      onSwitch: (row) => calls.push(["switch", row.uid]),
      ...extra,
    },
  });
  return { doc, calls, state, handle, root: handle.root };
}

test("the bar has Back and Forward first, the page with a calendar, the parent, the path and the current name", () => {
  const { root, state, handle } = bar();
  const kids = root.children;
  assert.equal(kids[0].title, "Back");
  assert.equal(kids[1].title, "Forward");
  assert.equal(kids[0].attrs.disabled, undefined);
  assert.equal(kids[1].attrs.disabled, "true");
  state.forward = true;
  state.back = false;
  handle.refresh();
  assert.equal(kids[0].attrs.disabled, "true");
  assert.equal(kids[1].attrs.disabled, undefined);
  const page = walk(root).find((n) => n.className === "plexus-crumb" && text(n).includes("December 12th, 2026"));
  assert.ok(walk(page).some((n) => /bp3-icon-calendar/.test(n.className)));
  const labels = walk(root).filter((n) => n.className === "plexus-crumb-label").map((n) => n.textContent);
  assert.deepEqual(labels, ["December 12th, 2026", "Plant notes", "Root", "Drawing"]);
  assert.equal(walk(root).filter((n) => n.className === "plexus-crumb-sep").every((n) => n.textContent === "›"), true);
  const current = walk(root).find((n) => /plexus-crumb-current/.test(n.className));
  assert.ok(walk(current).some((n) => /bp3-icon-edit/.test(n.className)), "unnamed drawing shows a pencil");
  assert.equal(root.children.some((n) => n.title === "Switch drawing"), true);
});

test("click and shift-click on crumbs call the right callbacks; Back and Forward call theirs", () => {
  const { root, calls } = bar();
  const page = walk(root).find((n) => n.className === "plexus-crumb" && text(n).includes("December"));
  fire(page, "click");
  fire(page, "click", { shiftKey: true });
  fire(page, "click", { shiftKey: true, metaKey: true });
  const block = walk(root).find((n) => n.className === "plexus-crumb" && text(n).includes("Plant notes"));
  fire(block, "click", { shiftKey: true });
  const nested = walk(root).find((n) => n.className === "plexus-crumb" && text(n).includes("Root"));
  fire(nested, "click");
  fire(root.children[0], "click");
  fire(root.children[1], "click");
  assert.deepEqual(calls, [
    ["open", "page000001", false], ["open", "page000001", true], ["open", "page000001", false],
    ["open", "block00001", true], ["open", "draw00001", false], ["back"], ["forward"],
  ]);
});

test("rename: Enter saves, empty is refused, Esc cancels", async () => {
  const { root, calls } = bar();
  const current = walk(root).find((n) => /plexus-crumb-current/.test(n.className));
  const input = walk(root).find((n) => /plexus-crumb-input/.test(n.className));
  fire(current, "click");
  assert.equal(input.style.display, "");
  assert.equal(current.style.display, "none");
  input.value = "   ";
  fire(input, "keydown", { key: "Enter" });
  assert.deepEqual(calls, []);
  assert.match(input.className, /bad/);
  assert.equal(input.style.display, "");
  fire(input, "keydown", { key: "Escape" });
  assert.equal(input.style.display, "none");
  assert.equal(current.style.display, "");
  fire(current, "click");
  input.value = "  Plant floor ";
  fire(input, "keydown", { key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, [["rename", "Plant floor"]]);
  assert.equal(walk(current).find((n) => n.className === "plexus-crumb-label").textContent, "Plant floor");
  assert.equal(walk(current).some((n) => /bp3-icon-edit/.test(n.className)), false);
  assert.equal(input.style.display, "none");
});

test("the chevron opens a switcher with search; Enter and click open a drawing; Esc closes it", () => {
  const { root, calls } = bar();
  const chevron = root.children.find((n) => n.title === "Switch drawing");
  fire(chevron, "click");
  let panel = root.children.find((n) => n.className === "plexus-crumb-switcher");
  assert.ok(panel);
  const search = walk(panel).find((n) => n.className === "plexus-crumb-search");
  assert.equal(walk(panel).filter((n) => /plexus-crumb-item/.test(n.className)).length, 1);
  fire(search, "keydown", { key: "Enter" });
  assert.deepEqual(calls, [["switch", "draw00009"]]);
  assert.equal(panel.removed, true);
  fire(chevron, "click");
  panel = root.children.filter((n) => n.className === "plexus-crumb-switcher").at(-1);
  const item = walk(panel).find((n) => /plexus-crumb-item/.test(n.className));
  fire(item, "click");
  assert.deepEqual(calls.at(-1), ["switch", "draw00009"]);
  fire(chevron, "click");
  panel = root.children.filter((n) => n.className === "plexus-crumb-switcher").at(-1);
  fire(walk(panel).find((n) => n.className === "plexus-crumb-search"), "keydown", { key: "Escape" });
  assert.equal(panel.removed, true);
});

test("without nav the bar stays the plain flat crumb", () => {
  const doc = fakeDoc();
  const handle = mountBreadcrumb({ doc, rows: ROWS.slice(2), onOpen() {} });
  assert.equal(handle.root.className, "plexus-portal plexus-crumbs");
  assert.equal(handle.root.children.some((n) => n.title === "Back"), false);
});

test("the back chip shows the drawing name, reopens on click and goes away on dismiss", () => {
  const doc = fakeDoc();
  let opened = 0;
  let closed = 0;
  const chip = showBackChip({ doc, name: "Plant", onOpen: () => { opened += 1; }, onClose: () => { closed += 1; } });
  const [go, x] = chip.root.children;
  assert.equal(go.textContent, "← Back to Plant");
  fire(go, "click");
  assert.deepEqual([opened, closed, chip.root.removed], [1, 1, true]);
  const again = showBackChip({ doc, name: "Plant", onOpen: () => { opened += 1; } });
  fire(again.root.children[1], "click");
  assert.deepEqual([opened, again.root.removed], [1, true]);
  assert.equal(x.textContent, "×");
});

test("the switcher searches every drawing in the graph, labelled by name or page", async () => {
  const c = createCrumbController({
    host: { drawingsOn: () => [] },
    doc: fakeDoc(),
    getEditor: () => ({ drawingUid: "here00001" }),
    titleOf: (uid) => ({ hg0000001: "Drawing", named0001: "Plan" })[uid] || "Drawing",
    allDrawings: () => [{ uid: "here00001", pageTitle: "Home" }, { uid: "hg0000001", pageTitle: "Drawings/The Hunger Games" }, { uid: "named0001", pageTitle: "Work" }],
  });
  assert.deepEqual(c.switcherRows(""), [{ uid: "hg0000001", label: "Drawings/The Hunger Games" }, { uid: "named0001", label: "Plan", page: "Work" }]);
  assert.deepEqual(c.switcherRows("hunger").map((r) => r.uid), ["hg0000001"]);
  assert.deepEqual(c.switcherRows("work").map((r) => r.uid), ["named0001"]);
});

test("the centred drawing name label hides when the navigable crumb bar shows the name", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  assert.match(css, /\.excalidraw-outer-container:has\(> \.plexus-crumbs-nav\) > \.plexus-drawing-name\s*\{\s*display: none;/);
});
