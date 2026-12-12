import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { createAgentTools } from "../src/agent-tools.js";
import { createPlexusExtensionTools } from "../src/extension-tools.js";
import { CONNECT_KINDS, SIDES, connectGeometry } from "../src/model/agent-connect.js";
import { MAX_INPUT_BYTES, SIDE_EFFECTS, envelope, inputSize } from "../src/model/agent-envelope.js";
import { ERROR_CODE_LIST, coded } from "../src/model/agent-errors.js";
import { checkArea, fitScale, idsInArea, pngSize } from "../src/model/agent-export.js";
import { GUIDE_BUDGET, TOPICS, TOPIC_NAMES, WORKFLOW_BUDGET, guideFor } from "../src/model/agent-guide.js";
import { planOps, sceneRevision, summarizeScene } from "../src/model/agent-ops.js";
import { baseElement } from "../src/model/embeds.js";

const rect = (id, x = 0, y = 0, w = 100, h = 50, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const ids = () => { let n = 0; return () => `n${++n}`; };
const measure = (t, s) => t.length * s * 0.5;
const PLAN = { newId: ids(), measure };
const planFresh = (els, ops) => planOps(els, ops, { newId: ids(), measure });

// ---- envelope and input size ----

test("envelope: success keeps every field and adds apiVersion, session, status, mutation, persistence, warnings", () => {
  const out = envelope({ ok: true, uid: "u", revision: "r1", saved: "saved", applied: true, created: [] }, { apiVersion: 9, session: "s1", sideEffects: "writes drawing", target: { uid: "u" } });
  assert.deepEqual([out.apiVersion, out.session, out.ok, out.status, out.mutation, out.persistence, out.revision], [9, "s1", true, "ok", "applied", "saved", "r1"]);
  assert.deepEqual(out.target, { uid: "u" });
  assert.deepEqual(out.warnings, []);
  assert.deepEqual([out.uid, out.applied, out.saved, out.created], ["u", true, "saved", []]);
  assert.equal(out.errorDetail, undefined);
});

test("envelope: failure gives errorDetail, keeps error as a string, and changes nothing", () => {
  const out = envelope(coded("STALE_REVISION", "stale", { revision: "r2", message: "Read again." }), { apiVersion: 9, session: "s", sideEffects: "writes drawing" });
  assert.deepEqual([out.ok, out.status, out.mutation, out.error, out.code, out.revision], [false, "failed", "none", "stale", "STALE_REVISION", "r2"]);
  assert.deepEqual(Object.keys(out.errorDetail), ["code", "message", "recover"]);
  assert.equal(out.errorDetail.message, "Read again.");
  assert.match(out.errorDetail.recover, /px_read_scene/);
  const odd = envelope(null, { sideEffects: "none" });
  assert.deepEqual([odd.ok, odd.code, odd.status], [false, "INTERNAL", "failed"]);
});

test("envelope: dry runs, replays and read tools", () => {
  assert.deepEqual((({ status, mutation }) => [status, mutation])(envelope({ ok: true, dryRun: true }, { sideEffects: "writes drawing" })), ["planned", "planned"]);
  assert.equal(envelope({ ok: true, replayed: true }, { sideEffects: "writes drawing" }).status, "replayed");
  assert.equal(envelope({ ok: true }, { sideEffects: "none" }).mutation, "none");
  assert.equal(envelope({ ok: true }, { sideEffects: "opens UI" }).mutation, "none");
  const input = { ok: true, status: "mine" };
  assert.equal(envelope(input, {}).status, "mine", "a tool's own field wins");
  assert.deepEqual(input, { ok: true, status: "mine" });
});

test("coded takes a custom recover line and never lets extras override code or error", () => {
  const out = coded("BAD_INPUT", "x", { recover: "Call px_status.", code: "NOPE", error: "NOPE" });
  assert.deepEqual([out.code, out.error, out.recover], ["BAD_INPUT", "x", "Call px_status."]);
});

test("inputSize counts bytes, handles unicode, undefined and circular input", () => {
  assert.equal(inputSize({}), 2);
  assert.equal(inputSize(undefined), 2);
  assert.ok(inputSize({ a: "é" }) > JSON.stringify({ a: "é" }).length - 1);
  const loop = {};
  loop.self = loop;
  assert.equal(inputSize(loop), Infinity);
  assert.ok(inputSize({ t: "x".repeat(MAX_INPUT_BYTES) }) > MAX_INPUT_BYTES);
});

// ---- export helpers ----

test("checkArea needs finite numbers and a positive size", () => {
  assert.deepEqual(checkArea({ x: 1, y: 2, w: 3, h: 4 }), { x: 1, y: 2, w: 3, h: 4 });
  for (const bad of [null, [], {}, { x: 0, y: 0, w: 0, h: 5 }, { x: 0, y: 0, w: 5, h: -1 }, { x: NaN, y: 0, w: 1, h: 1 }, { x: "1", y: 0, w: 1, h: 1 }]) assert.equal(checkArea(bad), null);
});

test("idsInArea keeps elements that touch the box, bound text with its container, and skips deleted ones", () => {
  const label = { ...baseElement("t", "text", 5, 5, 20, 20), containerId: "a" };
  const els = [rect("a"), label, rect("b", 500), rect("c", 90, 0), rect("gone", 0, 0, 10, 10, { isDeleted: true })];
  assert.deepEqual(idsInArea(els, { x: 0, y: 0, w: 95, h: 60 }), ["a", "t", "c"]);
  assert.deepEqual(idsInArea(els, { x: 1000, y: 1000, w: 5, h: 5 }), []);
  assert.deepEqual(idsInArea(els, null), []);
  assert.deepEqual(idsInArea([], { x: 0, y: 0, w: 5, h: 5 }), []);
});

test("pngSize and fitScale lower the scale to fit, never below 1, and say so", () => {
  const els = [rect("a", 0, 0, 1000, 500)];
  assert.deepEqual(pngSize(els, { scale: 2, padding: 10 }), { width: 2040, height: 1040, pixels: 2040 * 1040 });
  assert.equal(pngSize([], {}), null);
  const roomy = fitScale(els, { scale: 2, padding: 10, maxPixels: 10_000_000 });
  assert.deepEqual([roomy.ok, roomy.scale, roomy.lowered], [true, 2, false]);
  const tight = fitScale(els, { scale: 2, padding: 10, maxPixels: 1_500_000 });
  assert.equal(tight.ok, true);
  assert.equal(tight.lowered, true);
  assert.ok(tight.scale < 2 && tight.scale >= 1 && tight.pixels <= 1_500_000);
  const impossible = fitScale(els, { scale: 2, padding: 10, maxPixels: 1000 });
  assert.deepEqual([impossible.ok, impossible.pixels > 1000], [false, true]);
  assert.equal(fitScale([], {}).empty, true);
  const wide = fitScale(els, { scale: 2, padding: 0, maxWidth: 1000 });
  assert.deepEqual([wide.ok, wide.scale], [true, 1]);
  assert.equal(fitScale(els, { scale: 99, padding: 0 }).scale, 4);
});

test("idsInArea and fitScale take 5,000 elements in well under 50 ms", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) els.push(rect(`e${i}`, (i % 100) * 150, Math.floor(i / 100) * 100));
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    const hit = idsInArea(els, { x: 0, y: 0, w: 3000, h: 2000 });
    const fit = fitScale(els, { maxPixels: 100_000_000 });
    best = Math.min(best, performance.now() - t0);
    assert.ok(hit.length > 0 && fit.ok);
  }
  assert.ok(best < budget(50), `best of 3 was ${best.toFixed(1)} ms`);
});

