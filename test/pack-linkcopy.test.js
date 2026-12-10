import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as linkcopy from "../src/packs/linkcopy.js";
import * as links from "../src/packs/links.js";
import * as frames from "../src/packs/frames.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 40, 20), text: t, originalText: t, ...extra });
const frame = (id, name) => ({ ...baseElement(id, "frame", 0, 0, 400, 300), name });
const STATE = { width: 1000, height: 800, scrollX: 0, scrollY: 0, zoom: { value: 1 } };

function setup({ elements = [], selection = [], editor = true, answers = [], scripted = false, settings = {}, state = {}, pages = {}, compass = null, clipFail = false } = {}) {
  const toasts = [];
  const writes = [];
  const copied = [];
  const opened = [];
  const pageOpens = [];
  const sidebar = [];
  const relationBlocks = [];
  const handlers = new Map();
  const timers = new Map();
  let timerId = 0;
  const queue = [...answers];
  const ids = new Set(selection);
  const ed = { app: { state: { ...STATE, ...state } }, drawingUid: "drawing01" };
  const canvas = { tagName: "CANVAS", matches: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }), closest: () => null, ownerDocument: {} };
  const doc = {
    body: { closest: () => null, ownerDocument: {} },
    addEventListener: (type, h, o) => { const list = handlers.get(type) ?? []; list.push(h); handlers.set(type, list); },
    removeEventListener: (type, h) => { handlers.set(type, (handlers.get(type) ?? []).filter((x) => x !== h)); },
  };
  const win = {
    navigator: { platform: "MacIntel", clipboard: { writeText: async (t) => { if (clipFail) throw new Error("no"); copied.push(t); } } },
    open: (...a) => opened.push(a),
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => { timers.delete(id); },
    RoamCompass: compass,
  };
  const env = {
    doc, win,
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : null),
    all: () => elements,
    live: () => elements.filter((e) => !e.isDeleted),
    selected: () => elements.filter((e) => !e.isDeleted && ids.has(e.id)),
    scripted: () => scripted,
    settings: () => settings,
    toast: (m) => toasts.push(m),
    form: async ({ fields = [] } = {}) => { const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(fields.map((f) => [f.key, f.value])), ...a }; },
    pick: async ({ items }) => { const a = queue.shift(); return typeof a === "number" ? items[a] ?? null : items.find((i) => i.id === a) ?? null; },
    apply: (_ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
    listen: (target, type, h, o) => { target.addEventListener(type, h, o); return () => target.removeEventListener(type, h, o); },
    host: {
      pageUidByTitle: (t) => pages[t] ?? null,
      blockInfo: () => ({ pageUid: "pageHome1" }),
      pullBlock: () => ({ string: "", children: [] }),
      createBlock: async (b) => { relationBlocks.push(b); return `blk${relationBlocks.length}`; },
      graphName: () => "g",
    },
    api: {
      ui: {
        mainWindow: { openPage: (a) => pageOpens.push(a), openBlock: (a) => pageOpens.push(a) },
        rightSidebar: { addWindow: (a) => sidebar.push(a) },
      },
      data: { pull: (_p, [, v]) => (pages[v] ? { ":block/uid": pages[v] } : null), q: () => [] },
    },
  };
  const cmd = (id) => linkcopy.commands(env).find((r) => r.id === id);
  const fire = (type, ev) => { for (const h of [...(handlers.get(type) ?? [])]) h(ev); };
  return { env, toasts, writes, copied, opened, pageOpens, sidebar, relationBlocks, handlers, timers, canvas, cmd, fire, ed };
}

const ALL = ["copy-group", "copy-frame", "copy-frame-clipped", "copy-area", "copy-link", "open-text", "open-text-sidebar", "link-details"];

test("rows have ids, when, short hints and unique labels that do not repeat other packs", () => {
  const { env } = setup();
  const rows = linkcopy.commands(env);
  assert.deepEqual(rows.map((r) => r.id), ALL);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  const other = new Set([...links.commands(env), ...frames.commands(env)].map((r) => r.label.toLowerCase()));
  for (const r of rows) {
    assert.ok(r.label && typeof r.run === "function");
    assert.ok(!other.has(r.label.toLowerCase()), r.label);
    assert.ok(r.when === "any" || typeof r.when === "object", r.id);
    assert.ok(r.hint && r.hint.length <= 60, r.id);
  }
  assert.deepEqual(rows.find((r) => r.id === "open-text").when, { min: 1, types: ["text"] });
  for (const r of links.commands(env)) assert.ok(r.when && r.hint && r.hint.length <= 60, r.id);
});

