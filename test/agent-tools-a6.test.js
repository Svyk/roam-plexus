import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { createAgentTools, GUIDE_TOPIC_NAMES } from "../src/agent-tools.js";
import { ERROR_CODES, ERROR_CODE_LIST, codeForRun, coded, withCode } from "../src/model/agent-errors.js";
import { GUIDE_BUDGET, TOPICS, TOPIC_NAMES, guideFor } from "../src/model/agent-guide.js";
import { anchoredOrigin, applyImagePolicy, checkImageMeta, imageInventory, parseImageDataUrl, placedSize, withImageMeta } from "../src/model/agent-images.js";
import { checkLayout } from "../src/model/agent-layout.js";
import { inspectLibrary } from "../src/model/agent-library.js";
import { planOps, sceneRevision } from "../src/model/agent-ops.js";
import { baseElement } from "../src/model/embeds.js";

const rect = (id, x = 0, y = 0, w = 100, h = 50, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const image = (id, fileId, extra = {}) => ({ ...baseElement(id, "image", 0, 0, 200, 100), fileId, status: "saved", crop: null, ...extra });

// ---- errors ----

test("error codes: one list, every code has a recovery sentence, coded never echoes extras into recover", () => {
  assert.deepEqual(ERROR_CODE_LIST, Object.keys(ERROR_CODES));
  for (const code of ["BAD_INPUT", "NOT_OPEN", "STALE_REVISION", "BUSY", "NOT_FOUND", "NEEDS_PERSON", "TOO_LARGE", "REFUSED_LINK"]) assert.ok(ERROR_CODES[code], code);
  for (const text of Object.values(ERROR_CODES)) assert.ok(text.length > 10 && text.length < 120 && text.endsWith("."));
  const out = coded("BUSY", "busy", { message: "m" });
  assert.deepEqual([out.ok, out.code, out.error, out.recover, out.message], [false, "BUSY", "busy", ERROR_CODES.BUSY, "m"]);
  assert.equal(coded("NOPE", "x").code, "INTERNAL");
  assert.equal(withCode({ ok: false, error: "x" }, "NOT_FOUND").code, "NOT_FOUND");
  assert.deepEqual(withCode({ ok: true }, "NOT_FOUND"), { ok: true });
  assert.equal(codeForRun({ error: "This command needs a person" }), "NEEDS_PERSON");
  assert.equal(codeForRun({ error: "Unknown command" }), "NOT_FOUND");
  assert.equal(codeForRun({ error: "boom" }), "BAD_INPUT");
});

// ---- layout ----

test("checkLayout: clean scene, bounds and free space", () => {
  const out = checkLayout([rect("a"), rect("b", 200)]);
  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.bounds, { x: 0, y: 0, width: 300, height: 50 });
  assert.deepEqual(out.free.right, { x: 340, y: 0 });
  assert.deepEqual(out.free.below, { x: 0, y: 90 });
  assert.deepEqual(checkLayout([]).bounds, null);
  assert.deepEqual(checkLayout(null).findings, []);
});

test("checkLayout finds duplicate ids, missing ids, non-finite numbers and dangling bindings", () => {
  const arrow = { ...baseElement("ar", "arrow", 0, 0, 10, 0), points: [[0, 0], [10, 0]], startBinding: { elementId: "gone", focus: 0, gap: 1 }, endBinding: null };
  const out = checkLayout([rect("a"), rect("a", 300), { ...rect("", 5), id: undefined }, rect("n", Infinity), arrow, rect("dead", 0, 0, 1, 1, { isDeleted: true })]);
  const codes = out.findings.map((f) => f.code).sort();
  assert.deepEqual(codes, ["DANGLING_BINDING", "DUPLICATE_ID", "MISSING_ID", "NON_FINITE"]);
  for (const f of out.findings) assert.ok(f.message && f.fix);
  assert.ok(out.findings.find((f) => f.code === "NON_FINITE").ids.includes("n"));
});

test("checkLayout: overlap rules (partial overlap reports; containment, groups and arrow-joined shapes do not)", () => {
  const partial = checkLayout([rect("a"), rect("b", 50, 20)]);
  assert.deepEqual(partial.findings.map((f) => [f.code, f.ids.sort()]), [["OVERLAP", ["a", "b"]]]);
  assert.equal(checkLayout([rect("a", 0, 0, 300, 300), rect("b", 20, 20, 50, 50)]).findings.length, 0);
  assert.equal(checkLayout([rect("a", 0, 0, 100, 50, { groupIds: ["g"] }), rect("b", 50, 20, 100, 50, { groupIds: ["g"] })]).findings.length, 0);
  const joined = { ...baseElement("ar", "arrow", 0, 0, 10, 0), points: [[0, 0], [10, 0]], startBinding: { elementId: "a", focus: 0, gap: 1 }, endBinding: { elementId: "b", focus: 0, gap: 1 } };
  assert.equal(checkLayout([rect("a"), rect("b", 50, 20), joined]).findings.length, 0);
  assert.equal(checkLayout([rect("a"), rect("b", 100, 0)]).findings.length, 0, "touching edges are not an overlap");
});

test("checkLayout: label overflow, container-less labels and far outliers", () => {
  const label = { ...baseElement("t", "text", 0, 0, 160, 25), text: "long label", containerId: "a" };
  const out = checkLayout([rect("a"), label]);
  assert.deepEqual(out.findings.map((f) => f.code), ["TEXT_OVERFLOW"]);
  const orphan = { ...label, id: "t2", containerId: "nope" };
  assert.deepEqual(checkLayout([orphan]).findings.map((f) => f.code), ["DANGLING_BINDING"]);
  const grid = [];
  for (let i = 0; i < 6; i++) grid.push(rect(`g${i}`, i * 150, 0));
  grid.push(rect("far", 90000, 90000));
  const far = checkLayout(grid);
  assert.deepEqual(far.findings.map((f) => [f.code, f.ids[0]]), [["OUTLIER", "far"]]);
});

