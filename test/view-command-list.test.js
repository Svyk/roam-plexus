import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { filterCommands, openCommandList } from "../src/view/command-list.js";
import { prepare, search } from "../src/model/command-rank.js";

class Target {
  constructor() { this.listeners = []; }
  addEventListener(type, fn, opts) { this.listeners.push({ type, fn, capture: opts === true || !!opts?.capture }); }
  removeEventListener(type, fn, opts) {
    const capture = opts === true || !!opts?.capture;
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
  }
  fire(type, init = {}) {
    const e = { type, target: this, defaultPrevented: false, propagationStopped: false, ...init };
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopPropagation = () => { e.propagationStopped = true; };
    for (const l of [...this.listeners]) if (l.type === type) l.fn(e);
    return e;
  }
}

class Text {
  constructor(text) { this.nodeType = 3; this.textContent = text; this.children = []; }
}

class Node extends Target {
  constructor(tag, doc) {
    super();
    this.tagName = tag.toUpperCase();
    this.doc = doc;
    this.children = [];
    this.style = {};
    this.className = "";
    this.attrs = {};
    this.textContent = "";
    this.value = "";
    this.scrollTop = 0;
    this.clientHeight = 0;
    this.scrollHeight = 0;
  }
  get parentNode() { return this.parent ?? null; }
  append(...c) { this.children.push(...c); c.forEach((x) => { x.parent = this; }); }
  replaceChildren() { this.children = []; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  remove() { this.parent && (this.parent.children = this.parent.children.filter((c) => c !== this)); this.parent = null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  focus() { this.doc.activeElement = this; this.focused = (this.focused || 0) + 1; }
  fire(type, init = {}) {
    const e = { type, target: this, defaultPrevented: false, propagationStopped: false, ...init };
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopPropagation = () => { e.propagationStopped = true; };
    for (let n = this; n; n = n.parent) {
      for (const l of [...n.listeners]) if (l.type === type) l.fn(e);
      if (e.propagationStopped) break;
    }
    return e;
  }
}

function* walk(n) { yield n; for (const c of n.children) yield* walk(c); }

const isRow = (n) => /plexus-cmd-row/.test(n.className);
const isActive = (n) => /plexus-cmd-active/.test(n.className);

function setup() {
  const body = new Node("body");
  const doc = new Target();
  Object.assign(doc, { body, activeElement: null });
  doc.createElement = (t) => new Node(t, doc);
  doc.createTextNode = (t) => new Text(t);
  const timers = new Map();
  let id = 0;
  const setT = (fn, ms) => { timers.set(++id, { fn, ms }); return id; };
  const runTimers = () => { for (const [i, t] of [...timers.entries()]) { timers.delete(i); t.fn(); } };
  const ran = [];
  const commands = [
    { id: "a", label: "New drawing here", hotkey: "Shift+Option+R", run: (ctx) => ran.push(["a", ctx]) },
    { id: "b", label: "Clear crop cache", run: (ctx) => ran.push(["b", ctx]) },
    { id: "c", label: "Audit regions in graph", run: (ctx) => ran.push(["c", ctx]) },
  ];
  const closed = [];
  const ctx = { focusedUid: "focus0001" };
  const open = (extra = {}) => openCommandList({ doc, commands, ctx, zIndex: 5, onClose: () => closed.push(1), setTimeout: setT, ...extra });
  const root = () => body.children.find((c) => /plexus-cmdlist/.test(c.className));
  const input = () => [...walk(root())].find((n) => n.tagName === "INPUT");
  const scroll = () => [...walk(root())].find((n) => n.attrs.role === "listbox");
  const rows = () => [...walk(root())].filter((n) => /dont-unfocus-block/.test(n.className));
  const labels = () => rows().map((n) => n.attrs.title ?? n.children[0].textContent);
  const headers = () => [...walk(root())].filter((n) => n.className === "plexus-cmd-header").map((n) => n.children[0].textContent);
  const rowNodes = () => [...walk(root())].filter(isRow);
  const activeIdx = () => rowNodes().findIndex(isActive);
  const footerLeft = () => [...walk(root())].find((n) => n.className === "rm-autocomplete-footer__title").textContent;
  const type = (text) => { input().value = text; input().fire("input"); };
  const key = (k, extra = {}) => input().fire("keydown", { key: k, ...extra });
  return { doc, body, commands, ran, closed, ctx, open, root, input, scroll, labels, rows, rowNodes, headers, activeIdx, footerLeft, type, key, runTimers, timers };
}

const metaOf = (row) => row.children[0].children.find((n) => n.className === "plexus-cmd-group")?.textContent;

test("renders every command with native markup, a kbd, the footer, a high z-index and focuses the input", () => {
  const s = setup();
  s.open();
  assert.match(s.root().className, /rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-picker plexus-cmdlist/);
  assert.equal(s.input().className, "plexus-portal plexus-picker-input");
  assert.equal(s.input().attrs.placeholder, "Search commands");
  assert.equal(s.root().style.zIndex, "100003");
  assert.deepEqual(s.labels(), ["New drawing here", "Clear crop cache", "Audit regions in graph"]);
  const kbds = [...walk(s.root())].filter((n) => n.tagName === "KBD");
  assert.equal(kbds.length, 1);
  assert.equal(kbds[0].className, "plexus-cmdlist-kbd");
  assert.equal(kbds[0].textContent, "Shift+Option+R");
  assert.equal(s.footerLeft(), "Plexus commands");
  s.runTimers();
  assert.equal(s.doc.activeElement, s.input());
});

test("roles and the active row: class plus aria-selected, input points at it, no inline highlight", () => {
  const s = setup();
  s.open();
  assert.equal(s.scroll().attrs.role, "listbox");
  const rows = s.rowNodes();
  assert.ok(rows.every((r) => r.attrs.role === "option" && r.attrs.id));
  assert.equal(s.activeIdx(), 0);
  assert.equal(rows[0].attrs["aria-selected"], "true");
  assert.equal(rows[1].attrs["aria-selected"], "false");
  assert.equal(s.input().attrs["aria-activedescendant"], rows[0].attrs.id);
  s.key("ArrowDown");
  assert.equal(s.input().attrs["aria-activedescendant"], rows[1].attrs.id);
  assert.equal(rows[0].attrs["aria-selected"], "false");
  assert.ok(rows.every((r) => !r.style.backgroundColor));
});

test("every whitespace token must be a substring; empty query shows all", () => {
  const s = setup();
  s.open();
  s.type("cr CACHE");
  assert.deepEqual(s.labels(), ["Clear crop cache"]);
  s.type("re  gra");
  assert.deepEqual(s.labels(), ["Audit regions in graph"]);
  s.type("");
  assert.equal(s.labels().length, 3);
});

test("no match shows one muted non-selectable row and Enter does nothing", () => {
  const s = setup();
  s.open();
  s.type("zzz");
  assert.equal(s.rows().length, 1);
  assert.equal(s.rows()[0].children[0].textContent, "No matching command");
  assert.match(s.rows()[0].className, /plexus-cmdlist-empty/);
  s.key("Enter");
  s.runTimers();
  assert.deepEqual(s.ran, []);
  assert.ok(s.root());
});

test("arrows and Ctrl+N / Ctrl+P move the active row and wrap", () => {
  const s = setup();
  s.open();
  assert.equal(s.activeIdx(), 0);
  s.key("ArrowUp");
  assert.equal(s.activeIdx(), 2);
  s.key("ArrowDown");
  assert.equal(s.activeIdx(), 0);
  s.key("n", { ctrlKey: true });
  assert.equal(s.activeIdx(), 1);
  s.key("p", { ctrlKey: true });
  s.key("p", { ctrlKey: true });
  assert.equal(s.activeIdx(), 2);
});

test("Enter closes first, then runs the active command with ctx on a timer", () => {
  const s = setup();
  s.open();
  s.key("ArrowDown");
  s.key("Enter");
  assert.equal(s.root(), undefined);
  assert.equal(s.closed.length, 1);
  assert.deepEqual(s.ran, []);
  s.runTimers();
  assert.deepEqual(s.ran, [["b", s.ctx]]);
});

test("click runs a command through one delegated listener; hover sets the active row", () => {
  const s = setup();
  s.open();
  const perRow = s.rowNodes().reduce((n, r) => n + r.listeners.length, 0);
  assert.equal(perRow, 0);
  assert.deepEqual(s.scroll().listeners.map((l) => l.type).sort(), ["click", "mousemove", "scroll"]);
  const inner = s.rowNodes()[2].children[0].children[0];
  inner.fire("mousemove", { clientX: 1, clientY: 2 });
  assert.equal(s.activeIdx(), 2);
  const e = inner.fire("click");
  assert.equal(e.propagationStopped, true);
  s.runTimers();
  assert.deepEqual(s.ran, [["c", s.ctx]]);
  assert.equal(s.root(), undefined);
});

test("Escape closes and calls onClose once; close is idempotent and removes listeners", () => {
  const s = setup();
  const h = s.open();
  const e = s.key("Escape");
  assert.equal(e.propagationStopped, true);
  assert.equal(s.root(), undefined);
  h.close();
  h.close();
  assert.equal(s.closed.length, 1);
  assert.equal(s.doc.listeners.length, 0);
});

test("outside pointerdown closes; inside pointerdown does not", () => {
  const s = setup();
  s.open();
  s.doc.fire("pointerdown", { target: s.input() });
  assert.ok(s.root());
  s.doc.fire("pointerdown", { target: new Node("div", s.doc) });
  assert.equal(s.root(), undefined);
});

test("blur that leaves the list closes it; blur into the list keeps it", () => {
  const s = setup();
  s.open();
  s.runTimers();
  s.input().fire("blur");
  s.doc.activeElement = s.input();
  s.runTimers();
  assert.ok(s.root());
  s.input().fire("blur");
  s.doc.activeElement = s.body;
  s.runTimers();
  assert.equal(s.root(), undefined);
});

test("single instance: opening again refocuses and returns the same handle", () => {
  const s = setup();
  const a = s.open();
  s.runTimers();
  const before = s.input().focused;
  const b = s.open();
  assert.equal(a, b);
  assert.equal(s.body.children.filter((c) => /plexus-cmdlist/.test(c.className)).length, 1);
  assert.equal(s.input().focused, before + 1);
  a.close();
  assert.notEqual(s.open(), a);
});

test("root stops pointer and click events; mousedown is prevented; keys never propagate", () => {
  const s = setup();
  s.open();
  for (const t of ["pointerdown", "mousedown", "click"]) assert.equal(s.root().fire(t).propagationStopped, true);
  assert.equal(s.root().fire("mousedown").defaultPrevented, true);
  assert.equal(s.root().fire("mousedown", { target: s.input() }).defaultPrevented, false);
  for (const k of ["a", "Tab", "ArrowDown", "PageDown", "Enter"]) assert.equal(s.key(k).propagationStopped, true, k);
});

test("an IME composition key is ignored", () => {
  const s = setup();
  s.open();
  s.key("ArrowDown", { isComposing: true });
  s.key("Enter", { keyCode: 229 });
  assert.equal(s.activeIdx(), 0);
  assert.ok(s.root());
});

test("a throwing or rejecting command is caught and warned", async () => {
  const s = setup();
  const warnings = [];
  const warn = console.warn;
  console.warn = (...a) => warnings.push(a);
  try {
    s.commands[0].run = () => { throw new Error("boom"); };
    s.commands[1].run = () => Promise.reject(new Error("nope"));
    s.open();
    s.key("Enter");
    assert.doesNotThrow(() => s.runTimers());
    s.open();
    s.key("ArrowDown");
    s.key("Enter");
    s.runTimers();
    await new Promise((r) => setImmediate(r));
  } finally {
    console.warn = warn;
  }
  assert.equal(warnings.filter((w) => w[0] === "[plexus] command failed").length, 2);
});

test("filterCommands matches tokens against label, group and keywords; plain rows behave as before", () => {
  const rows = [
    { id: "a", label: "Reverse arrows", group: "Arrows", keywords: ["flip", "swap"] },
    { id: "b", label: "Clear crop cache" },
  ];
  assert.deepEqual(filterCommands(rows, "flip").map((r) => r.id), ["a"]);
  assert.deepEqual(filterCommands(rows, "arrows swap").map((r) => r.id), ["a"]);
  assert.deepEqual(filterCommands(rows, "crop").map((r) => r.id), ["b"]);
  assert.deepEqual(filterCommands(rows, "flip crop"), []);
  assert.equal(filterCommands(rows, "").length, 2);
});

test("while filtering a row shows its group as meta text; in sections it does not", () => {
  const s = setup();
  s.open({ commands: [{ id: "g", label: "Reverse arrows", group: "Arrows", run() {} }, ...s.commands] });
  assert.deepEqual(s.headers(), ["Arrows", "More"]);
  assert.equal(s.rows().some((r) => metaOf(r)), false);
  s.type("reverse");
  assert.equal(metaOf(s.rows()[0]), "Arrows");
});

function memStore(initial) {
  const data = new Map(initial === undefined ? [] : [["plexus-recent-commands", initial]]);
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, String(v)); } };
}
const KEY = "plexus-recent-commands";
function many(n, group = "G") {
  return Array.from({ length: n }, (_, i) => ({ id: `c${i}`, label: `Command ${i}`, group, run() {} }));
}
function runRow(s, label) {
  s.type(label);
  s.key("Enter");
  s.runTimers();
}