test("every command stops quietly with no editor", async () => {
  for (const id of ALL) {
    const t = setup({ editor: false, answers: [{}] });
    await t.cmd(id).run({});
    assert.deepEqual(t.toasts, [], id);
    assert.equal(t.writes.length + t.copied.length + t.opened.length + t.pageOpens.length, 0, id);
  }
});

test("copy variants toast a hint and copy nothing when the selection does not fit", async () => {
  for (const [id, hint] of [["copy-group", /grouped/], ["copy-frame", /frame/], ["copy-frame-clipped", /frame/], ["copy-area", /shapes/]]) {
    const t = setup({ elements: [rect("a")], selection: [], answers: [{}] });
    await t.cmd(id).run({});
    assert.match(t.toasts[0], hint, id);
    assert.equal(t.copied.length, 0, id);
  }
});

test("copy variants put the region text on the clipboard", async () => {
  const grouped = rect("a", 0, 0, { groupIds: ["g1"] });
  const f = frame("f1", "Intro");
  const g = setup({ elements: [grouped], selection: ["a"] });
  await g.cmd("copy-group").run({});
  assert.deepEqual(g.copied, ["{{[[plexus-region]]: k=group d=drawing01 g=g1 pad=10}}"]);
  assert.equal(g.toasts[0], "Copied. Paste it into a block.");
  const fr = setup({ elements: [f], selection: ["f1"] });
  await fr.cmd("copy-frame").run({});
  assert.match(fr.copied[0], /k=frame d=drawing01 fr=f1 pad=10\}\} Intro/);
  const cl = setup({ elements: [f], selection: ["f1"] });
  await cl.cmd("copy-frame-clipped").run({});
  assert.match(cl.copied[0], /k=cframe d=drawing01 fr=f1\}\} Intro/);
  const ar = setup({ elements: [rect("a"), rect("b")], selection: ["a", "b"] });
  await ar.cmd("copy-area").run({});
  assert.match(ar.copied[0], /k=area d=drawing01 ids=a,b pad=10/);
  for (const t of [g, fr, cl, ar]) assert.equal(t.writes.length, 0);
});

test("a clipboard failure says so", async () => {
  const t = setup({ elements: [rect("a")], selection: ["a"], clipFail: true });
  await t.cmd("copy-area").run({});
  assert.deepEqual(t.toasts, ["Could not copy to the clipboard"]);
});

test("copy-link form: defaults work, options reach the text, cancel and bad padding write nothing", async () => {
  const f = frame("f1", "Plan");
  const plain = setup({ elements: [f], selection: [], answers: [{ frameName: "plan", at100: true, alias: "Go" }] });
  await plain.cmd("copy-link").run({});
  assert.match(plain.copied[0], /k=frame d=drawing01 fr=f1 pad=10 z=100\}\} Go/);
  const dflt = setup({ elements: [rect("a")], selection: ["a"], answers: [{}] });
  await dflt.cmd("copy-link").run({});
  assert.match(dflt.copied[0], /k=area/);
  const cancelled = setup({ elements: [rect("a")], selection: ["a"], answers: [] });
  await cancelled.cmd("copy-link").run({});
  assert.deepEqual([cancelled.copied.length, cancelled.toasts.length], [0, 0]);
  const bad = setup({ elements: [rect("a")], selection: ["a"], answers: [{ pad: 9000 }] });
  await bad.cmd("copy-link").run({});
  assert.equal(bad.copied.length, 0);
  assert.match(bad.toasts[0], /Padding/);
  const none = setup({ elements: [], selection: [], answers: [{}] });
  await none.cmd("copy-link").run({});
  assert.equal(none.copied.length, 0);
  assert.ok(none.toasts[0]);
});

