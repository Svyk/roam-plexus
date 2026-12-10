import assert from "node:assert/strict";
import test from "node:test";

import { createEmbedBar } from "../src/view/embed-bar.js";
import { makeDom } from "./viewer-dom.js";

function setup() {
  const dom = makeDom();
  const timers = [];
  const bar = createEmbedBar({
    doc: dom.doc,
    delayMs: 250,
    setTimer: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length - 1; },
    clearTimer: (id) => { if (timers[id]) timers[id].live = false; },
  });
  const flush = () => { for (const t of timers.splice(0)) if (t.live) t.fn(); };
  const ran = [];
  const picked = [];
  const ctx = () => ({
    actions: [
      { id: "view", icon: "layout-list", label: "Show", menu: { label: "Show", items: () => [{ value: "region", label: "This region" }, { value: "whole", label: "Whole drawing", current: true }, { value: "frame:f1", label: "Frame: One" }], pick: (v) => picked.push(v) } },
      { id: "look", icon: "scan-eye", label: "Quick look", shortcut: "Space", run: () => ran.push("look") },
      { id: "lens", icon: "focus", label: "Lens", pressed: false, disabled: true, run: () => ran.push("lens") },
    ],
  });
  const embed = (i = 0) => {
    const root = dom.makeEl("span");
    root.className = `plexus-root e${i}`;
    dom.doc.body.append(root);
    return root;
  };
  return { dom, bar, timers, flush, ctx, ran, picked, embed };
}

const btns = (bar) => bar.element().children.filter((c) => c.tag === "button");

test("nothing is built until the first hover, and the bar shows only after the delay", () => {
  const { bar, timers, flush, ctx, embed } = setup();
  const root = embed();
  assert.equal(bar.element(), null);
  bar.hover(root, ctx);
  assert.equal(timers[0].ms, 250);
  assert.equal(root.children.length, 0);
  bar.hover(root, ctx);
  assert.equal(timers.length, 1);
  flush();
  assert.equal(root.children[0], bar.element());
  assert.equal(bar.owner(), root);
  assert.equal(btns(bar).length, 3);
  const look = btns(bar)[1];
  assert.equal(look.title, "Quick look (Space)");
  assert.equal(look.getAttribute("aria-label"), "Quick look");
  assert.equal(btns(bar)[2].getAttribute("aria-disabled"), "true");
  assert.equal(btns(bar)[2].getAttribute("aria-pressed"), "false");
});

test("leaving before the delay cancels it; the one bar moves to the next embed", () => {
  const { bar, flush, ctx, embed } = setup();
  const a = embed(0);
  const b = embed(1);
  bar.hover(a, ctx);
  bar.leave(a);
  flush();
  assert.equal(bar.owner(), null);
  bar.hover(a, ctx);
  flush();
  const el = bar.element();
  bar.leave(a);
  assert.equal(a.children.length, 0);
  bar.hover(b, ctx);
  flush();
  assert.equal(b.children[0], el);
  assert.equal(bar.element(), el);
});

test("keyboard focus shows the bar at once; arrows move along it; Escape hides it and focuses the embed", () => {
  const { dom, bar, ctx, embed } = setup();
  const root = embed();
  bar.focus(root, ctx);
  assert.equal(bar.owner(), root);
  const [view, look, lens] = btns(bar);
  assert.equal(view.getAttribute("tabindex"), "0");
  assert.equal(look.getAttribute("tabindex"), "-1");
  const right = dom.fire(bar.element(), "keydown", { key: "ArrowRight", target: view });
  assert.equal(right.defaultPrevented, true);
  assert.equal(right.stopped, true);
  assert.equal(dom.doc.activeElement, look);
  dom.fire(bar.element(), "keydown", { key: "End", target: look });
  assert.equal(dom.doc.activeElement, lens);
  dom.fire(bar.element(), "keydown", { key: "ArrowRight", target: lens });
  assert.equal(dom.doc.activeElement, view);
  const typed = dom.fire(bar.element(), "keydown", { key: "a", target: view });
  assert.equal(typed.stopped, true);
  dom.fire(bar.element(), "keydown", { key: "Escape", target: view });
  assert.equal(bar.owner(), null);
  assert.equal(root.children.length, 0);
  assert.equal(dom.doc.activeElement, root);
});

test("a click runs the action; a disabled one does nothing", () => {
  const { dom, bar, ctx, ran, embed } = setup();
  const root = embed();
  bar.focus(root, ctx);
  const [, look, lens] = btns(bar);
  const ev = dom.fire(look, "click");
  assert.equal(ev.stopped, true);
  dom.fire(lens, "click");
  assert.deepEqual(ran, ["look"]);
});

test("the Show menu opens on the current row, arrows move, Enter picks, Escape closes it back to its button", () => {
  const { dom, bar, ctx, picked, embed } = setup();
  const root = embed();
  bar.focus(root, ctx);
  const view = btns(bar)[0];
  dom.fire(view, "click");
  const menu = bar.element().children.find((c) => c.classes.has("plexus-embedbar-menu"));
  assert.ok(menu);
  assert.equal(view.getAttribute("aria-expanded"), "true");
  assert.equal(menu.children.length, 3);
  assert.equal(dom.doc.activeElement, menu.children[1]);
  assert.equal(menu.children[1].getAttribute("aria-checked"), "true");
  dom.fire(menu, "keydown", { key: "ArrowDown" });
  assert.equal(dom.doc.activeElement, menu.children[2]);
  dom.fire(menu, "keydown", { key: "Enter" });
  assert.deepEqual(picked, ["frame:f1"]);
  assert.equal(bar.element().children.includes(menu), false);
  assert.equal(dom.doc.activeElement, view);
  dom.fire(view, "click");
  const again = bar.element().children.find((c) => c.classes.has("plexus-embedbar-menu"));
  dom.fire(again, "keydown", { key: "Escape" });
  assert.equal(bar.element().children.includes(again), false);
  assert.equal(bar.owner(), root);
});

test("focus moving out of the embed hides the bar; dispose removes it and its listeners", () => {
  const { dom, bar, ctx, embed } = setup();
  const root = embed();
  bar.focus(root, ctx);
  const inside = btns(bar)[0];
  bar.blur(root, inside);
  assert.equal(bar.owner(), root);
  bar.blur(root, dom.doc.body);
  assert.equal(bar.owner(), null);
  bar.focus(root, ctx);
  const el = bar.element();
  bar.dispose();
  assert.equal(root.children.length, 0);
  assert.equal(bar.element(), null);
  assert.equal((el.listeners.keydown ?? []).length, 0);
});
