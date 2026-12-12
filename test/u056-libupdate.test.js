import assert from "node:assert/strict";
import test from "node:test";

import { createSceneUpdater, updateShapeUses } from "../src/host/shape-update.js";
import { baseElement } from "../src/model/embeds.js";
import { stampShapeElements, stampedShapeUids } from "../src/model/library-usage.js";
import { commonBounds } from "../src/model/scene.js";
import { countShapeInstances, findShapeInstances, replaceShapeInstances } from "../src/model/shape-update.js";
import { createPackEnv } from "../src/packs/env.js";
import * as browser from "../src/packs/browser.js";
import * as library from "../src/packs/library.js";
import { LIBRARIES_QUERY, SHAPES_QUERY } from "../src/model/library-store.js";
import { closeShapeUsagePopover, openShapeUsagePopover } from "../src/view/shape-usage.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const UID = "shape0001";
const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const stamp = (els, uid = UID) => stampShapeElements(els, uid);
const counter = (prefix = "n") => { let k = 0; return () => `${prefix}${++k}`; };
const live = (els) => els.filter((e) => !e.isDeleted);
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

// A two-element grouped library shape, 100 x 50.
const libShape = () => [
  el("L1", "rectangle", 0, 0, 100, 50, { groupIds: ["LG"] }),
  el("L2", "ellipse", 10, 10, 30, 30, { groupIds: ["LG"] }),
];

test("findShapeInstances splits grouped copies by their group and ungrouped copies by touching bounds", () => {
  const grouped = stamp([
    el("a1", "rectangle", 0, 0, 100, 50, { groupIds: ["g1"] }),
    el("a2", "ellipse", 10, 10, 30, 30, { groupIds: ["g1"] }),
    el("b1", "rectangle", 300, 0, 100, 50, { groupIds: ["g2"] }),
    el("b2", "ellipse", 310, 10, 30, 30, { groupIds: ["g2"] }),
  ]);
  const inst = findShapeInstances(grouped, UID);
  assert.deepEqual(inst.map((g) => g.map((e) => e.id)), [["a1", "a2"], ["b1", "b2"]]);

  const loose = stamp([
    el("c1", "rectangle", 0, 0, 100, 50),
    el("c2", "ellipse", 90, 10, 30, 30),
    el("d1", "rectangle", 500, 0, 100, 50),
    el("d2", "ellipse", 520, 10, 30, 30),
  ]);
  assert.deepEqual(findShapeInstances(loose, UID).map((g) => g.map((e) => e.id)), [["c1", "c2"], ["d1", "d2"]]);
  // one-element shape: touching copies stay apart
  const singles = stamp([el("s1", "rectangle", 0, 0, 50, 50), el("s2", "rectangle", 40, 0, 50, 50)]);
  assert.equal(findShapeInstances(singles, UID, { single: true }).length, 2);
  assert.equal(findShapeInstances(singles, UID).length, 1);
});

test("findShapeInstances ignores other shapes, unstamped and deleted elements, and keeps bound text with its container", () => {
  const els = [
    ...stamp([el("a", "rectangle", 0, 0, 100, 50), el("t", "text", 5, 5, 40, 20, { containerId: "a" })]),
    ...stamp([el("z", "rectangle", 0, 0, 10, 10)], "other0002"),
    el("plain", "rectangle", 0, 0, 10, 10),
    { ...stamp([el("gone", "rectangle", 0, 0, 10, 10)])[0], isDeleted: true },
  ];
  const inst = findShapeInstances(els, UID, { single: true });
  assert.deepEqual(inst.map((g) => g.map((e) => e.id)), [["a", "t"]]);
});