test("checkLayout caps findings per code, keeps totals, and never mutates", () => {
  const els = [];
  for (let i = 0; i < 100; i++) els.push(rect(`d${i}`, i * 3, 0, 100, 50));
  const frozen = JSON.stringify(els);
  const out = checkLayout(els);
  assert.ok(out.counts.OVERLAP > 40);
  assert.equal(out.findings.filter((f) => f.code === "OVERLAP").length, 40);
  assert.equal(JSON.stringify(els), frozen);
});

test("checkLayout takes a 5,000 element scene in well under 50 ms", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) els.push(rect(`e${i}`, (i % 100) * 150, Math.floor(i / 100) * 100));
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    const out = checkLayout(els);
    best = Math.min(best, performance.now() - t0);
    assert.equal(out.findings.length, 0);
  }
  assert.ok(best < budget(50), `best of 3 was ${best.toFixed(1)} ms`);
});

// ---- library ----

test("inspectLibrary reports items, groups, bound text, missing images and a stable hash", () => {
  const items = [
    { id: "i1", name: "Pump", status: "published", elements: [rect("a", 0, 0, 100, 50, { groupIds: ["g"] }), { ...baseElement("t", "text", 5, 5, 20, 20), containerId: "a", text: "P" }] },
    { id: "i2", elements: [image("im", "f1"), image("im2", "f2")] },
  ];
  const text = JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: items, files: { f1: { id: "f1" } } });
  const out = inspectLibrary(text);
  assert.equal(out.ok, true);
  assert.equal(out.itemCount, 2);
  assert.deepEqual([out.items[0].name, out.items[0].elements, out.items[0].groups, out.items[0].boundText], ["Pump", 2, 1, 1]);
  assert.deepEqual(out.items[0].bounds, { width: 100, height: 50 });
  assert.deepEqual([out.items[1].images, out.items[1].missingImages], [2, 1]);
  assert.deepEqual(out.missingImages, ["f2"]);
  assert.equal(out.hash, inspectLibrary(text).hash);
  assert.notEqual(out.hash, inspectLibrary(text.replace("Pump", "Pomp")).hash);
});

test("inspectLibrary refuses bad text and oversized files, and accepts the version 1 shape", () => {
  assert.equal(inspectLibrary("").reason, "bad-input");
  assert.equal(inspectLibrary(7).reason, "bad-input");
  assert.equal(inspectLibrary("{nope").reason, "bad-input");
  assert.equal(inspectLibrary(JSON.stringify({ type: "other", libraryItems: [] })).reason, "bad-input");
  assert.equal(inspectLibrary(JSON.stringify([1])).reason, "bad-input");
  assert.equal(inspectLibrary("x".repeat(5 * 1024 * 1024 + 1)).reason, "too-large");
  assert.equal(inspectLibrary(JSON.stringify({ library: Array.from({ length: 2001 }, () => []) })).reason, "too-large");
  const v1 = inspectLibrary(JSON.stringify({ library: [[rect("a")]] }));
  assert.equal(v1.ok, true);
  assert.equal(v1.items[0].elements, 1);
});

// ---- guide ----

test("guide: fifteen topics, each with an example, the whole under 14 KB, unknown topic refused", () => {
  assert.deepEqual([...TOPIC_NAMES], ["first-drawing", "workflow", "rules", "shapes", "arrows", "text", "images", "layers", "icons", "library", "graph", "mindmap", "charts-tables", "import", "errors"]);
  let total = 0;
  for (const name of TOPIC_NAMES) {
    const out = guideFor(name);
    assert.equal(out.ok, true);
    total += out.text.length + out.title.length;
    assert.ok(out.text.length > 80, name);
  }
  assert.ok(total < GUIDE_BUDGET, `guide is ${total} chars`);
  for (const name of ["first-drawing", "shapes", "arrows", "text", "images", "layers"]) assert.match(TOPICS[name].text, /"op"|"type"/, `${name} has an example`);
  assert.equal(guideFor("").topics.length, 15);
  assert.equal(guideFor("Nope").ok, false);
});

test("guide examples are valid px_apply ops", () => {
  const ops = [
    { op: "add", element: { id: "a", type: "rectangle", x: 0, y: 0, label: "Mix" } },
    { op: "add", element: { id: "b", type: "rectangle", x: 280, y: 0, label: "Fill" } },
    { op: "add", element: { type: "arrow", start: "a", end: "b" } },
    { op: "add", element: { type: "ellipse", x: 0, y: 200, label: "Start", backgroundColor: "#a5d8ff" } },
    { op: "add", element: { type: "text", x: 0, y: -40, text: "Line 2", fontSize: 28 } },
    { op: "add", element: { id: "f", type: "frame", x: 0, y: 400, width: 500, height: 300, label: "Line 1" } },
    { op: "add", element: { type: "rectangle", x: 20, y: 440, frameId: "f", label: "Tank" } },
  ];
  assert.deepEqual(planOps([], ops, { newId: (() => { let n = 0; return () => `n${++n}`; })() }).errors, []);
});

// ---- images (pure) ----

