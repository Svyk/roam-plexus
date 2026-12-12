import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import {
  defaultDepth, embedDepthOf, embedModeOf, fitHeightPatch, isMissing, missingLabel, modePatches, openTarget, relinkElements, snippetLines, titleLine,
} from "../src/model/embed-modes.js";
import * as pack from "../src/packs/embedview.js";
import { createEmbedOverlay } from "../src/view/embeds.js";
import { embedPattern } from "../src/host/roam.js";

const card = (id, plexus = {}, extra = {}) => {
  const [rect] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "x", x: 0, y: 0, width: 360, height: 200 });
  return { ...rect, id, customData: { plexus: { embed: "((abcdefghi))", ...plexus } }, ...extra };
};

test("mode defaults to full and ignores unknown values", () => {
  assert.equal(embedModeOf(card("a")), "full");
  assert.equal(embedModeOf(card("a", { embedMode: "title" })), "title");
  assert.equal(embedModeOf(card("a", { embedMode: "snippet" })), "snippet");
  assert.equal(embedModeOf(card("a", { embedMode: "tiny" })), "full");
  assert.equal(embedModeOf(null), "full");
});

test("depth is 1 to 4 or null, and a page shows one level by default", () => {
  assert.equal(embedDepthOf(card("a")), null);
  assert.equal(embedDepthOf(card("a", { embedDepth: 3 })), 3);
  assert.equal(embedDepthOf(card("a", { embedDepth: 0 })), null);
  assert.equal(embedDepthOf(card("a", { embedDepth: 5 })), null);
  assert.equal(embedDepthOf(card("a", { embedDepth: "2" })), null);
  assert.equal(defaultDepth("page"), 1);
  assert.equal(defaultDepth("block"), 2);
});

test("title line is the page title or the first line of the block", () => {
  assert.equal(titleLine({ kind: "page", title: "My [[Page]]" }), "My Page");
  assert.equal(titleLine({ kind: "block", string: "\n  First **line**\nsecond", pageTitle: "P" }), "First line");
  assert.equal(titleLine({ kind: "block", string: "", pageTitle: "Home" }), "Home");
  assert.equal(titleLine(null), "");
});

test("snippet keeps the first 3 lines with the card's markup stripped", () => {
  const block = { kind: "block", string: "one [[a]]\ntwo `b`\n\nthree {{c}}\nfour" };
  assert.deepEqual(snippetLines(block), ["one a", "two b", "three c"]);
  const page = { kind: "page", title: "T", children: [{ string: "p1" }, { string: "p2\nmore" }, { string: "p3" }, { string: "p4" }] };
  assert.deepEqual(snippetLines(page), ["p1", "p2", "p3"]);
  assert.deepEqual(snippetLines(null), []);
});

test("missing target is detected for page and block refs only", () => {
  assert.equal(isMissing("((abcdefghi))", null), true);
  assert.equal(isMissing("[[Gone]]", null), true);
  assert.equal(isMissing("[[Here]]", { kind: "page" }), false);
  assert.equal(isMissing("plexus:today", null), false);
  assert.equal(isMissing("plexus:query", null), false);
  assert.equal(missingLabel("[[Gone]]"), "Page not made yet");
  assert.equal(missingLabel("((abcdefghi))"), "Block not found");
});

test("modePatches writes the mode on embed cards only and skips the ones already there", () => {
  const a = card("a");
  const b = card("b", { embedMode: "snippet", other: 1 });
  const locked = card("l", {}, { locked: true });
  const plain = { ...baseElement("r", "rectangle", 0, 0, 10, 10) };
  const out = modePatches([a, b, locked, plain], "snippet");
  assert.deepEqual([...out.keys()], ["a"]);
  assert.equal(out.get("a").customData.plexus.embedMode, "snippet");
  assert.equal(out.get("a").customData.plexus.embed, "((abcdefghi))");
  assert.equal(modePatches([b], "full").get("b").customData.plexus.other, 1);
  assert.equal(modePatches([a], "bogus").size, 0);
});

