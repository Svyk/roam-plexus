import assert from "node:assert/strict";
import test from "node:test";

import extension from "../src/extension.js";
import {
  CATEGORICAL, NO_DATA_COLOUR, OTHER_COLOUR, SEQUENTIAL, computeHeat, createHeatReader, heatMap, heatScale, heatValues, parseNumber, regionEntity,
} from "../src/model/heat.js";
import { createHeatRunner } from "../src/view/heat-run.js";
import { createRegionsLayer } from "../src/view/regions-layer.js";
import { viewportRectOf } from "../src/host/native.js";

// ---- scale ----

test("parseNumber strips units and thousands commas, rejects words", () => {
  assert.equal(parseNumber("12"), 12);
  assert.equal(parseNumber("3.5 CFU"), 3.5);
  assert.equal(parseNumber("40%"), 40);
  assert.equal(parseNumber("1,200 CFU/g"), 1200);
  assert.equal(parseNumber("open"), null);
  assert.equal(parseNumber(""), null);
  assert.equal(parseNumber(null), null);
});

test("heatScale: numbers with units are numeric, five YlOrRd steps, counts per step, No data last", () => {
  const scale = heatScale(["0 CFU", "10 CFU", "20 CFU", "30 CFU", "40 CFU", "40", null]);
  assert.equal(scale.kind, "numeric");
  assert.equal(scale.colourOf("0 CFU"), SEQUENTIAL[0]);
  assert.equal(scale.colourOf("40"), SEQUENTIAL[4]);
  assert.equal(scale.colourOf(null), NO_DATA_COLOUR);
  assert.deepEqual(scale.legend.map((r) => r.colour), [...SEQUENTIAL, NO_DATA_COLOUR]);
  assert.deepEqual(scale.legend.map((r) => r.count), [1, 1, 1, 1, 2, 1]);
  assert.equal(scale.legend[0].label, "0 to 8");
  assert.equal(scale.legend.at(-1).label, "No data");
});

test("heatScale: whole-number counts get whole-number steps, one per value when they fit", () => {
  const refs = heatScale([0, 2]);
  assert.deepEqual(refs.legend.map((r) => r.label), ["0", "1", "2"]);
  assert.deepEqual(refs.legend.map((r) => r.count), [1, 0, 1]);
  assert.equal(refs.colourOf(0), SEQUENTIAL[0]);
  assert.equal(refs.colourOf(2), SEQUENTIAL[4]);
  const wide = heatScale([0, 3, 12]);
  assert.deepEqual(wide.legend.map((r) => r.label), ["0 to 2", "3 to 5", "6 to 8", "9 to 11", "12"]);
  assert.ok(wide.legend.every((r) => !/\./.test(r.label)));
  assert.equal(wide.colourOf(12), SEQUENTIAL[4]);
  assert.equal(heatScale([0.5, 2.5]).legend[0].label, "0.5 to 0.9");
});

test("heatScale: one distinct number uses a single middle step", () => {
  const scale = heatScale([5, 5, 5]);
  assert.equal(scale.legend.length, 1);
  assert.equal(scale.legend[0].count, 3);
  assert.equal(scale.colourOf(5), SEQUENTIAL[2]);
});

test("heatScale: words are categorical, most frequent first, case-insensitive, rest grey", () => {
  const scale = heatScale(["Open", "open", "Closed", "Open", "Hold"]);
  assert.equal(scale.kind, "categorical");
  assert.deepEqual(scale.legend.map((r) => [r.label, r.count]), [["Open", 3], ["Closed", 1], ["Hold", 1]]);
  assert.equal(scale.colourOf("OPEN"), CATEGORICAL[0]);
  assert.equal(scale.colourOf("Closed"), CATEGORICAL[1]);
  const many = heatScale(Array.from({ length: 10 }, (_, i) => `v${i}`));
  assert.equal(many.legend.length, CATEGORICAL.length + 1);
  assert.deepEqual(many.legend.at(-1), { label: "Other", colour: OTHER_COLOUR, count: 3 });
  assert.equal(many.colourOf("v9"), OTHER_COLOUR);
});