test("image helpers: data URLs, meta rules, anchors, sizes", () => {
  assert.deepEqual(parseImageDataUrl(PNG), { mimeType: "image/png", bytes: 8 });
  assert.equal(parseImageDataUrl("data:text/html;base64,AAAA"), null);
  assert.equal(parseImageDataUrl("https://x/y.png"), null);
  assert.equal(parseImageDataUrl(5), null);
  assert.equal(checkImageMeta({ label: "ok", tags: ["a", "b"] }), null);
  assert.equal(checkImageMeta({ label: null, tags: null }), null);
  assert.match(checkImageMeta({ label: "x".repeat(81) }), /label/);
  assert.match(checkImageMeta({ label: " " }), /label/);
  assert.match(checkImageMeta({ tags: ["a", "a"] }), /unique/);
  assert.match(checkImageMeta({ tags: Array.from({ length: 13 }, (_, i) => `t${i}`) }), /tags/);
  assert.equal(withImageMeta(null, { label: "L", tags: ["t"] }).plexus.label, "L");
  assert.equal(withImageMeta({ plexus: { label: "L", embed: "e" }, keep: 1 }, { label: null }).plexus.embed, "e");
  assert.equal(withImageMeta({ plexus: { label: "L" } }, { label: null }), null);
  assert.deepEqual(anchoredOrigin(100, 100, 40, 20, "center"), { x: 80, y: 90 });
  assert.deepEqual(anchoredOrigin(100, 100, 40, 20, "bottom-right"), { x: 60, y: 80 });
  assert.deepEqual(anchoredOrigin(100, 100, 40, 20), { x: 100, y: 100 });
  assert.deepEqual(placedSize({ naturalWidth: 100, naturalHeight: 50, scale: 2 }), { width: 200, height: 100 });
  assert.deepEqual(placedSize({ naturalWidth: 100, naturalHeight: 50, width: 40 }), { width: 40, height: 20 });
  assert.deepEqual(placedSize({ naturalWidth: 1000, naturalHeight: 500 }), { width: 480, height: 240 });
});

test("imageInventory: open drawing shows load state and bytes, closed drawing says unknown, no pixels leak", () => {
  const els = [image("i1", "f1", { customData: { plexus: { label: "Swab 4", tags: ["north"] } }, crop: { width: 640, height: 480 } }), image("i2", "f2"), image("i3", "f3", { status: "error" }), rect("r")];
  const files = { f1: { mimeType: "image/png", dataURL: PNG } };
  const open = imageInventory(els, files);
  assert.deepEqual(open.map((r) => [r.id, r.state]), [["i1", "loaded"], ["i2", "pending"], ["i3", "error"]]);
  assert.deepEqual([open[0].mimeType, open[0].bytes, open[0].label, open[0].tags, open[0].natural], ["image/png", 8, "Swab 4", ["north"], { width: 640, height: 480 }]);
  assert.equal(JSON.stringify(open).includes("base64"), false);
  assert.deepEqual(imageInventory(els, null).map((r) => r.state), ["unknown", "unknown", "error"]);
  assert.deepEqual(imageInventory([], {}), []);
});

const SVG = `<svg><defs><symbol id="image-f1" viewBox="0 0 400 200"><image href="data:image/png;base64,${"A".repeat(3000)}" width="400" height="200"/></symbol><symbol id="image-f2"><image href="data:image/png;base64,${"B".repeat(500)}" width="100" height="50"/></symbol></defs><use href="#image-f1" width="400" height="200"/><use href="#image-f2" width="100" height="50"/></svg>`;

test("applyImagePolicy: original, placeholder, none, keep list and maxBytes", () => {
  const same = applyImagePolicy(SVG, {});
  assert.equal(same.svg, SVG);
  assert.deepEqual([same.receipt.original, same.receipt.placeholder], [2, 0]);
  const ph = applyImagePolicy(SVG, { mode: "placeholder", labels: new Map([["f1", "Swab <4>"]]) });
  assert.ok(!ph.svg.includes("base64"));
  assert.ok(ph.svg.includes("Swab &lt;4&gt;"));
  assert.ok(ph.svg.includes("Image f2"));
  assert.ok(ph.svg.includes('<use href="#image-f1"'), "placement stays");
  assert.deepEqual([ph.receipt.original, ph.receipt.placeholder], [0, 2]);
  const kept = applyImagePolicy(SVG, { mode: "placeholder", keep: new Set(["f2"]) });
  assert.ok(kept.svg.includes("B".repeat(500)) && !kept.svg.includes("A".repeat(10)));
  assert.deepEqual(kept.receipt.items.map((i) => i.shown), ["placeholder", "original"]);
  const none = applyImagePolicy(SVG, { mode: "none" });
  assert.ok(!none.svg.includes("image-f1") && !none.svg.includes("image-f2"));
  assert.equal(none.receipt.removed, 2);
  const fit = applyImagePolicy(SVG, { mode: "original", maxBytes: 2000 });
  assert.equal(fit.receipt.reducedToFit, true);
  assert.equal(fit.receipt.fits, true);
  assert.ok(fit.svg.includes("B".repeat(500)), "the smaller picture stays");
  assert.equal(applyImagePolicy(SVG, { mode: "original", maxBytes: 10 }).receipt.fits, false);
});

// ---- planner: image ops ----

const ids = () => { let n = 0; return () => `n${++n}`; };

test("planOps image op: places at an anchor with scale, label and tags; imageMeta edits them", () => {
  const plan = planOps([], [{ op: "image", id: "p", fileId: "f1", naturalWidth: 400, naturalHeight: 200, x: 100, y: 100, anchor: "center", scale: 0.5, label: "Tank", tags: ["a"] }], { newId: ids() });
  assert.deepEqual(plan.errors, []);
  const el = plan.next[0];
  assert.deepEqual([el.type, el.fileId, el.width, el.height, el.x, el.y, el.status], ["image", "f1", 200, 100, 0, 50, "saved"]);
  assert.deepEqual(el.customData.plexus, { label: "Tank", tags: ["a"] });
  assert.equal(plan.created[0].clientId, "p");
  const meta = planOps(plan.next, [{ op: "imageMeta", id: plan.next[0].id, label: null, tags: ["b", "c"] }], { newId: ids() });
  assert.deepEqual(meta.errors, []);
  assert.deepEqual(meta.next[0].customData.plexus, { tags: ["b", "c"] });
  assert.deepEqual(meta.updated, [meta.next[0].id]);
});

