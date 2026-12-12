import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { backOf } from "../src/model/flip-card.js";
import { parseRegion } from "../src/model/region.js";
import { groupUses, targetsFor, USES_CAP } from "../src/model/where-used.js";
import { openWhereUsed } from "../src/view/where-used.js";
import { createRoamHost } from "../src/host/roam.js";
import * as links from "../src/packs/links.js";

const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 100, 50), ...extra });
const region = (uid, string) => ({ uid, string, region: parseRegion(string) });
const AREA = (ids) => `{{[[plexus-region]]: k=area d=drawing01 ids=${ids} pad=10}}`;

test("targetsFor: a selected region is the only target", () => {
  const regions = [region("reg000001", AREA("a"))];
  const out = targetsFor([rect("a")], { regions, drawingUid: "drawing01", regionUid: "reg000001" });
  assert.deepEqual(out.map((t) => [t.kind, t.uid]), [["region", "reg000001"]]);
});

test("targetsFor: a shape inside a bigger area, a frame and a group lists those regions", () => {
  const regions = [
    region("reg000001", AREA("a,b")),
    region("reg000002", "{{[[plexus-region]]: k=frame d=drawing01 fr=fr1 pad=10}}"),
    region("reg000003", "{{[[plexus-region]]: k=group d=drawing01 g=g1 pad=10}}"),
    region("reg000004", AREA("z,y")),
  ];
  const out = targetsFor([rect("a", { frameId: "fr1", groupIds: ["g1"] })], { regions, drawingUid: "drawing01" });
  assert.deepEqual(out.map((t) => [t.kind, t.uid]), [["region", "reg000001"], ["region", "reg000002"], ["region", "reg000003"]]);
});

test("targetsFor: a shape with a back lists the back block", () => {
  const el = rect("a", { link: "((note00001))" });
  const out = targetsFor([el], { elements: [el], regions: [], drawingUid: "drawing01", backOf: (all, e) => backOf(all, e, { pull: () => ({ string: "plain note" }) }) });
  assert.deepEqual(out.map((t) => [t.kind, t.uid]), [["back", "note00001"]]);
});

test("targetsFor: a shape that Link to object points at is the area region over exactly that shape", () => {
  const regions = [region("objreg001", AREA("b")), region("other0001", AREA("b,c"))];
  const out = targetsFor([rect("b")], { regions, drawingUid: "drawing01" });
  assert.deepEqual(out.map((t) => [t.kind, t.uid]), [["object", "objreg001"], ["region", "other0001"]]);
});

test("targetsFor: an embed card has no targets of its own", () => {
  const card = rect("c", { customData: { plexus: { embed: "((srcblock01))" } } });
  const out = targetsFor([card], { elements: [card], regions: [], drawingUid: "drawing01", backOf: (all, e) => backOf(all, e) });
  assert.deepEqual(out, []);
});

test("targetsFor: nothing selected looks up the drawing and its regions", () => {
  const regions = [region("reg000001", AREA("a")), region("reg000009", AREA("a").replace("drawing01", "drawing02"))];
  const out = targetsFor([], { regions, drawingUid: "drawing01" });
  assert.deepEqual(out.map((t) => [t.kind, t.uid]), [["drawing", "drawing01"], ["region", "reg000001"]]);
});

test("groupUses: dedupes, groups by target then page, sorts by page then order, drops region blocks", () => {
  const targets = [{ kind: "object", uid: "t1", label: "This shape" }, { kind: "region", uid: "t2", label: "R" }];
  const rows = [
    { target: "t2", uid: "b3", string: "three", pageTitle: "Zed", order: 0 },
    { target: "t1", uid: "b2", string: "two", pageTitle: "Beta", order: 2 },
    { target: "t1", uid: "b1", string: "one", pageTitle: "Beta", order: 1 },
    { target: "t1", uid: "b1", string: "one", pageTitle: "Beta", order: 1 },
    { target: "t1", uid: "b0", string: "zero", pageTitle: "Alpha", order: 9 },
    { target: "t2", uid: "b2", string: "two", pageTitle: "Beta", order: 2 },
    { target: "t1", uid: "r1", string: "{{[[plexus-region]]: k=area d=x ids=a}}", pageTitle: "Alpha", order: 0 },
    { target: "t1", uid: "t2", string: "points at itself", pageTitle: "Alpha", order: 0 },
  ];
  const out = groupUses(rows, { targets });
  assert.deepEqual(out.groups.map((g) => [g.target.uid, g.count, g.pages.map((p) => [p.pageTitle, p.rows.map((r) => r.uid)])]), [
    ["t1", 3, [["Alpha", ["b0"]], ["Beta", ["b1", "b2"]]]],
    ["t2", 2, [["Beta", ["b2"]], ["Zed", ["b3"]]]],
  ]);
  assert.equal(out.total, 4);
  assert.equal(out.capped, false);
});

test("groupUses: cuts at the cap and says so", () => {
  const targets = [{ kind: "region", uid: "t1", label: "R" }];
  const rows = Array.from({ length: USES_CAP + 5 }, (_, i) => ({ target: "t1", uid: `b${String(i).padStart(4, "0")}`, string: "x", pageTitle: "P", order: i }));
  const out = groupUses(rows, { targets });
  assert.equal(out.total, USES_CAP);
  assert.equal(out.capped, true);
  assert.equal(groupUses(rows.slice(0, 3), { targets }).capped, false);
});

