import { preferShape } from "../src/packs/links.js";
import test from "node:test";
import assert from "node:assert/strict";
import { installLinkInterception } from "../src/host/links.js";
import { baseElement } from "../src/model/embeds.js";
import { openFormPrompt } from "../src/view/form-prompt.js";
import { installRoamDrop } from "../src/view/drop.js";
import { dropMode } from "../src/view/drop.js";
import { readSettings, SETTING_IDS } from "../src/settings.js";
import { dropModsOf, linkModsOf, modifierNote, resolveDrop, resolveLinkClick } from "../src/model/link-mods.js";
import { textLinkAction } from "../src/model/compass.js";
import * as links from "../src/packs/links.js";

// ---- link to object ----

function objectSetup({ selection = ["a"], existing = [], answers = ["b"], scripted = true } = {}) {
  const elements = [
    { ...baseElement("a", "rectangle", 0, 0, 100, 50), customData: { keep: 1 }, strokeColor: "#f00" },
    baseElement("b", "rectangle", 300, 0, 100, 50),
  ];
  const toasts = [];
  const writes = [];
  const created = [];
  const queue = [...answers];
  const handlers = {};
  const env = {
    need: () => ({ app: { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 } } }, drawingUid: "drawing01" }),
    editor: () => ({ app: { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 } } }, drawingUid: "drawing01" }),
    all: () => elements,
    live: () => elements,
    selected: () => elements.filter((e) => selection.includes(e.id)),
    toast: (m) => toasts.push(m),
    scripted: () => scripted,
    pick: async ({ items }) => items.find((i) => i.id === queue.shift()) ?? null,
    doc: {},
    listen: (_doc, type, fn) => { handlers[type] = fn; return () => { delete handlers[type]; }; },
    onEditorClose: () => () => {},
    apply: (_ed, label, next) => { writes.push({ label, out: next(elements) }); return true; },
    host: {
      regionBlocksForAudit: () => existing,
      createRegion: async (drawing, string) => { created.push({ drawing, string }); return "newregion1"; },
    },
  };
  return { env, toasts, writes, created, handlers, run: () => links.commands(env).find((r) => r.id === "link-object").run() };
}

test("link to object makes an area region for the target and links the source to it", async () => {
  const t = objectSetup();
  await t.run();
  assert.deepEqual(t.created, [{ drawing: "drawing01", string: "{{[[plexus-region]]: k=area d=drawing01 ids=b pad=10}}" }]);
  assert.equal(t.writes.length, 1);
  const a = t.writes[0].out.find((e) => e.id === "a");
  assert.equal(a.link, "((newregion1))");
  assert.deepEqual(a.customData, { keep: 1 });
  assert.equal(a.strokeColor, "#f00");
  assert.equal(t.writes[0].out.find((e) => e.id === "b").link ?? null, null);
});

test("link to object reuses an area region that holds exactly that element", async () => {
  const t = objectSetup({ existing: [
    { uid: "otherreg01", string: "{{[[plexus-region]]: k=area d=drawing01 ids=b,a pad=10}}" },
    { uid: "elsewhere1", string: "{{[[plexus-region]]: k=area d=drawing02 ids=b pad=10}}" },
    { uid: "reuseme001", string: "{{[[plexus-region]]: k=area d=drawing01 ids=b pad=10}} Caption" },
  ] });
  await t.run();
  assert.deepEqual(t.created, []);
  assert.equal(t.writes[0].out.find((e) => e.id === "a").link, "((reuseme001))");
});

test("link to object needs exactly one selected shape", async () => {
  for (const selection of [[], ["a", "b"]]) {
    const t = objectSetup({ selection });
    await t.run();
    assert.equal(t.writes.length, 0);
    assert.equal(t.created.length, 0);
    assert.deepEqual(t.toasts, [selection.length ? "Select one shape" : "Select a shape first"]);
  }
});

test("link to object stops on a cancelled pick and on the shape itself", async () => {
  const cancelled = objectSetup({ answers: [] });
  await cancelled.run();
  assert.deepEqual([cancelled.writes.length, cancelled.created.length], [0, 0]);
  const self = objectSetup({ answers: ["a"] });
  await self.run();
  assert.deepEqual([self.writes.length, self.created.length], [0, 0]);
});