test("running a command records it most recent first without duplicates and persists to storage", () => {
  const s = setup();
  const storage = memStore();
  for (const label of ["New drawing", "Clear crop", "New drawing"]) {
    s.open({ storage });
    runRow(s, label);
  }
  assert.deepEqual(JSON.parse(storage.data.get(KEY)), ["a", "b"]);
});

test("recent list is capped at 12 stored and 6 shown under Recent, then the rest in order", () => {
  const cmds = many(20);
  const s = setup();
  const storage = memStore();
  for (let i = 0; i < 14; i++) {
    s.open({ storage, commands: cmds });
    runRow(s, `Command ${i}`);
    s.timers.clear();
  }
  assert.equal(JSON.parse(storage.data.get(KEY)).length, 12);
  s.open({ storage, commands: cmds });
  const ls = s.labels();
  assert.deepEqual(ls.slice(0, 6), [13, 12, 11, 10, 9, 8].map((n) => `Command ${n}`));
  assert.equal(ls.length, 20);
  assert.equal(new Set(ls).size, 20);
  assert.deepEqual(ls.slice(6, 9), ["Command 0", "Command 1", "Command 2"]);
  assert.deepEqual(s.headers(), ["Recent", "G"]);
});

test("recent rows sit under a Recent header; the others keep their group", () => {
  const s = setup();
  s.open({ storage: memStore(JSON.stringify(["c1", "c0"])), commands: many(3) });
  assert.deepEqual(s.labels(), ["Command 1", "Command 0", "Command 2"]);
  assert.deepEqual(s.headers(), ["Recent", "G"]);
});

