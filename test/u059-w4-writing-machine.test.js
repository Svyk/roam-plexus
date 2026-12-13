import assert from "node:assert/strict";
import test from "node:test";

import { createOutlineActions, OUTLINE_CONTAINER, OUTLINE_SETTING_KEYS } from "../src/actions-outline.js";
import { elementsToOutline, fillTemplate, outlineToMarkdown, sanitizeOutlineOptions } from "../src/model/outline.js";
import { outlineOptionFields, outlineOptionsFrom, openOutlineOptions } from "../src/view/outline-prompt.js";
import { fnv1a } from "../src/model/hash.js";

const DRAW = "drw000001";
const base = { angle: 0, isDeleted: false, version: 1 };
const txt = (id, text, x, y, extra = {}) => ({ ...base, id, type: "text", x, y, width: 80, height: 20, text, originalText: text, ...extra });
const frameEl = (id, name, x, y) => ({ ...base, id, type: "frame", name, x, y, width: 400, height: 300 });

// In-memory blocks plus the slice of roamAlphaAPI and host the actions touch.
function make(over = {}) {
  const blocks = new Map();
  let seq = 0;
  const put = (uid, string, parent, extra = {}) => {
    blocks.set(uid, { uid, string, heading: 0, parent, children: [], refs: [], ...extra });
    if (parent) {
      const p = blocks.get(parent);
      const at = extra.order === "last" || extra.order == null ? p.children.length : Math.min(extra.order, p.children.length);
      p.children.splice(at, 0, uid);
    }
  };
  put(DRAW, "{{[[plexus-drawing]]}}", null);
  for (const [uid, string, parent] of over.blocks || []) put(uid, string, parent);
  const toasts = [];
  const log = [];
  const tree = (uid) => {
    const b = blocks.get(uid);
    return {
      ":block/uid": b.uid, ":block/string": b.string, ":block/heading": b.heading || undefined,
      ":block/order": blocks.get(b.parent)?.children.indexOf(uid) ?? 0,
      ":block/children": b.children.map(tree),
    };
  };
  const removeBlock = (uid) => {
    const b = blocks.get(uid);
    if (!b) return;
    b.children.slice().forEach(removeBlock);
    const p = blocks.get(b.parent);
    if (p) p.children.splice(p.children.indexOf(uid), 1);
    blocks.delete(uid);
  };
  const parseMd = (md) => {
    const roots = [];
    const stack = [];
    for (const line of md.split("\n")) {
      const m = /^( *)- (.*)$/.exec(line);
      if (!m) {
        const last = stack[stack.length - 1];
        last.string += `\n${line.trim()}`;
        continue;
      }
      const depth = m[1].length / 2;
      let s = m[2];
      let heading = 0;
      const h = /^(#{1,3}) (.*)$/.exec(s);
      if (h) { s = h[2]; if (!over.dropHeadings) heading = h[1].length; }
      const node = { string: over.mangle ? s.toUpperCase() : s, heading, children: [] };
      stack.length = depth;
      (depth ? stack[depth - 1].children : roots).push(node);
      stack[depth] = node;
    }
    return roots;
  };
  const api = {
    graph: { name: "g" },
    util: { generateUID: () => `gen${String(++seq).padStart(6, "0")}`, dateToPageTitle: () => "September 30th, 2026" },
    data: {
      pull: (pattern, [, uid]) => {
        const b = blocks.get(uid);
        if (!b) return null;
        if (pattern.includes("_refs")) return { ":block/uid": uid, ":block/_refs": b.refs.map((r) => ({ ":block/uid": r })) };
        return tree(uid);
      },
      block: {
        async fromMarkdown({ location, "markdown-string": md }) {
          log.push(["fromMarkdown", location["parent-uid"], location.order]);
          if (over.failInsert) throw new Error("boom");
          const uids = [];
          const add = (node, parent, order) => {
            const uid = api.util.generateUID();
            put(uid, node.string, parent, { order, heading: node.heading });
            node.children.forEach((c, i) => add(c, uid, i));
            return uid;
          };
          parseMd(md).forEach((n, i) => uids.push(add(n, location["parent-uid"], location.order + i)));
          return { uids };
        },
        async create({ location, block }) {
          log.push(["create", block.string]);
          if (blocks.has(block.uid)) throw new Error("exists");
          put(block.uid, block.string, location["parent-uid"], { order: location.order, heading: block.heading || 0 });
        },
        async update({ block }) { log.push(["update", block.uid, block.heading]); blocks.get(block.uid).heading = block.heading; },
        async delete({ block }) {
          log.push(["delete", block.uid]);
          if (over.failDelete && over.failDelete(block.uid)) throw new Error("nope");
          removeBlock(block.uid);
        },
      },
    },
  };
  const host = {
    pullBlock: (uid) => {
      const b = blocks.get(uid);
      return b ? { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: blocks.get(c).string })) } : null;
    },
    async createBlock({ parentUid, order = "last", string, uid }) {
      log.push(["createBlock", uid, string]);
      if (over.createRace) { over.createRace(put); }
      if (blocks.has(uid)) throw new Error("exists");
      put(uid, string, parentUid, { order });
      return uid;
    },
    drawing: (uid) => (uid === DRAW ? { elements: over.persisted ?? [] } : null),
  };
  const editorApp = over.elements
    ? { getSceneElements: () => over.elements, state: { selectedElementIds: over.selected || {} } }
    : null;
  const native = {
    activeEditor: () => (editorApp ? { app: editorApp, drawingUid: DRAW } : null),
    selectedElementIds: (a) => Object.keys(a.state.selectedElementIds),
    withClipboard: (fn) => fn(),
  };
  const written = [];
  const clipboard = { writeText: async (t) => { if (over.clipFail) throw new Error("blocked"); written.push(t); } };
  const toaster = { show: (m, o) => toasts.push([m, o?.kind]) };
  const previews = [];
  const openPreview = over.openPreview || ((opts) => { previews.push(opts); return { close() { opts.onClose(); } }; });
  const locks = [];
  const withLockFn = over.withLockFn || (async (name, fn) => { locks.push(name); return { acquired: true, value: await fn() }; });
  host.regionsOf = over.regionsOf || (() => []);
  const actions = createOutlineActions({ host, native, api, toaster, clipboard, withLockFn, openPreview, doc: over.doc || {}, getSettings: over.getSettings, setSetting: over.setSetting, askOptions: over.askOptions });
  return { actions, blocks, log, toasts, written, previews, locks, put, api };
}