test("two copies grouped together by the person stay two copies when the library depth is known", () => {
  const els = stamp([
    el("a1", "rectangle", 0, 0, 100, 50, { groupIds: ["g1", "outer"] }),
    el("a2", "ellipse", 10, 10, 30, 30, { groupIds: ["g1", "outer"] }),
    el("b1", "rectangle", 300, 0, 100, 50, { groupIds: ["g2", "outer"] }),
    el("b2", "ellipse", 310, 10, 30, 30, { groupIds: ["g2", "outer"] }),
  ]);
  assert.equal(findShapeInstances(els, UID).length, 1);
  assert.equal(findShapeInstances(els, UID, { groupDepth: 1 }).length, 2);
  assert.deepEqual(countShapeInstances(els, UID, libShape()), { copies: 2, locked: 0 });
});

test("replaceShapeInstances swaps each copy, keeping its place and fitting the new shape inside the old box", () => {
  // Library shape became 200 x 50 (wider); the placed copy is 100 x 100 at (400, 300): fits at scale 0.5, centred.
  const lib = [el("N1", "rectangle", 0, 0, 200, 50, { groupIds: ["NG"] }), el("N2", "ellipse", 20, 10, 30, 30, { groupIds: ["NG"] })];
  const scene = stamp([
    el("o1", "rectangle", 400, 300, 100, 100, { groupIds: ["og"] }),
    el("o2", "ellipse", 410, 310, 30, 30, { groupIds: ["og"] }),
  ]);
  const other = el("keep", "rectangle", 0, 0, 20, 20);
  const res = replaceShapeInstances([other, ...scene], UID, lib, { newId: counter() });
  assert.equal(res.replaced, 1);
  assert.equal(res.elements.find((e) => e.id === "keep"), other);
  const olds = res.elements.filter((e) => e.id === "o1" || e.id === "o2");
  assert.ok(olds.every((e) => e.isDeleted && e.version === 2));
  const fresh = live(res.elements).filter((e) => e.id !== "keep");
  assert.equal(fresh.length, 2);
  assert.ok(fresh.every((e) => e.customData.plexusShape.uid === UID));
  assert.ok(!fresh.some((e) => ["N1", "N2", "o1", "o2"].includes(e.id)));
  assert.equal(new Set(fresh.map((e) => e.groupIds[0])).size, 1);
  assert.notEqual(fresh[0].groupIds[0], "NG");
  const [x1, y1, x2, y2] = commonBounds(fresh);
  assert.ok(Math.abs((x2 - x1) - 100) < 1e-6, "width fits");
  assert.ok(Math.abs((y2 - y1) - 25) < 1e-6, "aspect kept");
  assert.ok(Math.abs((x1 + x2) / 2 - 450) < 1e-6 && Math.abs((y1 + y2) / 2 - 350) < 1e-6, "centred on the old copy");
});

test("replaceShapeInstances at the same size puts the copy where it was; text-only shapes keep their font size", () => {
  const scene = stamp(libShape().map((e, i) => ({ ...e, id: `p${i}`, x: e.x + 50, y: e.y + 80, groupIds: ["pg"] })));
  const same = replaceShapeInstances(scene, UID, libShape(), { newId: counter() });
  const b = commonBounds(live(same.elements));
  assert.deepEqual(b.map(Math.round), [50, 80, 150, 130]);

  const text = stamp([el("tx", "text", 200, 200, 80, 25, { fontSize: 20, text: "Old" })]);
  const lib = [el("T", "text", 0, 0, 120, 25, { fontSize: 20, text: "New longer text" })];
  const out = replaceShapeInstances(text, UID, lib, { newId: counter() });
  const fresh = live(out.elements)[0];
  assert.equal(fresh.fontSize, 20);
  assert.equal(fresh.width, 120);
  assert.equal(fresh.text, "New longer text");
  assert.equal(fresh.x + fresh.width / 2, 240);
});