test("unknown ids are dropped; a query lets a recent row win ties", () => {
  const s = setup();
  s.open({ storage: memStore(JSON.stringify(["zzz", "c2"])), commands: many(3) });
  assert.deepEqual(s.labels(), ["Command 2", "Command 0", "Command 1"]);
  s.type("command");
  assert.deepEqual(s.labels(), ["Command 2", "Command 0", "Command 1"]);
  assert.deepEqual(s.rows().map(metaOf), ["G", "G", "G"]);
});

test("bad JSON and non-array values read as empty", () => {
  for (const raw of ["{not json", "{\"a\":1}", "\"x\"", "5"]) {
    const s = setup();
    s.open({ storage: memStore(raw) });
    assert.deepEqual(s.labels(), ["New drawing here", "Clear crop cache", "Audit regions in graph"], raw);
  }
});

test("storage that throws on get or set does not break the list; memory still tracks recents", () => {
  const s = setup();
  const bad = { getItem() { throw new Error("get"); }, setItem() { throw new Error("set"); } };
  s.open({ storage: bad });
  runRow(s, "Audit regions");
  s.timers.clear();
  s.open({ storage: bad });
  assert.deepEqual(s.labels(), ["Audit regions in graph", "New drawing here", "Clear crop cache"]);
});

test("commands without an id are never recorded", () => {
  const s = setup();
  const storage = memStore();
  const ran = [];
  s.open({ storage, commands: [{ label: "No id", run: () => ran.push(1) }] });
  runRow(s, "No id");
  assert.equal(ran.length, 1);
  assert.equal(storage.data.has(KEY), false);
});