// ---- SCR-75 / REL-10: Writing Machine parity on "Drawing to outline…" ----

const rect = (id, x, y, extra = {}) => ({ ...base, id, type: "rectangle", x, y, width: 100, height: 40, ...extra });
const arrow = (id, from, to, extra = {}) => ({ ...base, id, type: "arrow", x: 0, y: 0, width: 1, height: 1, startBinding: { elementId: from }, endBinding: { elementId: to }, ...extra });
const label = (id, arrowId, text) => txt(id, text, 0, 0, { containerId: arrowId });
const shape = (nodes) => nodes.map((n) => (n.children.length ? [n.heading ? `${n.string}#${n.heading}` : n.string, shape(n.children)] : n.heading ? `${n.string}#${n.heading}` : n.string));
const kidsOf = (t, uid) => t.blocks.get(uid).children.map((u) => t.blocks.get(u));
const container = (t) => `o${fnv1a(DRAW)}`;

// Root splits on a decision; one branch forks again; the "No" arrow loops back.
const forkEls = () => [
  txt("root", "Start", 0, 0),
  txt("ok", "Ok?", 0, 100),
  txt("yes", "Pack", -200, 200), txt("no", "Fix", 200, 200),
  txt("y1", "Label", -300, 300), txt("y2", "Ship", -100, 300),
  arrow("e1", "root", "ok"), arrow("e2", "ok", "yes"), label("l2", "e2", "Yes"), arrow("e3", "ok", "no"), label("l3", "e3", "No"),
  arrow("e4", "yes", "y1"), arrow("e5", "yes", "y2"), arrow("e6", "no", "ok"),
];

test("fillTemplate: tokens, empty tokens take their separator, own words are never trimmed", () => {
  assert.equal(fillTemplate("{{text}}", { text: " a: " }), " a: ", "the default template is the text as is");
  assert.equal(fillTemplate("{{edge}}: {{text}}", { text: "Go", edge: "" }), "Go");
  assert.equal(fillTemplate("{{edge}}: {{text}}", { text: "Go", edge: "Yes" }), "Yes: Go");
  assert.equal(fillTemplate("{{text}} ({{edge}})", { text: "-5 °C:", edge: "" }), "-5 °C:");
  assert.equal(fillTemplate("{{title}} · {{text}} {{ref}}", { text: "T", title: "", ref: "[[P]]" }), "T [[P]]");
  assert.equal(fillTemplate("{{depth}}. {{text}} {{nope}}", { text: "x", depth: 2 }), "2. x {{nope}}");
  assert.equal(fillTemplate("", { text: "x" }), "x");
});

