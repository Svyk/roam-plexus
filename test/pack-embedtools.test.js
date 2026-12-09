import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import * as pack from "../src/packs/embedtools.js";

class El extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.style = {}; this.attrs = {}; this.classes = new Set(); this.className = ""; }
  append(...n) { this.children.push(...n); }
  remove() { this.removed = true; }
  setAttribute(k, v) { this.attrs[k] = v; }
  get classList() { return { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c) }; }
}

const web = (id, extra = {}) => ({ ...baseElement(id, "embeddable", 100, 200, 400, 300), link: "https://example.com/a", ...extra });
const rect = (id) => baseElement(id, "rectangle", 0, 0, 10, 10);

function setup({ elements = [], selection = [], editor = true, answers = [], scripted = false, state = {}, pull = null, pages = {}, settings = {} } = {}) {
  const toasts = [];
  const writes = [];
  const views = [];
  const selects = [];
  const opened = [];
  const copied = [];
  const queue = [...answers];
  const app = { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, width: 1000, height: 800, selectedElementIds: {}, ...state } };
  const ed = editor ? { app, drawingUid: "uid000001" } : null;
  const selected = () => elements.filter((el) => selection.includes(el.id));
  const env = {
    need: () => { if (!ed) { toasts.push("Open a drawing full-screen first"); return null; } return ed; },
    selected: () => selected(),
    all: () => elements,
    live: () => elements.filter((el) => !el.isDeleted),
    toast: (m) => toasts.push(m),
    apply: (e, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
    form: async () => queue.shift() ?? null,
    pick: async ({ items }) => { const a = queue.shift(); return typeof a === "string" ? items.find((i) => i.id === a) ?? null : null; },
    setAppState: (e, patch) => { views.push(patch); return true; },
    select: (e, ids) => selects.push(ids),
    scripted: () => scripted,
    settings: () => settings,
    host: { pageUidByTitle: (t) => pages[t] ?? null },
    api: { data: { pull: (pattern, [, uid]) => (pull ? pull(uid) : null) } },
    win: { open: (...a) => opened.push(a), navigator: { clipboard: { writeText: async (t) => { copied.push(t); } } }, setTimeout: (fn) => { env.timers.push(fn); return env.timers.length; }, clearTimeout: () => {}, innerWidth: 1400, innerHeight: 900 },
    timers: [],
  };
  return { env, toasts, writes, views, selects, opened, copied, app };
}

const byId = (rows, id) => rows.find((r) => r.id === id);

test("rows have label, hint of at most 60 characters, when and unique ids", () => {
  const { env } = setup();
  const rows = pack.commands(env);
  assert.equal(pack.id, "embedtools");
  assert.equal(pack.group, "Embeds");
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  for (const r of rows) {
    assert.ok(r.label.length <= 30, r.label);
    assert.ok(r.hint && r.hint.length <= 60, r.hint);
    assert.ok(r.when && r.when.min === 1);
    assert.ok(Array.isArray(r.keywords));
  }
});

test("without an editor every row toasts and writes nothing", async () => {
  const s = setup({ editor: false });
  for (const row of pack.commands(s.env)) await row.run({});
  assert.equal(s.writes.length, 0);
  assert.equal(s.toasts.length, 8);
});

test("nothing suitable selected: one hint, no write", async () => {
  const s = setup({ elements: [rect("r"), web("w")], selection: ["r"] });
  const rows = pack.commands(s.env);
  for (const id of ["details", "at100", "fit", "reload", "open-browser", "copy-source"]) await byId(rows, id).run({});
  await byId(rows, "narrow-block").run({});
  assert.equal(s.writes.length, 0);
  assert.equal(s.views.length, 0);
  assert.ok(s.toasts.every((t) => /Select/.test(t)));
  assert.equal(s.toasts.length, 7);
});

test("a locked embed is refused with one toast", async () => {
  const s = setup({ elements: [web("w", { locked: true })], selection: ["w"] });
  await byId(pack.commands(s.env), "at100").run({});
  assert.deepEqual(s.toasts, ["That embed is locked"]);
  assert.equal(s.writes.length, 0);
});

test("details: one write, keeps the selection, remembers keep-proportions", async () => {
  const el = web("w");
  const s = setup({ elements: [el], selection: ["w"], answers: [{ link: "https://example.org", width: 800, height: 300, lockAspect: true, scalePct: 100 }] });
  await byId(pack.commands(s.env), "details").run({});
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].label, "Embed details");
  assert.deepEqual(s.writes[0].opts.select, ["w"]);
  const out = s.writes[0].out[0];
  assert.equal(out.link, "https://example.org");
  assert.equal(out.height, 600);
  assert.ok(out.version > el.version);
});