const C = (label, extra = {}) => ({ label, run() {}, ...extra });
const names = (list) => list.map((c) => c.label);

test("ranking: prefix of the whole query, then word starts, then label contains, then group or keyword only", () => {
  const cmds = [
    C("Zeta", { group: "draw" }),
    C("Redraw all"),
    C("Quick draw map"),
    C("Draw region"),
    C("Alpha", { keywords: ["draw"] }),
  ];
  assert.deepEqual(names(filterCommands(cmds, "draw")), ["Draw region", "Quick draw map", "Redraw all", "Zeta", "Alpha"]);
});

test("ranking is stable inside a rank and handles multi-token queries", () => {
  const cmds = [C("Open map"), C("Map open"), C("Reopen mapping"), C("Other", { group: "open map" })];
  assert.deepEqual(names(filterCommands(cmds, "open map")), ["Open map", "Map open", "Reopen mapping", "Other"]);
  const same = [C("B tool"), C("A tool"), C("C tool")];
  assert.deepEqual(names(filterCommands(same, "tool")), ["B tool", "A tool", "C tool"]);
  assert.deepEqual(names(filterCommands(cmds, "map open")), ["Map open", "Open map", "Reopen mapping", "Other"]);
});

test("ranking: every token must start a word for rank 1", () => {
  const cmds = [C("Xdraw region"), C("Region draw"), C("Draw x")];
  assert.deepEqual(names(filterCommands(cmds, "reg dr")), ["Region draw", "Xdraw region"]);
});

