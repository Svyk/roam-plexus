import assert from "node:assert/strict";
import test from "node:test";

import {
  classifyDateDelta, computeDateBadges, createDateBadgeReader, extractCardTarget, inkFor, isTargetDone, itemBoxes,
  localDayDelta, parseDateValue, summaryText,
} from "../src/model/date-badges.js";
import { createDateBadgesLayer } from "../src/view/date-badges-layer.js";
import * as pack from "../src/packs/datebadges.js";
import { viewportRectOf } from "../src/host/native.js";

const NOW = new Date(2026, 11, 13, 15, 30); // December 13th, 2026, 15:30 local

// ---- parsing ----

test("parseDateValue reads Roam daily titles, refs, ISO, US and short dates as whole local days", () => {
  assert.equal(parseDateValue("December 10th, 2026", NOW).daysDelta, -3);
  assert.equal(parseDateValue("[[December 13th, 2026]]", NOW).daysDelta, 0);
  assert.equal(parseDateValue("2026-12-17", NOW).daysDelta, 4);
  assert.equal(parseDateValue("12/20/2026", NOW).daysDelta, 7);
  assert.equal(parseDateValue("Jan 2, 2027", NOW).iso, "2027-01-02");
  assert.equal(parseDateValue("2026-12-17", NOW).iso, "2026-12-17");
  assert.equal(parseDateValue("", NOW), null);
  assert.equal(parseDateValue("someday", NOW), null);
  assert.equal(parseDateValue("2026-02-30", NOW), null);
});

test("parseDateValue finds a daily ref inside longer text and reads epoch ms (:edit/time)", () => {
  assert.equal(parseDateValue("ship by [[December 15th, 2026]] latest", NOW).daysDelta, 2);
  const edited = new Date(2026, 11, 1, 23, 59).getTime();
  assert.equal(parseDateValue(edited, NOW).daysDelta, -12);
  assert.equal(parseDateValue(String(edited), NOW).daysDelta, -12);
});

test("localDayDelta is calendar days: time of day and DST never move it", () => {
  const lateNight = new Date(2026, 2, 8, 23, 59);
  assert.equal(localDayDelta(2026, 3, 9, lateNight), 1);
  const earlyMorning = new Date(2026, 10, 1, 0, 1);
  assert.equal(localDayDelta(2026, 11, 2, earlyMorning), 1);
  assert.equal(localDayDelta(2026, 12, 13, new Date(2026, 11, 13, 0, 0)), 0);
  assert.equal(localDayDelta(2026, 12, 13, new Date(2026, 11, 13, 23, 59)), 0);
});

// ---- classification ----

test("countdown: overdue red, today orange, soon gold, upcoming green", () => {
  assert.deepEqual(classifyDateDelta(-3), { state: "overdue", colour: "#e03131", text: "3d overdue" });
  assert.deepEqual(classifyDateDelta(0), { state: "today", colour: "#f08c00", text: "Today" });
  assert.deepEqual(classifyDateDelta(4), { state: "soon", colour: "#fab005", text: "in 4d" });
  assert.deepEqual(classifyDateDelta(7), { state: "soon", colour: "#fab005", text: "in 7d" });
  assert.deepEqual(classifyDateDelta(8), { state: "upcoming", colour: "#2f9e44", text: "in 8d" });
  assert.equal(classifyDateDelta(3, { soonDays: 2 }).state, "upcoming");
  assert.deepEqual(classifyDateDelta(null), { state: "none", colour: "#d9d9d9", text: "No date" });
});

test("done is never overdue", () => {
  assert.deepEqual(classifyDateDelta(-30, { done: true }), { state: "done", colour: "#868e96", text: "Done" });
  assert.equal(classifyDateDelta(null, { done: true }).state, "done");
});

test("age mode: today, recent, aging, stale, future", () => {
  const age = (d) => classifyDateDelta(d, { mode: "age", soonDays: 7 });
  assert.deepEqual(age(0), { state: "today", colour: "#2f9e44", text: "Today" });
  assert.deepEqual(age(-7), { state: "recent", colour: "#2f9e44", text: "7d ago" });
  assert.deepEqual(age(-8), { state: "aging", colour: "#fab005", text: "8d ago" });
  assert.deepEqual(age(-28), { state: "aging", colour: "#fab005", text: "28d ago" });
  assert.deepEqual(age(-29), { state: "stale", colour: "#f08c00", text: "29d ago" });
  assert.deepEqual(age(5), { state: "future", colour: "#1971c2", text: "in 5d" });
});