// ---- connect ----

test("connectGeometry: named sides bind at the fixed point, elbows leave and arrive straight, auto picks the facing side", () => {
  const a = rect("a", 0, 0, 100, 50);
  const b = rect("b", 300, 100, 100, 50);
  const geo = connectGeometry(a, b, { fromSide: "right", toSide: "left", kind: "elbow" });
  assert.deepEqual(geo.startBinding.fixedPoint, [1, 0.5]);
  assert.deepEqual(geo.endBinding.fixedPoint, [0, 0.5]);
  assert.equal(geo.elbowed, true);
  assert.ok(geo.points.length >= 3);
  for (const p of geo.points) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const top = connectGeometry(a, b, { fromSide: "top", toSide: "top", kind: "straight" });
  assert.deepEqual(top.startBinding.fixedPoint, [0.5, 0]);
  assert.equal(top.points.length, 2);
  const curved = connectGeometry(a, b, { fromSide: "right", toSide: "auto", kind: "curved" });
  assert.equal(curved.points.length, 3);
  assert.deepEqual(connectGeometry(a, b, {}).startBinding.elementId, "a");
  assert.equal(connectGeometry(a, a, { fromSide: "right" }), null);
  assert.equal(connectGeometry(a, rect("same", 0, 0, 100, 50), { fromSide: "top", toSide: "top" }), null, "ends on top of each other");
  assert.ok(SIDES.includes("auto") && CONNECT_KINDS.includes("elbow"));
});

test("connect op: a bound arrow with sides, both shapes gain the binding, a label is bound text", () => {
  const els = [rect("a", 0, 0), rect("b", 300, 120)];
  const frozen = JSON.stringify(els);
  const plan = planFresh(els, [{ op: "connect", id: "c", from: "a", to: "b", fromSide: "right", toSide: "left", label: "then" }]);
  assert.deepEqual(plan.errors, []);
  assert.equal(JSON.stringify(els), frozen);
  const arrow = plan.next.find((el) => el.type === "arrow");
  assert.equal(arrow.startBinding.elementId, "a");
  assert.equal(arrow.endBinding.elementId, "b");
  assert.equal(arrow.elbowed, true, "a named side defaults to an elbow");
  assert.equal(arrow.endArrowhead, "arrow");
  assert.equal(arrow.points[0][0], 0);
  assert.equal(arrow.points[0][1], 0);
  for (const id of ["a", "b"]) assert.ok(plan.next.find((el) => el.id === id).boundElements.some((x) => x.id === arrow.id && x.type === "arrow"));
  const label = plan.next.find((el) => el.type === "text");
  assert.equal(label.containerId, arrow.id);
  assert.deepEqual(plan.created.map((c) => [c.clientId, c.id === arrow.id, c.labelId === label.id]), [["c", true, true]]);
  assert.deepEqual(plan.updated.sort(), ["a", "b"]);
  const plain = planFresh(els, [{ op: "connect", from: "a", to: "b" }]);
  assert.equal(plain.next.find((el) => el.type === "arrow").elbowed, false);
  const both = planFresh(els, [{ op: "connect", from: "a", to: "b", heads: "both" }]);
  assert.deepEqual([both.next.at(-1).startArrowhead, both.next.at(-1).endArrowhead], ["arrow", "arrow"]);
});

test("connect op accepts ids from earlier ops and refuses bad input without writing", () => {
  const chain = planFresh([], [
    { op: "add", element: { id: "x", type: "rectangle", x: 0, y: 0 } },
    { op: "add", element: { id: "y", type: "ellipse", x: 300, y: 0 } },
    { op: "connect", from: "x", to: "y", toSide: "top" },
  ]);
  assert.deepEqual(chain.errors, []);
  const els = [rect("a"), rect("b", 300), { ...baseElement("t", "text", 600, 0, 10, 10), text: "free" }, { ...baseElement("l", "text", 0, 0, 10, 10), text: "in", containerId: "a" }];
  const bad = (op) => planFresh(els, [{ op: "connect", from: "a", to: "b", ...op }]).errors.length;
  assert.equal(bad({}), 0);
  assert.equal(bad({ from: "nope" }), 1);
  assert.equal(bad({ to: "a" }), 1, "same element");
  assert.equal(bad({ to: "l" }), 1, "a label");
  assert.equal(bad({ fromSide: "middle" }), 1);
  assert.equal(bad({ toSide: 1 }), 1);
  assert.equal(bad({ kind: "wavy" }), 1);
  assert.equal(bad({ heads: "wide" }), 1);
  assert.equal(bad({ label: 5 }), 1);
  assert.equal(bad({ id: "" }), 1);
  assert.equal(bad({ to: "t" }), 0, "free text can be connected");
  assert.equal(planFresh([rect("a"), rect("b", 10, 0, 100, 50)], [{ op: "connect", from: "a", to: "b" }]).errors.length, 1, "overlapping shapes leave no room");
});

// ---- sticky ----

test("sticky: a filled note with a bound label, sized to its text", () => {
  const plan = planFresh([], [{ op: "add", element: { id: "s", type: "sticky", x: 10, y: 20, text: "Check the seals on line two before the next fill starts" } }]);
  assert.deepEqual(plan.errors, []);
  const [note, label] = plan.next;
  assert.equal(note.type, "rectangle");
  assert.equal(note.backgroundColor, "#fff3bf");
  assert.deepEqual([note.x, note.y], [10, 20]);
  assert.equal(label.containerId, note.id);
  assert.deepEqual(note.boundElements, [{ id: label.id, type: "text" }]);
  assert.ok(note.width >= 200 && note.height >= 140);
  assert.ok(label.text.includes("\n"), "a long text wraps");
  assert.equal(label.originalText, "Check the seals on line two before the next fill starts");
  assert.deepEqual(plan.created, [{ clientId: "s", id: note.id, labelId: label.id }]);
});

