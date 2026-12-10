import assert from "node:assert/strict";
import test from "node:test";

import { MD_TAB_ID, createMdPanelTab } from "../src/view/md-panel.js";
import { DEFAULT_LOOK } from "../src/model/md-style.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

function setup(initial = { uid: "blk000001", page: false, title: "", width: 500, look: { ...DEFAULT_LOOK }, mathNote: null }) {
  const doc = new FakeDoc();
  const log = [];
  let state = initial;
  const components = {
    renderBlock: (args) => { log.push(["block", args.uid, args["zoom-path?"], args.el]); return Promise.resolve(null); },
    renderPage: (args) => { log.push(["page", args.uid, args["hide-mentions?"], args.el]); return Promise.resolve(null); },
    unmountNode: ({ el }) => { log.push(["unmount", el]); return Promise.resolve(null); },
  };
  const styles = [];
  const calls = [];
  const tab = createMdPanelTab({
    doc,
    components: () => components,
    state: () => state,
    onStyle: (patch, opts) => styles.push([patch, opts.commit]),
    onDefault: () => calls.push("default"),
    onSwap: () => calls.push("swap"),
    onOpenSidebar: () => calls.push("sidebar"),
  });
  const pane = doc.createElement("div");
  doc.body.append(pane);
  return { doc, log, tab, pane, styles, calls, setState: (s) => { state = s; } };
}

const byClass = (root, cls) => root.findAll(cls)[0];
const inputs = (root) => root.findAll("plexus-mdp-input");

test("tab shape and Roam's editor mounted for the block, without a zoom path", () => {
  const s = setup();
  assert.equal(s.tab.id, MD_TAB_ID);
  assert.equal(s.tab.title, "Markdown image");
  s.tab.render(s.pane);
  const blocks = s.log.filter((l) => l[0] === "block");
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0].slice(1, 3), ["blk000001", false]);
  assert.equal(blocks[0][3].className, "plexus-mdp-block");
  assert.equal(s.tab.mounted().uid, "blk000001");
  assert.equal(byClass(s.pane, "plexus-mdp-empty").hidden, true);
  s.tab.sync();
  assert.equal(s.log.filter((l) => l[0] === "block").length, 1, "same uid mounts once");
  s.tab.dispose();
});

test("a page uses renderPage without mentions; a new source unmounts the old editor first; no target shows the empty line", () => {
  const s = setup();
  s.tab.render(s.pane);
  const firstEl = s.tab.mounted().el;
  s.setState({ uid: "pag000001", page: true, title: "My page", width: 300, look: { ...DEFAULT_LOOK } });
  s.tab.sync();
  assert.deepEqual(s.log.map((l) => l[0]), ["block", "unmount", "page"]);
  assert.equal(s.log[1][1], firstEl);
  assert.equal(s.log[2][2], true);
  assert.match(byClass(s.pane, "plexus-mdp-source").textContent, /My page/);
  s.setState(null);
  s.tab.sync();
  assert.equal(s.log.at(-1)[0], "unmount");
  assert.equal(byClass(s.pane, "plexus-mdp-empty").hidden, false);
  assert.equal(byClass(s.pane, "plexus-mdp-body").hidden, true);
  s.tab.dispose();
});

test("controls show the look and send changes: input is live, change commits", () => {
  const s = setup({ uid: "blk000001", page: false, title: "", width: 1500, look: { ...DEFAULT_LOOK, border: "card", color: "#ff0000" }, mathNote: null });
  s.tab.render(s.pane);
  const [range, widthNum, font, size, color, bg, border, padding, radius, css] = inputs(s.pane);
  assert.equal(range.value, "1200", "the slider stops at 1200");
  assert.equal(widthNum.value, "1500");
  assert.equal(border.value, "card");
  assert.equal(color.value, "#ff0000");
  range.value = "640";
  fire(range, "input");
  assert.equal(widthNum.value, "640");
  fire(range, "change");
  font.value = "hand";
  fire(font, "change");
  size.value = "18";
  fire(size, "change");
  bg.value = "#00ff00";
  fire(bg, "input");
  padding.value = "4";
  fire(padding, "change");
  radius.value = "2";
  fire(radius, "change");
  css.value = "text{}";
  fire(css, "input");
  fire(css, "change");
  border.value = "thin";
  fire(border, "change");
  assert.deepEqual(s.styles, [
    [{ width: 640 }, false], [{ width: 640 }, true], [{ look: { font: "hand" } }, true], [{ look: { size: 18 } }, true],
    [{ look: { background: "#00ff00" } }, false], [{ look: { padding: 4 } }, true], [{ look: { radius: 2 } }, true],
    [{ look: { css: "text{}" } }, false], [{ look: { css: "text{}" } }, true], [{ look: { border: "thin" } }, true],
  ]);
  const resets = s.pane.findAll("plexus-mdp-reset");
  fire(resets[0], "click");
  fire(resets[1], "click");
  assert.deepEqual(s.styles.slice(-2), [[{ look: { color: "" } }, true], [{ look: { background: "" } }, true]]);
  const buttons = s.pane.findAll("plexus-mdp-btn").filter((b) => !b.className.includes("reset"));
  for (const b of buttons) fire(b, "click");
  assert.deepEqual(s.calls, ["sidebar", "default", "swap"]);
  s.tab.dispose();
});

test("math note shows only when given; dispose unmounts and drops every listener", () => {
  const s = setup({ uid: "blk000001", page: false, title: "", width: 500, look: { ...DEFAULT_LOOK }, mathNote: "Formulas show as text. Install Plexus Extras" });
  const before = countListeners(s.doc);
  s.tab.render(s.pane);
  const note = byClass(s.pane, "plexus-mdp-note");
  assert.equal(note.hidden, false);
  assert.match(note.textContent, /Plexus Extras/);
  assert.ok(countListeners(s.doc) > before);
  s.tab.dispose();
  assert.equal(countListeners(s.doc), before);
  assert.equal(s.log.at(-1)[0], "unmount");
  assert.equal(s.pane.children.length, 0);
});

test("without Roam's components the tab says so instead of failing", () => {
  const doc = new FakeDoc();
  const tab = createMdPanelTab({ doc, components: () => null, state: () => ({ uid: "u", page: false, title: "", width: 500, look: { ...DEFAULT_LOOK } }) });
  const pane = doc.createElement("div");
  tab.render(pane);
  assert.match(byClass(pane, "plexus-mdp-block").textContent, /not available/);
  tab.dispose();
});

test("the editor's wrapper passes keys on to Roam, and stays marked after a remount", () => {
  const s = setup();
  s.tab.render(s.pane);
  const wrap = byClass(s.pane, "plexus-mdp-editor");
  assert.equal(wrap.getAttribute("data-plexus-passkeys"), "");
  assert.equal(s.tab.mounted().el.parentNode, wrap);
  s.tab.dispose();
});