test("open text as link: needs text, checks a plain title exists, opens refs, honours scripted runs", async () => {
  const none = setup({ elements: [rect("a")], selection: ["a"] });
  await none.cmd("open-text").run({});
  assert.deepEqual(none.toasts, ["Select a text first"]);

  const missing = setup({ elements: [text("t", "Nowhere")], selection: ["t"] });
  await missing.cmd("open-text").run({});
  assert.deepEqual(missing.toasts, ["No page named Nowhere"]);
  assert.equal(missing.pageOpens.length, 0);

  const junk = setup({ elements: [text("t", "a [[b")], selection: ["t"] });
  await junk.cmd("open-text").run({});
  assert.equal(junk.toasts.length, 1);

  const page = setup({ elements: [text("t", "Alpha")], selection: ["t"], pages: { Alpha: "uidAlpha01" } });
  await page.cmd("open-text").run({});
  assert.deepEqual(page.pageOpens, [{ page: { uid: "uidAlpha01" } }]);

  const side = setup({ elements: [text("t", "[[Alpha]]")], selection: ["t"], pages: { Alpha: "uidAlpha01" } });
  await side.cmd("open-text-sidebar").run({});
  assert.equal(side.sidebar.length, 1);
  assert.equal(side.pageOpens.length, 0);

  const url = setup({ elements: [text("t", "https://example.com/x")], selection: ["t"] });
  await url.cmd("open-text").run({});
  assert.equal(url.opened[0][0], "https://example.com/x");

  const scripted = setup({ elements: [text("t", "[[Alpha]]")], selection: ["t"], scripted: true });
  await scripted.cmd("open-text").run({});
  assert.match(scripted.toasts[0], /Would open/);
  assert.equal(scripted.pageOpens.length + scripted.opened.length, 0);
});

test("link details: edit, remove, cancel, bad input, locked, no link", async () => {
  const els = () => [rect("a", 0, 0, { link: "[[Alpha]]" }), text("t", "Hi", { containerId: "a" })];
  const edit = setup({ elements: els(), selection: ["a"], answers: [{ link: "Beta" }] });
  await edit.cmd("link-details").run({});
  assert.equal(edit.writes.length, 1);
  assert.equal(edit.writes[0].label, "Edit link");
  assert.equal(edit.writes[0].out.find((e) => e.id === "a").link, "[[Beta]]");
  assert.deepEqual(edit.writes[0].opts.select, ["a"]);

  const remove = setup({ elements: els(), selection: ["a"], answers: [{ remove: true }] });
  await remove.cmd("link-details").run({});
  assert.equal(remove.writes.length, 1);
  assert.equal(remove.writes[0].out.find((e) => e.id === "a").link, null);

  const same = setup({ elements: els(), selection: ["a"], answers: [{}] });
  await same.cmd("link-details").run({});
  assert.equal(same.writes.length, 0);

  const cancel = setup({ elements: els(), selection: ["a"], answers: [] });
  await cancel.cmd("link-details").run({});
  assert.equal(cancel.writes.length + cancel.toasts.length, 0);

  const bad = setup({ elements: els(), selection: ["a"], answers: [{ link: "   " }] });
  await bad.cmd("link-details").run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);

  const none = setup({ elements: [rect("b")], selection: ["b"], answers: [{}] });
  await none.cmd("link-details").run({});
  assert.deepEqual(none.toasts, ["Select a shape that has a link"]);

  const locked = setup({ elements: [rect("a", 0, 0, { link: "[[Alpha]]", locked: true })], selection: ["a"], answers: [{ link: "Beta" }] });
  await locked.cmd("link-details").run({});
  assert.equal(locked.writes.length, 0);
});