test("sticky: label works as text, style and frame carry over, bad input is refused", () => {
  const frame = { ...baseElement("f", "frame", 0, 0, 500, 500), name: null };
  const plan = planFresh([frame], [{ op: "add", element: { type: "sticky", x: 5, y: 5, label: "Hi", backgroundColor: "#a5d8ff", frameId: "f", groupIds: ["g"], fontSize: 28 } }]);
  assert.deepEqual(plan.errors, []);
  const [, note, label] = plan.next;
  assert.equal(note.backgroundColor, "#a5d8ff");
  assert.equal(note.frameId, "f");
  assert.deepEqual([note.groupIds, label.groupIds, label.frameId, label.fontSize], [["g"], ["g"], "f", 28]);
  const bad = (element) => planFresh([], [{ op: "add", element: { type: "sticky", x: 0, y: 0, ...element } }]).errors.length;
  assert.equal(bad({ text: "ok" }), 0);
  assert.equal(bad({}), 1);
  assert.equal(bad({ text: "  " }), 1);
  assert.equal(bad({ text: "a", label: "b" }), 1);
  assert.equal(bad({ text: "a", width: 100 }), 1);
  assert.equal(bad({ text: "a", height: 100 }), 1);
  assert.equal(bad({ text: "a", fontSize: 1 }), 1);
  assert.equal(bad({ text: 5 }), 1);
  assert.equal(planFresh([], [{ op: "add", element: { type: "rectangle", x: 0, y: 0, fontSize: 20 } }]).errors.length, 1, "fontSize is still not for rectangles");
});

// ---- group and ungroup ----

test("group adds one new group id to each shape and its label; ungroup removes the outermost group", () => {
  const label = { ...baseElement("t", "text", 0, 0, 10, 10), text: "a", containerId: "a" };
  const els = [rect("a", 0, 0, 100, 50, { boundElements: [{ id: "t", type: "text" }] }), label, rect("b", 200), rect("c", 400, 0, 100, 50, { groupIds: ["old"] })];
  const frozen = JSON.stringify(els);
  const plan = planFresh(els, [{ op: "group", ids: ["a", "b", "c"] }]);
  assert.deepEqual(plan.errors, []);
  assert.equal(JSON.stringify(els), frozen);
  assert.equal(plan.groups.length, 1);
  const gid = plan.groups[0].groupId;
  assert.deepEqual(plan.groups[0].ids, ["a", "b", "c"]);
  const by = Object.fromEntries(plan.next.map((el) => [el.id, el]));
  assert.deepEqual([by.a.groupIds, by.t.groupIds, by.b.groupIds, by.c.groupIds], [[gid], [gid], [gid], ["old", gid]]);
  assert.deepEqual(plan.selection, ["a", "b", "c"]);
  const back = planFresh(plan.next, [{ op: "ungroup", ids: ["c"] }]);
  assert.deepEqual(back.errors, []);
  const after = Object.fromEntries(back.next.map((el) => [el.id, el]));
  assert.deepEqual([after.a.groupIds, after.t.groupIds, after.b.groupIds, after.c.groupIds], [[], [], [], ["old"]]);
  const byId = planFresh(plan.next, [{ op: "ungroup", groupId: gid }]);
  assert.deepEqual(byId.errors, []);
  assert.deepEqual(byId.selection, ["a", "b", "c"]);
});

test("group and ungroup refuse bad input", () => {
  const els = [rect("a"), rect("b", 200), rect("c", 400, 0, 100, 50, { locked: true }), { ...baseElement("t", "text", 0, 0, 10, 10), text: "x", containerId: "a" }];
  const g = (ids_) => planFresh(els, [{ op: "group", ids: ids_ }]).errors.length;
  assert.equal(g(["a", "b"]), 0);
  assert.equal(g(["a"]), 1);
  assert.equal(g(["a", "a"]), 1);
  assert.equal(g(["a", "nope"]), 1);
  assert.equal(g(["a", "c"]), 1, "locked");
  assert.equal(g(["a", "t"]), 1, "a label follows its container");
  assert.equal(g("a"), 1);
  const u = (op) => planFresh(els, [{ op: "ungroup", ...op }]).errors.length;
  assert.equal(u({ ids: ["a"] }), 1, "not in a group");
  assert.equal(u({}), 1);
  assert.equal(u({ groupId: "nope" }), 1);
  assert.equal(u({ groupId: 4 }), 1);
  assert.equal(u({ ids: ["zzz"] }), 1);
});

test("an icon op that reaches planOps directly is refused with a pointer to px_apply", () => {
  assert.match(planFresh([], [{ op: "icon", name: "truck", at: { x: 0, y: 0 } }]).errors[0].error, /px_apply/);
});

// ---- paging ----

test("summarizeScene pages with offset and reports whether more remain", () => {
  const els = Array.from({ length: 450 }, (_, i) => rect(`e${i}`, i * 10));
  const first = summarizeScene(els, { max: 200 });
  assert.deepEqual([first.elements.length, first.total, first.truncated, first.offset], [200, 450, true, 0]);
  const last = summarizeScene(els, { max: 200, offset: 400 });
  assert.deepEqual([last.elements.length, last.truncated, last.elements[0].id], [50, false, "e400"]);
  assert.equal(summarizeScene(els, { max: 200, offset: -5 }).offset, 0);
  assert.equal(summarizeScene(els, { max: 200, offset: 9999 }).elements.length, 0);
});

// ---- tool fixtures ----

function setup({ open = "draw00001", elements = [rect("a"), rect("b", 200)], selection = [], files = {}, publicApi: extraApi = {}, extra = {}, hostExtra = {} } = {}) {
  let scene = elements;
  let current = open;
  const writes = [];
  const snaps = [];
  const added = [];
  const app = { getSceneElementsIncludingDeleted: () => scene, files, addFiles: (list) => { added.push(...list); for (const f of list) files[f.id] = f; } };
  const scenes = { activeApp: () => (current ? app : null), activeUid: () => current, measure, beforeBulk: (a, uid, label) => snaps.push([uid, label]) };
  const guard = { guardedWrite: (a, opts) => { writes.push(opts); scene = opts.next; return true; } };
  const native = { selectedElementIds: () => selection };
  const host = {
    graphName: () => "demo",
    drawing: () => ({ elements: scene }),
    blockInfo: () => ({ pageTitle: "Plant map" }),
    pageUidByTitle: () => null,
    pageTitleOf: () => null,
    pullBlock: () => null,
    drawingsOn: () => [],
    ...hostExtra,
  };
  const opened = [];
  const exported = [];
  const publicApi = {
    apiVersion: 9,
    commands: () => [{ id: "pack.x.a", label: "A", group: "G" }],
    run: async () => ({ ok: true }),
    thumbnail: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
    whenOpen: async (uid, opts) => { opened.push([uid, opts]); current = uid; scene = []; return {}; },
    scene: () => ({
      exportSvg: async (idList, opts) => { exported.push(["svg", idList, opts]); return "<svg></svg>"; },
      exportPng: async (idList, opts) => { exported.push(["png", idList, opts]); return new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }); },
    }),
    ...extraApi,
  };
  let t = 1;
  const tools = Object.fromEntries(createAgentTools({ host, publicApi, api: { data: { q: () => [] } }, scenes, guard, native, now: () => t++, sleep: async () => {}, saveWaitMs: 100, loadImageSize: async () => ({ width: 24, height: 24 }), win: {}, version: "9.9.9", extraToolCount: 2, ...extra }).map((tool) => [tool.name, tool]));
  return { tools, writes, snaps, added, opened, exported, files, setOpen: (u) => { current = u; }, setScene: (s) => { scene = s; }, get scene() { return scene; } };
}
const apply = (s, extra, uid = "draw00001") => s.tools.px_apply.execute({ uid, expectedRevision: sceneRevision(s.scene), requestId: `r${Math.random().toString(36).slice(2, 8)}`, ...extra });