test("link to object waits for a canvas click on the target and Esc cancels", async () => {
  const canvas = { matches: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const click = (t, x, y) => t.handlers.pointerdown({ target: canvas, button: 0, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  const t = objectSetup({ scripted: false });
  const done = t.run();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(t.toasts, ["Click the shape to link to"]);
  click(t, 350, 25);
  await done;
  assert.equal(t.created[0].string, "{{[[plexus-region]]: k=area d=drawing01 ids=b pad=10}}");
  assert.equal(t.writes[0].out.find((e) => e.id === "a").link, "((newregion1))");
  assert.equal(Object.keys(t.handlers).length, 0, "listeners removed");
  const esc = objectSetup({ scripted: false });
  const waiting = esc.run();
  await new Promise((r) => setImmediate(r));
  esc.handlers.keydown({ key: "Escape", preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} });
  await waiting;
  assert.deepEqual([esc.writes.length, esc.created.length], [0, 0]);
});

// ---- page field ----

class El extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.style = {}; this.className = ""; this.textContent = ""; this.value = ""; this.attrs = {}; }
  append(...nodes) { this.children.push(...nodes); }
  remove() { this.removed = true; }
  focus() {}
  select() {}
  setAttribute(k, v) { this.attrs[k] = v; }
}
const findAll = (root, cls, out = []) => {
  if (root.className.split(" ").includes(cls)) out.push(root);
  for (const c of root.children) findAll(c, cls, out);
  return out;
};
const key = (k, target) => {
  const e = Object.assign(new Event("keydown", { cancelable: true, bubbles: true }), { key: k });
  Object.defineProperty(e, "target", { value: target });
  return e;
};
const tick = () => new Promise((r) => setTimeout(r, 0));

function pageForm(pages) {
  const doc = { body: new El("body"), createElement: (t) => new El(t) };
  const submitted = [];
  const calls = [];
  const timers = [];
  openFormPrompt({
    doc, fields: [{ key: "page", label: "Page", type: "page", value: "" }],
    searchPages: async (q) => { calls.push(q); return pages.filter((p) => p.toLowerCase().includes(q.toLowerCase())); },
    setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {},
    onSubmit: (v) => submitted.push(v),
  });
  const root = doc.body.children[0];
  const input = findAll(root, "plexus-form-input")[0];
  const list = findAll(root, "plexus-form-suggest")[0];
  const type = async (text) => { input.value = text; input.dispatchEvent(new Event("input")); timers.splice(0).forEach((fn) => fn()); await tick(); };
  return { input, list, submitted, calls, type, rows: () => list.children.map((r) => r.textContent) };
}

test("a page field lists matching pages as you type, arrows and Enter pick one", async () => {
  const f = pageForm(["Alpha", "Alpine notes", "Beta"]);
  await f.type("alp");
  assert.deepEqual(f.calls, ["alp"]);
  assert.deepEqual(f.rows(), ["Alpha", "Alpine notes"]);
  f.input.dispatchEvent(key("ArrowDown", f.input));
  f.input.dispatchEvent(key("ArrowDown", f.input));
  assert.ok(f.list.children[1].className.includes("is-active"));
  f.input.dispatchEvent(key("Enter", f.input));
  assert.equal(f.input.value, "Alpine notes");
  assert.deepEqual(f.submitted, [], "Enter picked the row and did not submit");
  assert.deepEqual(f.rows(), []);
  f.input.dispatchEvent(key("Enter", f.input));
  await tick();
  assert.deepEqual(f.submitted, [{ page: "Alpine notes" }]);
});

test("a page field still takes a title that matches nothing", async () => {
  const f = pageForm(["Alpha"]);
  await f.type("A brand new page");
  assert.deepEqual(f.rows(), []);
  f.input.dispatchEvent(key("Enter", f.input));
  await tick();
  assert.deepEqual(f.submitted, [{ page: "A brand new page" }]);
});

test("Enter with the list open and nothing highlighted submits the typed text", async () => {
  const f = pageForm(["Alpha", "Alpine notes"]);
  await f.type("Alp");
  assert.deepEqual(f.rows(), ["Alpha", "Alpine notes"]);
  f.input.dispatchEvent(key("Enter", f.input));
  await tick();
  assert.deepEqual(f.submitted, [{ page: "Alp" }]);
});