test("pill ink: dark on gold and no-date grey, white elsewhere", () => {
  assert.equal(inkFor("#fab005"), "#212529");
  assert.equal(inkFor("#d9d9d9"), "#212529");
  for (const c of ["#e03131", "#f08c00", "#2f9e44", "#868e96", "#1971c2"]) assert.equal(inkFor(c), "#ffffff");
});

// ---- targets and done ----

test("extractCardTarget: embed, back, link, own text and bound text", () => {
  assert.deepEqual(extractCardTarget({ id: "a", type: "rectangle", customData: { plexus: { embed: "((abcdefghi))" } } }), { kind: "block", uid: "abcdefghi" });
  assert.deepEqual(extractCardTarget({ id: "b", type: "rectangle", customData: { plexus: { embed: "[[Launch]]" } } }), { kind: "page", title: "Launch" });
  assert.deepEqual(extractCardTarget({ id: "c", type: "rectangle", customData: { plexus: { back: { uid: "zyxwvutsr" } } } }), { kind: "block", uid: "zyxwvutsr" });
  assert.deepEqual(extractCardTarget({ id: "c2", type: "rectangle", customData: { plexus: { back: "((zyxwvutsq))" } } }), { kind: "block", uid: "zyxwvutsq" });
  assert.deepEqual(extractCardTarget({ id: "d", type: "rectangle", link: "((qwertyuio))" }), { kind: "block", uid: "qwertyuio" });
  assert.deepEqual(extractCardTarget({ id: "d2", type: "rectangle", link: "https://roamresearch.com/#/app/g/page/qwertyuip" }), { kind: "block", uid: "qwertyuip" });
  assert.deepEqual(extractCardTarget({ id: "e", type: "text", text: "[[Project X]]" }), { kind: "page", title: "Project X" });
  const box = { id: "f", type: "rectangle" };
  const label = { id: "t", type: "text", containerId: "f", text: "((asdfghjkl))" };
  assert.deepEqual(extractCardTarget(box, [box, label]), { kind: "block", uid: "asdfghjkl" });
  assert.equal(extractCardTarget({ id: "g", type: "rectangle", link: "https://example.com" }), null);
  assert.equal(extractCardTarget({ id: "h", type: "text", text: "plain words [[A]]" }), null);
  assert.equal(extractCardTarget({ id: "i", type: "rectangle", isDeleted: true, link: "((qwertyuio))" }), null);
});

test("isTargetDone: DONE macro or a finished Status / BT_attrStatus", () => {
  assert.equal(isTargetDone([], "{{[[DONE]]}} ship it"), true);
  assert.equal(isTargetDone([], "{{DONE}} ship it"), true);
  assert.equal(isTargetDone([], "{{[[TODO]]}} ship it"), false);
  assert.equal(isTargetDone([{ name: "Status", values: [{ text: "Completed" }] }], ""), true);
  assert.equal(isTargetDone([{ name: "BT_attrStatus", values: [{ text: "[[resolved]]" }] }], ""), true);
  assert.equal(isTargetDone([{ name: "Status", values: [{ text: "Open" }] }], ""), false);
});

// ---- reader ----

const kid = (uid, string, order = 0) => ({ ":block/uid": uid, ":block/string": string, ":block/order": order });
const tree = (string, kids = [], extra = {}) => ({ ":block/string": string, ":block/children": kids, ...extra });

// One pull for both the attribute tree and the plain [:block/string :edit/time] read. Records every call.
function graph(table) {
  const calls = [];
  const pull = (pattern, lookup) => { calls.push([pattern, lookup.join(":")]); return table[lookup.join(":")] ?? null; };
  const q = () => [];
  return { pull, q, calls };
}

test("reader: Due falls back to BT_attrDue, read only", () => {
  const g = graph({
    ":block/uid:TASK00001": tree("{{[[TODO]]}} write report", [kid("k1", "BT_attrDue:: [[December 10th, 2026]]")]),
  });
  const reader = createDateBadgeReader(g);
  const got = reader.dateOf({ uid: "TASK00001" }, null, "Due", NOW);
  assert.equal(got.parsed.daysDelta, -3);
  assert.equal(got.done, false);
  assert.ok(g.calls.every(([pattern]) => typeof pattern === "string" && !/transact|create|update|delete/i.test(pattern)));
});

