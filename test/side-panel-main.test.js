import assert from "node:assert/strict";
import test from "node:test";

import { closeAllSidePanels, closeSidePanel, openSidePanel, registerPanelTab, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const tabSpec = (id, extra = {}) => ({ id, title: id.toUpperCase(), render: (pane) => { pane.textContent = id; }, ...extra });

function setup() {
  const doc = new FakeDoc();
  const observed = [];
  const winListeners = [];
  doc.defaultView = {
    innerWidth: 1200,
    innerHeight: 800,
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; observed.push(this); this.targets = []; this.live = true; }
      observe(n) { this.targets.push(n); }
      disconnect() { this.live = false; }
    },
    addEventListener: (type, fn) => winListeners.push([type, fn]),
    removeEventListener: (type, fn) => { const i = winListeners.findIndex(([t, f]) => t === type && f === fn); if (i >= 0) winListeners.splice(i, 1); },
  };
  const main = doc.createElement("div");
  main.className = "roam-main";
  let rect = { left: 240, top: 45, right: 900, bottom: 800, width: 660 };
  main.getBoundingClientRect = () => rect;
  doc.body.append(main);
  const host = doc.createElement("div");
  doc.body.append(host);
  const offs = ["one", "two", "three"].map((id) => registerPanelTab(tabSpec(id)));
  offs.push(registerPanelTab(tabSpec("solo", { mainOnly: true })));
  const cleanup = () => { const h = sidePanelHandle(); h?.close(); for (const off of offs) off(); };
  return { doc, main, host, observed, winListeners, setRect: (r) => { rect = r; }, cleanup };
}

const tabTitles = (h) => h.el.findAll("plexus-sp-tab").map((b) => b.textContent);

test("place main: docked at the main window's right edge and top, only the named tabs, in that order", () => {
  const s = setup();
  const h = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["three", "solo", "one"], zIndex: 30 });
  assert.equal(h.place(), "main");
  assert.deepEqual(tabTitles(h), ["THREE", "SOLO", "ONE"]);
  assert.equal(h.activeTab(), "three");
  assert.equal(h.el.style.right, "300px");
  assert.equal(h.el.style.top, "45px");
  assert.equal(h.el.style.zIndex, "30");
  assert.ok(h.el.className.includes("plexus-sp--main"));
  assert.equal(h.show("two"), false);
  s.cleanup();
});

test("a mainOnly tab never shows by a drawing", () => {
  const s = setup();
  const h = openSidePanel({ doc: s.doc, host: s.host });
  assert.deepEqual(tabTitles(h), ["ONE", "TWO", "THREE"]);
  assert.equal(h.show("solo"), false);
  s.cleanup();
});

test("setPlace and setOnly switch between a drawing and the main window; the active tab falls back when hidden", () => {
  const s = setup();
  const h = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["solo", "two"] });
  h.show("solo");
  h.setPlace("editor", { zIndex: 100003 });
  h.setOnly(null);
  assert.equal(h.place(), "editor");
  assert.deepEqual(tabTitles(h), ["ONE", "TWO", "THREE"]);
  assert.equal(h.activeTab(), "two");
  assert.equal(h.el.style.top, "");
  assert.ok(!h.el.className.includes("plexus-sp--main"));
  h.setHost(s.host, 0);
  assert.ok(s.host.className.includes("plexus-sp-narrowed"));
  h.setPlace("main", { anchor: s.main, zIndex: 30 });
  h.setOnly(["two", "solo"]);
  assert.ok(!s.host.className.includes("plexus-sp-narrowed"));
  assert.deepEqual(tabTitles(h), ["TWO", "SOLO"]);
  assert.equal(h.activeTab(), "two");
  s.cleanup();
});

test("the main-window panel follows the anchor through one ResizeObserver and the window resize, and drops both on close", () => {
  const s = setup();
  const h = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["one"] });
  assert.equal(s.observed.length, 1);
  assert.deepEqual(s.observed[0].targets, [s.main]);
  assert.equal(s.winListeners.length, 1);
  s.setRect({ left: 0, top: 50, right: 1200, bottom: 800, width: 1200 });
  s.observed[0].cb();
  assert.equal(h.el.style.right, "0px");
  assert.equal(h.el.style.top, "50px");
  h.close();
  assert.equal(s.observed[0].live, false);
  assert.equal(s.winListeners.length, 0);
  assert.equal(countListeners(s.doc), 0);
  s.cleanup();
});

test("closeAllSidePanels leaves the main-window panel open; its own close removes it", () => {
  const s = setup();
  const h = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["one"] });
  closeAllSidePanels(s.doc);
  assert.ok(h.isOpen());
  h.setPlace("editor");
  closeAllSidePanels(s.doc);
  assert.equal(h.isOpen(), false);
  s.cleanup();
});

test("Escape inside the main-window panel closes it at once and hands focus back", () => {
  const s = setup();
  let back = 0;
  const h = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["one"], focusCanvas: () => { back += 1; return true; } });
  const btn = h.el.findAll("plexus-sp-tab")[0];
  btn.focus();
  const e = fire(btn, "keydown", { key: "Escape" });
  assert.equal(e.defaultPrevented, true);
  assert.equal(h.isOpen(), false);
  assert.equal(back, 1);
  s.cleanup();
});

test("Escape in a Roam block while the main-window panel is open leaves the panel alone", () => {
  const s = setup();
  const h = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["one"] });
  const ta = s.doc.createElement("textarea");
  s.main.append(ta);
  ta.focus();
  fire(ta, "keydown", { key: "Escape" });
  fire(ta, "keydown", { key: "Escape" });
  assert.ok(h.isOpen());
  s.cleanup();
});

test("width by the main window is clamped to 60% of that window", () => {
  const s = setup();
  s.setRect({ left: 600, top: 0, right: 1000, bottom: 800, width: 400 });
  const h = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["one"] });
  h.setWidth(900);
  assert.equal(h.width(), 240);
  s.cleanup();
  const t = setup();
  const g = openSidePanel({ doc: t.doc, place: "main", anchor: t.main, only: ["one"] });
  g.setWidth(380);
  assert.equal(g.width(), 380);
  g.setWidth(900);
  assert.equal(g.width(), 396);
  t.cleanup();
});

test("opening again with a place moves the open panel instead of adding one", () => {
  const s = setup();
  const a = openSidePanel({ doc: s.doc, host: s.host });
  const b = openSidePanel({ doc: s.doc, place: "main", anchor: s.main, only: ["two"] });
  assert.equal(a, b);
  assert.equal(b.place(), "main");
  assert.deepEqual(tabTitles(b), ["TWO"]);
  assert.equal(s.doc.body.children.filter((c) => c.className.split(" ").includes("plexus-sp")).length, 1);
  closeSidePanel();
  s.cleanup();
});