// ---- envelope through the tools ----

test("every tool answers in the envelope, with one session id, and failures carry errorDetail", async () => {
  const s = setup({ open: null });
  const sessions = new Set();
  for (const tool of Object.values(s.tools)) {
    const out = await tool.execute(tool.example);
    assert.equal(typeof out.ok, "boolean", tool.name);
    assert.equal(out.apiVersion, 9, tool.name);
    assert.ok(typeof out.session === "string" && out.session.length > 4, tool.name);
    assert.ok(["ok", "failed", "planned", "replayed"].includes(out.status), tool.name);
    assert.ok(Array.isArray(out.warnings), tool.name);
    assert.ok(["none", "applied", "planned"].includes(out.mutation), tool.name);
    sessions.add(out.session);
    if (!out.ok) {
      assert.ok(ERROR_CODE_LIST.includes(out.code), `${tool.name} ${out.code}`);
      assert.deepEqual(Object.keys(out.errorDetail), ["code", "message", "recover"], tool.name);
      assert.equal(typeof out.error, "string", tool.name);
      assert.equal(out.mutation, "none", tool.name);
    }
  }
  assert.equal(sessions.size, 1);
  const another = setup({ open: null });
  assert.notEqual((await another.tools.px_status.execute()).session, [...sessions][0]);
});

test("the envelope reaches the region tools too, and their failures are coded", async () => {
  const reg = createPlexusExtensionTools({ host: { allRegionBlocks: () => [], pullBlock: () => null }, publicApi: { apiVersion: 9 } });
  const tools = Object.fromEntries(reg.tools.map((t) => [t.name, t]));
  const list = tools.px_list_regions.execute({});
  assert.deepEqual([list.ok, list.status, list.apiVersion, typeof list.session, list.mutation], [true, "ok", 9, "string", "none"]);
  const bad = tools.px_get_region.execute({ uid: "missing01" });
  assert.deepEqual([bad.ok, bad.code, bad.status], [false, "NOT_FOUND", "failed"]);
  assert.ok(bad.recover && bad.errorDetail.code === "NOT_FOUND");
  assert.equal(tools.px_get_region.execute({}).code, "BAD_INPUT");
  const all = await Promise.all(reg.tools.map(async (t) => (await t.execute({})).session));
  assert.equal(new Set(all).size, 1, "one session across region and drawing tools");
});

test("every tool has a runnable example and a side-effects line that matches its read-only flag", () => {
  const reg = createPlexusExtensionTools({});
  assert.ok(reg.tools.length >= 18);
  for (const tool of reg.tools) {
    assert.ok(SIDE_EFFECTS.includes(tool.sideEffects), `${tool.name} sideEffects`);
    assert.ok(tool.example && typeof tool.example === "object", `${tool.name} example`);
    assert.deepEqual(tool.parameters.examples, [tool.example], tool.name);
    const props = tool.parameters.properties ?? {};
    for (const key of Object.keys(tool.example)) assert.ok(key in props, `${tool.name}: ${key} is not a parameter`);
    for (const key of tool.parameters.required ?? []) assert.ok(key in tool.example, `${tool.name}: example lacks ${key}`);
    for (const [key, value] of Object.entries(tool.example)) {
      const spec = props[key];
      if (spec.type === "string") assert.equal(typeof value, "string", `${tool.name}.${key}`);
      if (spec.type === "integer") assert.ok(Number.isInteger(value) && value >= (spec.minimum ?? -Infinity) && value <= (spec.maximum ?? Infinity), `${tool.name}.${key}`);
      if (spec.type === "array") assert.ok(Array.isArray(value), `${tool.name}.${key}`);
      if (spec.enum) assert.ok(spec.enum.includes(value), `${tool.name}.${key}`);
    }
    if (tool.readOnly) assert.ok(tool.sideEffects === "none", `${tool.name}: a read-only tool has no side effects`);
    else assert.notEqual(tool.sideEffects, "none", tool.name);
    assert.ok(tool.description.length <= 220, `${tool.name} description is ${tool.description.length}`);
  }
});

test("the px_apply example ops plan cleanly against an empty drawing", () => {
  const tool = Object.values(setup().tools).find((t) => t.name === "px_apply");
  assert.deepEqual(planFresh([], tool.example.ops).errors, []);
});

// ---- size limit ----

test("an input over 2 MiB is refused with TOO_LARGE before any work, a smaller one is not", async () => {
  const s = setup();
  const big = { uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "huge", ops: [{ op: "add", element: { type: "text", x: 0, y: 0, text: "x".repeat(MAX_INPUT_BYTES + 10) } }] };
  const out = await s.tools.px_apply.execute(big);
  assert.deepEqual([out.ok, out.code, out.status], [false, "TOO_LARGE", "failed"]);
  assert.match(out.recover, /split/i);
  assert.equal(s.writes.length, 0);
  assert.equal(s.snaps.length, 0);
  const guide = s.tools.px_guide.execute({ topic: "x".repeat(MAX_INPUT_BYTES + 1) });
  assert.equal(guide.code, "TOO_LARGE");
  const midSize = s.tools.px_inspect_library.execute({ text: JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [], pad: "y".repeat(3 * 1024 * 1024) }) });
  assert.notEqual(midSize.code, "TOO_LARGE", "the library tool keeps its own 5 MB limit");
  const small = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "fine", ops: [{ op: "select", ids: ["a"] }] });
  assert.equal(small.ok, true);
});

// ---- uid is required for writes ----

