import assert from "node:assert/strict";
import test from "node:test";

import {
  ERROR_META, EXTRA_GUIDE_TOPICS, GUIDE_TOPIC_NAMES, IMAGE_MODES, checkImagePolicy, createAgentTools, extendedGuide, imageModeFor, thumbnailSvgImages, withErrorMeta, wrapTools,
} from "../src/agent-tools.js";
import { ERROR_CODES, ERROR_CODE_LIST, coded } from "../src/model/agent-errors.js";
import { TOPIC_NAMES } from "../src/model/agent-guide.js";
import { baseElement } from "../src/model/embeds.js";
import { CATALOG_VERSION, FRAMEWORKS, catalogManifest, diffLibraryShapes, shapeFingerprint } from "../src/model/framework-catalog.js";
import * as frameworks from "../src/packs/frameworks.js";

const image = (id, fileId, extra = {}) => ({ ...baseElement(id, "image", 0, 0, 200, 100), fileId, status: "saved", crop: null, ...extra });
const PNG_A = `data:image/png;base64,${"A".repeat(3000)}`;
const PNG_B = `data:image/png;base64,${"B".repeat(2000)}`;
const PNG_C = `data:image/jpeg;base64,${"C".repeat(1000)}`;
const SVG = `<svg><defs><symbol id="image-f1" viewBox="0 0 400 200"><image href="${PNG_A}" width="400" height="200"/></symbol><symbol id="image-f2"><image href="${PNG_B}" width="100" height="50"/></symbol><symbol id="image-f3"><image href="${PNG_C}" width="10" height="10"/></symbol></defs><use href="#image-f1" width="400" height="200"/><use href="#image-f2" width="100" height="50"/><use href="#image-f3" width="10" height="10"/></svg>`;
const SMALL = "data:image/png;base64,QUJD";

function setup({ svg = SVG, thumbnailer } = {}) {
  const els = [image("i1", "f1", { customData: { plexus: { label: "Swab 4", tags: ["swab"] } } }), image("i2", "f2"), image("i3", "f3")];
  const files = { f1: { mimeType: "image/png", dataURL: PNG_A }, f2: { mimeType: "image/png", dataURL: PNG_B }, f3: { mimeType: "image/jpeg", dataURL: PNG_C } };
  const app = { getSceneElementsIncludingDeleted: () => els, files };
  const scenes = { activeApp: () => app, activeUid: () => "draw00001", measure: (t, s) => t.length * s * 0.5 };
  const host = { graphName: () => "demo", drawing: () => null, pullBlock: () => null, pageUidByTitle: () => null, blockInfo: () => null, pageTitleOf: () => null, drawingsOn: () => [] };
  const publicApi = { apiVersion: 11, commands: () => [], scene: () => ({ exportSvg: async () => svg }) };
  const calls = [];
  const thumb = thumbnailer ?? (async (url, px) => { calls.push([url.slice(0, 22), px]); return SMALL; });
  const tools = createAgentTools({ host, publicApi, api: { data: {} }, scenes, guard: {}, native: { selectedElementIds: () => [] }, win: {}, version: "t", thumbnailer: thumb });
  return { tools: Object.fromEntries(tools.map((t) => [t.name, t])), list: tools, calls, publicApi };
}

// ---- CLI-22 thumbnails ----

test("images thumbnail shrinks every raster picture and returns an imageReceipt", async () => {
  const s = setup();
  const out = await s.tools.px_export_image.execute({ format: "svg", images: "thumbnail" });
  assert.equal(out.ok, true);
  assert.ok(!out.svg.includes("AAAA") && !out.svg.includes("BBBB") && !out.svg.includes("CCCC"));
  assert.equal((out.svg.match(/QUJD/g) || []).length, 3);
  assert.deepEqual([out.imageReceipt.total, out.imageReceipt.original, out.imageReceipt.thumbnail, out.imageReceipt.placeholder], [3, 0, 3, 0]);
  assert.ok(out.imageReceipt.savedBytes > 5000);
  assert.deepEqual(s.calls.map((c) => c[1]), [256, 256, 256]);
  assert.equal(out.images, undefined, "the older receipt only comes with the older options");
});