test("details: cancelled form, bad link and two embeds write nothing", async () => {
  const a = setup({ elements: [web("w")], selection: ["w"], answers: [null] });
  await byId(pack.commands(a.env), "details").run({});
  assert.equal(a.writes.length, 0);
  assert.deepEqual(a.toasts, []);
  const b = setup({ elements: [web("w")], selection: ["w"], answers: [{ link: "nope", width: 400, height: 300 }] });
  await byId(pack.commands(b.env), "details").run({});
  assert.equal(b.writes.length, 0);
  assert.equal(b.toasts.length, 1);
  const c = setup({ elements: [web("w"), web("v")], selection: ["w", "v"] });
  await byId(pack.commands(c.env), "details").run({});
  assert.deepEqual(c.toasts, ["Select one embed"]);
});

test("at 100% sizes every selected embed in one write and selects them", async () => {
  const s = setup({ elements: [web("w"), web("v"), rect("r")], selection: ["w", "v"], state: { zoom: { value: 0.5 } } });
  await byId(pack.commands(s.env), "at100").run({});
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].out[0].width, 800);
  assert.equal(s.writes[0].out[1].width, 800);
  assert.equal(s.writes[0].out[2].width, 10);
  assert.deepEqual(s.writes[0].opts.select.sort(), ["v", "w"]);
});

test("fit embed to view sets zoom and scroll only, with no write", async () => {
  const s = setup({ elements: [web("w")], selection: ["w"] });
  await byId(pack.commands(s.env), "fit").run({});
  assert.equal(s.writes.length, 0);
  assert.equal(s.views.length, 1);
  assert.ok(Number.isFinite(s.views[0].zoom.value) && Number.isFinite(s.views[0].scrollX));
});

test("fit works on a locked embed and refuses a canvas with no size", async () => {
  const a = setup({ elements: [web("w", { locked: true })], selection: ["w"] });
  await byId(pack.commands(a.env), "fit").run({});
  assert.equal(a.views.length, 1);
  const b = setup({ elements: [web("w")], selection: ["w"], state: { width: 0, height: 0 } });
  await byId(pack.commands(b.env), "fit").run({});
  assert.deepEqual(b.toasts, ["The canvas has no size yet"]);
});

test("reload resets to the original link in one write", async () => {
  const el = web("w", { link: "https://now.test", customData: { plexus: { originalLink: "https://first.test" } } });
  const s = setup({ elements: [el], selection: ["w"] });
  await byId(pack.commands(s.env), "reload").run({});
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].out[0].link, "https://first.test");
  assert.ok(!("changed" in s.writes[0].out[0]));
});

test("open: new tab in a normal run, a toast in a scripted run, a toast for inline pages", async () => {
  const a = setup({ elements: [web("w")], selection: ["w"] });
  await byId(pack.commands(a.env), "open-browser").run({});
  assert.deepEqual(a.opened, [["https://example.com/a", "_blank", "noopener"]]);
  const b = setup({ elements: [web("w")], selection: ["w"], scripted: true });
  await byId(pack.commands(b.env), "open-browser").run({});
  assert.equal(b.opened.length, 0);
  assert.deepEqual(b.toasts, ["Would open https://example.com/a"]);
  const c = setup({ elements: [web("w", { link: "data:text/html,x" })], selection: ["w"] });
  await byId(pack.commands(c.env), "open-browser").run({});
  assert.deepEqual(c.toasts, ["This embed has no web address"]);
});

test("copy source: decoded HTML for inline pages, the address otherwise, a toast when the clipboard fails", async () => {
  const a = setup({ elements: [web("w", { link: "data:text/html,%3Cp%3Ehi" })], selection: ["w"] });
  await byId(pack.commands(a.env), "copy-source").run({});
  assert.deepEqual(a.copied, ["<p>hi"]);
  assert.deepEqual(a.toasts, ["Copied the page source"]);
  const b = setup({ elements: [web("w")], selection: ["w"] });
  await byId(pack.commands(b.env), "copy-source").run({});
  assert.deepEqual(b.copied, ["https://example.com/a"]);
  const c = setup({ elements: [web("w")], selection: ["w"] });
  c.env.win.navigator.clipboard.writeText = async () => { throw new Error("denied"); };
  await byId(pack.commands(c.env), "copy-source").run({});
  assert.deepEqual(c.toasts, ["Could not copy to the clipboard"]);
});