test("recents: false neither records a run nor reorders or sections rows", () => {
  const cmds = many(5);
  const s = setup();
  const storage = memStore(JSON.stringify(["c3"]));
  s.open({ storage, commands: cmds, recents: false });
  assert.deepEqual(s.labels(), cmds.map((c) => c.label));
  assert.deepEqual(s.headers(), ["G"]);
  runRow(s, "Command 1");
  assert.deepEqual(JSON.parse(storage.data.get(KEY)), ["c3"]);
});

// ---- redesign ----

const SEL = (count, byType = {}) => ({ open: true, count, byType });
function mixed() {
  const ran = [];
  const commands = [
    { id: "n1", label: "New drawing", group: "Drawing", when: "any", hint: "Adds a drawing", run: () => ran.push("n1") },
    { id: "al", label: "Align left", group: "Arrange", when: { min: 2 }, hint: "Lines the shapes up on the left", run: () => ran.push("al") },
    { id: "fx", label: "Fix text size", group: "Text", when: { min: 1, types: ["text"] }, hint: "Makes the text one size", run: () => ran.push("fx") },
    { id: "fr", label: "Frame stuff", group: "Frames", when: { min: 1, types: ["frame"] }, run: () => ran.push("fr") },
    { id: "pl", label: "Plain row", group: "Drawing", run: () => ran.push("pl") },
    { id: "lo", label: "Lone row", run: () => ran.push("lo") },
  ];
  return { commands, ran };
}

test("sections in order: For this selection, Pinned, Recent, then groups by groupOrder, ungrouped last as More", () => {
  const s = setup();
  const { commands } = mixed();
  s.open({
    commands, selection: SEL(2, { text: 2 }), pinned: ["lo", "n1"], onPin() {},
    storage: memStore(JSON.stringify(["pl", "n1"])), groupOrder: ["Text", "Drawing"],
  });
  assert.deepEqual(s.headers(), ["For this selection", "Pinned", "Recent", "Frames"]);
  assert.deepEqual(s.labels(), ["Align left", "Fix text size", "Lone row", "New drawing", "Plain row", "Frame stuff"]);
});

test("section headers carry the row count and are skipped by the keys", () => {
  const s = setup();
  s.open({ commands: many(3) });
  const head = [...walk(s.root())].find((n) => n.className === "plexus-cmd-header");
  assert.equal(head.children[1].textContent, "3");
  assert.equal(head.attrs.role, "presentation");
  s.key("ArrowDown");
  s.key("ArrowDown");
  s.key("ArrowDown");
  assert.equal(s.activeIdx(), 0);
});

test("For this selection only shows with a selection and caps at 8", () => {
  const s = setup();
  const text = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, label: `Text ${i}`, group: "Text", when: { min: 1 }, run() {} }));
  s.open({ commands: text, selection: SEL(1, { text: 1 }) });
  assert.equal(s.headers()[0], "For this selection");
  assert.deepEqual(s.labels().slice(0, 8), text.slice(0, 8).map((c) => c.label));
  const head = [...walk(s.root())].find((n) => n.className === "plexus-cmd-header");
  assert.equal(head.children[1].textContent, "8");
  const t = setup();
  t.open({ commands: text, selection: SEL(0) });
  assert.equal(t.headers().includes("For this selection"), false);
});

test("rows that do not apply show the reason, dim, and still run on Enter", () => {
  const s = setup();
  const { commands, ran } = mixed();
  s.open({ commands, selection: SEL(1, { rectangle: 1 }) });
  s.type("fix text");
  const row = s.rowNodes()[0];
  assert.match(row.className, /plexus-cmd-dim/);
  assert.equal(metaOf(row), "select text");
  assert.equal(s.footerLeft(), "select text");
  s.key("Enter");
  s.runTimers();
  assert.deepEqual(ran, ["fx"]);
});