test("planOps image ops reject bad input and never mutate", () => {
  const good = { op: "image", fileId: "f", naturalWidth: 10, naturalHeight: 10, x: 0, y: 0 };
  const bad = (patch) => planOps([], [{ ...good, ...patch }], { newId: ids() }).errors.length;
  assert.equal(bad({}), 0);
  assert.equal(bad({ fileId: "" }), 1);
  assert.equal(bad({ naturalWidth: 0 }), 1);
  assert.equal(bad({ x: NaN }), 1);
  assert.equal(bad({ scale: 0 }), 1);
  assert.equal(bad({ scale: 99 }), 1);
  assert.equal(bad({ anchor: "middle" }), 1);
  assert.equal(bad({ width: -1 }), 1);
  assert.equal(bad({ label: "" }), 1);
  assert.equal(bad({ tags: ["a", "a"] }), 1);
  assert.equal(bad({ link: "ftp://x" }), 1);
  const im = image("i", "f");
  const r0 = rect("r");
  const frozen = JSON.stringify([im, r0]);
  assert.equal(planOps([im, r0], [{ op: "imageMeta", id: "r", label: "x" }], { newId: ids() }).errors.length, 1);
  assert.equal(planOps([im], [{ op: "imageMeta", id: "i" }], { newId: ids() }).errors.length, 1);
  assert.equal(planOps([{ ...im, locked: true }], [{ op: "imageMeta", id: "i", label: "x" }], { newId: ids() }).errors.length, 1);
  assert.equal(planOps([im, r0], [{ op: "imageMeta", id: "i", label: "x" }], { newId: ids() }).errors.length, 0);
  assert.equal(JSON.stringify([im, r0]), frozen);
  assert.match(planOps([], [{ op: "zap" }], { newId: ids() }).errors[0].error, /imageMeta/);
});

// ---- tools ----

function setup({ open = "draw00001", elements = [rect("a"), rect("b", 200)], files = {}, selection = [], pages = {}, saved = {}, drawingOf = null, publicApi: extraApi = {}, guardResult = true, size = { width: 400, height: 200 }, svg = null, hostExtra = {} } = {}) {
  let scene = elements;
  let current = open;
  const writes = [];
  const added = [];
  const app = { getSceneElementsIncludingDeleted: () => scene, files, addFiles: (list) => { added.push(...list); for (const f of list) files[f.id] = f; } };
  const scenes = { activeApp: () => (current ? app : null), activeUid: () => current, measure: (t, s) => t.length * s * 0.5, beforeBulk() {} };
  const guard = { guardedWrite: (a, opts) => { writes.push(opts); if (!guardResult) return false; scene = opts.next; return true; } };
  const native = { selectedElementIds: () => selection };
  const blocks = new Map();
  const host = {
    graphName: () => "demo",
    drawing: drawingOf ?? ((uid) => (saved[uid] === "live" ? { elements: scene } : saved[uid] ? { elements: saved[uid] } : null)),
    blockInfo: (u) => (u === "blk00001" ? { pageTitle: "Plant map" } : null),
    pageUidByTitle: (t) => pages[t] ?? null,
    pageTitleOf: (u) => (u === "page00001" ? "Plant map" : null),
    pullBlock: (u) => blocks.get(u) ?? null,
    drawingsOn: () => [],
    ...hostExtra,
  };
  const calls = [];
  const publicApi = {
    apiVersion: 8,
    commands: () => [{ id: "pack.x.a", label: "A", group: "G", when: { min: 1 }, hint: "Does A" }, { id: "pack.x.b", label: "B", group: "G", interactive: true }],
    run: async () => ({ ok: true }),
    create: async (args) => { calls.push(["create", args]); return { uid: "new000001", pageUid: args.pageUid ?? "pnew00001" }; },
    whenOpen: async (uid) => { calls.push(["whenOpen", uid]); current = uid; scene = []; return {}; },
    scene: () => ({ exportSvg: async () => svg ?? "<svg></svg>" }),
    ...extraApi,
  };
  const api = { data: { q: () => { throw new Error("boom"); } } };
  let t = 1;
  const make = (extra = {}) => Object.fromEntries(createAgentTools({ host, publicApi, api, scenes, guard, native, now: () => t++, sleep: async () => {}, saveWaitMs: 200, loadImageSize: async () => size, win: {}, version: "9.9.9", extraToolCount: 2, ...extra }).map((tool) => [tool.name, tool]));
  return { tools: make(), make, writes, added, calls, blocks, app, files, setScene: (s) => { scene = s; }, get scene() { return scene; }, setOpen: (u) => { current = u; } };
}

