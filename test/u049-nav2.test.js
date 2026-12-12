import test from "node:test";
import assert from "node:assert/strict";
import { installLinkInterception } from "../src/host/links.js";
import { baseElement } from "../src/model/embeds.js";
import * as links from "../src/packs/links.js";

const REGION = "{{[[plexus-region]]: k=area d=drw000001 ids=rect-a pad=10}} Intro";

function setup({ link = "((regionuid1))", regions = ["regionuid1"], settings, withRegion = true } = {}) {
  const handlers = {};
  const calls = [];
  const containerEl = {
    addEventListener: (t, f) => { handlers[t] = f; },
    removeEventListener: (t) => { delete handlers[t]; },
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    closest: () => ({ querySelector: () => ({ click: () => calls.push(["min"]) }) }),
  };
  const app = { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }, getElementLinkAtPosition: () => link };
  const api = {
    graph: { name: "g" },
    data: { pull: (_p, ident) => (regions.includes(ident[1]) || ident[1] === "plainuid01" ? { ":block/string": "x" } : null) },
    ui: {
      mainWindow: { openPage: (a) => calls.push(["page", a]), openBlock: (a) => calls.push(["block", a]) },
      rightSidebar: { addWindow: (a) => calls.push(["side", a]) },
    },
  };
  installLinkInterception({
    app, containerEl, api, getSettings: () => settings ?? {}, now: () => 0,
    ...(withRegion ? { isRegion: (uid) => regions.includes(uid), openRegion: (uid) => calls.push(["region", uid]) } : {}),
    parse: (l) => {
      const b = /^\(\((\w+)\)\)$/.exec(l);
      if (b) return { type: "block", uid: b[1] };
      const p = /^\[\[(.+)\]\]$/.exec(l);
      return p ? { type: "page", title: p[1] } : null;
    },
  });
  const ev = (o = {}) => ({ isTrusted: true, button: 0, clientX: 5, clientY: 5, preventDefault() { this.prevented = true; }, stopImmediatePropagation() {}, ...o });
  const click = (o) => { handlers.pointerdown(ev()); const u = ev(o); handlers.pointerup(u); return u; };
  return { calls, click };
}

test("a region link opens the region, not the block", () => {
  const s = setup();
  const u = s.click();
  assert.equal(u.prevented, true);
  assert.deepEqual(s.calls, [["region", "regionuid1"]]);
});

test("shift-click on a region link opens the sidebar block", () => {
  const s = setup();
  s.click({ shiftKey: true });
  assert.deepEqual(s.calls, [["side", { window: { type: "block", "block-uid": "regionuid1" } }]]);
});

test("a plain block link still opens the block", () => {
  const s = setup({ link: "((plainuid01))" });
  s.click();
  assert.deepEqual(s.calls, [["min"], ["block", { block: { uid: "plainuid01" } }]]);
});

test("a page link is unchanged", () => {
  const s = setup({ link: "[[Target]]" });
  s.click();
  assert.deepEqual(s.calls, [["min"], ["page", { page: { title: "Target" } }]]);
});

test("links turned off do nothing", () => {
  const s = setup({ settings: { links: false } });
  const u = s.click();
  assert.equal(u.prevented, undefined);
  assert.deepEqual(s.calls, []);
});

function packSetup({ selection = ["a"], regionRows = [{ uid: "regionuid1", string: REGION, pageTitle: "Page" }], pick = "regionuid1" } = {}) {
  const elements = [{ ...baseElement("a", "rectangle", 0, 0, 100, 50), customData: { keep: 1 }, strokeColor: "#f00" }, baseElement("b", "rectangle", 0, 0, 10, 10)];
  const toasts = [];
  const writes = [];
  const env = {
    need: () => ({ app: {}, drawingUid: "drawing01" }),
    all: () => elements,
    selected: () => elements.filter((e) => selection.includes(e.id)),
    toast: (m) => toasts.push(m),
    pick: async () => (pick ? { id: pick } : null),
    apply: (_ed, label, next) => { writes.push({ label, out: next(elements) }); return true; },
    host: { regionBlocksForAudit: () => regionRows, labelSource: () => ({ string: "", pageTitle: "Page" }) },
  };
  return { env, toasts, writes, run: () => links.commands(env).find((r) => r.id === "link-region").run() };
}