test("with no drawing open every conditional row says to open one; any rows stay quiet", () => {
  const s = setup();
  const { commands } = mixed();
  s.open({ commands });
  const byLabel = Object.fromEntries(s.rowNodes().map((r) => [r.attrs.title, metaOf(r)]));
  assert.equal(byLabel["Align left"], "open a drawing");
  assert.equal(byLabel["New drawing"], undefined);
  assert.equal(byLabel["Plain row"], undefined);
});

test("the footer shows the active row's hint, and the key legend follows mac and pinning", () => {
  const s = setup();
  const { commands } = mixed();
  s.open({ commands, selection: SEL(2, { text: 2 }), mac: true, onPin() {} });
  s.type("new drawing");
  assert.equal(s.footerLeft(), "Adds a drawing");
  const keys = [...walk(s.root())].find((n) => n.className === "plexus-cmdlist-keys").textContent;
  assert.equal(keys, "↵ run   ⌥↵ pin   esc");
  const t = setup();
  t.open({ commands });
  assert.equal([...walk(t.root())].find((n) => n.className === "plexus-cmdlist-keys").textContent, "Enter run   Esc");
  t.root().remove();
});

test("Alt+Enter toggles the pin, keeps the list open and the same row active, and the row is Pinned next time", () => {
  const s = setup();
  const { commands } = mixed();
  const calls = [];
  s.open({ commands, onPin: (id, now) => calls.push([id, now]), pinned: [] });
  const before = s.activeIdx();
  const e = s.key("Enter", { altKey: true });
  assert.equal(e.defaultPrevented, true);
  assert.deepEqual(calls, [["n1", true]]);
  assert.ok(s.root());
  assert.equal(s.activeIdx(), before);
  assert.equal(s.footerLeft(), "Pinned");
  s.type("a");
  s.type("");
  assert.equal(s.headers()[0], "Pinned");
  assert.equal(metaOf(s.rowNodes()[0]), "Pinned");
  s.key("Enter", { altKey: true });
  assert.deepEqual(calls[1], ["n1", false]);
  s.runTimers();
  assert.deepEqual(s.ran, []);
});

test("without onPin, Alt+Enter does nothing and no pin text shows", () => {
  const s = setup();
  s.open({ commands: mixed().commands });
  const e = s.key("Enter", { altKey: true });
  assert.equal(e.propagationStopped, true);
  assert.ok(s.root());
  assert.equal(s.rowNodes().some((r) => metaOf(r) === "Pinned"), false);
});

test("pins keep at most 12, oldest first out", () => {
  const s = setup();
  const cmds = many(14);
  const calls = [];
  s.open({ commands: cmds, onPin: (id, now) => calls.push([id, now]), pinned: cmds.slice(0, 12).map((c) => c.id) });
  assert.equal(s.headers()[0], "Pinned");
  s.key("ArrowUp");
  s.key("ArrowUp");
  s.key("Enter", { altKey: true });
  s.type("x");
  s.type("");
  const pinnedRows = s.rowNodes().slice(0, 12).map((r) => r.attrs.title);
  assert.equal(pinnedRows.length, 12);
  assert.ok(!pinnedRows.includes("Command 0"));
  assert.ok(pinnedRows.includes("Command 12"));
});

test("Tab and Shift+Tab jump between sections on an empty query; with a query Tab is swallowed", () => {
  const s = setup();
  const cmds = [...many(3, "A"), ...many(2, "B").map((c, i) => ({ ...c, id: `b${i}`, label: `Beta ${i}` })), { id: "z", label: "Zed", group: "C", run() {} }];
  s.open({ commands: cmds });
  assert.deepEqual(s.headers(), ["A", "B", "C"]);
  let e = s.key("Tab");
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.activeIdx(), 3);
  s.key("Tab");
  assert.equal(s.activeIdx(), 5);
  s.key("Tab");
  assert.equal(s.activeIdx(), 0);
  s.key("Tab", { shiftKey: true });
  assert.equal(s.activeIdx(), 5);
  s.key("Tab", { shiftKey: true });
  assert.equal(s.activeIdx(), 3);
  s.type("c");
  const at = s.activeIdx();
  e = s.key("Tab");
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.activeIdx(), at);
});

test("PageDown and PageUp move 8 and stop at the ends", () => {
  const s = setup();
  s.open({ commands: many(20) });
  s.key("PageDown");
  assert.equal(s.activeIdx(), 8);
  s.key("PageDown");
  s.key("PageDown");
  assert.equal(s.activeIdx(), 19);
  s.key("PageUp");
  assert.equal(s.activeIdx(), 11);
  s.key("PageUp");
  s.key("PageUp");
  assert.equal(s.activeIdx(), 0);
});