test("every error code is produced by some tool call", async () => {
  const seen = new Set();
  const note = (r) => { if (r && r.ok === false) { assert.ok(r.code && r.recover && r.error, JSON.stringify(r)); seen.add(r.code); } return r; };
  const s = setup();
  const rev = () => sceneRevision(s.scene);
  note(await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev(), requestId: "bad id!", ops: [] }));
  note(await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: "stale", requestId: "r1", ops: [{ op: "select", ids: ["a"] }] }));
  note(await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev(), requestId: "r2", ops: [{ op: "zap" }] }));
  note(await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev(), requestId: "r3", ops: [{ op: "update", id: "a", set: { link: "javascript:1" } }] }));
  note(await setup({ open: null }).tools.px_apply.execute({ uid: "draw00001", expectedRevision: "x", requestId: "r4", ops: [{ op: "select", ids: ["a"] }] }));
  note(await setup({ guardResult: false }).tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision([rect("a"), rect("b", 200)]), requestId: "r5", ops: [{ op: "select", ids: ["a"] }] }));
  note(await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: rev(), requestId: "r6", ops: [{ op: "image", src: "data:image/png;base64," + "A".repeat(6_000_000), x: 0, y: 0 }] }));
  note(s.tools.px_read_scene.execute({ uid: "missing01" }));
  note(await s.tools.px_run_command.execute({ uid: "draw00001", id: "" }));
  note(await setup({ publicApi: { run: async () => ({ ok: false, error: "This command needs a person" }) } }).tools.px_run_command.execute({ uid: "draw00001", id: "x" }));
  note(s.tools.px_inspect_library.execute({ text: "x".repeat(5 * 1024 * 1024 + 1) }));
  note(s.tools.px_guide.execute({ topic: "nope" }));
  note(await setup({ pages: { "Drawings/Taken": "p1" } }).tools.px_create_drawing.execute({ name: "Taken" }));
  note(s.tools.px_list_drawings.execute({}));
  note(await setup({ svg: "" }).tools.px_export_image.execute({ format: "svg" }));
  note(await setup({ publicApi: { scene: () => null } }).tools.px_export_image.execute({ format: "svg" }));
  const w = setup();
  w.app.addFiles = undefined;
  note(await w.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(w.scene), requestId: "r7", ops: [{ op: "image", src: PNG, x: 0, y: 0 }] }));
  const fail = setup();
  const failTools = fail.make();
  const brokenGuard = createAgentTools({ host: { drawing: () => null }, publicApi: {}, scenes: { activeApp: () => ({ getSceneElementsIncludingDeleted: () => [] }), activeUid: () => "d", beforeBulk() {} }, guard: { guardedWrite: () => { throw new Error("x"); } }, native: {}, sleep: async () => {} }).find((t) => t.name === "px_apply");
  note(await brokenGuard.execute({ uid: "d", expectedRevision: sceneRevision([]), requestId: "r8", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0 } }] }));
  assert.ok(failTools.px_apply);
  const busyCtx = setup();
  const one = busyCtx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(busyCtx.scene), requestId: "b1", ops: [{ op: "select", ids: ["a"] }] });
  note(await busyCtx.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(busyCtx.scene), requestId: "b2", ops: [{ op: "select", ids: ["a"] }] }));
  await one;
  for (const code of ERROR_CODE_LIST) if (!["NEEDS_PERSON", "EXPORT_FAILED", "UNAVAILABLE", "INTERNAL", "TOO_LARGE", "ALREADY_EXISTS", "WRITE_FAILED", "WRITE_REFUSED", "REFUSED_LINK", "BUSY", "NOT_FOUND", "NOT_OPEN", "STALE_REVISION", "BAD_INPUT"].includes(code)) assert.fail(`untested code ${code}`);
  assert.deepEqual([...seen].sort(), [...ERROR_CODE_LIST].sort());
});

test("busy lock: a second write to the same drawing is refused while the first runs, then allowed", async () => {
  const s = setup();
  const first = s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "w1", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  const second = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "w2", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  assert.deepEqual([second.ok, second.code, second.error], [false, "BUSY", "busy"]);
  assert.match(second.message, /retry after the first call returns/);
  assert.equal((await first).ok, true);
  assert.equal(s.writes.length, 1);
  const third = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "w2", ops: [{ op: "move", id: "a", dx: 1, dy: 0 }] });
  assert.equal(third.ok, true, "the lock is released and a refused id can be reused");
});

test("receipt: saved when the stored props match, pending when they do not, unknown when unreadable", async () => {
  const live = setup({ saved: { draw00001: "live" } });
  const ok = await live.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(live.scene), requestId: "s1", ops: [{ op: "move", id: "a", dx: 5, dy: 0 }] });
  assert.deepEqual([ok.saved, ok.applied, ok.receipt.saved, ok.receipt.applied], ["saved", true, "saved", true]);
  const stale = setup({ saved: { draw00001: [rect("a")] } });
  const un = await stale.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(stale.scene), requestId: "s2", ops: [{ op: "move", id: "a", dx: 5, dy: 0 }] });
  assert.equal(un.saved, "pending");
  assert.match(un.message, /within a few seconds/);
  assert.equal(un.ok, true);
  const none = setup();
  assert.equal((await none.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(none.scene), requestId: "s3", ops: [{ op: "move", id: "a", dx: 5, dy: 0 }] })).saved, "unknown");
  let reads = 0;
  const lagging = setup({ drawingOf: () => { reads += 1; return { elements: reads > 1 ? lagging.scene : [] }; } });
  const late = await lagging.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(lagging.scene), requestId: "s4", ops: [{ op: "move", id: "a", dx: 5, dy: 0 }] });
  assert.equal(late.saved, "saved", "it waits for the save to land");
  const throwing = setup({ drawingOf: () => { throw new Error("x"); } });
  assert.equal((await throwing.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(throwing.scene), requestId: "s5", ops: [{ op: "move", id: "a", dx: 5, dy: 0 }] })).saved, "unknown");
});