test("replaceShapeInstances rebinds arrows elsewhere to the new element at the same index", () => {
  const scene = [
    ...stamp([
      el("o1", "rectangle", 0, 0, 100, 50, { groupIds: ["og"], boundElements: [{ id: "arr", type: "arrow" }] }),
      el("o2", "ellipse", 10, 10, 30, 30, { groupIds: ["og"], boundElements: [{ id: "arr2", type: "arrow" }] }),
    ]),
    el("arr", "arrow", 100, 25, 100, 0, { startBinding: { elementId: "o1", focus: 0, gap: 4 }, endBinding: null }),
    el("arr2", "arrow", 25, 25, -100, 0, { startBinding: null, endBinding: { elementId: "o2", focus: 0, gap: 4 } }),
  ];
  const res = replaceShapeInstances(scene, UID, libShape(), { newId: counter() });
  const fresh = live(res.elements).filter((e) => e.type !== "arrow");
  const [n1, n2] = fresh;
  const arr = res.elements.find((e) => e.id === "arr");
  const arr2 = res.elements.find((e) => e.id === "arr2");
  assert.equal(arr.startBinding.elementId, n1.id);
  assert.equal(arr.startBinding.gap, 4);
  assert.equal(arr2.endBinding.elementId, n2.id);
  assert.ok(arr.version > 1 && arr2.version > 1);
  assert.deepEqual(n1.boundElements, [{ id: "arr", type: "arrow" }]);
  assert.deepEqual(n2.boundElements, [{ id: "arr2", type: "arrow" }]);
});

test("when element counts differ, arrows move to the largest non-text new element", () => {
  const scene = [
    ...stamp([
      el("o1", "rectangle", 0, 0, 100, 50, { groupIds: ["og"], boundElements: [{ id: "arr", type: "arrow" }] }),
      el("o2", "ellipse", 10, 10, 30, 30, { groupIds: ["og"] }),
      el("o3", "ellipse", 60, 10, 30, 30, { groupIds: ["og"] }),
    ]),
    el("arr", "arrow", 100, 25, 100, 0, { startBinding: { elementId: "o2", focus: 0, gap: 4 }, endBinding: null }),
  ];
  scene[1] = { ...scene[1], boundElements: [{ id: "arr", type: "arrow" }] };
  const res = replaceShapeInstances(scene, UID, libShape(), { newId: counter() });
  const fresh = live(res.elements).filter((e) => e.type !== "arrow");
  const biggest = fresh.find((e) => e.type === "rectangle");
  assert.equal(res.elements.find((e) => e.id === "arr").startBinding.elementId, biggest.id);
});

test("bound text inside the shape keeps pointing at its new container", () => {
  const lib = [
    el("C", "rectangle", 0, 0, 100, 50, { groupIds: ["G"], boundElements: [{ id: "CT", type: "text" }] }),
    el("CT", "text", 5, 5, 60, 20, { groupIds: ["G"], containerId: "C", text: "Hi" }),
  ];
  const scene = stamp([
    el("o", "rectangle", 0, 0, 100, 50, { groupIds: ["og"], boundElements: [{ id: "ot", type: "text" }] }),
    el("ot", "text", 5, 5, 60, 20, { groupIds: ["og"], containerId: "o", text: "Old" }),
  ]);
  const res = replaceShapeInstances(scene, UID, lib, { newId: counter() });
  const [box, text] = live(res.elements);
  assert.equal(text.containerId, box.id);
  assert.deepEqual(box.boundElements, [{ id: text.id, type: "text" }]);
  assert.equal(text.text, "Hi");
});

test("a shared non-zero angle carries over to the new copy; mixed angles do not", () => {
  const angle = Math.PI / 2;
  const rotated = stamp(libShape().map((e, i) => ({ ...e, id: `r${i}`, x: e.x + 200, y: e.y + 200, angle, groupIds: ["rg"] })));
  const res = replaceShapeInstances(rotated, UID, libShape(), { newId: counter() });
  assert.ok(live(res.elements).every((e) => Math.abs(e.angle - angle) < 1e-9));
  const mixed = stamp([el("m1", "rectangle", 0, 0, 100, 50, { angle: 0.5, groupIds: ["mg"] }), el("m2", "ellipse", 10, 10, 30, 30, { angle: 0, groupIds: ["mg"] })]);
  assert.ok(live(replaceShapeInstances(mixed, UID, libShape(), { newId: counter() }).elements).every((e) => !e.angle));
});