test("link details offers a Compass relation and stores it only when one is picked", async () => {
  const compass = { open: () => {}, isAvailable: () => true, ontology: () => ({ roles: { parent: ["parent"] } }) };
  let form = null;
  const t = setup({ elements: [rect("a", 0, 0, { link: "[[Alpha]]" })], selection: ["a"], answers: [{ relation: "parent" }], compass, pages: { Alpha: "uidAlpha01" } });
  const original = t.env.form;
  t.env.form = async (spec) => { form = spec; return original(spec); };
  await t.cmd("link-details").run({});
  assert.ok(form.fields.some((f) => f.key === "relation" && f.options[0].value === ""));
  assert.equal(t.writes.length, 0);
  assert.deepEqual(t.relationBlocks.map((b) => b.string), ["parent::", "((uidAlpha01))"]);
  assert.equal(t.relationBlocks[0].parentUid, "pageHome1");
  assert.equal(t.toasts[0], "Relation saved: parent");

  const noPick = setup({ elements: [rect("a", 0, 0, { link: "[[Alpha]]" })], selection: ["a"], answers: [{}], compass, pages: { Alpha: "uidAlpha01" } });
  await noPick.cmd("link-details").run({});
  assert.equal(noPick.relationBlocks.length, 0);

  const gone = setup({ elements: [rect("a", 0, 0, { link: "[[Alpha]]" })], selection: ["a"], answers: [{}] });
  let seen = null;
  const o = gone.env.form;
  gone.env.form = async (spec) => { seen = spec; return o(spec); };
  await gone.cmd("link-details").run({});
  assert.ok(!seen.fields.some((f) => f.key === "relation"));
});

test("link-page offers the relation select too and stays silent without Compass", async () => {
  const compass = { open: () => {}, isAvailable: () => true, ontology: () => ({ roles: { friend: ["friend"] } }) };
  const t = setup({ elements: [rect("a")], selection: ["a"], answers: [{ title: "Alpha", relation: "friend" }], compass, pages: { Alpha: "uidAlpha01" } });
  await links.commands(t.env).find((r) => r.id === "link-page").run({});
  assert.equal(t.writes.length, 1);
  assert.deepEqual(t.relationBlocks.map((b) => b.string), ["friend::", "((uidAlpha01))"]);
});

// ---- click options ----------------------------------------------------------------------------------------------

const click = (t, extra = {}) => ({ isTrusted: true, button: 0, metaKey: true, ctrlKey: false, clientX: 50, clientY: 25, target: t.canvas, preventDefault() { this.stopped = (this.stopped || 0) + 1; }, stopImmediatePropagation() { this.swallowed = true; }, ...extra });
const linked = () => [rect("a", 0, 0, { link: "[[Alpha]]" })];

test("setup installs three document listeners and removes them", () => {
  const t = setup({ elements: linked() });
  const off = linkcopy.setup(t.env);
  assert.deepEqual([...t.handlers.entries()].map(([k, v]) => [k, v.length]).sort(), [["dblclick", 1], ["pointerdown", 1], ["pointerup", 1]]);
  off();
  assert.equal([...t.handlers.values()].reduce((n, v) => n + v.length, 0), 0);
  assert.equal(typeof linkcopy.setup({ doc: null }), "function");
});

test("Cmd-click on a linked shape opens its link and swallows the click", () => {
  const t = setup({ elements: linked() });
  linkcopy.setup(t.env);
  const down = click(t);
  t.fire("pointerdown", down);
  const up = click(t);
  t.fire("pointerup", up);
  assert.equal(up.swallowed, true);
  assert.deepEqual(t.pageOpens, [{ page: { title: "Alpha" } }]);
});

test("Shift sends the click to the sidebar, and linkTarget sidebar makes it the default", async () => {
  const t = setup({ elements: linked(), pages: { Alpha: "uidAlpha01" } });
  linkcopy.setup(t.env);
  t.fire("pointerdown", click(t, { shiftKey: true }));
  t.fire("pointerup", click(t, { shiftKey: true }));
  assert.equal(t.sidebar.length, 1);
  const d = setup({ elements: linked(), pages: { Alpha: "uidAlpha01" }, settings: { linkTarget: "sidebar" } });
  linkcopy.setup(d.env);
  d.fire("pointerdown", click(d));
  d.fire("pointerup", click(d));
  assert.equal(d.sidebar.length, 1);
  assert.equal(d.pageOpens.length, 0);
});

test("a click that misses a linked shape is never swallowed", () => {
  const t = setup({ elements: [rect("a"), rect("b", 500, 500, { link: "[[Alpha]]" })] });
  linkcopy.setup(t.env);
  t.fire("pointerdown", click(t));
  const up = click(t);
  t.fire("pointerup", up);
  assert.equal(up.swallowed, undefined);
  assert.equal(t.pageOpens.length, 0);
});