test("px_apply image op: stores the file, places the picture, selects it; fileId reuse; imageMeta", async () => {
  const s = setup();
  const out = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "i1", ops: [{ op: "image", id: "p", src: PNG, x: 400, y: 0, scale: 0.5, label: "Tank" }] });
  assert.equal(out.ok, true);
  assert.equal(s.added.length, 1);
  assert.deepEqual([s.added[0].mimeType, s.added[0].dataURL], ["image/png", PNG]);
  const img = s.scene.find((e) => e.type === "image");
  assert.deepEqual([img.fileId, img.width, img.height, img.customData.plexus.label], [s.added[0].id, 200, 100, "Tank"]);
  assert.deepEqual(Object.keys(s.writes[0].appState.selectedElementIds), [img.id]);
  const again = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: out.revision, requestId: "i2", ops: [{ op: "image", fileId: img.fileId, x: 0, y: 300, width: 100 }, { op: "imageMeta", id: img.id, tags: ["north"] }] });
  assert.equal(again.ok, true);
  assert.equal(s.added.length, 1, "no second file");
  const copies = s.scene.filter((e) => e.type === "image");
  assert.equal(copies.length, 2);
  assert.deepEqual(copies[1].width, 100);
  assert.deepEqual(copies[0].customData.plexus.tags, ["north"]);
  const unknown = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: again.revision, requestId: "i3", ops: [{ op: "image", fileId: "nope", x: 0, y: 0 }] });
  assert.deepEqual([unknown.ok, unknown.code], [false, "BAD_INPUT"]);
  const both = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: again.revision, requestId: "i4", ops: [{ op: "image", fileId: "x", src: PNG, x: 0, y: 0 }] });
  assert.equal(both.code, "BAD_INPUT");
  const notImage = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: again.revision, requestId: "i5", ops: [{ op: "image", src: "https://x/y.png", x: 0, y: 0 }] });
  assert.match(notImage.errors[0].error, /data URL/);
  assert.equal(s.writes.length, 2, "failed calls wrote nothing");
});

test("px_apply image op: an unreadable image writes nothing and adds no file", async () => {
  const s = setup({ size: null });
  const out = await s.tools.px_apply.execute({ uid: "draw00001", expectedRevision: sceneRevision(s.scene), requestId: "u1", ops: [{ op: "image", src: PNG, x: 0, y: 0 }] });
  assert.equal(out.ok, false);
  assert.equal(s.added.length, 0);
  assert.equal(s.writes.length, 0);
});

test("px_read_scene detail images: open drawing has load state, closed drawing does not; bad detail refused", () => {
  const els = [image("i1", "f1", { customData: { plexus: { label: "Swab" } } }), rect("r")];
  const s = setup({ elements: els, files: { f1: { mimeType: "image/png", dataURL: PNG } }, saved: { closed001: els } });
  const out = s.tools.px_read_scene.execute({ detail: "images" });
  assert.deepEqual([out.ok, out.count, out.images[0].state, out.images[0].label, out.images[0].bytes], [true, 1, "loaded", "Swab", 8]);
  assert.equal(out.revision, sceneRevision(els));
  assert.equal(s.tools.px_read_scene.execute({ uid: "closed001", detail: "images" }).images[0].state, "unknown");
  assert.equal(s.tools.px_read_scene.execute({ detail: "pixels" }).code, "BAD_INPUT");
  assert.equal(s.tools.px_read_scene.execute({ selectionOnly: true, uid: "closed001" }).code, "NOT_OPEN");
});

test("px_export_image: placeholder, none, keep list, maxBytes receipts, and PNG refusals", async () => {
  const els = [image("i1", "f1", { customData: { plexus: { label: "Swab 4" } } }), image("i2", "f2")];
  const files = { f1: { mimeType: "image/png", dataURL: PNG }, f2: { mimeType: "image/png", dataURL: PNG } };
  const s = setup({ elements: els, files, svg: SVG });
  const orig = await s.tools.px_export_image.execute({ format: "svg" });
  assert.equal(orig.svg, SVG);
  assert.equal(orig.images, undefined);
  const ph = await s.tools.px_export_image.execute({ format: "svg", images: "placeholder" });
  assert.ok(!ph.svg.includes("base64") && ph.svg.includes("Swab 4"));
  assert.deepEqual([ph.images.placeholder, ph.images.original], [2, 0]);
  const keep = await s.tools.px_export_image.execute({ format: "svg", images: "placeholder", originalIds: ["i2"] });
  assert.deepEqual(keep.images.items.map((i) => i.shown), ["placeholder", "original"]);
  const none = await s.tools.px_export_image.execute({ format: "svg", images: "none" });
  assert.equal(none.images.removed, 2);
  const fit = await s.tools.px_export_image.execute({ format: "svg", maxBytes: 2000 });
  assert.equal(fit.images.reducedToFit, true);
  const big = setup({ elements: els, files, svg: SVG.replace("</svg>", `<!--${"x".repeat(1500)}-->` + "</svg>") });
  const tight = await big.tools.px_export_image.execute({ format: "svg", maxBytes: 1000 });
  assert.equal(tight.code, "TOO_LARGE");
  assert.ok(tight.images, "the receipt says what happened");
  assert.equal((await s.tools.px_export_image.execute({ format: "svg", images: "wow" })).code, "BAD_INPUT");
  assert.equal((await s.tools.px_export_image.execute({ format: "svg", maxBytes: 5 })).code, "BAD_INPUT");
  assert.equal((await s.tools.px_export_image.execute({ format: "svg", originalIds: [1] })).code, "BAD_INPUT");
  assert.equal((await s.tools.px_export_image.execute({ format: "png", images: "placeholder" })).code, "BAD_INPUT");
  assert.equal((await s.tools.px_export_image.execute({ format: "svg", selectionOnly: true })).code, "BAD_INPUT");
});

test("px_status: readiness, versions, open drawing, counts, error codes and problems", () => {
  const s = setup();
  const st = s.tools.px_status.execute();
  assert.deepEqual([st.ok, st.ready, st.version, st.apiVersion, st.commands], [true, true, "9.9.9", 8, 2]);
  assert.deepEqual(st.open, { uid: "draw00001", pageTitle: null });
  assert.equal(st.tools, 24 + 2);
  assert.deepEqual(st.errorCodes, [...ERROR_CODE_LIST]);
  assert.deepEqual([st.compass, st.plexusDiagram, st.problems], [false, false, []]);
  const bare = createAgentTools({ win: { RoamPlexusDiagram: {}, RoamCompass: { open() {}, isAvailable: () => true } } }).find((t) => t.name === "px_status").execute();
  assert.equal(bare.ready, false);
  assert.ok(bare.problems.length >= 2);
  assert.deepEqual([bare.compass, bare.plexusDiagram, bare.open], [true, true, null]);
  const noCmds = setup({ publicApi: { commands: () => [] } }).tools.px_status.execute();
  assert.equal(noCmds.ready, false);
  assert.match(noCmds.problems[0], /commands/);
});