test("heatScale: a mix of numbers and words is categorical; nulls are No data", () => {
  const scale = heatScale(["12", "open", null, ""]);
  assert.equal(scale.kind, "categorical");
  assert.equal(scale.legend.at(-1).count, 2);
  assert.equal(scale.colourOf(undefined), NO_DATA_COLOUR);
  assert.equal(heatScale([null, null]).legend.length, 1);
});

test("heatValues: a throwing reader gives null for that region only; heatMap carries fill and label", () => {
  const regions = [{ uid: "a" }, { uid: "b" }, { uid: "c" }];
  const values = heatValues(regions, (r) => { if (r.uid === "b") throw new Error("boom"); return r.uid === "a" ? "7" : "  "; });
  assert.deepEqual(values, [{ uid: "a", value: "7" }, { uid: "b", value: null }, { uid: "c", value: null }]);
  const map = heatMap(values, heatScale(values));
  assert.equal(map.get("b").fill, NO_DATA_COLOUR);
  assert.equal(map.get("b").label, "No data");
  assert.equal(map.get("a").label, "7");
});

// ---- entity resolution ----

const reg = (uid, caption) => ({ uid, string: `{{[[plexus-region]]: x}} ${caption}`, region: { kind: "area", caption } });
const kid = (uid, string, order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order });
const tree = (string, kids = [], extra = {}) => ({ ":block/string": string, ":block/children": kids, ...extra });

// pull mock: lookup [":node/title", t] or [":block/uid", u] -> raw tree
function pullOf(table) {
  const calls = [];
  const pull = (_pattern, lookup) => { calls.push(lookup.join(":")); return table[lookup.join(":")] ?? null; };
  pull.calls = calls;
  return pull;
}

test("regionEntity: a lone ref caption is that page or block, anything else is the region block", () => {
  assert.deepEqual(regionEntity(reg("r1", "[[Site 4]]")), { kind: "page", title: "Site 4" });
  assert.deepEqual(regionEntity(reg("r1", "#Site")), { kind: "page", title: "Site" });
  assert.deepEqual(regionEntity(reg("r1", "((abcdefghi))")), { kind: "block", uid: "abcdefghi" });
  assert.deepEqual(regionEntity(reg("r1", "Site 4 floor")), { kind: "self", uid: "r1" });
  assert.deepEqual(regionEntity(reg("r1", "[[A]] and [[B]]")), { kind: "self", uid: "r1" });
});

test("attrValue: a lone-ref caption reads the page's attributes", () => {
  const pull = pullOf({
    ":node/title:Site 4": tree("", [kid("k1", "Status:: Open")], { ":node/title": "Site 4" }),
    ":block/uid:r1": tree("{{[[plexus-region]]: x}} [[Site 4]]"),
  });
  const reader = createHeatReader({ pull });
  assert.equal(reader.attrValue(reg("r1", "[[Site 4]]"), "status"), "Open");
});

test("attrValue: a plain caption reads the region block's own children", () => {
  const pull = pullOf({ ":block/uid:r1": tree("{{[[plexus-region]]: x}} Hall", [kid("k1", "Status:: Hold")]) });
  assert.equal(createHeatReader({ pull }).attrValue(reg("r1", "Hall"), "Status"), "Hold");
});

test("attrValue: a page without the attribute falls back to the region block's children", () => {
  const pull = pullOf({
    ":node/title:Site 4": tree("", [kid("k1", "Owner:: Jo")], { ":node/title": "Site 4" }),
    ":block/uid:r1": tree("{{[[plexus-region]]: x}} [[Site 4]]", [kid("k2", "Status:: Closed")]),
  });
  const reader = createHeatReader({ pull });
  assert.equal(reader.attrValue(reg("r1", "[[Site 4]]"), "Status"), "Closed");
  assert.equal(reader.attrValue(reg("r1", "[[Site 4]]"), "Missing"), null);
});