test("locked copies are skipped and counted; unstamped elements are never touched", () => {
  const lockedCopy = stamp([el("l1", "rectangle", 0, 0, 100, 50, { locked: true, groupIds: ["lg"] }), el("l2", "ellipse", 10, 10, 30, 30, { locked: true, groupIds: ["lg"] })]);
  const openCopy = stamp([el("u1", "rectangle", 400, 0, 100, 50, { groupIds: ["ug"] }), el("u2", "ellipse", 410, 10, 30, 30, { groupIds: ["ug"] })]);
  const plain = el("plain", "rectangle", 0, 0, 100, 50);
  const scene = [plain, ...lockedCopy, ...openCopy];
  const res = replaceShapeInstances(scene, UID, libShape(), { newId: counter() });
  assert.equal(res.replaced, 1);
  assert.equal(res.skipped, 1);
  assert.equal(res.elements.find((e) => e.id === "plain"), plain);
  assert.equal(res.elements.find((e) => e.id === "l1"), lockedCopy[0]);
  assert.deepEqual(countShapeInstances(scene, UID, libShape()), { copies: 1, locked: 1 });
  assert.deepEqual(replaceShapeInstances([plain], UID, libShape()), { elements: [plain], replaced: 0, skipped: 0 });
});

// ---- the flow with a fake env

const drawingScene = (prefix, x) => stamp([
  el(`${prefix}1`, "rectangle", x, 0, 100, 50, { groupIds: [`${prefix}g`] }),
  el(`${prefix}2`, "ellipse", x + 10, 10, 30, 30, { groupIds: [`${prefix}g`] }),
]);

function flowEnv({ closed = {}, activeUid = null, activeScene = [], formAnswer = {}, applyOk = true } = {}) {
  const log = { toasts: [], forms: [], applies: [], remembers: [], writes: [], order: [] };
  const app = { id: "app" };
  const env = {
    editor: () => (activeUid ? { drawingUid: activeUid, app } : null),
    all: () => activeScene,
    host: { drawing: (uid) => (closed[uid] ? { elements: closed[uid] } : null) },
    api: {},
    newId: counter("w"),
    toast: (m, o) => log.toasts.push({ m, o }),
    form: async (spec) => { log.forms.push(spec); return formAnswer; },
    apply: (ed, label, next) => {
      log.order.push(`apply:${ed.drawingUid}`);
      const out = next(activeScene);
      log.applies.push({ label, out });
      return applyOk;
    },
    remember: (uid, spec) => { log.order.push(`remember:${uid}`); log.remembers.push({ uid, spec }); return true; },
  };
  const writer = { write: async (uid, els) => { log.order.push(`write:${uid}`); log.writes.push({ uid, els }); return true; } };
  const limiter = { run: (fn) => fn() };
  return { env, log, seams: { writer, limiter } };
}

test("Update all uses confirms once, writes the open drawing through apply and closed ones through the writer, with a restore point after each closed write", async () => {
  const f = flowEnv({
    activeUid: "open00001", activeScene: drawingScene("a", 0),
    closed: { clos00001: drawingScene("b", 0), clos00002: drawingScene("c", 100), clos00003: [el("x", "rectangle", 0, 0, 5, 5)] },
  });
  const res = await updateShapeUses(f.env, {
    uid: UID, name: "Pump", elements: libShape(),
    drawings: [{ drawingUid: "clos00001" }, { drawingUid: "clos00002" }, { drawingUid: "clos00003" }],
  }, f.seams);
  assert.deepEqual(res, { updated: 3, drawings: 3, skipped: 0 });
  assert.equal(f.log.forms.length, 1);
  assert.match(f.log.forms[0].title, /^Update 3 copies in 3 drawings to the current version\?$/);
  assert.equal(f.log.forms[0].submitLabel, "Update");
  assert.equal(f.log.applies.length, 1);
  assert.equal(f.log.applies[0].label, "Update shape Pump");
  assert.deepEqual(f.log.writes.map((w) => w.uid), ["clos00001", "clos00002"]);
  assert.deepEqual(f.log.order, ["apply:open00001", "write:clos00001", "remember:clos00001", "write:clos00002", "remember:clos00002"]);
  const r = f.log.remembers[0];
  assert.equal(r.spec.label, "Before updating shape Pump");
  assert.deepEqual(r.spec.before.map((e) => e.id), ["b1", "b2"]);
  assert.equal(r.spec.added.length, 2);
  assert.deepEqual(f.log.toasts.at(-1), { m: "Updated 3 copies in 3 drawings", o: undefined });
});