// ---- modifier keys ----

const REGION_OPEN = "((regionuid1))";

function clickSetup({ settings = {}, compass = false } = {}) {
  const handlers = {};
  const calls = [];
  const containerEl = {
    addEventListener: (t, f) => { handlers[t] = f; },
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    closest: () => ({ querySelector: () => ({ click: () => {} }) }),
  };
  const app = { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }, getElementLinkAtPosition: () => REGION_OPEN };
  const api = {
    graph: { name: "g" },
    data: { pull: () => ({ ":block/string": "x" }) },
    ui: { mainWindow: { openPage() {}, openBlock: (a) => calls.push(["block", a]) }, rightSidebar: { addWindow: (a) => calls.push(["side", a]) } },
  };
  installLinkInterception({
    app, containerEl, api, getSettings: () => ({}), now: () => 0,
    getMods: () => linkModsOf(readSettings({ settings: { get: (id) => settings[id] } })),
    compassOn: () => compass, openCompass: ({ uid }) => calls.push(["compass", uid]),
    isRegion: () => true, openRegion: (uid) => calls.push(["region", uid]),
    parse: () => ({ type: "block", uid: "regionuid1" }),
  });
  const ev = (o = {}) => ({ isTrusted: true, button: 0, clientX: 5, clientY: 5, preventDefault() {}, stopImmediatePropagation() {}, ...o });
  return { calls, click: (o) => { handlers.pointerdown(ev()); handlers.pointerup(ev(o)); } };
}

test("default modifier maps are the fixed ones", () => {
  assert.deepEqual(linkModsOf(readSettings({ settings: { get: () => undefined } })), { shift: "sidebar", alt: "compass", meta: "none" });
  assert.deepEqual(dropModsOf(readSettings({ settings: { get: () => undefined } })), { plain: "embed", shift: "label", alt: "link" });
  assert.equal(resolveLinkClick({ shift: true }, undefined), "sidebar");
  assert.equal(resolveLinkClick({ alt: true }, undefined, { compass: true }), "compass");
  assert.equal(resolveLinkClick({ alt: true }, undefined, { compass: false }), "default");
  assert.equal(resolveLinkClick({ meta: true }, undefined), "default");
  assert.equal(textLinkAction({ shift: true }), "sidebar");
  assert.equal(modifierNote(undefined), "Shift opens in the sidebar, Alt opens in Compass.");
  const c = clickSetup();
  c.click({ shiftKey: true });
  assert.deepEqual(c.calls, [["side", { window: { type: "block", "block-uid": "regionuid1" } }]]);
  const plain = clickSetup();
  plain.click();
  assert.deepEqual(plain.calls, [["region", "regionuid1"]]);
});

test("a changed link modifier setting changes where the click opens", () => {
  const swapped = { [SETTING_IDS.linkModShift]: "main", [SETTING_IDS.linkModMeta]: "sidebar", [SETTING_IDS.linkModAlt]: "region" };
  const main = clickSetup({ settings: swapped });
  main.click({ shiftKey: true });
  assert.deepEqual(main.calls, [["block", { block: { uid: "regionuid1" } }]]);
  const side = clickSetup({ settings: swapped });
  side.click({ ctrlKey: true });
  assert.deepEqual(side.calls, [["side", { window: { type: "block", "block-uid": "regionuid1" } }]]);
  const region = clickSetup({ settings: swapped });
  region.click({ altKey: true });
  assert.deepEqual(region.calls, [["region", "regionuid1"]]);
  const none = clickSetup({ settings: { [SETTING_IDS.linkModShift]: "none" } });
  none.click({ shiftKey: true });
  assert.deepEqual(none.calls, [["region", "regionuid1"]]);
  const compass = clickSetup({ compass: true });
  compass.click({ altKey: true });
  assert.deepEqual(compass.calls, [["compass", "regionuid1"]]);
});