const raw = (uid, string, children = [], order = 0, heading) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order, ":block/heading": heading, ":block/children": children });
const tree = (uid) => (uid === "abcdefghi" || uid === "pageuid01"
  ? raw(uid, "", [raw("aaaaaaaaa", "## Intro", [], 0, 2), raw("bbbbbbbbb", "Body", [], 1)])
  : null);

test("narrow to block: picks a child, points the card at it, relabels it, one write", async () => {
  const [rectEl, textEl] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "Old", x: 0, y: 0, width: 300, height: 200 });
  const s = setup({ elements: [rectEl, textEl], selection: [rectEl.id], answers: ["bbbbbbbbb"], pull: tree });
  await byId(pack.commands(s.env), "narrow-block").run({});
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].out[0].link, "((bbbbbbbbb))");
  assert.equal(s.writes[0].out[1].originalText, "Body");
  assert.deepEqual(s.writes[0].opts.select, [rectEl.id]);
});

test("narrow to heading lists headings only, and a page card is found by title", async () => {
  const [rectEl, textEl] = makeEmbedAnchor({ ref: "[[Home]]", label: "Home", x: 0, y: 0, width: 300, height: 200 });
  const s = setup({ elements: [rectEl, textEl], selection: [rectEl.id], answers: ["bbbbbbbbb"], pull: tree, pages: { Home: "pageuid01" } });
  await byId(pack.commands(s.env), "narrow-heading").run({});
  assert.equal(s.writes.length, 0);
  const t = setup({ elements: [rectEl, textEl], selection: [rectEl.id], answers: ["aaaaaaaaa"], pull: tree, pages: { Home: "pageuid01" } });
  await byId(pack.commands(t.env), "narrow-heading").run({});
  assert.equal(t.writes[0].out[0].link, "((aaaaaaaaa))");
});

test("narrow offers the whole page again after a narrowing", async () => {
  const [rectEl, textEl] = makeEmbedAnchor({ ref: "[[Home]]", label: "Home", x: 0, y: 0, width: 300, height: 200 });
  const narrowed = { ...rectEl, link: "((aaaaaaaaa))", customData: { plexus: { embed: "((aaaaaaaaa))", narrowedFrom: "[[Home]]" } } };
  const s = setup({ elements: [narrowed, textEl], selection: [narrowed.id], answers: ["__whole"], pull: (uid) => raw(uid, "", [raw("ccccccccc", "Kid")]) });
  await byId(pack.commands(s.env), "narrow-block").run({});
  assert.equal(s.writes[0].out[0].link, "[[Home]]");
});

test("narrow: cancelled pick, missing page, no children and a web embed write nothing", async () => {
  const [rectEl, textEl] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "x", x: 0, y: 0, width: 300, height: 200 });
  const a = setup({ elements: [rectEl, textEl], selection: [rectEl.id], answers: [null], pull: tree });
  await byId(pack.commands(a.env), "narrow-block").run({});
  assert.equal(a.writes.length, 0);
  const b = setup({ elements: [rectEl, textEl], selection: [rectEl.id], pull: () => null });
  await byId(pack.commands(b.env), "narrow-block").run({});
  assert.deepEqual(b.toasts, ["That page or block was not found"]);
  const c = setup({ elements: [rectEl, textEl], selection: [rectEl.id], pull: (uid) => raw(uid, "", []) });
  await byId(pack.commands(c.env), "narrow-block").run({});
  assert.deepEqual(c.toasts, ["No blocks in there"]);
  const d = setup({ elements: [web("w")], selection: ["w"] });
  await byId(pack.commands(d.env), "narrow-block").run({});
  assert.deepEqual(d.toasts, ["Select a page or block card first"]);
});

// ---- action bar ----

function barSetup({ elements, selected, settings = {} }) {
  const s = setup({ elements, selection: selected, state: { selectedElementIds: Object.fromEntries(selected.map((i) => [i, true])) }, settings });
  const body = new El("body");
  const doc = { createElement: (t) => new El(t), body };
  let openHandler = null;
  let closeHandler = null;
  const changeHandlers = [];
  const scrollHandlers = [];
  s.app.onChangeEmitter = { on: (fn) => { changeHandlers.push(fn); return () => changeHandlers.splice(changeHandlers.indexOf(fn), 1); } };
  s.app.onScrollChangeEmitter = { on: (fn) => { scrollHandlers.push(fn); return () => scrollHandlers.splice(scrollHandlers.indexOf(fn), 1); } };
  const env = { ...s.env, doc, win: { ...s.env.win }, editor: () => ({ app: s.app }), onEditorOpen: (fn) => { openHandler = fn; return () => { openHandler = null; }; }, onEditorClose: (fn) => { closeHandler = fn; return () => { closeHandler = null; }; } };
  env.timers = s.env.timers;
  env.win.setTimeout = (fn) => { env.timers.push(fn); return env.timers.length; };
  const live = () => elements.filter((el) => !el.isDeleted);
  env.live = live;
  return { ...s, env, body, changeHandlers, scrollHandlers, open: () => openHandler({ app: s.app, drawingUid: "uid000001" }), close: () => closeHandler?.({}), hasOpen: () => !!openHandler, hasClose: () => !!closeHandler };
}