test("reader: target first, then the region block; :edit/time for Edited", () => {
  const edited = new Date(2026, 11, 3, 10, 0).getTime();
  const g = graph({
    ":node/title:Launch": tree(null, [kid("k1", "Owner:: [[Ana]]")], { ":node/title": "Launch", ":edit/time": edited }),
    ":block/uid:REGION001": tree("{{[[plexus-region]]: x}} [[Launch]]", [kid("k2", "Due:: 2026-12-14")]),
  });
  const reader = createDateBadgeReader(g);
  assert.equal(reader.dateOf({ title: "Launch" }, "REGION001", "Due", NOW).parsed.daysDelta, 1);
  assert.equal(reader.dateOf({ title: "Launch" }, "REGION001", "Edited", NOW).parsed.daysDelta, -10);
  assert.equal(reader.dateOf({ title: "Launch" }, "REGION001", ":edit/time", NOW).parsed.daysDelta, -10);
});

test("reader: discoverDateAttrs lists only attributes whose values parse as dates", () => {
  const g = graph({
    ":block/uid:A00000001": tree("a", [kid("k1", "Due:: [[December 20th, 2026]]"), kid("k2", "Owner:: [[Ana]]"), kid("k3", "Started:: 2026-11-01")]),
    ":block/uid:B00000001": tree("b", [kid("k4", "Review:: 12/01/2026"), kid("k5", "Due:: tomorrow-ish")]),
  });
  const reader = createDateBadgeReader(g);
  assert.deepEqual(reader.discoverDateAttrs([{ uid: "A00000001" }, { uid: "B00000001" }], NOW), ["Due", "Started", "Review"]);
});

// ---- compute ----

const rect = (id, x, y, extra = {}) => ({ id, type: "rectangle", x, y, width: 50, height: 40, angle: 0, version: 1, isDeleted: false, ...extra });
const area = (uid, ids, caption = "") => ({ uid, string: `{{[[plexus-region]]: x}} ${caption}`, region: { kind: "area", ids, pad: 0, caption } });