test("a long list builds 60 rows at first, grows when the keys pass the end, and every row stays reachable", () => {
  const s = setup();
  s.open({ commands: many(600) });
  assert.equal(s.rowNodes().length, 60);
  for (let i = 0; i < 7; i++) s.key("PageDown");
  assert.equal(s.activeIdx(), 56);
  assert.equal(s.rowNodes().length, 60);
  for (let i = 0; i < 4; i++) s.key("ArrowDown");
  assert.equal(s.activeIdx(), 60);
  assert.equal(s.rowNodes().length, 120);
  assert.match(s.rowNodes()[60].className, /plexus-cmd-active/);
  for (let i = 0; i < 60; i++) s.key("ArrowUp");
  assert.equal(s.activeIdx(), 0);
  s.key("ArrowUp");
  assert.equal(s.activeIdx(), 599);
  assert.equal(s.rowNodes().length, 600);
});

test("scrolling near the end appends the next 60 rows", () => {
  const s = setup();
  s.open({ commands: many(600) });
  const sc = s.scroll();
  Object.assign(sc, { scrollTop: 0, clientHeight: 460, scrollHeight: 1920 });
  sc.fire("scroll");
  assert.equal(s.rowNodes().length, 60);
  sc.scrollTop = 1300;
  sc.fire("scroll");
  assert.equal(s.rowNodes().length, 120);
});

test("changing the active row touches two nodes", () => {
  const s = setup();
  s.open({ commands: many(50) });
  const rows = s.rowNodes();
  const classes = rows.map((r) => r.className);
  s.key("ArrowDown");
  const changed = rows.filter((r, i) => r.className !== classes[i]);
  assert.equal(changed.length, 2);
});

test("matched label text is wrapped in marks; the label is not built with innerHTML", () => {
  const s = setup();
  s.open();
  s.type("cl ca");
  const marks = [...walk(s.rows()[0])].filter((n) => n.className === "plexus-cmd-hit").map((n) => n.textContent);
  assert.deepEqual(marks, ["Cl", "ca"]);
  s.type("");
  assert.equal([...walk(s.root())].filter((n) => n.className === "plexus-cmd-hit").length, 0);
});

test("the count shows the total, then matches of the total", () => {
  const s = setup();
  s.open();
  const count = () => [...walk(s.root())].find((n) => n.className === "plexus-cmdlist-count").textContent;
  assert.equal(count(), "3");
  s.type("crop");
  assert.equal(count(), "1 of 3");
  s.type("");
  assert.equal(count(), "3");
});

test("title sets the placeholder and the footer title for pick lists", () => {
  const s = setup();
  s.open({ title: "Pick a size", recents: false });
  assert.equal(s.input().attrs.placeholder, "Pick a size");
  assert.equal(s.footerLeft(), "Pick a size");
});

test("pick items with a group get headers in the given order; detail shows as meta text", () => {
  const s = setup();
  const items = [
    { id: "1", label: "One", group: "Second", detail: "first detail", run() {} },
    { id: "2", label: "Two", group: "First", run() {} },
    { id: "3", label: "Three", group: "Second", run() {} },
  ];
  s.open({ commands: items, recents: false });
  assert.deepEqual(s.headers(), ["Second", "First"]);
  assert.deepEqual(s.labels(), ["One", "Three", "Two"]);
  assert.equal(metaOf(s.rowNodes()[0]), "first detail");
  const flat = setup();
  flat.open({ commands: [{ id: "x", label: "X", detail: "about x", run() {} }], recents: false });
  assert.deepEqual(flat.headers(), []);
  assert.equal(metaOf(flat.rowNodes()[0]), "about x");
});

test("synonyms: color finds a colour label", () => {
  const s = setup();
  s.open({ commands: [C("Change colours", { id: "c1" }), C("Other", { id: "o" })] });
  s.type("color");
  assert.deepEqual(s.labels(), ["Change colours"]);
});

test("nothing matches: the closest letter-order matches show with a Closest matches footer", () => {
  const s = setup();
  s.open();
  s.type("nwdrg");
  assert.deepEqual(s.labels(), ["New drawing here"]);
  assert.equal(s.footerLeft(), "Closest matches");
});

test("hotkeys print with Mac symbols when mac is true", () => {
  const s = setup();
  s.open({ mac: true });
  const kbd = [...walk(s.root())].find((n) => n.tagName === "KBD");
  assert.equal(kbd.textContent, "⌥⇧R");
});