test("sanitizeOutlineOptions falls back to the original output for anything unknown", () => {
  assert.deepEqual(sanitizeOutlineOptions({}), { headings: "off", headingDepth: 2, template: "{{text}}", edgeLabels: "off", order: "reading", embeds: false });
  assert.deepEqual(sanitizeOutlineOptions({ headings: "roam", headingDepth: "9", template: "  ", edgeLabels: "nest", order: "spatial", embeds: true }),
    { headings: "roam", headingDepth: 3, template: "{{text}}", edgeLabels: "nest", order: "spatial", embeds: true });
  assert.equal(sanitizeOutlineOptions({ template: "x".repeat(900) }).template.length, 400);
});

test("default options give exactly the original outline", () => {
  const plain = elementsToOutline(forkEls());
  const opt = elementsToOutline(forkEls(), { options: {} });
  assert.deepEqual(opt, plain);
});

test("fork headings: Roam levels by depth on items with branches; Markdown puts # in the text", () => {
  const roam = elementsToOutline(forkEls(), { options: { headings: "roam", headingDepth: 3 } });
  assert.deepEqual(shape(roam.nodes), [["Start#1", [["Ok?#2", [["Pack#3", ["Label", "Ship"]], "Fix"]]]]]);
  const two = elementsToOutline(forkEls(), { options: { headings: "roam", headingDepth: 2 } });
  assert.deepEqual(shape(two.nodes), [["Start#1", [["Ok?#2", [["Pack", ["Label", "Ship"]], "Fix"]]]]]);
  const md = elementsToOutline(forkEls(), { options: { headings: "markdown", headingDepth: 1 } });
  assert.equal(md.nodes[0].string, "# Start");
  assert.equal(md.nodes[0].heading, 0);
  assert.equal(md.nodes[0].children[0].string, "Ok?");
  const framed = elementsToOutline([frameEl("f", "Plan", -500, -50), ...forkEls().map((e) => (e.type === "text" && !e.containerId ? { ...e, frameId: "f" } : e))], { options: { headings: "markdown", headingDepth: 3 } });
  assert.equal(framed.nodes[0].string, "## Plan", "frame headings go into the text too");
  assert.equal(framed.nodes[0].children[0].string, "### Start", "inside a frame the top fork is level 3");
  assert.equal(framed.nodes[0].children[0].children[0].string, "Ok?", "past level 3 nothing is promoted");
});

test("arrow labels: inline before the text, or as bold headings that group their branch", () => {
  const inline = elementsToOutline(forkEls(), { options: { edgeLabels: "inline" } });
  assert.deepEqual(shape(inline.nodes), [["Start", [["Ok?", [["Yes: Pack", ["Label", "Ship"]], "No: Fix"]]]]]);
  const nest = elementsToOutline(forkEls(), { options: { edgeLabels: "nest" } });
  assert.deepEqual(shape(nest.nodes), [["Start", [["Ok?", [["**Yes**", [["Pack", ["Label", "Ship"]]]], ["**No**", ["Fix"]]]]]]]);
  const tpl = elementsToOutline(forkEls(), { options: { edgeLabels: "inline", template: "{{text}} ({{edge}})" } });
  assert.equal(tpl.nodes[0].children[0].children[0].string, "Pack (Yes)", "a template with {{edge}} places it itself");
  assert.equal(tpl.nodes[0].string, "Start");
  const nestHead = elementsToOutline(forkEls(), { options: { edgeLabels: "nest", headings: "roam", headingDepth: 3 } });
  assert.equal(nestHead.nodes[0].children[0].children[0].string, "**Yes**");
  assert.equal(nestHead.nodes[0].children[0].children[0].heading, 0, "label groups are never promoted");
  assert.equal(nestHead.nodes[0].children[0].children[0].children[0].heading, 3);
});