test("Link to region sets the link and keeps the other fields", async () => {
  const t = packSetup();
  await t.run();
  assert.equal(t.writes.length, 1);
  const a = t.writes[0].out.find((e) => e.id === "a");
  assert.equal(a.link, "((regionuid1))");
  assert.deepEqual(a.customData, { keep: 1 });
  assert.equal(a.strokeColor, "#f00");
  assert.equal(t.writes[0].out.find((e) => e.id === "b").link ?? null, null);
});

test("Link to region needs exactly one shape and a region", async () => {
  const two = packSetup({ selection: ["a", "b"] });
  await two.run();
  assert.equal(two.writes.length, 0);
  assert.deepEqual(two.toasts, ["Select one shape"]);
  const none = packSetup({ regionRows: [] });
  await none.run();
  assert.equal(none.writes.length, 0);
  assert.deepEqual(none.toasts, ["No regions in this graph"]);
});

test("a region click keeps the link tooltip hidden while Excalidraw re-shows it, then stops watching", async () => {
  const handlers = {};
  const tip = { classList: { on: true, remove() { this.on = false; } } };
  let watcher = null;
  class FakeObserver { constructor(cb) { this.cb = cb; watcher = this; this.live = false; } observe() { this.live = true; } disconnect() { this.live = false; } }
  const doc = { body: {}, defaultView: { MutationObserver: FakeObserver }, querySelectorAll: () => (tip.classList.on ? [tip] : []) };
  const timers = [];
  const containerEl = { ownerDocument: doc, addEventListener: (t, f) => { handlers[t] = f; }, removeEventListener: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  let settle;
  installLinkInterception({
    app: { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }, getElementLinkAtPosition: () => "((regionuid1))" },
    containerEl, getSettings: () => ({}), now: () => 0, setTimer: (fn, ms) => timers.push({ fn, ms }),
    api: { graph: { name: "g" }, data: { pull: () => ({ ":block/string": "x" }) }, ui: {} },
    isRegion: () => true,
    openRegion: () => new Promise((r) => { settle = r; }),
    parse: () => ({ type: "block", uid: "regionuid1" }),
  });
  const ev = { isTrusted: true, button: 0, clientX: 5, clientY: 5, preventDefault() {}, stopImmediatePropagation() {} };
  handlers.pointerdown(ev);
  handlers.pointerup(ev);
  assert.equal(tip.classList.on, false);
  assert.equal(watcher?.live, true);
  tip.classList.on = true; // Excalidraw's hover shows it again
  watcher.cb();
  assert.equal(tip.classList.on, false);
  settle();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(watcher.live, true, "still watching right after the region opens");
  const stop = timers.find((t) => t.ms >= 1000);
  assert.ok(stop);
  stop.fn();
  assert.equal(watcher.live, false);
});

test("a link click a listener takes over (Snip opens the region) also keeps the link tooltip hidden", () => {
  const handlers = {};
  const tip = { classList: { on: true, remove() { this.on = false; } } };
  let watcher = null;
  class FakeObserver { constructor(cb) { this.cb = cb; watcher = this; } observe() { this.live = true; } disconnect() { this.live = false; } }
  const doc = { body: {}, defaultView: { MutationObserver: FakeObserver }, querySelectorAll: () => (tip.classList.on ? [tip] : []) };
  const timers = [];
  const calls = [];
  installLinkInterception({
    app: { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }, getElementLinkAtPosition: () => "((regionuid1))" },
    containerEl: { ownerDocument: doc, addEventListener: (t, f) => { handlers[t] = f; }, removeEventListener: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    getSettings: () => ({}), now: () => 0, setTimer: (fn, ms) => timers.push({ fn, ms }),
    api: { graph: { name: "g" }, data: { pull: () => ({ ":block/string": "x" }) }, ui: { mainWindow: { openBlock: () => calls.push("block") } } },
    beforeNavigate: () => false,
    parse: () => ({ type: "block", uid: "regionuid1" }),
  });
  const ev = { isTrusted: true, button: 0, clientX: 5, clientY: 5, preventDefault() {}, stopImmediatePropagation() {} };
  handlers.pointerdown(ev);
  handlers.pointerup(ev);
  assert.deepEqual(calls, []);
  assert.equal(tip.classList.on, false);
  tip.classList.on = true;
  watcher.cb();
  assert.equal(tip.classList.on, false);
  timers.find((t) => t.ms >= 1000).fn();
  assert.equal(watcher.live, false);
});