test("timing: search over 600 prepared rows is under 3 ms, a keystroke re-render under 8 ms, open builds at most 60 rows", () => {
  const cmds = Array.from({ length: 600 }, (_, i) => ({ id: `c${i}`, label: `Command number ${i} for drawing`, group: `G${i % 12}`, keywords: ["alpha", "beta"], when: i % 3 ? { min: 1 } : "any", run() {} }));
  const prepared = prepare(cmds);
  const best = (fn) => { let b = Infinity; for (let i = 0; i < 5; i++) { const t = performance.now(); fn(); b = Math.min(b, performance.now() - t); } return b; };
  assert.ok(best(() => search(prepared, "draw num", { sel: SEL(1, { text: 1 }), recentIds: ["c5"] })) < budget(3));
  const s = setup();
  const t0 = performance.now();
  s.open({ commands: cmds, selection: SEL(1, { text: 1 }) });
  assert.ok(s.rowNodes().length <= 60);
  assert.ok(performance.now() - t0 < budget(50));
  const queries = ["c", "co", "com", "comm", "comma"];
  let i = 0;
  assert.ok(best(() => s.type(queries[i++ % queries.length])) < budget(8));
});

const slotOf = (row) => row.children[0].children[0];

test("icons: every row starts with a 16 px icon slot; a mapped command, a command in a mapped group and a bare command", () => {
  const s = setup();
  s.open({ commands: [
    { id: "pack.align.left", label: "Align left", run() {} },
    { id: "other.one", label: "Other one", group: "Arrange", run() {} },
    { id: "other.two", label: "Other two", run() {} },
  ] });
  const slots = s.rowNodes().map(slotOf);
  assert.ok(slots.every((n) => n.className === "plexus-cmd-icon"));
  assert.match(slots[0].innerHTML, /^<svg/);
  assert.match(slots[1].innerHTML, /^<svg/);
  assert.equal(slots[2].innerHTML, undefined);
  assert.equal(s.rowNodes()[0].children[0].children[1].className, "plexus-cmd-label");
  assert.equal(slots[0].style.transform, undefined);
});

test("icons: a turned icon carries its transform, and the icon does not change filtering, label text or keys", () => {
  const s = setup();
  s.open({ commands: [{ id: "pack.align.top", label: "Align top", run() {} }, { id: "pack.align.right", label: "Align right", run() {} }] });
  assert.equal(slotOf(s.rowNodes()[0]).style.transform, "rotate(90deg)");
  assert.equal(slotOf(s.rowNodes()[1]).style.transform, "scaleX(-1)");
  s.type("right");
  assert.deepEqual(s.labels(), ["Align right"]);
  s.key("Enter");
  s.runTimers();
  assert.equal(s.closed.length, 1);
});

test("icons: 400 commands with icons open and re-render on a key within the same budgets as before", () => {
  const groups = ["Arrange", "Text", "Links", "Style", "Present", "Cards"];
  const cmds = Array.from({ length: 400 }, (_, i) => ({ id: i % 5 ? `c${i}` : "pack.align.left", label: `Command number ${i} for drawing`, group: groups[i % groups.length], keywords: ["alpha"], when: "any", run() {} }));
  const s = setup();
  const t0 = performance.now();
  s.open({ commands: cmds, selection: SEL(1, { text: 1 }) });
  assert.ok(s.rowNodes().length <= 60);
  assert.ok(s.rowNodes().every((r) => /^<svg/.test(slotOf(r).innerHTML)));
  assert.ok(performance.now() - t0 < budget(50));
  const best = (fn) => { let b = Infinity; for (let i = 0; i < 5; i++) { const t = performance.now(); fn(); b = Math.min(b, performance.now() - t); } return b; };
  const queries = ["c", "co", "com", "comm", "comma"];
  let i = 0;
  assert.ok(best(() => s.type(queries[i++ % queries.length])) < budget(8));
});

test("a match function replaces the word search: its scores filter and order the rows (u052)", () => {
  const s = setup();
  const scores = { "New drawing here": 1, "Audit regions in graph": 9 };
  s.open({ match: (q, label) => (q === "zzz" ? (scores[label] ?? null) : null) });
  s.type("zzz");
  assert.deepEqual(s.labels(), ["Audit regions in graph", "New drawing here"]);
  s.type("crop");
  assert.equal(s.rowNodes().length, 0);
  s.type("");
  assert.equal(s.labels().length, 3);
});