test("fit height clamps and skips a card that already fits", () => {
  const el = { height: 200 };
  assert.deepEqual(fitHeightPatch(el, 120.2), { height: 121 });
  assert.deepEqual(fitHeightPatch(el, 5), { height: 32 });
  assert.deepEqual(fitHeightPatch(el, 99999), { height: 4000 });
  assert.equal(fitHeightPatch(el, 200), null);
  assert.equal(fitHeightPatch(el, 199.5), null);
  assert.equal(fitHeightPatch(el, NaN), null);
  assert.equal(fitHeightPatch(el, null), null);
});

test("open target and re-link rewrite the ref and link of one card", () => {
  assert.deepEqual(openTarget("[[My Page]]"), { kind: "page", title: "My Page" });
  assert.deepEqual(openTarget("((abcdefghi))"), { kind: "block", uid: "abcdefghi" });
  assert.deepEqual(openTarget("plexus:today", "June 1st, 2026"), { kind: "page", title: "June 1st, 2026" });
  assert.equal(openTarget("plexus:query"), null);
  const a = card("a", { embedMode: "title" });
  const b = card("b");
  const next = relinkElements([a, b], "a", { ref: "[[New Page]]" });
  assert.equal(next[0].customData.plexus.embed, "[[New Page]]");
  assert.equal(next[0].customData.plexus.embedMode, "title");
  assert.equal(next[0].link, "[[New Page]]");
  assert.equal(next[1], b);
  assert.equal(relinkElements([a], "a", "not a ref"), null);
  assert.equal(relinkElements([a], "zzz", "[[X]]"), null);
});

test("the pull pattern keeps its two-level default and grows with depth", () => {
  const two = "[:block/uid :block/string :node/title {:block/page [:node/title]} {:block/children [:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order]}]}]";
  assert.equal(embedPattern(), two);
  assert.equal(embedPattern(1), two);
  assert.equal((embedPattern(4).match(/:block\/children/g) || []).length, 4);
});

// ---- commands ----

function packSetup({ elements, selection, overlay = null, editor = true }) {
  const toasts = [];
  const writes = [];
  const app = { state: {} };
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : null),
    selected: () => elements.filter((el) => selection.includes(el.id)),
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
    embedOverlay: () => overlay,
  };
  const rows = Object.fromEntries(pack.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, writes };
}

test("the four commands exist with short labels", () => {
  const { rows } = packSetup({ elements: [], selection: [] });
  assert.deepEqual(Object.values(rows).map((r) => r.label), ["Embed: show title only", "Embed: show snippet", "Embed: show full", "Embed: fit to content"]);
  for (const r of Object.values(rows)) { assert.ok(r.hint.length <= 60); assert.equal(r.when.min, 1); }
});

test("a mode command changes only the selected embeds, in one write", async () => {
  const a = card("a");
  const b = card("b");
  const other = card("c");
  const s = packSetup({ elements: [a, b, other], selection: ["a", "b"] });
  await s.rows["show-title"].run({});
  assert.equal(s.writes.length, 1);
  const out = s.writes[0].out;
  assert.equal(out.find((e) => e.id === "a").customData.plexus.embedMode, "title");
  assert.equal(out.find((e) => e.id === "b").customData.plexus.embedMode, "title");
  assert.equal(out.find((e) => e.id === "c").customData.plexus.embedMode, undefined);
  assert.equal(out.find((e) => e.id === "a").width, 360);
});

test("a mode command with nothing suitable selected toasts and writes nothing", async () => {
  const s = packSetup({ elements: [{ ...baseElement("r", "rectangle", 0, 0, 5, 5) }], selection: ["r"] });
  await s.rows["show-full"].run({});
  assert.equal(s.writes.length, 0);
  assert.match(s.toasts[0], /Select/);
  const same = packSetup({ elements: [card("a")], selection: ["a"] });
  await same.rows["show-full"].run({});
  assert.equal(same.writes.length, 0);
});