test("attrValue: harcs win over outline children when the entity has them", () => {
  const harc = [{ ":harc/a": { ":node/title": "Status" }, ":harc/v": [{ ":harc/v-string": "FromHarc" }] }];
  const pull = pullOf({
    ":node/title:Site 4": tree("", [kid("k1", "Status:: FromOutline")], { ":node/title": "Site 4", ":harc/_e": harc }),
    ":block/uid:r1": tree("{{[[plexus-region]]: x}} [[Site 4]]"),
  });
  assert.equal(createHeatReader({ pull }).attrValue(reg("r1", "[[Site 4]]"), "Status"), "FromHarc");
});

test("attrNames lists the names found on the regions once", () => {
  const pull = pullOf({
    ":node/title:A": tree("", [kid("k1", "Status:: x"), kid("k2", "Zone:: y", 1)], { ":node/title": "A" }),
    ":block/uid:r1": tree("{{[[plexus-region]]: x}} [[A]]"),
    ":block/uid:r2": tree("{{[[plexus-region]]: x}} Hall", [kid("k3", "status:: z"), kid("k4", "Risk:: 1", 1)]),
  });
  assert.deepEqual(createHeatReader({ pull }).attrNames([reg("r1", "[[A]]"), reg("r2", "Hall")]), ["Status", "Zone", "Risk"]);
});

// ---- references ----

test("refCounts: one query per entity kind for all regions, region blocks excluded, missing rows are 0", () => {
  const queries = [];
  const q = (query, ...args) => {
    queries.push({ query, args });
    if (query.includes(":node/title")) return [["Site 4", 6], ["Site 5", 2]];
    return [["abcdefghi", 3]];
  };
  const entries = [reg("r1", "[[Site 4]]"), reg("r2", "[[Site 5]]"), reg("r3", "[[Site 9]]"), reg("r4", "((abcdefghi))"), reg("r5", "Hall"), reg("r6", "[[Site 4]]")];
  const counts = createHeatReader({ pull: () => null, q }).refCounts(entries);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0].args[0].sort(), ["Site 4", "Site 5", "Site 9"]);
  assert.deepEqual(queries[1].args[0].sort(), ["abcdefghi", "r5"]);
  assert.match(queries[0].query, /starts-with\? \?bs "\{\{\[\[plexus-region\]\]"/);
  assert.deepEqual([...counts], [["r1", 6], ["r2", 2], ["r3", 0], ["r4", 3], ["r5", 0], ["r6", 6]]);
});

test("refCounts: days adds an :edit/time window computed from now", () => {
  const queries = [];
  const q = (query, ...args) => { queries.push({ query, args }); return []; };
  const now = 1_000_000_000_000;
  createHeatReader({ pull: () => null, q, now: () => now }).refCounts([reg("r1", "[[Site 4]]")], { days: 7 });
  assert.match(queries[0].query, /\[\?b :edit\/time \?e\] \[\(> \?e \?since\)\]/);
  assert.equal(queries[0].args[1], now - 7 * 86400000);
  queries.length = 0;
  createHeatReader({ pull: () => null, q }).refCounts([reg("r1", "[[Site 4]]")], { days: null });
  assert.doesNotMatch(queries[0].query, /edit\/time/);
  assert.equal(queries[0].args.length, 1);
});

test("20 regions coloured by references: one query, well under 500 ms", () => {
  let calls = 0;
  const q = (query) => { calls += 1; return query.includes(":node/title") ? Array.from({ length: 20 }, (_, i) => [`Site ${i}`, i]) : []; };
  const entries = Array.from({ length: 20 }, (_, i) => reg(`r${i}`, `[[Site ${i}]]`));
  const started = Date.now();
  const result = computeHeat(entries, { by: "refs" }, createHeatReader({ pull: () => null, q }));
  const ms = Date.now() - started;
  assert.equal(calls, 1);
  assert.ok(ms < 500, `took ${ms} ms`);
  assert.equal(result.map.size, 20);
  assert.equal(result.title, "References");
});