const bars = (body) => body.children.filter((c) => !c.removed);

test("bar: appears above one selected embed after the editor opens, with four buttons", () => {
  const b = barSetup({ elements: [web("w")], selected: ["w"] });
  const off = pack.setup(b.env);
  b.open();
  const [bar] = bars(b.body);
  assert.ok(bar);
  assert.equal(bar.children.length, 4);
  assert.deepEqual(bar.children.map((c) => c.textContent), ["Fit", "100%", "Details", "Open"]);
  assert.equal(bar.style.transform, "translate(-50%, -100%)");
  assert.equal(b.changeHandlers.length, 1);
  off();
  assert.equal(bars(b.body).length, 0);
  assert.equal(b.changeHandlers.length, 0);
  assert.equal(b.scrollHandlers.length, 0);
  assert.equal(b.hasOpen(), false);
  assert.equal(b.hasClose(), false);
});

test("bar: a page card gets Narrow instead of Open", () => {
  const [anchor] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "x", x: 100, y: 200, width: 300, height: 200 });
  const b = barSetup({ elements: [anchor], selected: [anchor.id] });
  pack.setup(b.env);
  b.open();
  assert.equal(bars(b.body)[0].children[3].textContent, "Narrow");
});

test("bar: nothing for a plain shape, a locked embed, two selected, or when the setting is off", () => {
  for (const cfg of [
    { elements: [rect("r")], selected: ["r"] },
    { elements: [web("w", { locked: true })], selected: ["w"] },
    { elements: [web("w"), web("v")], selected: ["w", "v"] },
    { elements: [web("w")], selected: ["w"], settings: { selectionBar: false } },
  ]) {
    const b = barSetup(cfg);
    const off = pack.setup(b.env);
    b.open();
    assert.equal(bars(b.body).length, 0);
    off();
  }
});

test("bar: disappears when the selection changes and fades after five seconds", () => {
  const b = barSetup({ elements: [web("w"), rect("r")], selected: ["w"] });
  pack.setup(b.env);
  b.open();
  const [bar] = bars(b.body);
  assert.equal(b.env.timers.length, 1);
  b.env.timers[0]();
  assert.ok(bar.classes.has("plexus-faded"));
  b.app.state.selectedElementIds = { r: true };
  b.changeHandlers[0]();
  assert.equal(bars(b.body).length, 0);
  b.app.state.selectedElementIds = { w: true };
  b.changeHandlers[0]();
  assert.equal(bars(b.body).length, 1);
  b.app.state.selectedElementIds = {};
  b.changeHandlers[0]();
  assert.equal(bars(b.body).length, 0);
});

test("bar: pointer over it keeps it solid; a scroll moves it; closing the editor removes it", () => {
  const b = barSetup({ elements: [web("w")], selected: ["w"] });
  pack.setup(b.env);
  b.open();
  const [bar] = bars(b.body);
  bar.classList.add("plexus-faded");
  bar.dispatchEvent(new Event("pointerenter"));
  assert.ok(!bar.classes.has("plexus-faded"));
  bar.dispatchEvent(new Event("pointerleave"));
  const top = bar.style.top;
  b.app.state.scrollY = -100;
  b.scrollHandlers[0]();
  assert.notEqual(bar.style.top, top);
  b.close();
  assert.equal(bars(b.body).length, 0);
  assert.equal(b.changeHandlers.length, 0);
});

test("bar: a button runs its command, and an element off screen hides the bar", async () => {
  const b = barSetup({ elements: [web("w")], selected: ["w"] });
  pack.setup(b.env);
  b.open();
  const [bar] = bars(b.body);
  bar.children[0].dispatchEvent(new Event("click"));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(b.views.length, 1);
  b.app.state.scrollX = -5000;
  b.scrollHandlers[0]();
  assert.equal(bar.style.display, "none");
});

test("setup without onEditorOpen does nothing and still returns a cleanup", () => {
  const { env } = setup();
  const off = pack.setup({ ...env, doc: { createElement: () => new El("div"), body: new El("body") } });
  assert.equal(typeof off, "function");
  off();
});