test("spatial fork order: a downward fork reads left to right, a rightward fork top to bottom; cycles stay safe", () => {
  const down = [txt("p", "P", 0, 0), txt("r", "Right", 300, 100), txt("l", "Left", -300, 120), arrow("a1", "p", "r"), arrow("a2", "p", "l")];
  assert.deepEqual(shape(elementsToOutline(down).nodes), [["P", ["Right", "Left"]]], "reading order puts the higher one first");
  assert.deepEqual(shape(elementsToOutline(down, { options: { order: "spatial" } }).nodes), [["P", ["Left", "Right"]]]);
  const side = [txt("p", "P", 0, 100), txt("u", "Up", 300, 0), txt("d", "Down", 280, 200), arrow("a1", "p", "d"), arrow("a2", "p", "u")];
  assert.deepEqual(shape(elementsToOutline(side, { options: { order: "spatial" } }).nodes), [["P", ["Up", "Down"]]]);
  const cyc = [txt("a", "A", 0, 0), txt("b", "B", 0, 100), txt("c", "C", 0, 200), arrow("x", "a", "b"), arrow("y", "b", "c"), arrow("z", "c", "a"), arrow("w", "b", "a")];
  const out = elementsToOutline(cyc, { options: { order: "spatial", edgeLabels: "nest", headings: "roam" } });
  assert.deepEqual(shape(out.nodes), [["A#1", [["B#2", ["C"]]]]]);
  assert.equal(out.count, 3);
});

test("template tokens: title is the frame name, ref the element's link, depth from 1", () => {
  const els2 = [frameEl("f", "Plan", 0, 0), rect("r", 10, 10, { frameId: "f", link: "[[Target]]" }), txt("rt", "Box", 10, 10, { containerId: "r" }), txt("t2", "Next", 10, 100, { frameId: "f" }), arrow("e", "r", "t2")];
  const out = elementsToOutline(els2, { options: { template: "{{depth}}. {{title}}: {{text}} → {{ref}}" } });
  assert.equal(out.nodes[0].children[0].string, "1. Plan: Box [[Target]] → [[Target]]");
  assert.equal(out.nodes[0].children[0].children[0].string, "2. Plan: Next");
});

test("visual fronts: frame and element crops as ((uid)) children when embeds is on", () => {
  const els2 = [frameEl("f", "Plan", 0, 0), txt("a", "One", 10, 10, { frameId: "f" }), txt("b", "Free", 900, 0)];
  const visuals = new Map([["f", ["frmreg001"]], ["b", ["elreg0001", "elreg0001"]]]);
  const on = elementsToOutline(els2, { options: { embeds: true }, visuals });
  assert.deepEqual(shape(on.nodes), [["Plan#2", ["((frmreg001))", "One"]], ["Free", ["((elreg0001))"]]]);
  const off = elementsToOutline(els2, { options: { embeds: false, template: "- {{text}}" }, visuals });
  assert.deepEqual(shape(off.nodes), [["Plan#2", ["- One"]], "- Free"]);
  const headed = elementsToOutline(els2, { options: { embeds: true, headings: "roam" }, visuals });
  assert.equal(headed.nodes[1].heading, 0, "a crop child alone does not make a fork");
});

test("dialog fields and values round trip, with the Backs to outline words", async () => {
  const fields = outlineOptionFields(sanitizeOutlineOptions({ headings: "markdown", order: "spatial", embeds: true }));
  assert.deepEqual(fields.map((f) => f.key), ["order", "edgeLabels", "headings", "headingDepth", "template", "embeds", "remember"]);
  assert.equal(fields.find((f) => f.key === "embeds").label, "Include visual fronts");
  assert.equal(fields.find((f) => f.key === "edgeLabels").options.find((o) => o.value === "nest").label, "As headings over their branch");
  const vals = Object.fromEntries(fields.map((f) => [f.key, f.value]));
  assert.deepEqual(sanitizeOutlineOptions(outlineOptionsFrom(vals)), sanitizeOutlineOptions({ headings: "markdown", order: "spatial", embeds: true }));
  let seen = null;
  const got = await openOutlineOptions({ options: {}, openForm: async (spec) => { seen = spec; return { ...vals, template: "{{text}}!" }; } });
  assert.equal(seen.title, "Drawing to outline");
  assert.equal(got.template, "{{text}}!");
  assert.equal(await openOutlineOptions({ openForm: async () => null }), null);
});

