import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import { createSelectionActions } from "../src/model/selection-actions.js";
import * as md from "../src/packs/mdimage.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, FakeNode, countListeners, fire } from "./helpers-fake-dom.js";
import { budget } from "./helpers-bench.js";

const SVG = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path id="a" d="M0 0"/></svg>`;
const fakeExtras = (calls = []) => ({
  versions: { api: 1, extras: "0.2.0", tex: "3.2.2" },
  features: { tex: { isActive: () => true, mode: () => "always", label: () => "", failed: () => false } },
  tex2svg: async (tex, opts) => { calls.push({ tex, ...opts }); return SVG(30, 18); },
});

// blocks: uid -> { string, heading?, title?, children?: [uid] }
function world({ blocks, live = [], selected = [], scripted = false, extras = null, settings = {} } = {}) {
  const doc = new FakeDoc();
  const timers = new Map();
  let tid = 0;
  const win = {
    innerWidth: 1200,
    setTimeout: (fn, ms) => { timers.set(++tid, { fn, ms }); return tid; },
    clearTimeout: (t) => { timers.delete(t); },
    requestAnimationFrame: (fn) => { timers.set(++tid, { fn, ms: 16 }); return tid; },
    cancelAnimationFrame: (t) => { timers.delete(t); },
    ...(extras ? { PlexusExtras: extras } : {}),
  };
  const runTimers = () => { for (let k = 0; k < 10 && timers.size; k++) for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } };
  const watches = [];
  const mounts = [];
  const build = (uid) => {
    const b = blocks[uid];
    if (!b) return null;
    const out = { ":block/uid": uid };
    if (b.title != null) out[":node/title"] = b.title;
    else out[":block/string"] = b.string;
    if (b.heading) out[":block/heading"] = b.heading;
    if (b.children?.length) out[":block/children"] = b.children.map((c, k) => ({ ...build(c), ":block/order": k }));
    return out;
  };
  const api = {
    data: {
      pull: (_p, [attr, v]) => (attr === ":node/title" ? (Object.keys(blocks).filter((k) => blocks[k].title === v).map((k) => ({ ":block/uid": k }))[0] ?? null) : build(v)),
      addPullWatch: (pattern, ident, cb) => { watches.push({ pattern, ident, cb }); },
      removePullWatch: (pattern, ident, cb) => { const i = watches.findIndex((w) => w.pattern === pattern && w.ident === ident && w.cb === cb); if (i >= 0) watches.splice(i, 1); },
    },
    ui: { components: {
      renderBlock: (a) => { mounts.push(["block", a.uid]); return Promise.resolve(null); },
      renderPage: (a) => { mounts.push(["page", a.uid]); return Promise.resolve(null); },
      unmountNode: () => { mounts.push(["unmount"]); return Promise.resolve(null); },
    } },
  };
  const changeSubs = new Set();
  const app = {
    state: { selectedElementIds: Object.fromEntries(selected.map((id) => [id, true])) },
    onChangeEmitter: { on: (fn) => { changeSubs.add(fn); return () => changeSubs.delete(fn); } },
  };
  const el = new FakeNode("div", doc);
  const outer = new FakeNode("div", doc);
  outer.append(el);
  doc.body.append(outer);
  const ed = { app, drawingUid: "drawing01", el, outer };
  const state = { live: [...live] };
  const writes = [];
  const toasts = [];
  const files = [];
  const stored = {};
  const opens = new Set();
  const closes = new Set();
  let k = 0;
  const env = {
    doc, win, api, host: { openBlock: async () => {} },
    need: () => ed,
    editor: () => ed,
    all: () => state.live,
    selected: (a) => state.live.filter((e) => !e.isDeleted && a.state.selectedElementIds[e.id]),
    toast: (m) => toasts.push(m),
    apply: (_ed, label, next, opts) => { const out = next(state.live); writes.push({ label, next: out, opts }); state.live = out; if (opts?.select) app.state.selectedElementIds = Object.fromEntries(opts.select.map((x) => [x, true])); return true; },
    insert: (_ed, label, elements) => { writes.push({ label, elements }); state.live = [...state.live, ...elements]; return true; },
    form: async () => null,
    addFiles: (_ed, list) => { files.push(...list); return true; },
    newId: () => `n${++k}`,
    center: () => ({ x: 400, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.5,
    scripted: () => scripted,
    settings: () => ({ ...settings, ...stored }),
    setSetting: async (key, value) => { stored[key] = value; return true; },
    selectionActions: createSelectionActions(),
    onEditorOpen: (cb) => { opens.add(cb); return () => opens.delete(cb); },
    onEditorClose: (cb) => { closes.add(cb); return () => closes.delete(cb); },
  };
  const select = (ids) => {
    app.state = { ...app.state, selectedElementIds: Object.fromEntries(ids.map((x) => [x, true])) };
    for (const fn of [...changeSubs]) fn();
  };
  const openDrawing = () => { for (const cb of [...opens]) cb(ed); };
  return { env, ed, app, doc, win, timers, runTimers, watches, mounts, writes, toasts, files, stored, state, select, openDrawing, closes };
}

const BLOCKS = () => ({
  blk000001: { string: "Hello **world** ((ref000001))", children: ["kid000001"] },
  kid000001: { string: "child" },
  ref000001: { string: "referenced" },
  blk000002: { string: "Second" },
  pag000001: { title: "My page", children: ["kid000001"] },
});
const mdEl = (id, uid, extra = {}) => ({
  ...baseElement(id, "image", 10, 20, 250, 40), fileId: "old", status: "saved", scale: [1, 1], link: `((${uid}))`,
  customData: { plexusMd: { uid, hash: "stale", width: 500, style: "plain" } }, ...extra,
});
const row = (env, id) => md.commands(env).find((r) => r.id === id);
const svgOf = (file) => Buffer.from(file.dataURL.split(",")[1], "base64").toString("utf8");
const tabPane = () => sidePanelHandle()?.el.findAll("plexus-mdp")[0] ?? null;
const panelInputs = () => tabPane().findAll("plexus-mdp-input");

test("Edit opens the Markdown image tab with Roam's editor on the source block and watches the block and its refs", async () => {
  const w = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")], selected: ["m1"] });
  const stop = md.setup(w.env);
  await row(w.env, "edit").run({});
  const h = sidePanelHandle();
  assert.ok(h?.isOpen());
  assert.equal(h.activeTab(), "mdimage");
  assert.deepEqual(w.mounts, [["block", "blk000001"]]);
  assert.deepEqual(w.watches.map((x) => x.ident).sort(), ['[:block/uid "blk000001"]', '[:block/uid "ref000001"]']);
  assert.deepEqual(w.writes, []);
  stop();
  assert.equal(sidePanelHandle(), null);
  assert.deepEqual(w.watches, []);
  assert.equal(w.mounts.at(-1)[0], "unmount");
});

test("a scripted Edit never opens the panel; a gone source and wrong selection toast", async () => {
  const gone = world({ blocks: {}, live: [mdEl("m1", "blk000001")], selected: ["m1"] });
  await row(gone.env, "edit").run({});
  assert.deepEqual(gone.toasts, ["The source block is gone"]);
  const none = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")], selected: [] });
  await row(none.env, "edit").run({});
  assert.deepEqual(none.toasts, ["Select one markdown image"]);
  assert.equal(sidePanelHandle(), null);
});

test("a change to the block anywhere in Roam redraws its image once, 150 ms later, without an undo step", () => {
  const blocks = BLOCKS();
  const w = world({ blocks, live: [mdEl("m1", "blk000001"), mdEl("m2", "blk000002")] });
  const stop = md.setup(w.env);
  w.openDrawing();
  assert.equal(w.writes.length, 1, "the open-time refresh");
  w.writes.length = 0;
  blocks.kid000001 = { string: "edited in the sidebar" };
  const watch = w.watches.find((x) => x.ident === '[:block/uid "blk000001"]');
  watch.cb();
  watch.cb();
  assert.equal(w.writes.length, 0);
  assert.deepEqual([...w.timers.values()].map((t) => t.ms), [md.WATCH_DEBOUNCE_MS]);
  w.runTimers();
  assert.equal(w.writes.length, 1);
  assert.deepEqual(w.writes[0].opts, { undo: false });
  const changed = w.writes[0].next.filter((e, i) => e !== w.state.live[i] || e.id === "m1").map((e) => e.id);
  assert.ok(changed.includes("m1"));
  assert.equal(w.writes[0].next.find((e) => e.id === "m2").fileId, w.state.live.find((e) => e.id === "m2").fileId);
  assert.match(svgOf(w.files.at(-1)), /edited in the sidebar/);
  blocks.ref000001 = { string: "new ref text" };
  w.watches.find((x) => x.ident === '[:block/uid "ref000001"]').cb();
  w.runTimers();
  assert.match(svgOf(w.files.at(-1)), /new ref text/);
  for (const cb of [...w.closes]) cb({});
  assert.deepEqual(w.watches, []);
  stop();
});

test("style controls: a committed width is one undo step drawn 1:1; slider drags write live without undo", async () => {
  const w = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")], selected: ["m1"] });
  const stop = md.setup(w.env);
  await row(w.env, "edit").run({});
  const [range, , font, , , , border] = panelInputs();
  range.value = "640";
  fire(range, "change");
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0].label, "Style markdown image");
  assert.deepEqual(w.writes[0].opts, { undo: true });
  const img = w.state.live.find((e) => e.id === "m1");
  assert.equal(img.width, 640);
  assert.equal(img.customData.plexusMd.width, 640);
  assert.equal(img.customData.plexusMd.look.font, "roam");
  range.value = "700";
  fire(range, "input");
  range.value = "720";
  fire(range, "input");
  assert.equal(w.writes.length, 1, "live input waits for the next frame");
  w.runTimers();
  assert.equal(w.writes.length, 2);
  assert.deepEqual(w.writes[1].opts, { undo: false });
  assert.equal(w.state.live.find((e) => e.id === "m1").width, 720);
  font.value = "serif";
  fire(font, "change");
  border.value = "card";
  fire(border, "change");
  const last = w.state.live.find((e) => e.id === "m1").customData.plexusMd;
  assert.deepEqual([last.look.font, last.look.border, last.style], ["serif", "card", "card"]);
  assert.match(svgOf(w.files.at(-1)), /Georgia/);
  stop();
});

test("Set as default stores one JSON setting and new images use it", async () => {
  const w = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001", { customData: { plexusMd: { uid: "blk000001", hash: "h", width: 800, style: "card", look: { border: "card", size: 18 } } } })], selected: ["m1"] });
  const stop = md.setup(w.env);
  await row(w.env, "edit").run({});
  const defaultBtn = tabPane().findAll("plexus-mdp-btn").find((b) => b.textContent === "Set as default");
  fire(defaultBtn, "click");
  await new Promise((r) => setImmediate(r));
  const saved = JSON.parse(w.stored.mdImageDefaults);
  assert.equal(saved.width, 800);
  assert.equal(saved.look.size, 18);
  assert.deepEqual(w.toasts, ["New markdown images use this style"]);
  const ins = world({ blocks: BLOCKS(), scripted: true, settings: { mdImageDefaults: w.stored.mdImageDefaults } });
  ins.env.form = async (spec) => ({ uid: "blk000002", width: spec.fields[1].value, style: spec.fields[2].value });
  await row(ins.env, "insert").run({});
  const made = ins.writes[0].elements[0];
  assert.equal(made.width, 800);
  assert.deepEqual([made.customData.plexusMd.style, made.customData.plexusMd.look.size], ["card", 18]);
  stop();
});

test("swap: picture to live embed card and back, one undo step each, same place, room for the card title, style kept", async () => {
  const look = { border: "thin", size: 16, font: "code" };
  const el = mdEl("m1", "blk000001", { groupIds: ["g"], customData: { plexusMd: { uid: "blk000001", hash: "h", width: 600, style: "plain", look } } });
  const w = world({ blocks: BLOCKS(), live: [el], selected: ["m1"] });
  const stop = md.setup(w.env);
  await row(w.env, "toEmbed").run({});
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0].label, "Markdown image to live embed");
  const rect = w.state.live.find((e) => e.type === "rectangle" && !e.isDeleted);
  const text = w.state.live.find((e) => e.type === "text");
  assert.equal(w.state.live.find((e) => e.id === "m1").isDeleted, true);
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height, rect.link], [10, 20, 250, 72, "((blk000001))"]);
  assert.equal(rect.customData.plexus.embed, "((blk000001))");
  assert.deepEqual(rect.customData.plexusMdSwap.width, 600);
  assert.deepEqual([rect.groupIds, text.groupIds, text.containerId], [["g"], ["g"], rect.id]);
  assert.deepEqual(w.writes[0].opts.select, [rect.id]);
  await row(w.env, "toImage").run({});
  assert.equal(w.writes.length, 2);
  assert.equal(w.writes[1].label, "Live embed to markdown image");
  const img = w.state.live.find((e) => e.type === "image" && !e.isDeleted);
  assert.deepEqual([img.x, img.y, img.width, img.link], [10, 20, 250, "((blk000001))"]);
  assert.deepEqual([img.customData.plexusMd.look.border, img.customData.plexusMd.look.font, img.customData.plexusMd.width], ["thin", "code", 600]);
  assert.equal(w.state.live.find((e) => e.id === rect.id).isDeleted, true);
  assert.equal(w.state.live.find((e) => e.id === text.id).isDeleted, true);
  assert.ok(Number.isFinite(img.height) && img.height > 0);
  stop();
});

test("swap: a page card becomes the page's picture; nothing suitable selected writes nothing", async () => {
  const [rect, text] = makeEmbedAnchor({ ref: "[[My page]]", x: 0, y: 0, width: 400, height: 200 });
  const w = world({ blocks: BLOCKS(), live: [rect, text], selected: [rect.id] });
  await row(w.env, "toImage").run({});
  const img = w.state.live.find((e) => e.type === "image");
  assert.equal(img.link, "[[My page]]");
  assert.equal(img.customData.plexusMd.uid, "pag000001");
  const none = world({ blocks: BLOCKS(), live: [baseElement("r", "rectangle", 0, 0, 5, 5)], selected: ["r"] });
  await row(none.env, "toImage").run({});
  await row(none.env, "toEmbed").run({});
  assert.deepEqual(none.toasts, ["Select one page or block card", "Select one markdown image"]);
  assert.deepEqual(none.writes, []);
  const [goneRect, goneText] = makeEmbedAnchor({ ref: "((missing01))" });
  const gone = world({ blocks: BLOCKS(), live: [goneRect, goneText], selected: [goneRect.id] });
  await row(gone.env, "toImage").run({});
  assert.deepEqual([gone.toasts, gone.writes], [["The source block is gone"], []]);
});

test("Enter on one selected markdown image opens the panel; other keys, targets and selections are left alone", () => {
  const w = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001"), mdEl("m2", "blk000002")], selected: ["m1"] });
  const stop = md.setup(w.env);
  const shift = fire(w.ed.el, "keydown", { key: "Enter", shiftKey: true });
  assert.equal(shift.defaultPrevented, false);
  const input = new FakeNode("input", w.doc);
  w.ed.el.append(input);
  assert.equal(fire(input, "keydown", { key: "Enter" }).defaultPrevented, false);
  w.select(["m1", "m2"]);
  assert.equal(fire(w.ed.el, "keydown", { key: "Enter" }).defaultPrevented, false);
  assert.equal(sidePanelHandle(), null);
  w.select(["m1"]);
  const e = fire(w.ed.el, "keydown", { key: "Enter" });
  assert.equal(e.defaultPrevented, true);
  assert.equal(sidePanelHandle()?.activeTab(), "mdimage");
  stop();
  assert.equal(sidePanelHandle(), null);
});

test("while the tab is open, selecting another markdown image points it there", async () => {
  const w = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001"), mdEl("m2", "blk000002"), baseElement("r", "rectangle", 0, 0, 5, 5)], selected: ["m1"] });
  const stop = md.setup(w.env);
  await row(w.env, "edit").run({});
  w.openDrawing();
  w.select(["r"]);
  w.select(["m2"]);
  assert.deepEqual(w.mounts.filter((m) => m[0] !== "unmount"), [["block", "blk000001"], ["block", "blk000002"]]);
  stop();
});

test("selection bar: Edit and Embed for a markdown image, Image for a block card, nothing otherwise", () => {
  const [rect] = makeEmbedAnchor({ ref: "((blk000001))" });
  const w = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001"), rect] });
  const stop = md.setup(w.env);
  const list = (els) => w.env.selectionActions.list({ elements: els, editor: w.ed });
  assert.deepEqual(list([w.state.live[0]]).map((a) => a.label), ["Edit", "Embed"]);
  assert.match(list([w.state.live[0]])[0].title, /Enter/);
  assert.deepEqual(list([rect]).map((a) => a.label), ["Image"]);
  assert.deepEqual(list([baseElement("x", "rectangle", 0, 0, 1, 1)]), []);
  assert.deepEqual(list([mdEl("l", "blk000001", { locked: true })]), []);
  assert.deepEqual(list([w.state.live[0], rect]), []);
  list([w.state.live[0]])[0].run();
  assert.equal(sidePanelHandle()?.activeTab(), "mdimage");
  stop();
  assert.equal(w.env.selectionActions.size(), 0);
});

test("formulas draw through Plexus Extras; without Extras they stay text and the tab says what to install", async () => {
  const blocks = { blk000001: { string: "Euler $$e^{i\\pi}+1=0$$" } };
  const bare = world({ blocks, live: [mdEl("m1", "blk000001")], selected: ["m1"] });
  const stopBare = md.setup(bare.env);
  await row(bare.env, "edit").run({});
  const note = tabPane().findAll("plexus-mdp-note")[0];
  assert.equal(note.hidden, false);
  assert.match(note.textContent, /^Formulas show as text\. Roam's formula renderer is not available here\. Plexus Extras is not installed/);
  const [range] = panelInputs();
  range.value = "400";
  fire(range, "change");
  assert.match(svgOf(bare.files.at(-1)), /\$\$e\^\{i\\pi\}\+1=0\$\$/);
  stopBare();

  const calls = [];
  const w = world({ blocks, extras: fakeExtras(calls), scripted: true });
  const stop = md.setup(w.env);
  w.env.form = async () => ({ uid: "blk000001", width: 500, style: "plain" });
  await row(w.env, "insert").run({});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tex, "e^{i\\pi}+1=0");
  const svg = svgOf(w.files[0]);
  assert.match(svg, /<svg x="[\d.]+" y="[\d.]+" width="30" height="18"/);
  assert.match(w.writes[0].elements[0].customData.plexusMd.hash, /m$/);
  stop();
});

test("an image drawn without Extras redraws once Extras is there", async () => {
  const blocks = { blk000001: { string: "x $$a$$" } };
  const w = world({ blocks, live: [mdEl("m1", "blk000001")] });
  const stop = md.setup(w.env);
  w.openDrawing();
  const first = w.state.live[0].customData.plexusMd.hash;
  assert.match(first, /-$/);
  w.writes.length = 0;
  md.refreshScene(w.env, w.ed, { quiet: true });
  assert.equal(w.writes.length, 0, "no Extras: stable, no redraw loop");
  w.win.PlexusExtras = fakeExtras();
  md.refreshScene(w.env, w.ed, { quiet: true });
  await new Promise((r) => setImmediate(r));
  const last = w.state.live[0].customData.plexusMd.hash;
  assert.match(last, /m$/);
  stop();
});

test("cleanup removes the key listener, the tab, the watches and the selection action", async () => {
  const w = world({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")], selected: ["m1"] });
  const before = countListeners(w.doc);
  const stop = md.setup(w.env);
  w.openDrawing();
  await row(w.env, "edit").run({});
  stop();
  assert.equal(countListeners(w.doc), before);
  assert.equal(sidePanelHandle(), null);
  assert.deepEqual(w.watches, []);
  closeSidePanel();
});

test("bench: opening the panel and the first redraw of a 30-line block stay under 100 ms", async () => {
  const blocks = { root0000: { string: "Root **title**", children: [] } };
  for (let k = 0; k < 29; k++) { blocks[`kid${k}`] = { string: `line ${k} with [[links]] and ^^marks^^ ${"word ".repeat(6)}` }; blocks.root0000.children.push(`kid${k}`); }
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const w = world({ blocks, live: [mdEl("m1", "root0000")], selected: ["m1"] });
    const stop = md.setup(w.env);
    const t = performance.now();
    await row(w.env, "edit").run({});
    const [range] = panelInputs();
    range.value = "600";
    fire(range, "change");
    best = Math.min(best, performance.now() - t);
    assert.equal(w.writes.length, 1);
    stop();
  }
  assert.ok(best < budget(100), `took ${best} ms`);
});

test("bench: watching a 5,000-element scene with no markdown images costs nothing", () => {
  const live = Array.from({ length: 5000 }, (_, k) => baseElement(`e${k}`, k % 3 ? "rectangle" : "image", k, k, 10, 10));
  const w = world({ blocks: BLOCKS(), live });
  const stop = md.setup(w.env);
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    w.openDrawing();
    best = Math.min(best, performance.now() - t);
  }
  assert.deepEqual([w.writes, w.watches], [[], []]);
  assert.ok(best < budget(10), `took ${best} ms`);
  stop();
});

test("theme: markdown images redraw in the dark palette when the canvas flips, quietly, and flipping back reuses the picture", async () => {
  const calls = [];
  const blocks = { blk000001: { string: "Euler $$e^{i\\pi}$$" } };
  const w = world({ blocks, live: [mdEl("m1", "blk000001")], extras: fakeExtras(calls) });
  w.app.files = {};
  const add = w.env.addFiles;
  w.env.addFiles = (ed, list) => { for (const f of list) w.app.files[f.id] = f; return add(ed, list); };
  const stop = md.setup(w.env);
  w.openDrawing();
  await new Promise((r) => setImmediate(r));
  const light = w.state.live[0];
  assert.match(svgOf(w.files.at(-1)), /#1e1e1e/);
  assert.doesNotMatch(light.customData.plexusMd.hash, /~d/);
  w.writes.length = 0;
  w.app.state.theme = "dark";
  w.select([]);
  await new Promise((r) => setImmediate(r));
  const dark = w.state.live[0];
  assert.ok(w.writes.length >= 1);
  assert.ok(w.writes.every((x) => x.opts?.undo === false), "no undo step");
  assert.match(dark.customData.plexusMd.hash, /~dm$/);
  assert.match(svgOf(w.app.files[dark.fileId]), /#e9ecef/);
  assert.doesNotMatch(svgOf(w.app.files[dark.fileId]), /fill="#1e1e1e"/);
  assert.ok(calls.some((c) => c.color === "#e9ecef"), "formulas use the dark palette's text colour");
  const filesBefore = w.files.length;
  w.app.state.theme = "light";
  w.select([]);
  assert.equal(w.state.live[0].fileId, light.fileId, "the light picture comes back");
  assert.equal(w.files.length, filesBefore, "no new file");
  w.writes.length = 0;
  w.select([]);
  assert.equal(w.writes.length, 0, "no theme change, no write");
  stop();
});

test("theme: a chosen text colour on the dark canvas reads like a stroke of that colour", () => {
  const blocks = { blk000001: { string: "Hello" } };
  const el = mdEl("m1", "blk000001", { customData: { plexusMd: { uid: "blk000001", hash: "stale", width: 500, style: "plain", look: { color: "#1e1e1e", background: "#ffffff" } } } });
  const w = world({ blocks, live: [el] });
  w.app.state.theme = "dark";
  md.refreshScene(w.env, w.ed, { quiet: true });
  const svg = svgOf(w.files.at(-1));
  assert.match(svg, /#d3d3d3/);
  assert.match(svg, /#121212/);
});