test("imagePolicy: rules pick per picture, originalIds stay, maxThumbPx is passed on", async () => {
  const s = setup();
  const out = await s.tools.px_export_image.execute({
    format: "svg",
    originalIds: ["i3"],
    imagePolicy: { mode: "placeholder", maxThumbPx: 64, rules: [{ tags: ["swab"], mode: "thumbnail" }, { ids: ["i3"], mode: "none" }] },
  });
  assert.equal(out.ok, true);
  assert.deepEqual([out.imageReceipt.thumbnail, out.imageReceipt.placeholder, out.imageReceipt.original, out.imageReceipt.removed], [1, 1, 1, 0]);
  assert.ok(out.svg.includes("CCCC"), "kept original");
  assert.ok(!out.svg.includes("BBBB"), "placeholder");
  assert.deepEqual(s.calls, [["data:image/png;base64,", 64]]);
  assert.equal(out.imageReceipt.maxThumbPx, 64);
});

test("imagePolicy none removes pictures; a failed thumbnail becomes a placeholder", async () => {
  const s = setup({ thumbnailer: async () => null });
  const out = await s.tools.px_export_image.execute({ format: "svg", imagePolicy: { mode: "thumbnail", rules: [{ fileIds: ["f3"], mode: "none" }] } });
  assert.deepEqual([out.imageReceipt.placeholder, out.imageReceipt.removed, out.imageReceipt.thumbnailFailed], [2, 1, 2]);
  assert.ok(!out.svg.includes("image-f3"));
});

test("imagePolicy maxBytes: originals are thumbnailed first, then turned into placeholders", async () => {
  const s = setup();
  const out = await s.tools.px_export_image.execute({ format: "svg", imagePolicy: { mode: "original", maxBytes: 2500 } });
  assert.equal(out.ok, true);
  assert.equal(out.imageReceipt.thumbnail, 3);
  assert.equal(out.imageReceipt.fits, true);
  const none = setup({ thumbnailer: async () => null });
  const tight = await none.tools.px_export_image.execute({ format: "svg", imagePolicy: { maxBytes: 2500 } });
  assert.equal(tight.imageReceipt.placeholder >= 2, true);
});

test("imagePolicy and images thumbnail are checked", async () => {
  const s = setup();
  for (const bad of [
    { imagePolicy: "x" }, { imagePolicy: { mode: "tiny" } }, { imagePolicy: { maxThumbPx: 4 } }, { imagePolicy: { rules: [{ mode: "none", color: "red" }] } },
    { imagePolicy: { rules: [{ ids: "i1", mode: "none" }] } }, { imagePolicy: { extra: 1 } },
  ]) assert.equal((await s.tools.px_export_image.execute({ format: "svg", ...bad })).code, "BAD_INPUT", JSON.stringify(bad));
  assert.equal((await s.tools.px_export_image.execute({ format: "png", images: "thumbnail" })).code, "BAD_INPUT");
  assert.equal((await s.tools.px_export_image.execute({ format: "png", imagePolicy: {} })).code, "BAD_INPUT");
  assert.deepEqual(s.tools.px_export_image.parameters.properties.images.enum, [...IMAGE_MODES]);
  assert.equal(checkImagePolicy(undefined), null);
  assert.equal(imageModeFor({ id: "a", fileId: "f", bytes: 10 }, { mode: "placeholder", rules: [{ minBytes: 5, mode: "thumbnail" }] }), "thumbnail");
  assert.equal(imageModeFor({ id: "a", fileId: "f", bytes: 1 }, { mode: "placeholder", rules: [{ minBytes: 5, mode: "thumbnail" }] }), "placeholder");
});

test("thumbnailSvgImages leaves a picture that does not get smaller", async () => {
  const out = await thumbnailSvgImages(SVG, new Set(["f1"]), { thumb: async (u) => `${u}AAAA` });
  assert.equal(out.svg, SVG);
  assert.deepEqual([...out.done], ["f1"]);
  assert.equal(out.savedBytes, 0);
});

// ---- CLI-45 guide ----