test("the open drawing is included even when the usage list does not name it, and a cancelled confirm changes nothing", async () => {
  const f = flowEnv({ activeUid: "open00001", activeScene: drawingScene("a", 0) });
  await updateShapeUses(f.env, { uid: UID, name: "Pump", elements: libShape(), drawings: [] }, f.seams);
  assert.equal(f.log.applies.length, 1);

  const g = flowEnv({ activeUid: "open00001", activeScene: drawingScene("a", 0), formAnswer: null, closed: { clos00001: drawingScene("b", 0) } });
  const none = await updateShapeUses(g.env, { uid: UID, name: "Pump", elements: libShape(), drawings: [{ drawingUid: "clos00001" }] }, g.seams);
  assert.equal(none, null);
  assert.equal(g.log.applies.length + g.log.writes.length, 0);
});

test("failed writes and locked copies show as skipped; no copies says so without asking", async () => {
  const f = flowEnv({
    closed: {
      clos00001: drawingScene("b", 0),
      clos00002: stamp([el("k1", "rectangle", 0, 0, 100, 50, { locked: true, groupIds: ["kg"] }), el("k2", "ellipse", 10, 10, 30, 30, { locked: true, groupIds: ["kg"] })]),
    },
  });
  f.seams.writer.write = async () => { throw new Error("nope"); };
  const res = await updateShapeUses(f.env, { uid: UID, name: "Pump", elements: libShape(), drawings: [{ drawingUid: "clos00001" }, { drawingUid: "clos00002" }] }, f.seams);
  assert.deepEqual(res, { updated: 0, drawings: 0, skipped: 2 });
  assert.equal(f.log.remembers.length, 0);
  assert.match(f.log.toasts.at(-1).m, /^Updated 0 copies in 0 drawings, 2 skipped$/);

  const empty = flowEnv({ closed: { clos00001: [el("x", "rectangle", 0, 0, 5, 5)] } });
  assert.equal(await updateShapeUses(empty.env, { uid: UID, name: "Pump", elements: libShape(), drawings: [{ drawingUid: "clos00001" }] }, empty.seams), null);
  assert.equal(empty.log.forms.length, 0);
  assert.equal(empty.log.toasts.at(-1).m, "No copies of this shape to update");
});

test("the scene updater keeps the other props, writes the scene and reads it back", async () => {
  const props = { ":excalidraw/elements-json": "[]", ":excalidraw/state-json": "{\"a\":1}", ":excalidraw/version": 2, ":custom/x": "keep" };
  const blocks = { drw000001: { props } };
  const host = { pullBlock: (uid) => blocks[uid] ?? null };
  let sent = null;
  const api = { data: { block: { update: async ({ block }) => { sent = block; blocks[block.uid] = { props: block.props }; } } } };
  const updater = createSceneUpdater({ api, host, sleep: async () => {}, instanceId: () => "inst1" });
  const els = [el("n1", "rectangle", 0, 0, 5, 5), { ...el("dead", "rectangle", 0, 0, 5, 5), isDeleted: true }];
  assert.equal(await updater.write("drw000001", els), true);
  assert.equal(sent.props[":custom/x"], "keep");
  assert.equal(sent.props[":excalidraw/state-json"], "{\"a\":1}");
  assert.equal(sent.props[":excalidraw/instance-id"], "inst1");
  assert.deepEqual(JSON.parse(sent.props[":excalidraw/elements-json"]).map((e) => e.id), ["n1"]);
  await assert.rejects(updater.write("missing01", els), /no saved scene/);
});