function fixture(base = NOW) {
  const ymd = (n) => {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const elements = [
    rect("a", 100, 100),
    rect("b", 300, 300),
    rect("c", 600, 100, { customData: { plexus: { embed: "((CARD00001))" } } }),
    rect("d", 600, 300, { link: "((CARD00002))" }),
    rect("e", 900, 100, { customData: { plexus: { embed: "((CARD00003))" } } }),
    rect("dup", 100, 100, { customData: { plexus: { embed: "((REGTGT001))" } } }),
  ];
  const regions = [
    area("R1", ["a"], "((REGTGT001))"),
    area("R2", ["b"], "plain caption"),
    area("R3", ["missing"], ""),
    { uid: "I1", string: "s", region: { kind: "imgrect", el: "a", f: [0, 0, 1, 1] } },
  ];
  const g = graph({
    ":block/uid:REGTGT001": tree("target", [kid("k1", `Due:: ${ymd(-3)}`)]),
    ":block/uid:R2": tree("{{[[plexus-region]]: x}} plain caption", [kid("k2", `Due:: ${ymd(0)}`)]),
    ":block/uid:CARD00001": tree("{{[[DONE]]}} filed", [kid("k3", `BT_attrDue:: ${ymd(-12)}`)]),
    ":block/uid:CARD00002": tree("card two", [kid("k4", `Due:: ${ymd(17)}`)]),
    ":block/uid:CARD00003": tree("no date here", []),
  });
  return { elements, regions, g };
}

test("computeDateBadges: regions and cards, done card never overdue, undated counted as none, duplicate card dropped", () => {
  const { elements, regions, g } = fixture();
  const out = computeDateBadges({ regions, elements, appState: {}, reader: createDateBadgeReader(g), options: { now: NOW } });
  const byId = Object.fromEntries(out.items.map((it) => [it.id, it]));
  assert.deepEqual(Object.keys(byId).sort(), ["R1", "R2", "el:c", "el:d"]);
  assert.equal(byId.R1.state, "overdue");
  assert.equal(byId.R1.text, "3d overdue");
  assert.deepEqual(byId.R1.bbox, [100, 100, 150, 140]);
  assert.deepEqual(byId.R1.elementIds, ["a"]);
  assert.equal(byId.R2.state, "today");
  assert.equal(byId["el:c"].state, "done");
  assert.equal(byId["el:c"].text, "Done");
  assert.equal(byId["el:d"].state, "upcoming");
  assert.equal(byId["el:d"].kind, "card");
  assert.deepEqual(byId["el:d"].bbox, [600, 300, 650, 340]);
  assert.deepEqual(out.summary, { overdue: 1, today: 1, soon: 0, upcoming: 1, done: 1, none: 1, total: 5 });
  assert.deepEqual(out.legend.rows.map((r) => [r.state, r.count]), [["overdue", 1], ["today", 1], ["upcoming", 1], ["done", 1], ["none", 1]]);
  assert.equal(out.legend.title, "Due");
  assert.equal(summaryText(out.summary), "1 overdue · 1 today · 0 due soon (1 upcoming, 1 done)");
});

test("computeDateBadges: scope flags, age mode title, itemBoxes follows a moved card", () => {
  const { elements, regions, g } = fixture();
  const reader = createDateBadgeReader(g);
  const regionsOnly = computeDateBadges({ regions, elements, reader, options: { now: NOW, includeCards: false } });
  assert.ok(regionsOnly.items.every((it) => it.kind === "region"));
  const cardsOnly = computeDateBadges({ regions, elements, reader, options: { now: NOW, includeRegions: false } });
  assert.ok(cardsOnly.items.every((it) => it.kind === "card"));
  assert.ok(cardsOnly.items.some((it) => it.id === "el:dup"), "without regions the card is not a duplicate");
  const age = computeDateBadges({ regions, elements, reader, options: { now: NOW, mode: "age" } });
  assert.equal(age.legend.title, "Days since: Due");
  const moved = elements.map((el) => (el.id === "d" ? { ...el, x: 700 } : el));
  const boxes = itemBoxes(cardsOnly.items, { regions, elements: moved, appState: {} });
  assert.deepEqual(boxes.get("el:d"), [700, 300, 750, 340]);
});

// ---- layer ----

function fakeNode(tag = "div") {
  return {
    tag, children: [], listeners: {}, className: "", style: {}, textContent: "", title: "", attrs: {}, parentNode: null, type: "",
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...c) { for (const x of c) { if (x.parentNode) x.remove(); x.parentNode = this; this.children.push(x); } },
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); },
    fire(t, e = {}) { const ev = { stopPropagation() {}, preventDefault() {}, ...e }; for (const f of [...(this.listeners[t] || [])]) f(ev); return ev; },
  };
}

const countListeners = (node) => Object.values(node.listeners).reduce((n, l) => n + l.length, 0) + node.children.reduce((n, c) => n + countListeners(c), 0);
const find = (node, pred) => (pred(node) ? node : node.children.map((c) => find(c, pred)).find(Boolean) ?? null);
const findAll = (node, pred, out = []) => { if (pred(node)) out.push(node); for (const c of node.children) findAll(c, pred, out); return out; };

function layerEnv() {
  const body = fakeNode("body");
  const doc = Object.assign(fakeNode("doc"), { body, defaultView: {}, createElement: (t) => fakeNode(t), createElementNS: (_n, t) => fakeNode(t) });
  const frames = [];
  const subs = { live: 0 };
  const native = {
    viewportRectOf,
    subscribeViewport: (_app, cb) => { subs.live += 1; subs.cb = cb; return () => { subs.live -= 1; }; },
    zoomTo: () => {},
  };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 2 }, offsetLeft: 0, offsetTop: 0, theme: "light" },
    elements: [],
    updates: [],
    updateScene(u) { this.updates.push(u); },
    getSceneElementsIncludingDeleted() { return this.elements; },
  };
  const containerEl = { getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600 }) };
  return { body, doc, frames, subs, native, app, containerEl, raf: (cb) => { frames.push(cb); return frames.length; } };
}

const item = (id, state, colour, text, bbox, extra = {}) => ({ id, kind: "region", label: id, bbox, state, colour, ink: inkFor(colour), text, iso: "2026-12-10", elementIds: [], ...extra });