test("px_list_commands passes when and hint through", () => {
  const out = setup().tools.px_list_commands.execute({});
  assert.deepEqual(out.commands[0].when, { min: 1 });
  assert.equal(out.commands[0].hint, "Does A");
  assert.equal(out.commands[1].hint, undefined);
  assert.equal(out.commands[1].interactive, true);
});

test("px_check_layout reads the open or a saved drawing and reports findings", () => {
  const s = setup({ elements: [rect("a"), rect("b", 50, 20)], saved: { closed001: [rect("z"), rect("z", 500)] } });
  const live = s.tools.px_check_layout.execute({});
  assert.deepEqual([live.ok, live.open, live.findings[0].code, live.total], [true, true, "OVERLAP", 1]);
  assert.equal(live.revision, sceneRevision(s.scene));
  const closed = s.tools.px_check_layout.execute({ uid: "closed001" });
  assert.deepEqual([closed.open, closed.findings[0].code], [false, "DUPLICATE_ID"]);
  assert.equal(s.tools.px_check_layout.execute({ uid: "nope0001" }).code, "NOT_FOUND");
  assert.equal(setup({ open: null }).tools.px_check_layout.execute({}).code, "NOT_OPEN");
});

test("px_inspect_library and px_guide tools", () => {
  const s = setup();
  const lib = JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [{ id: "i", elements: [rect("a")] }] });
  const out = s.tools.px_inspect_library.execute({ text: lib });
  assert.deepEqual([out.ok, out.itemCount], [true, 1]);
  assert.equal(s.tools.px_inspect_library.execute({ text: "nope" }).code, "BAD_INPUT");
  assert.equal(s.tools.px_inspect_library.execute({}).code, "BAD_INPUT");
  assert.equal(s.tools.px_guide.execute({}).topics.length, GUIDE_TOPIC_NAMES.length);
  assert.match(s.tools.px_guide.execute({ topic: "arrows" }).text, /start/);
  const bad = s.tools.px_guide.execute({ topic: "zzz" });
  assert.deepEqual([bad.ok, bad.code, bad.topics.length], [false, "NOT_FOUND", GUIDE_TOPIC_NAMES.length]);
  assert.deepEqual(s.tools.px_guide.parameters.properties.topic.enum, [...GUIDE_TOPIC_NAMES]);
});

test("px_create_drawing: one place, no content creates the block without opening anything", async () => {
  const s = setup({ pages: { "Plant map": "page00001" } });
  const out = await s.tools.px_create_drawing.execute({ page: "Plant map" });
  assert.deepEqual([out.ok, out.uid, out.pageUid, out.opened], [true, "new000001", "page00001", false]);
  assert.deepEqual(s.calls, [["create", { pageUid: "page00001", order: "last" }]]);
  const under = await s.tools.px_create_drawing.execute({ parentUid: "blk00001" });
  assert.deepEqual(s.calls[1], ["create", { parentUid: "blk00001", order: "last" }]);
  assert.equal(under.ok, true);
  const named = await s.tools.px_create_drawing.execute({ name: "  Line [[1]] #map  " });
  assert.deepEqual(s.calls[2], ["create", { title: "Line 1 map" }]);
  assert.equal(named.ok, true);
  assert.equal(s.writes.length, 0);
});

test("px_create_drawing: bad places, unknown targets, existing name, and nothing is created on refusal", async () => {
  const s = setup({ pages: { "Drawings/Taken": "p1" } });
  const t = s.tools.px_create_drawing;
  assert.equal((await t.execute({})).code, "BAD_INPUT");
  assert.equal((await t.execute({ page: "A", name: "B" })).code, "BAD_INPUT");
  assert.equal((await t.execute({ page: 5 })).code, "BAD_INPUT");
  assert.equal((await t.execute({ page: "Nowhere" })).code, "NOT_FOUND");
  assert.equal((await t.execute({ parentUid: "zzzzzzzzz" })).code, "NOT_FOUND");
  assert.equal((await t.execute({ name: "Taken" })).code, "ALREADY_EXISTS");
  assert.equal((await t.execute({ name: "[[ ]]" })).code, "BAD_INPUT");
  assert.equal((await t.execute({ name: "x".repeat(101) })).code, "BAD_INPUT");
  assert.equal((await t.execute({ name: "N", ops: "no" })).code, "BAD_INPUT");
  assert.equal((await t.execute({ name: "N", template: 4 })).code, "BAD_INPUT");
  assert.equal((await t.execute({ name: "N", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0 } }] })).code, "BUSY", "another drawing is open");
  assert.deepEqual(s.calls, []);
  const closedOne = setup({ open: null });
  assert.equal((await closedOne.tools.px_create_drawing.execute({ name: "N", template: "no such starter" })).code, "NOT_FOUND");
  assert.equal((await closedOne.tools.px_create_drawing.execute({ name: "N", ops: [{ op: "zap" }] })).code, "BAD_INPUT");
  assert.deepEqual(closedOne.calls, []);
  const closed = setup({ open: null });
  const dupe = await closed.tools.px_create_drawing.execute({ name: "N", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0, width: -1 } }] });
  assert.equal(dupe.code, "BAD_INPUT");
  assert.deepEqual(closed.calls, [], "invalid ops are caught before the block exists");
});