test("computeHeat by references: a failing query paints every region grey", () => {
  const result = computeHeat([reg("r1", "[[A]]")], { by: "refs", days: 3 }, createHeatReader({ pull: () => null, q: () => { throw new Error("no"); } }));
  assert.equal(result.map.get("r1").fill, NO_DATA_COLOUR);
  assert.equal(result.title, "References, last 3 days");
});

// ---- layer ----

function fakeNode(tag = "div") {
  return {
    tag, children: [], listeners: {}, className: "", style: {}, textContent: "", title: "", attrs: {}, parentNode: null,
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...c) { for (const x of c) { x.parentNode = this; this.children.push(x); } },
    insertBefore(node, ref) { node.parentNode = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, node); },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    fire(t, e = {}) { const ev = { stopPropagation() {}, preventDefault() {}, ...e }; for (const f of [...(this.listeners[t] || [])]) f(ev); return ev; },
  };
}

const rect = (id, x, y) => ({ id, type: "rectangle", x, y, width: 50, height: 40, angle: 0, version: 1, isDeleted: false });
const area = (uid, ids, caption = "") => ({ uid, string: `s-${uid}`, region: { kind: "area", ids, pad: 0, caption } });

function layerSetup({ regions } = {}) {
  const body = fakeNode("body");
  const doc = Object.assign(fakeNode("doc"), { body, defaultView: {}, createElement: (t) => fakeNode(t), createElementNS: (_n, t) => fakeNode(t) });
  const frames = [];
  const raf = (cb) => { frames.push(cb); return frames.length; };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 },
    elements: [rect("a", 100, 100), rect("b", 300, 300)],
    updates: 0,
    updateScene() { this.updates += 1; },
    getSceneElementsIncludingDeleted() { return this.elements; },
  };
  const list = { v: regions ?? [area("R1", ["a"]), area("R2", ["b"]), { uid: "I1", string: "s", region: { kind: "imgrect", el: "a", f: [0, 0, 1, 1] } }] };
  const host = { regionsOf: () => list.v, labelSource: () => null };
  const native = { viewportRectOf, subscribeViewport: () => () => {} };
  const containerEl = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }) };
  const clock = { t: 1000 };
  const layer = createRegionsLayer({ doc, app, containerEl, host, drawingUid: "DRAW", native, raf, caf() {}, now: () => clock.t });
  const root = () => body.children.find((c) => /plexus-regions-layer/.test(c.className));
  const svg = () => root()?.children[0].children.find((c) => c.tag === "svg");
  const fills = () => svg().children.filter((c) => c.attrs.class === "plexus-region-heat");
  const outlines = () => svg().children.filter((c) => c.attrs.class === "plexus-region-outline");
  const legend = () => root().children.find((c) => c.className === "plexus-regions-legend");
  return { layer, app, root, svg, fills, outlines, legend, frames, list, clock, doc };
}

test("setHeat draws a translucent fill under each drawn region's outline and leaves the scene alone", () => {
  const s = layerSetup();
  s.layer.show();
  s.layer.setHeat(new Map([["R1", { fill: "#fd8d3c", label: "40" }], ["R2", { fill: "#ffffb2", label: "2" }], ["I1", { fill: "#000", label: "x" }]]), { title: "Count", rows: [{ label: "40", colour: "#fd8d3c", count: 1 }] });
  assert.equal(s.fills().length, 2);
  assert.deepEqual(s.fills().map((f) => f.attrs.fill), ["#fd8d3c", "#ffffb2"]);
  assert.equal(s.fills()[0].attrs["fill-opacity"], "0.35");
  assert.equal(s.fills()[0].attrs["pointer-events"], "none");
  assert.equal(s.fills()[0].attrs.width, "50");
  const kids = s.svg().children;
  assert.ok(kids.indexOf(s.fills()[0]) < kids.indexOf(s.outlines()[0]), "fill sits under its outline");
  assert.equal(s.app.updates, 0);
});