test("fit to content measures once per card and writes the height in one update, width unchanged", async () => {
  const a = card("a");
  const b = card("b");
  const calls = [];
  const overlay = { measure: (id) => { calls.push(id); return id === "a" ? 120 : 260; } };
  const s = packSetup({ elements: [a, b], selection: ["a", "b"], overlay });
  await s.rows["fit-content"].run({});
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(s.writes.length, 1);
  const out = s.writes[0].out;
  assert.equal(out.find((e) => e.id === "a").height, 120);
  assert.equal(out.find((e) => e.id === "b").height, 260);
  assert.equal(out.find((e) => e.id === "a").width, 360);
});

test("fit to content does not write when the card is still loading or already fits", async () => {
  const loading = packSetup({ elements: [card("a")], selection: ["a"], overlay: { measure: () => null } });
  await loading.rows["fit-content"].run({});
  assert.equal(loading.writes.length, 0);
  assert.match(loading.toasts[0], /loading/);
  const fits = packSetup({ elements: [card("a")], selection: ["a"], overlay: { measure: () => 200 } });
  await fits.rows["fit-content"].run({});
  assert.equal(fits.writes.length, 0);
});

// ---- overlay card ----

function fakeEl() {
  return {
    style: {}, children: [], className: "", textContent: "", removed: false, attrs: {}, listeners: {}, hidden: false, offsetHeight: 0,
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(t, fn) { this.listeners[t] = fn; },
    append(...c) { this.children.push(...c); },
    remove() { this.removed = true; },
  };
}

function overlayWith({ plexus = {}, content, onOpen, onRelink }) {
  const body = fakeEl();
  const frames = [];
  const doc = {
    body,
    defaultView: { requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {} },
    createElement: () => fakeEl(),
  };
  const rendered = [];
  const api = { ui: { components: { renderString: ({ el, string }) => rendered.push(string), unmountNode() {} } } };
  const pulls = [];
  const watches = [];
  const host = {
    pullEmbedContent: async (ref, opts) => { pulls.push(opts); return content === undefined ? { kind: "block", uid: "abcdefghi", string: "root\nline two", pageTitle: "Pg", children: [{ string: "c1", children: [{ string: "c2" }] }] } : content; },
    watchEmbed: (uid, cb, opts) => { watches.push({ uid, opts }); return () => {}; },
  };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 },
    elements: [{ id: "e1", type: "rectangle", x: 0, y: 0, width: 100, height: 50, angle: 0, isDeleted: false, customData: { plexus: { embed: "((abcdefghi))", ...plexus } } }],
    getSceneElementsIncludingDeleted() { return this.elements; },
  };
  let cb = null;
  const overlay = createEmbedOverlay({ doc, api, host, app, containerEl: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800 }) }, subscribe: (_a, fn) => { cb = fn; return () => {}; }, sleep: async () => {}, onOpen, onRelink });
  const flush = async () => { while (frames.length) frames.shift()(); await new Promise((r) => setTimeout(r, 0)); };
  return { overlay, body, rendered, pulls, watches, app, flush, poke: () => cb() };
}

test("title mode paints one line and no children", async () => {
  const t = overlayWith({ plexus: { embedMode: "title" } });
  await t.flush();
  const root = t.body.children[0];
  assert.equal(root.children[0].textContent, "root");
  assert.equal(root.children[1].children.length, 0);
  assert.deepEqual(t.rendered, []);
  t.overlay.dispose();
});

test("snippet mode paints the header and the first lines as plain text", async () => {
  const t = overlayWith({ plexus: { embedMode: "snippet" } });
  await t.flush();
  const root = t.body.children[0];
  assert.equal(root.children[0].textContent, "Pg");
  assert.deepEqual(root.children[1].children.map((c) => c.textContent), ["root", "line two", "c1"]);
  assert.deepEqual(t.rendered, []);
  t.overlay.dispose();
});