test("the host asks for all targets in one query", () => {
  const calls = [];
  const api = {
    graph: { name: "g" },
    data: {
      pull: () => null,
      q: (query, arg) => {
        calls.push([query, arg]);
        if (String(query).includes(":in $ [?t ...]")) return [["t1", "b1", "see ((x))", "Page", 0], ["t2", "b2", "other", "Page", 1]];
        return [[{ ":block/uid": "b1", ":block/string": "see ((x))", ":block/page": { ":node/title": "Page" }, ":block/refs": [{ ":block/uid": "x", ":block/string": "the x" }], ":block/parents": [] }]];
      },
    },
  };
  const host = createRoamHost({ api });
  const rows = host.blocksReferencing(["t1", "t2", "t1"]);
  const refQueries = calls.filter(([q]) => String(q).includes("[?t ...]") && String(q).includes(":block/refs ?x"));
  assert.equal(refQueries.length, 1);
  assert.deepEqual(refQueries[0][1], ["t1", "t2"]);
  assert.deepEqual(rows.map((r) => r.uid), ["b1", "b2"]);
  assert.equal(rows[0].refs.x, "the x");
});

// --- panel ---
function fakeNode(tag = "div") {
  return {
    tag, children: [], listeners: {}, className: "", style: {}, textContent: "", attrs: {}, parentNode: null,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    append(...cs) { for (const c of cs) { c.parentNode = this; this.children.push(c); } },
    remove() { const p = this.parentNode; if (p) { p.children = p.children.filter((x) => x !== this); this.parentNode = null; } },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); },
    fire(type, event = {}) { const ev = { preventDefault() {}, stopPropagation() {}, target: this, ...event }; for (const fn of [...(this.listeners[type] || [])]) fn(ev); return ev; },
    contains(o) { return o === this || this.children.some((c) => c.contains?.(o)); },
  };
}
function fakeDoc() {
  const body = fakeNode("body");
  const doc = fakeNode("doc");
  doc.body = body;
  doc.createElement = (tag) => fakeNode(tag);
  return doc;
}
const walk = (n, acc = []) => { acc.push(n); for (const c of n.children) walk(c, acc); return acc; };

const RESULT = () => groupUses([
  { target: "t1", uid: "b1", string: "see ((refuid001)) here", pageTitle: "Page A", order: 0, path: ["Parent"], refs: { refuid001: "the x" } },
], { targets: [{ kind: "region", uid: "t1", label: "Cell wall" }] });

test("the panel shows groups, pages and rows, and rows open the block", () => {
  const doc = fakeDoc();
  const opened = [];
  const handle = openWhereUsed({ doc, result: RESULT(), onOpen: (uid, o) => opened.push([uid, o.sidebar]) });
  const nodes = walk(doc.body);
  assert.equal(nodes.find((n) => n.className.includes("plexus-whereused-title")).textContent, "Used in 1 block");
  assert.equal(nodes.find((n) => n.className.includes("plexus-whereused-group")).textContent, "Cell wall (1)");
  assert.equal(nodes.find((n) => n.className === "plexus-whereused-page").textContent, "Page A");
  const row = nodes.find((n) => n.className.includes("plexus-whereused-row"));
  assert.equal(nodes.find((n) => n.className === "plexus-whereused-text").textContent, "see the x here");
  assert.equal(nodes.find((n) => n.className === "plexus-whereused-crumbs").textContent, "Parent");
  row.fire("click", { shiftKey: false });
  row.fire("click", { shiftKey: true });
  assert.deepEqual(opened, [["b1", true], ["b1", false]]);
  handle.close();
  assert.equal(doc.body.children.length, 0);
});

test("the panel says so when nothing references the target, and Escape closes it", () => {
  const doc = fakeDoc();
  openWhereUsed({ doc, result: groupUses([], { targets: [] }), onOpen() {} });
  const nodes = walk(doc.body);
  assert.equal(nodes.find((n) => n.className === "plexus-whereused-empty").textContent, "Not referenced anywhere yet");
  doc.fire("keydown", { key: "Escape" });
  assert.equal(doc.body.children.length, 0);
});

// --- command ---
test("Where used sits after Link to object and reads the graph once", async () => {
  const rows = links.commands({});
  const ids = rows.map((r) => r.id);
  assert.equal(ids[ids.indexOf("link-object") + 1], "where-used");
  assert.equal(rows.find((r) => r.id === "where-used").label, "Where used");

  const elements = [rect("a")];
  const queried = [];
  const toasts = [];
  const env = {
    need: () => ({ app: {}, drawingUid: "drawing01" }),
    selected: () => elements,
    live: () => elements,
    all: () => elements,
    toast: (m) => toasts.push(m),
    scripted: () => true,
    host: {
      regionsOf: () => [region("objreg001", AREA("a"))],
      labelSource: () => null,
      blocksReferencing: (uids) => { queried.push(uids); return [{ target: "objreg001", uid: "b1", string: "x", pageTitle: "P", order: 0 }]; },
    },
  };
  await links.commands(env).find((r) => r.id === "where-used").run();
  assert.deepEqual(queried, [["objreg001"]]);
  assert.deepEqual(toasts, ["Used in 1 block"]);
});