test("the pack env hands out a restore point writer", () => {
  const calls = [];
  const env = createPackEnv({ doc: new FakeDoc(), guard: { remember: (uid, spec) => { calls.push([uid, spec]); return true; } } });
  assert.equal(typeof env.remember, "function");
  assert.equal(env.remember("drw000001", { label: "x", before: [1] }), true);
  assert.deepEqual(calls, [["drw000001", { label: "x", before: [1] }]]);
  assert.equal(createPackEnv({ doc: new FakeDoc() }).remember("a", {}), false);
});

// ---- entry points

test("the usage popover offers Update all only when a handler is given", () => {
  const doc = new FakeDoc();
  const drawings = [{ drawingUid: "drw000001", pageTitle: "A" }];
  let hits = 0;
  const handle = openShapeUsagePopover({ doc, drawings, onUpdateAll: () => { hits += 1; } });
  const root = doc.body.children.find((c) => c.className.split(" ").includes("plexus-shape-usage"));
  const btn = root.findAll("plexus-shape-usage-update")[0];
  assert.equal(btn.textContent, "Update all");
  fire(btn, "click");
  assert.equal(hits, 1);
  assert.ok(!handle.isOpen());
  openShapeUsagePopover({ doc, drawings });
  const again = doc.body.children.find((c) => c.className.split(" ").includes("plexus-shape-usage"));
  assert.equal(again.findAll("plexus-shape-usage-update").length, 0);
  closeShapeUsagePopover();
});

test("Browse: the tile menu offers Update all uses only for graph-library shapes that are in use, and runs the confirm flow", async () => {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);
  const g = fakeGraph({ outer });
  const lib = libShape();
  const pageUid = g.seedPage("Plexus/Libraries/Arrows", [
    { name: "Used", elements: lib },
    { name: "Unused", elements: [el("b", "rectangle", 0, 0, 40, 20)] },
  ]);
  const shapeUids = g.host.pullBlock(pageUid).children.map((c) => c.uid);
  g.state.editor.el = canvasEl;
  g.state.app.state = { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, theme: "light" };
  g.state.app.getSceneElementsIncludingDeleted = () => [];

  const menus = [];
  const forms = [];
  let k = 0;
  let answerWith = null;
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor, need: () => g.editor(), all: () => [], live: () => [], selected: () => [], select: () => true, setAppState: () => true,
    insert: () => true, apply: () => true, remember: () => true, toast: () => {}, scripted: () => false,
    form: async (spec) => { forms.push(spec); return null; },
    pick: async ({ items }) => { menus.push(items.map((i) => i.id)); return answerWith ? items.find((i) => i.id === answerWith) : null; },
    newId: () => `id${++k}`, center: () => ({ x: 200, y: 200 }), measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async () => {} }),
    host: { ...g.host, blockInfo: () => null, drawing: (uid) => (uid === "drw000011" ? { elements: stamp(libShape().map((e, i) => ({ ...e, id: `q${i}`, groupIds: ["qg"] })), shapeUids[0]) } : g.host.drawing(uid)) },
    api: {
      ...g.api,
      data: {
        ...g.api.data, addPullWatch: () => {}, removePullWatch: () => {},
        q: (query, ...args) => (query === LIBRARIES_QUERY || query === SHAPES_QUERY ? g.api.data.q(query, ...args) : []),
        pull_many: (pattern, eids) => eids.map(([, uid]) => ({
          ":block/uid": uid,
          ":block/_refs": uid === shapeUids[0] ? [{ ":block/uid": "drw000011", ":block/string": "{{[[excalidraw]]}}", ":block/page": { ":block/uid": "pg1", ":node/title": "Architecture" } }] : [],
        })),
      },
    },
    settings: () => ({}), onEditorOpen: () => () => {}, onEditorClose: () => () => {},
  };
  const cleanup = browser.setup(env);
  try {
    browser.commands(env).find((c) => c.id === "browse").run();
    sidePanelHandle().show("library");
    await settle();
    const panel = doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
    const pane = panel.findAll("plexus-sp-pane").find((p) => !p.hidden);
    const tiles = pane.findAll("plexus-rb-tile");
    assert.equal(tiles.length, 2);

    fire(tiles[0].findAll("plexus-rb-coll")[0], "click");
    await settle();
    fire(tiles[1].findAll("plexus-rb-coll")[0], "click");
    await settle();
    assert.ok(menus[0].includes("update-uses"), "used shape has the entry");
    assert.ok(!menus[1].includes("update-uses"), "unused shape does not");

    answerWith = "update-uses";
    fire(tiles[0].findAll("plexus-rb-coll")[0], "click");
    await settle();
    assert.equal(forms.length, 1);
    assert.match(forms[0].title, /^Update 1 copy in 1 drawing to the current version\?$/);

    // the popover button runs the same flow
    forms.length = 0;
    fire(tiles[0].findAll("plexus-rb-usage")[0], "click");
    const pop = doc.body.children.find((c) => c.className.split(" ").includes("plexus-shape-usage"));
    fire(pop.findAll("plexus-shape-usage-update")[0], "click");
    await settle();
    assert.equal(forms.length, 1);
  } finally {
    cleanup?.();
    closeShapeUsagePopover();
    closeSidePanel();
  }
});