test("changing the mode re-renders the card without a new portal", async () => {
  const t = overlayWith({ plexus: { embedMode: "title" } });
  await t.flush();
  assert.equal(t.body.children.length, 1);
  t.app.elements[0] = { ...t.app.elements[0], customData: { plexus: { embed: "((abcdefghi))", embedMode: "full" } } };
  t.poke();
  await t.flush();
  assert.equal(t.body.children.length, 1);
  assert.deepEqual(t.rendered, ["root\nline two", "c1", "c2"]);
  t.overlay.dispose();
});

test("full mode asks for the stored depth and watches the deeper pattern", async () => {
  const t = overlayWith({ plexus: { embedDepth: 4 } });
  await t.flush();
  assert.deepEqual(t.pulls, [{ depth: 4 }]);
  assert.deepEqual(t.watches, [{ uid: "abcdefghi", opts: { depth: 4 } }]);
  t.overlay.dispose();
  const plain = overlayWith({});
  await plain.flush();
  assert.deepEqual(plain.pulls, [undefined]);
  assert.equal(plain.watches[0].opts, undefined);
  plain.overlay.dispose();
});

test("a missing block paints a muted card with a Re-link button", async () => {
  const relinks = [];
  const t = overlayWith({ content: null, onRelink: (info) => relinks.push(info) });
  await t.flush();
  const root = t.body.children[0];
  assert.equal(root.children[0].textContent, "Block not found");
  assert.match(root.className, /plexus-embed--missing/);
  const button = root.children[1].children[0];
  assert.equal(button.textContent, "Re-link");
  button.listeners.click({ stopPropagation() {} });
  assert.deepEqual(relinks, [{ anchorId: "e1", ref: "((abcdefghi))" }]);
  t.overlay.dispose();
});

test("a missing page says Page not made yet", async () => {
  const t = overlayWith({ content: null, onRelink() {} });
  t.app.elements[0].customData.plexus.embed = "[[Gone]]";
  await t.flush();
  assert.equal(t.body.children[0].children[0].textContent, "Page not made yet");
  t.overlay.dispose();
});

test("the header arrow opens the target, and shift asks for the sidebar", async () => {
  const opens = [];
  const t = overlayWith({ onOpen: (info) => opens.push(info) });
  await t.flush();
  const arrow = t.body.children[0].children[2];
  assert.equal(arrow.hidden, false);
  arrow.listeners.click({ stopPropagation() {}, shiftKey: false });
  arrow.listeners.click({ stopPropagation() {}, shiftKey: true });
  assert.deepEqual(opens.map((o) => [o.target, o.sidebar]), [[{ kind: "block", uid: "abcdefghi" }, false], [{ kind: "block", uid: "abcdefghi" }, true]]);
  t.overlay.dispose();
});

test("the arrow stays hidden when nothing can open it", async () => {
  const t = overlayWith({});
  await t.flush();
  assert.equal(t.body.children[0].children[2].hidden, true);
  t.overlay.dispose();
});

test("measure returns the content height once painted and puts the card height back", async () => {
  const t = overlayWith({});
  assert.equal(t.overlay.measure("e1"), null);
  await t.flush();
  const root = t.body.children[0];
  root.style.height = "50px";
  root.offsetHeight = 90;
  root.children[1].offsetHeight = 60;
  assert.equal(t.overlay.measure("e1"), 90);
  assert.equal(root.style.height, "50px");
  assert.equal(t.overlay.measure("nope"), null);
  t.overlay.dispose();
});

test("a block snippet shows its text then its first child blocks, with bold and highlight marks removed", () => {
  const block = { kind: "block", string: "A **bold** ^^note^^", children: [{ string: "child __one__" }, { string: "child two\nsecond line" }, { string: "child three" }] };
  assert.deepEqual(snippetLines(block), ["A bold note", "child one", "child two"]);
  assert.equal(titleLine(block), "A bold note");
});