test("setHeat(null) restores the layer exactly: no fills, no legend", () => {
  const s = layerSetup();
  s.layer.show();
  const before = s.svg().children.length;
  s.layer.setHeat(new Map([["R1", { fill: "#fd8d3c", label: "40" }]]), { title: "T", rows: [{ label: "a", colour: "#fff", count: 1 }] });
  assert.ok(s.legend());
  s.layer.setHeat(null);
  assert.equal(s.fills().length, 0);
  assert.equal(s.svg().children.length, before);
  assert.equal(s.legend(), undefined);
});

test("the legend lists colour, label and count, and the cross turns heat off through onClose", () => {
  const s = layerSetup();
  s.layer.show();
  let closed = 0;
  s.layer.setHeat(new Map([["R1", { fill: "#66c2a5", label: "Open" }]]), {
    title: "Status", rows: [{ label: "Open", colour: "#66c2a5", count: 3 }, { label: "No data", colour: "#d9d9d9", count: 1 }], onClose: () => { closed += 1; },
  });
  const legend = s.legend();
  assert.equal(legend.children[0].children[0].textContent, "Status");
  const rows = legend.children.slice(1);
  assert.deepEqual(rows.map((r) => [r.children[0].style.backgroundColor, r.children[1].textContent, r.children[2].textContent]), [["#66c2a5", "Open", "3"], ["#d9d9d9", "No data", "1"]]);
  legend.children[0].children[1].fire("click");
  assert.equal(closed, 1);
});

test("a fill follows a moved region and survives hide and show", () => {
  const s = layerSetup();
  s.layer.show();
  s.layer.setHeat(new Map([["R1", { fill: "#fd8d3c", label: "1" }]]), { title: "T", rows: [{ label: "a", colour: "#fff", count: 1 }] });
  s.app.elements = [rect("a", 150, 160), rect("b", 300, 300)];
  s.layer.refresh();
  assert.equal(s.fills().length, 1);
  assert.equal(s.fills()[0].attrs.x, s.outlines()[0].attrs.x);
  assert.equal(s.fills()[0].attrs.y, s.outlines()[0].attrs.y);
  s.layer.hide();
  assert.equal(s.root(), undefined);
  s.layer.show();
  assert.equal(s.fills().length, 1);
  assert.ok(s.legend());
});

test("a changed region list asks the heat for a re-read once, not on every frame", () => {
  const s = layerSetup();
  s.layer.show();
  let refreshes = 0;
  s.layer.setHeat(new Map([["R1", { fill: "#fd8d3c", label: "1" }]]), { title: "T", rows: [{ label: "a", colour: "#fff", count: 1 }], onRefresh: () => { refreshes += 1; } });
  s.clock.t += 4000;
  s.layer.refresh();
  assert.equal(refreshes, 0);
  s.list.v = [...s.list.v, area("R3", ["b"])];
  s.layer.refresh();
  assert.equal(refreshes, 1);
  s.layer.refresh();
  assert.equal(refreshes, 1);
});

// ---- runner ----

test("runner: colours from a form choice, a second run turns it off, the choice is remembered per drawing", async () => {
  const s = layerSetup();
  s.layer.show();
  const shown = [];
  const forms = [];
  const pull = pullOf({
    ":block/uid:R1": tree("s-R1", [kid("k1", "Status:: Open")]),
    ":block/uid:R2": tree("s-R2", [kid("k2", "Status:: Closed")]),
  });
  const host = { regionsOf: () => [area("R1", ["a"]), area("R2", ["b"])] };
  const answers = [{ by: "attr", name: "Status", days: "" }];
  const openForm = (spec) => {
    forms.push(spec);
    const values = answers.shift() ?? { by: "attr", name: "Status", days: "" };
    queueMicrotask(() => { spec.onSubmit(values); spec.onClose(); });
    return {};
  };
  const runner = createHeatRunner({
    doc: s.doc, api: { data: { pull, q: () => [] } }, host, getLayer: () => s.layer, getDrawingUid: () => "DRAW", toaster: { show: (m) => shown.push(m) }, openForm,
  });
  await runner.run();
  assert.equal(s.fills().length, 2);
  assert.notEqual(s.fills()[0].attrs.fill, s.fills()[1].attrs.fill);
  assert.equal(runner.isActive(), true);
  await runner.run();
  assert.equal(s.fills().length, 0);
  assert.equal(runner.isActive(), false);
  answers.push({ by: "attr", name: "Status", days: "" });
  await runner.run();
  assert.equal(forms.at(-1).fields.find((f) => f.key === "name").value, "Status");
  assert.equal(forms.at(-1).fields.find((f) => f.key === "by").value, "attr");
  runner.stop();
  assert.equal(s.fills().length, 0);
});