test("a write tool without a uid never guesses the open drawing and names px_status", async () => {
  const s = setup();
  const noUid = await s.tools.px_apply.execute({ expectedRevision: sceneRevision(s.scene), requestId: "n1", ops: [{ op: "select", ids: ["a"] }] });
  assert.deepEqual([noUid.ok, noUid.code], [false, "BAD_INPUT"]);
  assert.match(noUid.recover, /px_status/);
  assert.equal(noUid.target, undefined);
  const blank = await s.tools.px_apply.execute({ uid: "  ", expectedRevision: sceneRevision(s.scene), requestId: "n2", ops: [] });
  assert.equal(blank.code, "BAD_INPUT");
  const run = await s.tools.px_run_command.execute({ id: "pack.x.a" });
  assert.deepEqual([run.ok, run.code], [false, "BAD_INPUT"]);
  assert.match(run.recover, /px_status/);
  const open = await s.tools.px_open_drawing.execute({});
  assert.equal(open.code, "BAD_INPUT");
  assert.equal(s.writes.length, 0);
  assert.equal(s.opened.length, 0);
  const wrong = await s.tools.px_apply.execute({ uid: "other0001", expectedRevision: sceneRevision(s.scene), requestId: "n3", ops: [{ op: "select", ids: ["a"] }] });
  assert.equal(wrong.code, "NOT_OPEN");
  assert.equal((await s.tools.px_run_command.execute({ uid: "other0001", id: "pack.x.a" })).code, "NOT_OPEN");
  assert.equal(s.writes.length, 0);
  for (const tool of Object.values(s.tools)) {
    if (tool.readOnly || tool.name === "px_create_drawing" || tool.name === "px_library_add" || tool.name === "px_draw_graph" || tool.name === "px_mindmap" || tool.name === "px_send_region") continue;
    assert.ok(tool.parameters.required.includes("uid"), `${tool.name} requires uid`);
  }
});

test("a read tool may default to the open drawing and says so in target", () => {
  const s = setup();
  const read = s.tools.px_read_scene.execute({});
  assert.deepEqual(read.target, { uid: "draw00001", open: true, defaulted: true });
  const named = s.tools.px_read_scene.execute({ uid: "draw00001" });
  assert.deepEqual(named.target, { uid: "draw00001", open: true });
  assert.deepEqual(s.tools.px_get_selection.execute().target, { uid: "draw00001", defaulted: true });
  assert.deepEqual(s.tools.px_check_layout.execute({}).target.defaulted, true);
  assert.equal(s.tools.px_list_drawings.execute({}).target, undefined);
});

// ---- dry run, receipts ----

test("dryRun plans and returns the receipt without writing, snapshotting or using the requestId", async () => {
  const s = setup();
  const ops = [{ op: "add", element: { id: "m", type: "rectangle", x: 0, y: 100, label: "Mixer" } }, { op: "move", id: "a", dx: 5, dy: 0 }];
  const rev = sceneRevision(s.scene);
  const dry = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "plan-1", dryRun: true, ops });
  assert.deepEqual([dry.ok, dry.dryRun, dry.applied, dry.status, dry.mutation], [true, true, false, "planned", "planned"]);
  assert.equal(dry.receipt.applied, false);
  assert.deepEqual(dry.receipt.counts, { created: 1, updated: 1, deleted: 0 });
  assert.equal(dry.created[0].clientId, "m");
  assert.deepEqual([s.writes.length, s.snaps.length, sceneRevision(s.scene)], [0, 0, rev]);
  assert.equal(dry.persistence, undefined);
  const real = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "plan-1", ops });
  assert.deepEqual([real.ok, real.applied, real.replayed, real.mutation], [true, true, undefined, "applied"]);
  assert.equal(s.writes.length, 1);
  assert.deepEqual(real.receipt.counts, dry.receipt.counts);
  assert.equal((await s.tools.px_result.execute({ requestId: "plan-1" })).ok, true);
});

test("dryRun reports the same refusals a real apply would, and still writes nothing", async () => {
  const s = setup();
  const rev = sceneRevision(s.scene);
  const bad = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "d1", dryRun: true, ops: [{ op: "delete", id: "nope" }] });
  assert.deepEqual([bad.ok, bad.code, bad.errors[0].index], [false, "BAD_INPUT", 0]);
  const stale = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: "00000000", requestId: "d2", dryRun: true, ops: [{ op: "select", ids: ["a"] }] });
  assert.equal(stale.code, "STALE_REVISION");
  const closed = await s.tools.px_apply.execute({ uid: "other0001", expectedRevision: rev, requestId: "d3", dryRun: true, ops: [{ op: "select", ids: ["a"] }] });
  assert.equal(closed.code, "NOT_OPEN");
  const notBool = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev, requestId: "d4", dryRun: "yes", ops: [{ op: "select", ids: ["a"] }] });
  assert.equal(notBool.code, "BAD_INPUT");
  assert.equal(s.writes.length, 0);
});