test("click options respect their settings, the modifier, the target and the pointer", () => {
  const off = setup({ elements: linked(), settings: { linkCtrlClick: false } });
  linkcopy.setup(off.env);
  off.fire("pointerdown", click(off));
  const a = click(off);
  off.fire("pointerup", a);
  assert.equal(a.swallowed, undefined);

  const plain = setup({ elements: linked() });
  linkcopy.setup(plain.env);
  plain.fire("pointerdown", click(plain, { metaKey: false }));
  const b = click(plain, { metaKey: false });
  plain.fire("pointerup", b);
  assert.equal(b.swallowed, undefined);

  const away = setup({ elements: linked() });
  linkcopy.setup(away.env);
  const notCanvas = { tagName: "DIV", matches: () => false };
  away.fire("pointerdown", click(away, { target: notCanvas }));
  away.fire("pointerup", click(away, { target: notCanvas }));
  assert.equal(away.pageOpens.length, 0);

  const untrusted = setup({ elements: linked() });
  linkcopy.setup(untrusted.env);
  untrusted.fire("pointerdown", click(untrusted, { isTrusted: false }));
  untrusted.fire("pointerup", click(untrusted, { isTrusted: false }));
  assert.equal(untrusted.pageOpens.length, 0);

  const drag = setup({ elements: linked() });
  linkcopy.setup(drag.env);
  drag.fire("pointerdown", click(drag));
  drag.fire("pointerup", click(drag, { clientX: 80 }));
  assert.equal(drag.pageOpens.length, 0);

  const noEditor = setup({ elements: linked(), editor: false });
  linkcopy.setup(noEditor.env);
  noEditor.fire("pointerdown", click(noEditor));
  noEditor.fire("pointerup", click(noEditor));
  assert.equal(noEditor.pageOpens.length, 0);

  const drawing = setup({ elements: linked(), state: { activeTool: { type: "rectangle" } } });
  linkcopy.setup(drawing.env);
  drawing.fire("pointerdown", click(drawing));
  drawing.fire("pointerup", click(drawing));
  assert.equal(drawing.pageOpens.length, 0);
});

test("Ctrl is the modifier off a Mac", () => {
  const t = setup({ elements: linked() });
  t.env.win.navigator.platform = "Win32";
  linkcopy.setup(t.env);
  t.fire("pointerdown", click(t, { metaKey: false, ctrlKey: true }));
  t.fire("pointerup", click(t, { metaKey: false, ctrlKey: true }));
  assert.equal(t.pageOpens.length, 1);
});

test("double-click opens only in view mode and only when the setting is on", () => {
  const edit = setup({ elements: linked() });
  linkcopy.setup(edit.env);
  edit.fire("dblclick", click(edit, { metaKey: false }));
  assert.equal(edit.pageOpens.length, 0);

  const view = setup({ elements: linked(), state: { viewModeEnabled: true } });
  linkcopy.setup(view.env);
  const ev = click(view, { metaKey: false });
  view.fire("dblclick", ev);
  assert.equal(ev.swallowed, true);
  assert.equal(view.pageOpens.length, 1);

  const off = setup({ elements: linked(), state: { viewModeEnabled: true }, settings: { linkDblClick: false } });
  linkcopy.setup(off.env);
  off.fire("dblclick", click(off, { metaKey: false }));
  assert.equal(off.pageOpens.length, 0);

  const miss = setup({ elements: [rect("a")], state: { viewModeEnabled: true } });
  linkcopy.setup(miss.env);
  const m = click(miss, { metaKey: false });
  miss.fire("dblclick", m);
  assert.equal(m.swallowed, undefined);
});