test("layer: outlines, pills at the top-right, legend with Refresh and ×; inverse zoom on the stage", () => {
  const e = layerEnv();
  const selected = [];
  let refreshed = 0;
  const layer = createDateBadgesLayer({ doc: e.doc, app: e.app, containerEl: e.containerEl, native: e.native, raf: e.raf, caf() {}, onSelect: (it) => selected.push(it.id), onRefresh: () => { refreshed += 1; } });
  layer.update({
    items: [item("R1", "overdue", "#e03131", "3d overdue", [100, 100, 150, 140]), item("R2", "soon", "#fab005", "in 4d", [300, 300, 350, 340])],
    legend: { title: "Due", rows: [{ state: "overdue", label: "Overdue", colour: "#e03131", count: 1 }, { state: "soon", label: "Due soon", colour: "#fab005", count: 1 }] },
  });
  const root = e.body.children[0];
  assert.match(root.className, /plexus-portal plexus-date-badges/);
  const outlines = findAll(root, (n) => n.attrs.class === "plexus-date-badges-outline");
  assert.equal(outlines.length, 2);
  assert.equal(outlines[0].attrs.stroke, "#e03131");
  assert.equal(outlines[0].attrs["fill-opacity"], "0.08");
  const pills = findAll(root, (n) => /plexus-date-badges-pill/.test(n.className));
  assert.deepEqual(pills.map((p) => p.textContent), ["3d overdue", "in 4d"]);
  assert.equal(pills[0].style.left, "150px");
  assert.equal(pills[0].style.top, "100px");
  assert.equal(pills[0].style.color, "#ffffff");
  assert.equal(pills[1].style.color, "#212529");
  const stage = find(root, (n) => n.className === "plexus-date-badges-stage");
  assert.equal(stage.style["--plexus-inv-zoom"], "0.5");
  pills[0].fire("click");
  assert.deepEqual(selected, ["R1"]);
  const legend = find(root, (n) => n.className === "plexus-date-badges-legend");
  assert.equal(findAll(legend, (n) => n.className === "plexus-date-badges-legend-row").length, 2);
  find(legend, (n) => n.className === "plexus-date-badges-refresh").fire("click");
  assert.equal(refreshed, 1);
  assert.equal(e.app.updates.length, 0, "the layer never touches the scene");
  layer.dispose();
});

test("layer: update keeps nodes, drops removed items; dark theme class", () => {
  const e = layerEnv();
  e.app.state.theme = "dark";
  const layer = createDateBadgesLayer({ doc: e.doc, app: e.app, containerEl: e.containerEl, native: e.native, raf: e.raf, caf() {} });
  layer.update({ items: [item("R1", "today", "#f08c00", "Today", [0, 0, 10, 10]), item("R2", "today", "#f08c00", "Today", [20, 0, 30, 10])], legend: null });
  const root = e.body.children[0];
  assert.match(root.className, /plexus-date-badges--dark/);
  const first = findAll(root, (n) => /plexus-date-badges-pill/.test(n.className))[0];
  layer.update({ items: [item("R1", "overdue", "#e03131", "1d overdue", [0, 0, 10, 10])], legend: null });
  const pills = findAll(root, (n) => /plexus-date-badges-pill/.test(n.className));
  assert.equal(pills.length, 1);
  assert.equal(pills[0], first);
  assert.equal(pills[0].textContent, "1d overdue");
  layer.dispose();
});

test("layer: Escape and × remove every node, listener and viewport subscription", () => {
  for (const how of ["escape", "close", "dispose"]) {
    const e = layerEnv();
    let closed = 0;
    const layer = createDateBadgesLayer({ doc: e.doc, app: e.app, containerEl: e.containerEl, native: e.native, raf: e.raf, caf() {}, onClose: () => { closed += 1; }, onRefresh: () => {} });
    layer.update({ items: [item("R1", "overdue", "#e03131", "3d overdue", [100, 100, 150, 140])], legend: { title: "Due", rows: [{ state: "overdue", label: "Overdue", colour: "#e03131", count: 1 }] } });
    assert.equal(e.subs.live, 1);
    assert.equal(e.doc.listeners.keydown.length, 1);
    const root = e.body.children[0];
    if (how === "escape") e.doc.fire("keydown", { key: "Escape" });
    else if (how === "close") find(root, (n) => n.className === "plexus-date-badges-close").fire("click");
    else layer.dispose();
    assert.equal(e.body.children.length, 0, how);
    assert.equal(e.subs.live, 0, how);
    assert.equal(e.doc.listeners.keydown.length, 0, how);
    assert.equal(countListeners(root), 0, `${how}: no listener left on removed nodes`);
    assert.equal(closed, how === "dispose" ? 0 : 1, how);
    assert.equal(layer.visible(), false);
  }
});