test("px_result returns the stored receipt of an earlier apply, keeps 50, and refuses unknown or malformed ids", async () => {
  const s = setup();
  const first = await apply(s, { requestId: "keep-0", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  const got = await s.tools.px_result.execute({ requestId: "keep-0" });
  assert.deepEqual([got.ok, got.requestId, got.uid, got.revision, got.stored, got.mutation], [true, "keep-0", "draw00001", first.revision, true, "none"]);
  assert.deepEqual(got.receipt, first.receipt);
  assert.equal(s.writes.length, 1, "reading a receipt writes nothing");
  const missing = await s.tools.px_result.execute({ requestId: "never-sent" });
  assert.deepEqual([missing.ok, missing.code], [false, "NOT_FOUND"]);
  assert.equal((await s.tools.px_result.execute({ requestId: "no good!" })).code, "BAD_INPUT");
  assert.equal((await s.tools.px_result.execute({})).code, "BAD_INPUT");
  for (let i = 1; i <= 50; i++) assert.equal((await apply(s, { requestId: `keep-${i}`, ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] })).ok, true);
  assert.equal((await s.tools.px_result.execute({ requestId: "keep-0" })).code, "NOT_FOUND", "the oldest was dropped");
  assert.equal((await s.tools.px_result.execute({ requestId: "keep-50" })).ok, true);
  const failed = await apply(s, { requestId: "fails", ops: [{ op: "delete", id: "nope" }] });
  assert.equal(failed.ok, false);
  assert.equal((await s.tools.px_result.execute({ requestId: "fails" })).code, "NOT_FOUND", "failures store no receipt");
});

// ---- paging through the tool ----

test("px_read_scene pages 450 elements in a round trip and stops with a null cursor", async () => {
  const els = Array.from({ length: 450 }, (_, i) => rect(`e${i}`, i * 10));
  const s = setup({ elements: els });
  const seen = [];
  let cursor;
  let pages = 0;
  do {
    const page = s.tools.px_read_scene.execute({ limit: 200, ...(cursor ? { cursor } : {}) });
    assert.equal(page.ok, true);
    assert.deepEqual([page.count, page.limit], [450, 200]);
    seen.push(...page.elements.map((e) => e.id));
    pages += 1;
    cursor = page.nextCursor;
    assert.equal(page.truncated, cursor !== null);
    assert.ok(pages < 10);
  } while (cursor);
  assert.equal(pages, 3);
  assert.deepEqual(seen, els.map((e) => e.id));
  assert.equal(new Set(seen).size, 450);
});

test("px_read_scene: default page is 50, limit is clamped to 200, bounds come with it", () => {
  const s = setup({ elements: Array.from({ length: 450 }, (_, i) => rect(`e${i}`, i * 10)) });
  const def = s.tools.px_read_scene.execute({});
  assert.deepEqual([def.returned, def.limit, def.truncated], [50, 50, true]);
  assert.equal(def.bounds.width, 4490 + 100);
  assert.equal(s.tools.px_read_scene.execute({ limit: 5000 }).returned, 200);
  assert.equal(s.tools.px_read_scene.execute({ limit: 0 }).returned, 1);
  const small = setup().tools.px_read_scene.execute({});
  assert.deepEqual([small.returned, small.nextCursor, small.truncated], [2, null, false]);
});

test("px_read_scene: a cursor or pinned revision from before a change is STALE_REVISION, bad ones are BAD_INPUT", async () => {
  const s = setup({ elements: Array.from({ length: 120 }, (_, i) => rect(`e${i}`, i * 10)) });
  const page = s.tools.px_read_scene.execute({ limit: 50 });
  const rev = page.revision;
  assert.equal(s.tools.px_read_scene.execute({ limit: 50, revision: rev, cursor: page.nextCursor }).ok, true);
  assert.equal((await apply(s, { ops: [{ op: "move", id: "e0", dx: 1, dy: 0 }] })).ok, true);
  const stale = s.tools.px_read_scene.execute({ limit: 50, cursor: page.nextCursor });
  assert.deepEqual([stale.ok, stale.code], [false, "STALE_REVISION"]);
  assert.notEqual(stale.revision, rev);
  assert.equal(s.tools.px_read_scene.execute({ revision: rev }).code, "STALE_REVISION");
  assert.equal(s.tools.px_read_scene.execute({ revision: stale.revision }).ok, true);
  assert.equal(s.tools.px_read_scene.execute({ cursor: "garbage" }).code, "BAD_INPUT");
  assert.equal(s.tools.px_read_scene.execute({ revision: 5 }).code, "BAD_INPUT");
  assert.equal(s.tools.px_read_scene.execute({ ids: "a" }).code, "BAD_INPUT");
  assert.equal(s.tools.px_read_scene.execute({ ids: [1] }).code, "BAD_INPUT");
});

test("px_read_scene: ids filter (with bound labels and missingIds) and selectedOnly", () => {
  const label = { ...baseElement("t", "text", 5, 5, 20, 20), text: "Mixer", originalText: "Mixer", containerId: "a" };
  const els = [rect("a", 0, 0, 100, 50, { boundElements: [{ id: "t", type: "text" }] }), label, rect("b", 200), rect("c", 400)];
  const s = setup({ elements: els, selection: ["a", "c"] });
  const some = s.tools.px_read_scene.execute({ ids: ["b", "nope", "a"] });
  assert.deepEqual(some.elements.map((e) => e.id), ["a", "t", "b"]);
  assert.equal(some.elements[0].label, "Mixer");
  assert.deepEqual(some.missingIds, ["nope"]);
  assert.equal(some.count, 3);
  const picked = s.tools.px_read_scene.execute({ selectedOnly: true });
  assert.deepEqual(picked.elements.map((e) => e.id), ["a", "t", "c"]);
  assert.deepEqual(s.tools.px_read_scene.execute({ selectionOnly: true }).elements.map((e) => e.id), ["a", "t", "c"]);
  assert.deepEqual(s.tools.px_read_scene.execute({ selectedOnly: true, ids: ["c", "b"] }).elements.map((e) => e.id), ["c"]);
  assert.equal(s.tools.px_read_scene.execute({ ids: [] }).count, 0);
  const closed = setup({ open: null, hostExtra: { drawing: () => ({ elements: els }) } });
  assert.equal(closed.tools.px_read_scene.execute({ uid: "closed001", selectedOnly: true }).code, "NOT_OPEN");
  assert.equal(closed.tools.px_read_scene.execute({ uid: "closed001", limit: 1 }).returned, 1);
});

// ---- icons ----

test("px_find_icons searches by word, caps the list, lists a starter set for no query, and refuses a non-string", () => {
  const s = setup();
  const found = s.tools.px_find_icons.execute({ query: "flask", limit: 3 });
  assert.equal(found.ok, true);
  assert.ok(found.icons.length >= 1 && found.icons.length <= 3);
  assert.ok(found.icons.every((i) => typeof i.name === "string" && typeof i.tags === "string"));
  assert.ok(found.icons.some((i) => i.name === "flask-conical"));
  assert.ok(found.total >= found.count);
  const starter = s.tools.px_find_icons.execute({});
  assert.equal(starter.count, 20);
  assert.equal(starter.truncated, true);
  assert.equal(s.tools.px_find_icons.execute({ query: "zzzzqqqq" }).count, 0);
  assert.ok(s.tools.px_find_icons.execute({ query: "a", limit: 1000 }).count <= 100);
  assert.equal(s.tools.px_find_icons.execute({ query: 5 }).code, "BAD_INPUT");
});

test("icon op: stores one SVG file, places it at the point, takes size, colour, label and an id", async () => {
  const s = setup();
  const out = await apply(s, { ops: [
    { op: "icon", id: "i1", name: "Flask-Conical", at: { x: 40, y: 60 }, size: 64, color: "#c92a2a", label: "Lab" },
    { op: "icon", name: "flask-conical", x: 200, y: 60, size: 64, color: "#c92a2a" },
    { op: "icon", name: "truck", at: { x: 0, y: 200 } },
  ] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.added.length, 2, "the same icon, colour and size shares one file");
  assert.ok(s.added.every((f) => f.mimeType === "image/svg+xml" && f.dataURL.startsWith("data:image/svg+xml;base64,")));
  const svg = Buffer.from(s.added[0].dataURL.split(",")[1], "base64").toString();
  assert.match(svg, /stroke="#c92a2a"/);
  assert.match(svg, /width="64"/);
  const images = s.scene.filter((el) => el.type === "image");
  assert.equal(images.length, 3);
  assert.deepEqual([images[0].x, images[0].y, images[0].width, images[0].height], [40, 60, 64, 64]);
  assert.equal(images[0].fileId, images[1].fileId);
  assert.notEqual(images[0].fileId, images[2].fileId);
  assert.deepEqual([images[2].width, images[2].height], [48, 48]);
  assert.equal(images[0].customData.plexus.label, "Lab");
  assert.equal(out.created[0].clientId, "i1");
  assert.equal(s.writes.length, 1);
});

test("icon op refuses an unknown name, a missing point, a bad size, a bad colour and unknown fields, and writes nothing", async () => {
  const s = setup();
  const bad = async (op) => { const out = await apply(s, { ops: [{ op: "icon", name: "truck", at: { x: 0, y: 0 }, ...op }] }); assert.equal(out.code, "BAD_INPUT", JSON.stringify(op)); return out; };
  const unknown = await bad({ name: "not-an-icon-name" });
  assert.ok(!JSON.stringify(unknown).includes("not-an-icon-name"));
  await bad({ name: 4 });
  await bad({ at: { x: NaN, y: 0 } });
  await bad({ at: undefined, x: undefined });
  await bad({ size: 4 });
  await bad({ size: 5000 });
  await bad({ color: "" });
  await bad({ color: 4 });
  await bad({ glow: true });
  assert.equal(s.writes.length, 0);
  assert.equal(s.added.length, 0);
});

test("icon ops count as picture ops for px_create_drawing's first batch", async () => {
  const s = setup({ open: null, hostExtra: { pageUidByTitle: (t) => (t === "Plant map" ? "page00001" : null) }, publicApi: { create: async () => ({ uid: "new000001", pageUid: "page00001" }) } });
  const out = await s.tools.px_create_drawing.execute({ page: "Plant map", ops: [{ op: "icon", name: "truck", at: { x: 0, y: 0 } }] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(s.scene.filter((el) => el.type === "image").length, 1);
  assert.equal(s.added.length, 1);
});

// ---- connect, sticky, group through px_apply ----

test("px_apply: connect, sticky, group and ungroup are one undo step each call and select what they made", async () => {
  const s = setup();
  const out = await apply(s, { ops: [
    { op: "add", element: { id: "n", type: "sticky", x: 0, y: 200, text: "Note" } },
    { op: "connect", from: "a", to: "b", fromSide: "right", toSide: "left" },
    { op: "group", ids: ["a", "b"] },
  ] });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.groups.length, 1);
  assert.equal(s.writes.length, 1);
  assert.equal(s.snaps.length, 1);
  assert.equal(s.scene.filter((el) => el.type === "arrow").length, 1);
  assert.deepEqual(Object.keys(s.writes[0].appState.selectedElementIds).sort(), ["a", "b"]);
  const un = await apply(s, { ops: [{ op: "ungroup", groupId: out.groups[0].groupId }] });
  assert.equal(un.ok, true);
  assert.deepEqual(s.scene.find((el) => el.id === "a").groupIds, []);
});

// ---- open drawing ----

test("px_open_drawing opens a drawing, reports revision and mode, and is a no-op for the one already open", async () => {
  const s = setup({ open: null });
  const out = await s.tools.px_open_drawing.execute({ uid: "draw00002", mode: "view" });
  assert.deepEqual([out.ok, out.uid, out.opened, out.mode, out.revision], [true, "draw00002", true, "view", sceneRevision([])]);
  assert.deepEqual(s.opened, [["draw00002", { mode: "view" }]]);
  assert.equal(out.target.uid, "draw00002");
  assert.equal(out.mutation, "none");
  const again = await s.tools.px_open_drawing.execute({ uid: "draw00002" });
  assert.deepEqual([again.ok, again.opened, again.mode], [true, false, "edit"]);
  assert.equal(s.opened.length, 1);
  assert.equal((await s.tools.px_open_drawing.execute({ uid: "draw00003", mode: "tiny" })).code, "BAD_INPUT");
});

test("px_open_drawing: NEEDS_PERSON when opening a screen is not allowed, and each way opening can fail has its own code", async () => {
  const scripted = setup({ open: null, extra: { isScripted: () => true } });
  const refused = await scripted.tools.px_open_drawing.execute({ uid: "draw00002" });
  assert.deepEqual([refused.ok, refused.code], [false, "NEEDS_PERSON"]);
  assert.equal(scripted.opened.length, 0);
  assert.equal((await setup({ open: null, publicApi: { scripted: () => true } }).tools.px_open_drawing.execute({ uid: "draw00002" })).code, "NEEDS_PERSON");
  const failWith = (message) => setup({ open: null, publicApi: { whenOpen: async () => { throw new Error(message); } } }).tools.px_open_drawing.execute({ uid: "draw00002" });
  assert.equal((await failWith("Not a drawing")).code, "NOT_FOUND");
  const busy = await failWith("Another drawing is open");
  assert.deepEqual([busy.code, /person/.test(busy.recover)], ["BUSY", true]);
  assert.equal((await failWith("Busy opening abc")).code, "BUSY");
  assert.equal((await failWith("Timed out")).code, "UNAVAILABLE");
  assert.equal((await failWith("Could not open drawing")).code, "UNAVAILABLE");
  assert.equal((await setup({ open: null, publicApi: { whenOpen: async () => ({}) } }).tools.px_open_drawing.execute({ uid: "draw00002" })).code, "NOT_OPEN");
  const noApi = createAgentTools({ scenes: { activeApp: () => null, activeUid: () => null } }).find((t) => t.name === "px_open_drawing");
  assert.equal((await noApi.execute({ uid: "draw00002" })).code, "UNAVAILABLE");
});

// ---- export ----

test("px_export_image png with options renders the open drawing through exportPng with theme, padding and a fitted scale", async () => {
  const s = setup({ elements: [rect("a", 0, 0, 1000, 500), rect("b", 5000, 0, 100, 50)], selection: ["a"] });
  const plain = await s.tools.px_export_image.execute({ format: "png", theme: "dark", padding: 30 });
  assert.equal(plain.ok, true, JSON.stringify(plain));
  assert.deepEqual([plain.source, plain.theme, plain.padding, plain.scale], ["live", "dark", 30, 2]);
  assert.deepEqual(s.exported.at(-1), ["png", undefined, { scale: 2, padding: 30, theme: "dark" }]);
  assert.ok(plain.dataUrl.startsWith("data:image/png;base64,"));
  const sel = await s.tools.px_export_image.execute({ format: "png", selectionOnly: true });
  assert.deepEqual(s.exported.at(-1)[1], ["a"]);
  assert.deepEqual(sel.size, { width: 2040, height: 1040, pixels: 2040 * 1040 });
  const ids = await s.tools.px_export_image.execute({ format: "png", selection: ["b"] });
  assert.equal(ids.ok, true);
  assert.deepEqual(s.exported.at(-1)[1], ["b"]);
  const area = await s.tools.px_export_image.execute({ format: "png", area: { x: 4900, y: -10, w: 400, h: 100 } });
  assert.equal(area.ok, true);
  assert.deepEqual(s.exported.at(-1)[1], ["b"]);
});

test("px_export_image maxPixels lowers the scale and the receipt says so; an impossible budget is TOO_LARGE", async () => {
  const s = setup({ elements: [rect("a", 0, 0, 1000, 500)] });
  const fits = await s.tools.px_export_image.execute({ format: "png", maxPixels: 1_500_000 });
  assert.equal(fits.ok, true);
  assert.equal(fits.scaleLowered, true);
  assert.ok(fits.scale < 2 && fits.size.pixels <= 1_500_000);
  assert.equal(s.exported.at(-1)[2].scale, fits.scale);
  assert.match(fits.warnings[0], /lowered/);
  const roomy = await s.tools.px_export_image.execute({ format: "png", maxPixels: 50_000_000 });
  assert.deepEqual([roomy.scale, roomy.scaleLowered, roomy.warnings], [2, undefined, []]);
  const tooBig = await s.tools.px_export_image.execute({ format: "png", maxPixels: 10_000 });
  assert.deepEqual([tooBig.ok, tooBig.code], [false, "TOO_LARGE"]);
  assert.match(tooBig.recover, /smaller selection|maxPixels/);
  const before = s.exported.length;
  assert.equal((await s.tools.px_export_image.execute({ format: "png", maxPixels: 10_000 })).ok, false);
  assert.equal(s.exported.length, before, "nothing is rendered when it cannot fit");
});

test("px_export_image svg passes theme and padding for this export, selection and area pick the elements", async () => {
  const s = setup({ elements: [rect("a"), rect("b", 500)] });
  assert.equal((await s.tools.px_export_image.execute({ format: "svg", theme: "dark", padding: 0 })).theme, "dark");
  assert.deepEqual(s.exported.at(-1), ["svg", undefined, { theme: "dark", padding: 0 }]);
  await s.tools.px_export_image.execute({ format: "svg" });
  assert.deepEqual(s.exported.at(-1), ["svg", undefined, undefined]);
  await s.tools.px_export_image.execute({ format: "svg", selection: ["b", "a"] });
  assert.deepEqual(s.exported.at(-1)[1], ["b", "a"]);
  await s.tools.px_export_image.execute({ format: "svg", area: { x: 450, y: 0, w: 200, h: 20 } });
  assert.deepEqual(s.exported.at(-1)[1], ["b"]);
});

test("px_export_image refuses bad options without rendering anything", async () => {
  const s = setup({ elements: [rect("a")], selection: [] });
  const bad = async (args, code = "BAD_INPUT") => { const out = await s.tools.px_export_image.execute({ format: "png", ...args }); assert.equal(out.code, code, JSON.stringify(args)); };
  await bad({ theme: "sepia" });
  await bad({ padding: -1 });
  await bad({ padding: 201 });
  await bad({ padding: 1.5 });
  await bad({ maxPixels: 10 });
  await bad({ maxPixels: "big" });
  await bad({ selection: [] });
  await bad({ selection: [1] });
  await bad({ area: { x: 0, y: 0, w: 0, h: 1 } });
  await bad({ area: { x: 0, y: 0, w: 5, h: 5 }, selection: ["a"] });
  await bad({ selectionOnly: true, selection: ["a"] });
  await bad({ selectionOnly: true });
  await bad({ selection: ["nope"] }, "NOT_FOUND");
  await bad({ area: { x: 900, y: 900, w: 5, h: 5 } });
  assert.equal((await s.tools.px_export_image.execute({ format: "svg", maxPixels: 5000 })).code, "BAD_INPUT");
  assert.equal(s.exported.length, 0);
  const closed = setup({ open: null });
  assert.equal((await closed.tools.px_export_image.execute({ uid: "closed001", format: "png", theme: "dark" })).code, "NOT_OPEN");
  const noPng = setup({ publicApi: { scene: () => ({ exportSvg: async () => "<svg></svg>" }) } });
  assert.equal((await noPng.tools.px_export_image.execute({ format: "png", padding: 5 })).code, "UNAVAILABLE");
  const empty = setup({ elements: [] });
  assert.equal((await empty.tools.px_export_image.execute({ format: "png", padding: 5 })).code, "BAD_INPUT");
});

test("px_export_image png without the new options still uses the saved-drawing thumbnail", async () => {
  const s = setup();
  const out = await s.tools.px_export_image.execute({ format: "png", maxWidth: 5000 });
  assert.deepEqual([out.ok, out.source, out.maxWidth], [true, "saved", 2000]);
  assert.equal(s.exported.length, 0);
});

// ---- guide ----

test("guide: workflow is under 1 KB, rules and import say what they must, the whole is under 14 KB", () => {
  assert.equal(GUIDE_BUDGET, 14000);
  assert.ok(TOPICS.workflow.text.length < WORKFLOW_BUDGET, `workflow is ${TOPICS.workflow.text.length} chars`);
  for (const word of ["px_read_scene", "px_apply", "px_check_layout", "px_export_image", "px_result", "px_open_drawing", "dryRun"]) assert.ok(TOPICS.workflow.text.includes(word), word);
  const rules = TOPICS.rules.text;
  for (const word of ["requestId", "revision", "uid", "NEEDS_PERSON", "Invent"]) assert.ok(rules.includes(word), word);
  const imp = TOPICS.import.text;
  for (const word of ["Mermaid", "SVG", "image op", "px_apply"]) assert.ok(imp.includes(word), word);
  let total = 0;
  for (const name of TOPIC_NAMES) total += TOPICS[name].text.length + TOPICS[name].title.length;
  assert.ok(total < GUIDE_BUDGET, `guide is ${total} chars`);
  assert.equal(guideFor("workflow").ok, true);
  assert.equal(guideFor("RULES").topic, "rules");
});

test("guide ops for connect, sticky, group and ungroup are valid, and every topic example is JSON that parses", () => {
  const ops = [
    { op: "add", element: { id: "a", type: "sticky", x: 0, y: 0, text: "Check the seals" } },
    { op: "add", element: { id: "b", type: "rectangle", x: 400, y: 0, label: "Fill" } },
    { op: "connect", from: "a", to: "b", fromSide: "right", toSide: "left", label: "then" },
    { op: "group", ids: ["a", "b"] },
  ];
  assert.deepEqual(planFresh([], ops).errors, []);
  assert.deepEqual(planFresh([], [...ops.slice(0, 2), { op: "connect", from: "a", to: "b" }]).errors, []);
  for (const topic of Object.values(TOPICS)) {
    for (const line of topic.text.split("\n")) {
      const at = line.indexOf('{"op"');
      if (at < 0 || !line.trimEnd().endsWith("}") || line.includes("...")) continue;
      assert.doesNotThrow(() => JSON.parse(line.slice(at)), line);
    }
  }
});

// ---- misc ----

test("the shared PLAN helper plans without touching the caller's ops", () => {
  const ops = [{ op: "add", element: { type: "rectangle", x: 0, y: 0 } }];
  const frozen = JSON.stringify(ops);
  planOps([], ops, PLAN);
  assert.equal(JSON.stringify(ops), frozen);
});