test("the update-uses command works on the selected stamped shape of the open drawing", async () => {
  const doc = new FakeDoc();
  const g = fakeGraph({});
  const pageUid = g.seedPage("Plexus/Libraries/Arrows", [{ name: "Used", elements: libShape() }]);
  const shapeUid = g.host.pullBlock(pageUid).children[0].uid;
  const scene = stamp(libShape().map((e, i) => ({ ...e, id: `s${i}`, groupIds: ["sg"] })), shapeUid);
  const app = { id: "app" };
  const applied = [];
  const forms = [];
  const toasts = [];
  let selection = scene;
  const env = {
    doc, host: g.host, api: {
      ...g.api,
      data: {
        ...g.api.data,
        q: (query, ...args) => (query === LIBRARIES_QUERY || query === SHAPES_QUERY ? g.api.data.q(query, ...args) : []),
        pull_many: (_p, eids) => eids.map(([, uid]) => ({ ":block/uid": uid, ":block/_refs": [] })),
      },
    },
    editor: () => ({ drawingUid: "open00001", app }),
    need: () => ({ drawingUid: "open00001", app }),
    all: () => scene, selected: () => selection,
    newId: counter("c"),
    toast: (m) => toasts.push(m),
    form: async (spec) => { forms.push(spec); return {}; },
    apply: (ed, label, next) => { applied.push({ label, out: next(scene) }); return true; },
    remember: () => true,
    scripted: () => false,
  };
  const cmd = library.commands(env).find((c) => c.id === "update-uses");
  assert.equal(cmd.label, "Update all uses of this shape");
  assert.equal(cmd.interactive, true);
  await cmd.run();
  assert.equal(forms.length, 1);
  assert.match(forms[0].title, /^Update 1 copy in 1 drawing/);
  assert.equal(applied.length, 1);
  assert.equal(live(applied[0].out).length, 2);
  assert.deepEqual(stampedShapeUids(applied[0].out), [shapeUid]);

  selection = [el("plain", "rectangle", 0, 0, 5, 5)];
  await cmd.run();
  assert.equal(toasts.at(-1), "Select a shape from a graph library");
});