test("runner: the attribute name field starts on the first name found on the regions", async () => {
  const s = layerSetup();
  s.layer.show();
  const pull = pullOf({ ":block/uid:R1": tree("s-R1", [kid("k1", "Status:: Open")]) });
  const host = { regionsOf: () => [area("R1", ["a"])] };
  let spec = null;
  const openForm = (f) => { spec = f; queueMicrotask(() => f.onClose()); return {}; };
  const runner = createHeatRunner({ doc: s.doc, api: { data: { pull, q: () => [] } }, host, getLayer: () => s.layer, getDrawingUid: () => "DRAW", toaster: { show() {} }, openForm });
  await runner.run();
  assert.equal(spec.fields.find((f) => f.key === "name").value, "Status");
});

test("runner: Escape turns heat off; an empty attribute name is refused in the form", async () => {
  const s = layerSetup();
  s.layer.show();
  const pull = pullOf({});
  const host = { regionsOf: () => [area("R1", ["a"])] };
  let submit = null;
  const openForm = (spec) => { submit = spec; queueMicrotask(() => { try { spec.onSubmit({ by: "attr", name: " ", days: "" }); } catch (error) { submit.error = error.message; } spec.onClose(); }); return {}; };
  const runner = createHeatRunner({ doc: s.doc, api: { data: { pull, q: () => [] } }, host, getLayer: () => s.layer, getDrawingUid: () => "DRAW", toaster: { show() {} }, openForm });
  await runner.run();
  assert.equal(submit.error, "Enter an attribute name");
  assert.equal(runner.isActive(), false);
  const openOk = (spec) => { queueMicrotask(() => { spec.onSubmit({ by: "refs", name: "", days: "30" }); spec.onClose(); }); return {}; };
  const runner2 = createHeatRunner({ doc: s.doc, api: { data: { pull, q: () => [["r", 1]] } }, host, getLayer: () => s.layer, getDrawingUid: () => "DRAW", toaster: { show() {} }, openForm: openOk });
  await runner2.run();
  assert.equal(s.fills().length, 1);
  s.doc.fire("keydown", { key: "Escape" });
  assert.equal(s.fills().length, 0);
  assert.equal(runner2.isActive(), false);
});

// ---- commands ----

test("the command list has Colour regions by and Stop colouring regions, interactive, next to Filter regions by tag", async () => {
  const callbacks = new Map();
  const api = {
    settings: { canSet: true, get: () => null, set: async () => null, panel: { create: async () => null } },
    ui: { commandPalette: { addCommand: async ({ label, callback }) => { callbacks.set(label, callback); }, removeCommand: async () => null } },
  };
  let captured = null;
  const cleanup = await extension.onload({ extensionAPI: api, extension: { version: "t" }, openCommandList: (o) => { captured = o; return { close() {} }; } });
  try {
    callbacks.get("Plexus: Commands…")();
    const labels = captured.commands.filter((c) => !c.pack).map((c) => c.label);
    const at = labels.indexOf("Filter regions by tag");
    assert.equal(labels[at + 1], "Colour regions by…");
    assert.equal(labels[at + 2], "Stop colouring regions");
    const rows = captured.commands.filter((c) => c.id === "heatRegions" || c.id === "heatRegionsOff");
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.equal(row.interactive, true);
      assert.equal(row.group, "Regions");
      assert.ok(row.hint && row.keywords.length);
    }
  } finally {
    await cleanup();
  }
});