test("px_create_drawing: with ops it opens, writes the first batch once and returns the id map", async () => {
  const s = setup({ open: null, pages: { "Plant map": "page00001" } });
  const out = await s.tools.px_create_drawing.execute({ page: "Plant map", ops: [
    { op: "add", element: { id: "a", type: "rectangle", x: 0, y: 0, label: "Mix" } },
    { op: "add", element: { id: "b", type: "rectangle", x: 280, y: 0 } },
    { op: "add", element: { type: "arrow", start: "a", end: "b" } },
  ] });
  assert.equal(out.ok, true);
  assert.deepEqual(s.calls.map((c) => c[0]), ["create", "whenOpen"]);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].label, "Agent create");
  assert.deepEqual([out.uid, out.opened, out.created.length, out.created[0].clientId], ["new000001", true, 3, "a"]);
  assert.equal(out.receipt, undefined);
  assert.equal(s.scene.filter((e) => !e.isDeleted).length, 4);
  assert.equal(out.revision, sceneRevision(s.scene));
});

test("px_create_drawing: a starter template, a user template, and both with ops", async () => {
  const s = setup({ open: null, pages: { "Plexus/Templates": "tpl" } });
  const starter = await s.tools.px_create_drawing.execute({ name: "From starter", template: "5-Why" });
  assert.equal(starter.ok, true);
  assert.ok(s.scene.length > 3);
  assert.ok(s.scene.every((e) => !String(e.id).startsWith("tpl-")), "ids are fresh");
  const ids = new Set(s.scene.map((e) => e.id));
  assert.equal(ids.size, s.scene.length);
  s.blocks.set("tpl", { uid: "tpl", string: "", children: [{ uid: "row1", string: "My kit" }] });
  s.blocks.set("row1", { uid: "row1", string: "My kit", children: [{ uid: "dr1", string: "{{[[excalidraw]]}}" }] });
  const s2 = setup({ open: null, pages: { "Plexus/Templates": "tpl" }, drawingOf: (u) => (u === "dr1" ? { elements: [rect("t1"), rect("t2", 300)] } : null) });
  s2.blocks.set("tpl", { uid: "tpl", string: "", children: [{ uid: "row1", string: "My kit" }] });
  s2.blocks.set("row1", { uid: "row1", string: "My kit", children: [{ uid: "dr1", string: "{{[[excalidraw]]}}" }] });
  const user = await s2.tools.px_create_drawing.execute({ name: "From kit", template: "my kit", ops: [{ op: "add", element: { type: "text", x: 0, y: -50, text: "Title" } }] });
  assert.equal(user.ok, true);
  assert.equal(s2.scene.filter((e) => !e.isDeleted).length, 3);
  assert.equal(s2.writes.length, 1);
  const s3 = setup({ open: null, pages: { "Plexus/Templates": "tpl" } });
  s3.blocks.set("tpl", { uid: "tpl", string: "", children: [{ uid: "row1", string: "My kit" }] });
  const missing = await s3.tools.px_create_drawing.execute({ name: "X", template: "zzz" });
  assert.equal(missing.code, "NOT_FOUND");
  assert.ok(missing.templates.includes("My kit") && missing.templates.includes("5-Why"));
});

test("px_create_drawing: when the drawing cannot open or fill, the new uid is still reported", async () => {
  const cannot = setup({ open: null, publicApi: { whenOpen: async () => { throw new Error("Timed out"); } } });
  const out = await cannot.tools.px_create_drawing.execute({ name: "N", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0 } }] });
  assert.deepEqual([out.ok, out.code, out.uid], [false, "NOT_OPEN", "new000001"]);
  const refused = setup({ open: null, guardResult: false });
  const r = await refused.tools.px_create_drawing.execute({ name: "N", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0 } }] });
  assert.deepEqual([r.ok, r.code, r.uid], [false, "WRITE_REFUSED", "new000001"]);
  assert.match(r.message, /empty drawing was created/);
  const noCreate = setup({ publicApi: { create: async () => null } });
  assert.equal((await noCreate.tools.px_create_drawing.execute({ name: "N" })).code, "UNAVAILABLE");
  const throws = setup({ publicApi: { create: async () => { throw new Error("denied"); } } });
  assert.equal((await throws.tools.px_create_drawing.execute({ name: "N" })).code, "WRITE_FAILED");
});

test("px_create_drawing: a second create while one runs is BUSY", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const s = setup({ publicApi: { create: async () => { await gate; return { uid: "new000001", pageUid: "p" }; } } });
  const first = s.tools.px_create_drawing.execute({ name: "One" });
  const second = await s.tools.px_create_drawing.execute({ name: "Two" });
  assert.deepEqual([second.ok, second.code], [false, "BUSY"]);
  release();
  assert.equal((await first).ok, true);
});

test("no tool error echoes the caller's text in recover, and new tools stay registered through extension tools", async () => {
  const secret = "Quarterly secret plan";
  const s = setup();
  const results = [
    await s.tools.px_create_drawing.execute({ page: secret }),
    await s.tools.px_create_drawing.execute({ name: "N", template: secret }),
    s.tools.px_guide.execute({ topic: secret }),
    s.tools.px_inspect_library.execute({ text: secret }),
    await s.tools.px_run_command.execute({ uid: "draw00001", id: "" }),
  ];
  for (const r of results) {
    assert.equal(r.ok, false);
    assert.ok(!r.recover.includes(secret));
    assert.ok(!r.error.includes(secret), `error echoes: ${r.error}`);
  }
  const { createPlexusExtensionTools } = await import("../src/extension-tools.js");
  const reg = createPlexusExtensionTools({});
  for (const name of ["px_status", "px_create_drawing", "px_check_layout", "px_inspect_library", "px_guide"]) assert.ok(reg.tools.some((t) => t.name === name), name);
});