test("px_guide has contours, polygons, joins and strokes; images explains thumbnails; the base guide is unchanged", () => {
  const s = setup();
  for (const topic of ["contours", "polygons", "joins", "strokes"]) {
    const out = s.tools.px_guide.execute({ topic });
    assert.equal(out.ok, true, topic);
    assert.ok(out.text.length > 100, topic);
    assert.ok(out.text.length < 1200, topic);
  }
  assert.match(s.tools.px_guide.execute({ topic: "polygons" }).text, /"points":\[\[0,0\]/);
  assert.match(s.tools.px_guide.execute({ topic: "images" }).text, /imagePolicy/);
  assert.deepEqual(s.tools.px_guide.parameters.properties.topic.enum, [...GUIDE_TOPIC_NAMES]);
  assert.deepEqual(GUIDE_TOPIC_NAMES.slice(0, TOPIC_NAMES.length), [...TOPIC_NAMES]);
  assert.equal(s.tools.px_guide.execute({}).topics.length, TOPIC_NAMES.length + Object.keys(EXTRA_GUIDE_TOPICS).length);
  assert.equal(extendedGuide("nope").ok, false);
  assert.equal(s.tools.px_guide.execute({ topic: "zzz" }).code, "NOT_FOUND");
  for (const id of ["pack.shapes.combine", "pack.lines.join-lines", "pack.lines.close-line", "pack.lines.taper-stroke"]) {
    assert.ok(Object.values(EXTRA_GUIDE_TOPICS).some((t) => t.text.includes(id)), id);
  }
});

// ---- CLI-34 error metadata ----

test("every code has a category, retryable and aliases; wrapped failures carry them and keep errorDetail as it was", async () => {
  assert.deepEqual(Object.keys(ERROR_META), [...ERROR_CODE_LIST]);
  const aliases = new Set();
  for (const code of ERROR_CODE_LIST) {
    const meta = ERROR_META[code];
    assert.ok(typeof meta.category === "string" && meta.category, code);
    assert.equal(typeof meta.retryable, "boolean");
    for (const a of meta.aliases) { assert.ok(!ERROR_CODE_LIST.includes(a), a); assert.ok(!aliases.has(a), a); aliases.add(a); }
    const rich = withErrorMeta(coded(code, "x"));
    assert.deepEqual([rich.code, rich.recover, rich.category], [code, ERROR_CODES[code], meta.category]);
  }
  assert.deepEqual(withErrorMeta({ ok: true, a: 1 }), { ok: true, a: 1 });
  assert.equal(withErrorMeta({ ok: false, error: "x" }).recover, ERROR_CODES.INTERNAL);
  const s = setup();
  const wrapped = Object.fromEntries(wrapTools(s.list, { publicApi: s.publicApi, session: "s1" }).map((t) => [t.name, t]));
  const bad = await wrapped.px_export_image.execute({ format: "gif" });
  assert.deepEqual([bad.ok, bad.code, bad.category, bad.retryable], [false, "BAD_INPUT", "input", false]);
  assert.deepEqual(bad.aliases, ERROR_META.BAD_INPUT.aliases);
  assert.deepEqual(Object.keys(bad.errorDetail), ["code", "message", "recover"]);
  const status = s.tools.px_status.execute();
  assert.equal(status.errorCatalog.length, ERROR_CODE_LIST.length);
  assert.deepEqual(Object.keys(status.errorCatalog[0]), ["code", "category", "retryable", "aliases", "recover"]);
  assert.deepEqual(status.errorCodes, [...ERROR_CODE_LIST]);
});

// ---- NEW-03 catalog version and library updates ----

test("catalog manifest: version, ids and a fingerprint that changes when the catalog does", () => {
  const m = catalogManifest();
  assert.equal(m.version, CATALOG_VERSION);
  assert.match(CATALOG_VERSION, /^\d{4}\.\d{1,2}\.\d+$/);
  assert.equal(m.count, FRAMEWORKS.length);
  assert.equal(new Set(m.ids).size, m.ids.length);
  assert.match(m.fingerprint, /^[0-9a-f]{8}$/);
  assert.equal(catalogManifest().fingerprint, m.fingerprint);
});

const box = (x, color = "#000") => ({ id: `r${x}${color}`, type: "rectangle", x, y: 0, width: 10, height: 10, strokeColor: color, seed: Math.random(), version: 3 });

test("shapeFingerprint ignores ids, seeds and position; diffLibraryShapes sorts new, changed, same and missing", () => {
  assert.equal(shapeFingerprint([box(0)]), shapeFingerprint([{ ...box(500), id: "other", seed: 1 }]));
  assert.notEqual(shapeFingerprint([box(0)]), shapeFingerprint([box(0, "#f00")]));
  assert.equal(shapeFingerprint([]), "");
  const installed = [{ name: "Pump", elements: [box(0)] }, { name: "Valve", elements: [box(0)] }, { name: "Old", elements: [box(0)] }];
  const incoming = [{ name: "pump", elements: [box(40)] }, { name: "Valve", elements: [box(0, "#f00")] }, { name: "Tank", elements: [box(0)] }, { name: "Tank", elements: [box(9)] }];
  assert.deepEqual(diffLibraryShapes(installed, incoming), { added: ["Tank"], changed: ["Valve"], same: 1, missing: ["Old"] });
});

const LIB = (items) => JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: items.map(([name, els]) => ({ id: name, status: "published", name, elements: els })) });