test("layer: a scene change re-boxes items through geometry (no graph read) on the next frame", () => {
  const e = layerEnv();
  let calls = 0;
  const layer = createDateBadgesLayer({
    doc: e.doc, app: e.app, containerEl: e.containerEl, native: e.native, raf: e.raf, caf() {},
    geometry: (items) => { calls += 1; return new Map(items.map((it) => [it.id, [200, 200, 260, 240]])); },
  });
  layer.update({ items: [item("R1", "overdue", "#e03131", "3d overdue", [100, 100, 150, 140])], legend: null });
  e.subs.cb();
  e.frames.shift()();
  assert.equal(calls, 0, "same scene: no re-box");
  e.app.elements = [{ id: "x", version: 5 }];
  e.subs.cb();
  e.frames.shift()();
  assert.equal(calls, 1);
  const pill = findAll(e.body.children[0], (n) => /plexus-date-badges-pill/.test(n.className))[0];
  assert.equal(pill.style.left, "260px");
  layer.dispose();
});

// ---- pack ----

function packEnv({ answers = [] } = {}) {
  const { elements, regions, g } = fixture(new Date());
  const e = layerEnv();
  e.app.elements = elements;
  const toasts = [];
  const writes = [];
  const closers = new Set();
  const selects = [];
  const ed = { app: e.app, drawingUid: "DRAW", el: null };
  const env = {
    doc: e.doc,
    host: { regionsOf: () => regions },
    api: {
      data: {
        pull: g.pull,
        q: g.q,
        block: { create: () => writes.push("create"), update: () => writes.push("update"), delete: () => writes.push("delete") },
      },
    },
    need: () => ed,
    editor: () => ed,
    toast: (m, o) => toasts.push([m, o?.kind ?? null]),
    form: async (spec) => { env.lastForm = spec; const a = answers.shift(); return a == null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a }; },
    select: (_ed, ids) => { selects.push([...ids]); return true; },
    onEditorClose: (cb) => { closers.add(cb); return () => closers.delete(cb); },
    apply: () => writes.push("apply"),
    insert: () => writes.push("insert"),
    scripted: () => true,
  };
  const run = (cmdId) => pack.commands(env).find((c) => c.id === cmdId).run();
  return { env, run, toasts, writes, closers, selects, e, ed };
}

test("pack: ids, group, three commands with when any and hints", () => {
  assert.equal(pack.id, "datebadges");
  assert.equal(pack.group, "Regions");
  const rows = pack.commands({});
  assert.deepEqual(rows.map((r) => r.id), ["show", "hide", "summary"]);
  assert.deepEqual(rows.map((r) => r.label), ["Date badges…", "Hide date badges", "Overdue summary"]);
  assert.ok(rows.every((r) => r.when === "any" && r.hint.length <= 60));
});

test("pack: setup adds no DOM listener; show mounts, re-run updates in place, hide and teardown clear everything, zero writes", async () => {
  const p = packEnv({ answers: [{ attr: "Due", mode: "countdown", soonDays: 7, scope: "both" }, { attr: "Due", soonDays: 3 }] });
  const teardown = pack.setup(p.env);
  assert.equal(countListeners(p.e.doc), 0);
  assert.equal(p.e.body.children.length, 0);
  const shown = await p.run("show");
  assert.equal(shown.ok, true);
  assert.equal(shown.items, 4);
  assert.match(p.env.lastForm.fields[0].label, /Due/);
  assert.match(p.env.lastForm.fields[0].label, /Edited/);
  assert.equal(p.e.body.children.length, 1);
  const root = p.e.body.children[0];
  const again = await p.run("show");
  assert.equal(again.ok, true);
  assert.equal(p.e.body.children.length, 1);
  assert.equal(p.e.body.children[0], root, "re-run updates the same overlay");
  const pill = findAll(root, (n) => n.textContent === "3d overdue")[0];
  pill.fire("click");
  assert.deepEqual(p.selects, [["a"]]);
  assert.ok(p.e.app.updates.every((u) => !("elements" in u)), "only viewport/selection, never elements");
  const hidden = p.run("hide");
  assert.equal(hidden.ok, true);
  assert.equal(p.e.body.children.length, 0);
  assert.equal(countListeners(p.e.doc), 0);
  assert.equal(p.run("hide").ok, false);
  await p.run("show").catch(() => {});
  teardown();
  assert.equal(p.e.body.children.length, 0);
  assert.equal(p.closers.size, 0);
  assert.deepEqual(p.writes, []);
});