test("long press: opens after 500 ms, cancels on movement or release, mouse never arms it, cleanup clears it", () => {
  const press = (t, extra = {}) => ({ isTrusted: true, button: 0, pointerType: "touch", clientX: 50, clientY: 25, target: t.canvas, ...extra });
  const t = setup({ elements: linked() });
  linkcopy.setup(t.env);
  t.fire("pointerdown", press(t));
  assert.equal(t.timers.size, 1);
  assert.equal([...t.timers.values()][0].ms, 500);
  assert.equal(t.handlers.get("pointermove").length, 1);
  [...t.timers.values()][0].fn();
  assert.equal(t.pageOpens.length, 1);
  assert.equal(t.timers.size, 0);
  assert.equal(t.handlers.get("pointermove").length, 0);

  const moved = setup({ elements: linked() });
  linkcopy.setup(moved.env);
  moved.fire("pointerdown", press(moved, { pointerType: "pen" }));
  moved.fire("pointermove", { clientX: 70, clientY: 25 });
  assert.equal(moved.timers.size, 0);
  assert.equal(moved.pageOpens.length, 0);

  const released = setup({ elements: linked() });
  linkcopy.setup(released.env);
  released.fire("pointerdown", press(released));
  released.fire("pointerup", press(released));
  assert.equal(released.timers.size, 0);

  const mouse = setup({ elements: linked() });
  linkcopy.setup(mouse.env);
  mouse.fire("pointerdown", press(mouse, { pointerType: "mouse" }));
  assert.equal(mouse.timers.size, 0);

  const off = setup({ elements: linked(), settings: { linkLongPress: false } });
  linkcopy.setup(off.env);
  off.fire("pointerdown", press(off));
  assert.equal(off.timers.size, 0);

  const live = setup({ elements: linked() });
  const stop = linkcopy.setup(live.env);
  live.fire("pointerdown", press(live));
  stop();
  assert.equal(live.timers.size, 0);
  assert.equal([...live.handlers.values()].reduce((n, v) => n + v.length, 0), 0);
});

test("a shape with several links shows the chooser with second-hop pages, and opens the pick", async () => {
  const els = [rect("a", 0, 0, { link: "[[Alpha]]" }), text("t", "and [[Gamma]]", { containerId: "a" })];
  const t = setup({ elements: els, answers: ["h0"], pages: { Beta: "uidBeta001" } });
  let items = null;
  const pick = t.env.pick;
  t.env.pick = async (spec) => { items = spec.items; return pick(spec); };
  t.env.api.data.q = () => [["Beta"], ["Alpha"]];
  linkcopy.setup(t.env);
  t.fire("pointerdown", click(t));
  t.fire("pointerup", click(t));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(items.map((i) => i.id), ["l0", "l1", "h0"]);
  assert.deepEqual(t.pageOpens, [{ page: { uid: "uidBeta001" } }]);
});

test("a cancelled chooser opens nothing", async () => {
  const els = [rect("a", 0, 0, { link: "[[Alpha]]" }), text("t", "and [[Gamma]]", { containerId: "a" })];
  const t = setup({ elements: els, answers: [] });
  linkcopy.setup(t.env);
  t.fire("pointerdown", click(t));
  t.fire("pointerup", click(t));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.pageOpens.length, 0);
});

test("Alt opens the target in Compass when it is loaded", () => {
  const opened = [];
  const compass = { open: (uid) => opened.push(uid), isAvailable: () => true };
  const t = setup({ elements: linked(), compass, pages: { Alpha: "uidAlpha01" } });
  linkcopy.setup(t.env);
  t.fire("pointerdown", click(t, { altKey: true }));
  t.fire("pointerup", click(t, { altKey: true }));
  assert.deepEqual(opened, ["uidAlpha01"]);
  assert.equal(t.pageOpens.length, 0);
});

test("the listeners do almost nothing for ordinary events, on a 5,000 element scene", () => {
  const els = Array.from({ length: 5000 }, (_, i) => rect(`r${i}`, (i % 100) * 10, Math.floor(i / 100) * 10, i === 4999 ? { link: "[[Alpha]]" } : {}));
  const t = setup({ elements: els });
  linkcopy.setup(t.env);
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
      t.fire("pointerdown", click(t, { metaKey: false }));
      t.fire("pointerup", click(t, { metaKey: false }));
    }
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `200 plain clicks took ${best}ms`);
  const t0 = performance.now();
  t.fire("pointerdown", click(t));
  t.fire("pointerup", click(t));
  assert.ok(performance.now() - t0 < budget(50));
});