function fakePages({ libs, sources, shapes }) {
  const log = [];
  return {
    log,
    list: () => libs.map((name) => ({ name })),
    pageUid: (name) => `p-${name}`,
    loadShapes: async (name) => (shapes[name] ?? []).map((s, i) => ({ name: s.name, blockUid: `b-${name}-${i}` })),
    loadElements: async (row) => {
      const [, name, i] = row.blockUid.split("-");
      return shapes[name][Number(i)].elements;
    },
    removeShapes: async (uids) => { log.push(["remove", uids]); return { removed: uids.length }; },
    installShapes: async (name, list, opts) => { log.push(["install", name, list.map((s) => s.name), opts.source]); return { added: list.length, skipped: 0, failed: 0, error: null }; },
    sources,
  };
}

test("checkLibraryUpdates fetches only sourced libraries and plans new and changed shapes; applyLibraryUpdates writes them", async () => {
  const pages = fakePages({
    libs: ["Plant", "Local", "Broken"],
    shapes: { Plant: [{ name: "Pump", elements: [box(0)] }, { name: "Valve", elements: [box(0)] }], Local: [], Broken: [] },
  });
  const env = { host: { pullBlock: (uid) => ({ children: uid === "p-Plant" ? [{ string: "Source:: https://libs.example/plant.excalidrawlib" }] : uid === "p-Broken" ? [{ string: "Source:: https://libs.example/broken" }] : [{ string: "no source here" }] }) } };
  const fetched = [];
  const fetchFn = async (url) => {
    fetched.push(url);
    if (url.includes("broken")) return { ok: false, status: 404 };
    return { ok: true, text: async () => LIB([["Pump", [box(0)]], ["Valve", [box(0, "#f00")]], ["Tank", [box(0)]]]) };
  };
  const { checked, failed, plans } = await frameworks.checkLibraryUpdates(env, pages, { fetchFn });
  assert.equal(checked, 2);
  assert.deepEqual(fetched, ["https://libs.example/plant.excalidrawlib", "https://libs.example/broken"]);
  assert.deepEqual(failed.map((f) => f.name), ["Broken"]);
  assert.equal(plans.length, 1);
  assert.deepEqual([plans[0].name, plans[0].added, plans[0].changed], ["Plant", ["Tank"], ["Valve"]]);
  assert.equal(pages.log.length, 0, "checking writes nothing");

  const onlyNew = await frameworks.applyLibraryUpdates(pages, plans, { newOnly: true });
  assert.deepEqual(onlyNew, { added: 1, replaced: 0, errors: [] });
  assert.deepEqual(pages.log, [["install", "Plant", ["Tank"], "https://libs.example/plant.excalidrawlib"]]);
  pages.log.length = 0;
  const all = await frameworks.applyLibraryUpdates(pages, plans);
  assert.deepEqual(all, { added: 1, replaced: 1, errors: [] });
  assert.deepEqual(pages.log, [["remove", ["b-Plant-1"]], ["install", "Plant", ["Valve", "Tank"], "https://libs.example/plant.excalidrawlib"]]);
});

test("Check library updates… is a command only: loading the pack fetches nothing", async () => {
  let fetches = 0;
  const toasts = [];
  const env = {
    fetch: async () => { fetches += 1; return { ok: false }; },
    toast: (m) => toasts.push(m), pick: async () => null, need: () => null, live: () => [],
    onEditorOpen: () => () => {}, onEditorClose: () => () => {},
  };
  const rows = frameworks.commands(env);
  const off = frameworks.setup(env);
  const row = rows.find((r) => r.id === "check-library-updates");
  assert.equal(row.label, "Check library updates…");
  assert.ok(row.hint.length <= 60);
  assert.equal(fetches, 0);
  await row.run();
  assert.equal(fetches, 0);
  assert.deepEqual(toasts, ["Libraries are not available here"]);
  off();
});