test("pack: editor close removes the overlay", async () => {
  const p = packEnv({ answers: [{ attr: "Due" }] });
  const teardown = pack.setup(p.env);
  await p.run("show");
  assert.equal(p.e.body.children.length, 1);
  for (const cb of [...p.closers]) cb({ drawingUid: "DRAW" });
  assert.equal(p.e.body.children.length, 0);
  assert.equal(p.e.subs.live, 0);
  teardown();
});

test("pack: Escape on the overlay clears it and the pack forgets it", async () => {
  const p = packEnv({ answers: [{ attr: "Due" }] });
  await p.run("show");
  p.e.doc.fire("keydown", { key: "Escape" });
  assert.equal(p.e.body.children.length, 0);
  assert.equal(p.run("hide").ok, false);
});

test("pack: no dates toasts a clear message and mounts nothing; bad soon days is refused", async () => {
  const p = packEnv({ answers: [{ attr: "Deadline" }, { attr: "Due", soonDays: 0 }] });
  const none = await p.run("show");
  assert.equal(none.ok, false);
  assert.deepEqual(p.toasts.at(-1), ["No dates found for Deadline", null]);
  assert.equal(p.e.body.children.length, 0);
  const bad = await p.run("show");
  assert.equal(bad.ok, false);
  assert.equal(p.toasts.at(-1)[1], "error");
});

test("pack: Edited reads :edit/time in age mode", async () => {
  const p = packEnv({ answers: [{ attr: "Edited", mode: "age" }] });
  const edited = Date.now() - 2 * 86400000;
  const pull = p.env.api.data.pull;
  p.env.api.data.pull = (pattern, lookup) => {
    const got = pull(pattern, lookup);
    return got ? { ...got, ":edit/time": edited } : got;
  };
  const shown = await p.run("show");
  assert.equal(shown.ok, true);
  const texts = findAll(p.e.body.children[0], (n) => /plexus-date-badges-pill/.test(n.className)).map((n) => n.textContent);
  assert.deepEqual(texts.filter((t) => t !== "Done"), ["2d ago", "2d ago", "2d ago", "2d ago"]);
  assert.equal(texts.filter((t) => t === "Done").length, 1, "the DONE card stays Done in age mode");
  p.run("hide");
});

test("pack: Overdue summary toasts counts and returns the overdue items, read only", () => {
  const p = packEnv();
  const now = new Date();
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const shift = (n) => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  const g = graph({
    ":block/uid:REGTGT001": tree("t", [kid("k1", `Due:: ${shift(-3)}`)]),
    ":block/uid:R2": tree("r", [kid("k2", `BT_attrDue:: ${shift(0)}`)]),
    ":block/uid:CARD00001": tree("{{[[DONE]]}} x", [kid("k3", `Due:: ${shift(-9)}`)]),
    ":block/uid:CARD00002": tree("y", [kid("k4", `Due:: ${shift(2)}`)]),
  });
  p.env.api.data.pull = g.pull;
  const out = p.run("summary");
  assert.equal(out.ok, true);
  assert.deepEqual([out.summary.overdue, out.summary.today, out.summary.soon, out.summary.done], [1, 1, 1, 1]);
  assert.equal(p.toasts.at(-1)[0], "1 overdue · 1 today · 1 due soon (0 upcoming, 1 done)");
  assert.deepEqual(out.overdueItems.map((it) => [it.id, it.daysDelta]), [["R1", -3]]);
  assert.equal(p.e.body.children.length, 0, "summary mounts nothing");
  assert.deepEqual(p.writes, []);
});