test("link details reads the modifier map from the settings", () => {
  assert.equal(modifierNote({ shift: "main", alt: "none", meta: "compass" }), "Shift opens in the main window, Ctrl/Cmd opens in Compass.");
  assert.equal(modifierNote({ shift: "none", alt: "none", meta: "none" }), "No modifier key changes where a link opens.");
  assert.equal(textLinkAction({ alt: true, compass: true, map: { shift: "sidebar", alt: "none", meta: "none" } }), "open");
  assert.equal(textLinkAction({ meta: true, map: { shift: "sidebar", alt: "none", meta: "sidebar" } }), "sidebar");
});

test("drop kind comes from the settings", () => {
  assert.equal(dropMode({}), "embed");
  assert.equal(dropMode({ shiftKey: true }), "label");
  assert.equal(dropMode({ altKey: true }), "link");
  const map = { plain: "link", shift: "embed", alt: "label" };
  assert.equal(dropMode({}, map), "link");
  assert.equal(dropMode({ shiftKey: true }, map), "embed");
  assert.equal(dropMode({ altKey: true }, map), "label");
  assert.equal(resolveDrop({ shift: true, alt: true }, map), "embed");
  const stored = dropModsOf(readSettings({ settings: { get: (id) => ({ [SETTING_IDS.dropModPlain]: "label", [SETTING_IDS.dropModAlt]: "bogus" })[id] } }));
  assert.deepEqual(stored, { plain: "label", shift: "label", alt: "link" });
});

function dropSetup(map) {
  const listeners = {};
  const docL = {};
  const ghosts = [];
  const containerEl = {
    addEventListener(t, f) { (listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { listeners[t] = (listeners[t] || []).filter((x) => x !== f); },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    contains: () => false,
  };
  const doc = {
    defaultView: { innerWidth: 800, innerHeight: 600, addEventListener() {}, removeEventListener() {} },
    createElement: () => { const el = { className: "", style: {}, textContent: "", removed: false, remove() { this.removed = true; } }; ghosts.push(el); return el; },
    body: { append() {} },
    addEventListener(t, f) { (docL[t] ||= []).push(f); },
    removeEventListener(t, f) { docL[t] = (docL[t] || []).filter((x) => x !== f); },
  };
  installRoamDrop({ doc, containerEl, app: { state: {} }, getMods: () => map, resolve: () => ({ kind: "block" }), onDrop() {}, setTimeout: () => 1, clearTimeout() {} });
  const over = (extra = {}) => {
    const e = { dataTransfer: { types: ["roam/block-uid-list"], effectAllowed: "all" }, clientX: 10, clientY: 10, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...extra };
    for (const f of listeners.dragover) f(e);
  };
  const key = (type, extra) => { for (const f of docL[type] || []) f({ key: "Shift", ...extra }); };
  return { over, key, ghosts, docL, listeners };
}

test("the drop chip names what the drop makes, follows modifier keys and goes away on Esc and on leave", () => {
  const d = dropSetup({ plain: "link", shift: "embed", alt: "label" });
  d.over();
  const chip = d.ghosts[0];
  assert.equal(chip.textContent, "Link");
  d.key("keydown", { shiftKey: true });
  assert.equal(chip.textContent, "Embed");
  d.key("keyup", { shiftKey: false, altKey: true });
  assert.equal(chip.textContent, "Label");
  d.key("keydown", { key: "Escape" });
  assert.equal(chip.removed, true);
  assert.deepEqual([d.docL.keydown?.length ?? 0, d.docL.keyup?.length ?? 0], [0, 0], "key listeners removed with the chip");
  d.over({ shiftKey: true });
  const second = d.ghosts[1];
  assert.equal(second.textContent, "Embed");
  for (const f of d.listeners.dragleave) f({ relatedTarget: null });
  assert.equal(second.removed, true);
});

test("link to object: a click picks the shape inside a frame, and the smallest of nested shapes", () => {
  const frame = { id: "f", type: "frame", width: 200, height: 260 };
  const big = { id: "big", type: "rectangle", width: 120, height: 100 };
  const small = { id: "small", type: "rectangle", width: 64, height: 45 };
  assert.equal(preferShape([frame, small]).id, "small");
  assert.equal(preferShape([big, small, frame]).id, "small");
  assert.equal(preferShape([frame]).id, "f");
  assert.equal(preferShape([]), null);
});