test("actions: the dialog's choice is written; Markdown headings round trip block by block", async () => {
  const asked = [];
  const t = make({ elements: forkEls(), askOptions: async (o) => { asked.push(o); return { headings: "markdown", headingDepth: 1, edgeLabels: "inline" }; } });
  const r = await t.actions.drawingToOutline(DRAW);
  assert.equal(r.ok, true);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].headings, "off", "the dialog opens with the stored options");
  const tops = kidsOf(t, container(t));
  assert.deepEqual(tops.map((b) => [b.string, b.heading]), [["# Start", 0]]);
  assert.ok(t.log.some((l) => l[0] === "create"), "Markdown headings are written block by block");
  assert.equal(kidsOf(t, kidsOf(t, tops[0].uid)[0].uid).map((b) => b.string).join("|"), "Yes: Pack|No: Fix");
  // the session remembers the last choice
  const again = [];
  await t.actions.drawingToOutline(DRAW, {});
  const t2 = make({ elements: forkEls(), askOptions: async (o) => { again.push(o); return null; } });
  const c = await t2.actions.drawingToOutline(DRAW);
  assert.deepEqual(c, { ok: false, reason: "cancelled" });
  assert.equal(t2.log.some((l) => l[0] === "fromMarkdown" || l[0] === "create"), false, "a closed dialog writes nothing");
});

test("actions: Roam headings get fixed on the blocks; explicit options skip the dialog", async () => {
  let asked = 0;
  const t = make({ elements: forkEls(), askOptions: async () => { asked += 1; return {}; } });
  const r = await t.actions.drawingToOutline(DRAW, { options: { headings: "roam", headingDepth: 2 } });
  assert.equal(r.ok, true);
  assert.equal(asked, 0);
  const top = kidsOf(t, container(t))[0];
  assert.deepEqual([top.string, top.heading], ["Start", 1]);
  assert.deepEqual([kidsOf(t, top.uid)[0].string, kidsOf(t, top.uid)[0].heading], ["Ok?", 2]);
});

test("actions: settings feed the options, copy uses them, remember saves them, no dialog without a real document", async () => {
  const settings = { [OUTLINE_SETTING_KEYS.edgeLabels]: "inline", [OUTLINE_SETTING_KEYS.template]: "{{text}}!" };
  const t = make({ elements: forkEls(), getSettings: () => settings });
  assert.equal(await t.actions.copyMarkdown(DRAW), true);
  assert.match(t.written[0], /- Start!\n  - Ok\?!\n    - Yes: Pack!/);
  const r = await t.actions.drawingToOutline(DRAW);
  assert.equal(r.ok, true, "doc {} has no createElement: no dialog, settings apply");
  assert.equal(kidsOf(t, container(t))[0].string, "Start!");
  const saved = [];
  const u = make({ elements: forkEls(), setSetting: async (k, v) => saved.push([k, v]), askOptions: async () => ({ order: "spatial", remember: true }) });
  await u.actions.drawingToOutline(DRAW);
  assert.deepEqual(saved.find((s) => s[0] === OUTLINE_SETTING_KEYS.order), [OUTLINE_SETTING_KEYS.order, "spatial"]);
  assert.ok(!saved.some((s) => s[0] === OUTLINE_SETTING_KEYS.ask));
  const off = make({ elements: forkEls(), getSettings: () => ({ [OUTLINE_SETTING_KEYS.ask]: false }), doc: { createElement: () => ({}), body: {} } });
  assert.equal((await off.actions.drawingToOutline(DRAW)).ok, true, "outlineAskOptions false skips the dialog");
});

test("actions: embeds read frame regions and element regions from the drawing", async () => {
  const regionsOf = () => [
    { uid: "frmreg001", region: { supported: true, kind: "frame", frameId: "f" } },
    { uid: "elreg0001", region: { supported: true, kind: "rect", el: "b" } },
    { uid: "badreg001", region: { supported: false, kind: "rect", el: "b" } },
  ];
  const t = make({ elements: [frameEl("f", "Plan", 0, 0), txt("a", "One", 10, 10, { frameId: "f" }), txt("b", "Free", 900, 0)], regionsOf });
  await t.actions.drawingToOutline(DRAW, { options: { embeds: true } });
  const tops = kidsOf(t, container(t));
  assert.deepEqual(kidsOf(t, tops[0].uid).map((b) => b.string), ["((frmreg001))", "One"]);
  assert.deepEqual(kidsOf(t, tops[1].uid).map((b) => b.string), ["((elreg0001))"]);
});

test("markdown from options keeps the original markdown shape", () => {
  const md = outlineToMarkdown(elementsToOutline(forkEls(), { options: { headings: "roam", headingDepth: 1 } }));
  assert.match(md, /^- # Start\n  - Ok\?/);
});
