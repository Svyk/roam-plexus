import assert from "node:assert/strict";
import test from "node:test";

import { parsePageRange, createPdfRenderer, PDF_MAX_BYTES } from "../extras/src/pdf-render.js";
import { checkExtras, extrasProblem, pdfGate } from "../src/model/extras-compat.js";
import { PDF_LAYOUTS, PDF_MAX_PAGES, PDF_META_KEY, PDF_SCALES, parsePdfPageSpec, pdfPageElements } from "../src/model/extras-pdf.js";
import { createPDF } from "../src/model/pdf-writer.js";
import * as pack from "../src/packs/extras.js";

const SVG_PAGE = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#f00"/></svg>';
const PNG = "data:image/png;base64,iVBORw0KGgo=";

// ---- page lists -----------------------------------------------------------------------------------------------------

test("parsePageRange: all, single, ranges, lists, reversed, dedupe, limits", () => {
  assert.deepEqual(parsePageRange("", 3), [1, 2, 3]);
  assert.deepEqual(parsePageRange("all", 50), Array.from({ length: 30 }, (_, i) => i + 1), "all stops at maxPages");
  assert.deepEqual(parsePageRange(" ALL ", 2), [1, 2]);
  assert.deepEqual(parsePageRange("3", 5), [3]);
  assert.deepEqual(parsePageRange("1-5", 9), [1, 2, 3, 4, 5]);
  assert.deepEqual(parsePageRange("1, 3-5, 8", 9), [1, 3, 4, 5, 8]);
  assert.deepEqual(parsePageRange("5-3", 9), [5, 4, 3]);
  assert.deepEqual(parsePageRange("2, 1-3, 2", 9), [2, 1, 3]);
  assert.deepEqual(parsePageRange("1,,2,", 9), [1, 2]);
  for (const bad of ["0", "4", "a", "1-", "-2", "1-2-3", "1.5", ",", " , "]) {
    assert.throws(() => parsePageRange(bad, 3), (e) => e.code === "PDF_BAD_RANGE", bad);
  }
  assert.throws(() => parsePageRange("1-4", 10, { maxPages: 3 }), (e) => e.code === "PDF_BAD_RANGE" && /up to 3/.test(e.message));
  assert.throws(() => parsePageRange("1", 0), (e) => e.code === "PDF_BAD_RANGE");
});

test("parsePdfPageSpec agrees with Extras' parsePageRange", () => {
  const cases = [["", 3], ["all", 50], ["3", 5], ["1-5", 9], ["1, 3-5, 8", 9], ["5-3", 9], ["2, 1-3, 2", 9], ["0", 3], ["4", 3], ["x", 3], ["1-31", 40], [",", 3], ["1", 0]];
  for (const [spec, total] of cases) {
    let expected;
    try { expected = { pages: parsePageRange(spec, total) }; } catch (e) { expected = { error: e.message }; }
    assert.deepEqual(parsePdfPageSpec(spec, total), expected, `${spec} / ${total}`);
  }
  assert.equal(PDF_MAX_PAGES, 30);
  assert.deepEqual([...PDF_SCALES], [1, 1.5, 2, 3]);
  assert.deepEqual([...PDF_LAYOUTS], ["column", "row", "grid"]);
});

// ---- layout ---------------------------------------------------------------------------------------------------------

const ids = () => { let n = 0; return () => `e${++n}`; };
const pages = (n, w = 600, h = 800) => Array.from({ length: n }, (_, i) => ({ page: i + 1, width: w, height: h }));
const fileIds = (n) => Array.from({ length: n }, (_, i) => `f${i + 1}`);
const bounds = (els) => {
  const xs = els.flatMap((e) => [e.x, e.x + e.width]);
  const ys = els.flatMap((e) => [e.y, e.y + e.height]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};

test("pdfPageElements: a column stacks pages, centred, with page metadata and urls", () => {
  const { elements, imageIds, frameIds } = pdfPageElements({
    rendered: pages(3), fileIds: fileIds(3), urls: ["u1", null, "u3"], sourceName: "deck", totalPages: 12,
    center: { x: 100, y: 50 }, gap: 20, newId: ids(),
  });
  assert.equal(elements.length, 3);
  assert.deepEqual(imageIds, ["e1", "e2", "e3"]);
  assert.deepEqual(frameIds, []);
  for (const [i, el] of elements.entries()) {
    assert.equal(el.type, "image");
    assert.equal(el.fileId, `f${i + 1}`);
    assert.deepEqual([el.width, el.height], [600, 800]);
    assert.equal(el.x, 100 - 300);
    assert.deepEqual(el.customData[PDF_META_KEY], { page: i + 1, totalPages: 12, sourceName: "deck" });
    assert.equal(el.locked, false);
    assert.equal(el.frameId, null);
  }
  assert.deepEqual(elements.map((e) => e.y), [50 - 1220, 50 - 1220 + 820, 50 - 1220 + 1640]);
  assert.equal(elements[0].customData.firebaseUrl, "u1");
  assert.equal("firebaseUrl" in elements[1].customData, false, "a page that did not upload has no url");
  const b = bounds(elements);
  assert.deepEqual([(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2], [100, 50]);
});

test("pdfPageElements: a row lines pages up side by side; a grid uses ceil(sqrt(n)) columns", () => {
  const row = pdfPageElements({ rendered: pages(3, 200, 100), fileIds: fileIds(3), layout: "row", gap: 10, newId: ids() }).elements;
  assert.deepEqual(row.map((e) => [e.x, e.y]), [[-310, -50], [-100, -50], [110, -50]]);
  const grid = pdfPageElements({ rendered: pages(5, 100, 100), fileIds: fileIds(5), layout: "grid", gap: 0, newId: ids() }).elements;
  assert.deepEqual(grid.map((e) => [e.x, e.y]), [[-150, -100], [-50, -100], [50, -100], [-150, 0], [-50, 0]]);
  const odd = pdfPageElements({ rendered: pages(1), fileIds: fileIds(1), layout: "spiral", newId: ids() }).elements;
  assert.deepEqual([odd[0].x, odd[0].y], [-300, -400], "an unknown layout is a column");
});

test("pdfPageElements: pages wider than maxWidth shrink and keep their aspect ratio", () => {
  const [el] = pdfPageElements({ rendered: [{ page: 1, width: 1440, height: 810 }], fileIds: ["f"], maxWidth: 720, newId: ids() }).elements;
  assert.deepEqual([el.width, el.height], [720, 405]);
  const [small] = pdfPageElements({ rendered: [{ page: 1, width: 300, height: 400 }], fileIds: ["f"], maxWidth: 720, newId: ids() }).elements;
  assert.deepEqual([small.width, small.height], [300, 400], "never scales up");
});

test("pdfPageElements: frames wrap each page and are named; lock locks the images", () => {
  const { elements, imageIds, frameIds } = pdfPageElements({
    rendered: [{ page: 3, width: 200, height: 100 }, { page: 7, width: 200, height: 100 }], fileIds: ["a", "b"],
    sourceName: "Notes", frame: true, lock: true, newId: ids(),
  });
  assert.equal(elements.length, 4);
  assert.equal(frameIds.length, 2);
  const frames = elements.filter((e) => e.type === "frame");
  const images = elements.filter((e) => e.type === "image");
  assert.deepEqual(frames.map((f) => f.name), ["Notes · p.3", "Notes · p.7"]);
  assert.deepEqual(images.map((i) => i.id), imageIds);
  for (const [i, img] of images.entries()) {
    assert.equal(img.frameId, frames[i].id);
    assert.equal(img.locked, true);
    const f = frames[i];
    assert.ok(f.x < img.x && f.y < img.y && f.x + f.width > img.x + img.width && f.y + f.height > img.y + img.height, "the frame holds its page");
  }
  assert.ok(elements.indexOf(images[0]) < elements.indexOf(frames[0]), "a page comes before its frame");
  const unnamed = pdfPageElements({ rendered: [{ page: 2, width: 10, height: 10 }], fileIds: ["a"], frame: true, newId: ids() });
  assert.equal(unnamed.elements.find((e) => e.type === "frame").name, "Page 2");
  const b = bounds(frames);
  assert.deepEqual([(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2].map(Math.round), [0, 0], "frames are centred too");
});

// ---- the Extras check -------------------------------------------------------------------------------------------------

const fakePdfExtras = ({ versions = { api: 1, extras: "0.3.0", tex: "3.2.2", pdf: "4.10.38" }, mode = "always", failed = false, withPdf = true, numPages = 3, renderError = null, inspectError = null } = {}) => {
  const log = { enabled: [], inspected: 0, renders: [] };
  let active = mode === "always";
  const feature = (name) => ({
    isActive: () => (name === "pdf" ? active : true), mode: () => (name === "pdf" ? mode : "always"), label: () => "",
    failed: () => (name === "pdf" ? failed : false),
    enable: (kind) => { log.enabled.push(kind); active = true; return true; }, disable: () => {},
  });
  const extras = {
    log, versions,
    features: withPdf ? { tex: feature("tex"), pdf: feature("pdf") } : { tex: feature("tex") },
    tex2svg: async () => "<svg/>",
  };
  if (withPdf) {
    extras.inspectPdf = async (bytes) => {
      log.inspected += 1;
      log.inspectBytes = bytes;
      if (inspectError) throw inspectError;
      return { numPages, pages: [] };
    };
    extras.renderPdfPages = async (bytes, opts) => {
      log.renders.push(opts);
      if (renderError) throw renderError;
      const list = parsePageRange(opts.pages, numPages);
      return { numPages, rendered: list.map((page) => ({ page, width: 612, height: 792, pixelWidth: 1224, pixelHeight: 1584, dataURL: PNG, mimeType: "image/png" })) };
    };
  }
  return extras;
};

test("checkExtras with feature pdf needs Extras 0.3.0 with renderPdfPages", () => {
  assert.equal(checkExtras({}, { feature: "pdf" }).reason, "missing");
  const old = checkExtras({ PlexusExtras: fakePdfExtras({ versions: { api: 1, extras: "0.2.0", tex: "3.2.2" }, withPdf: false }) }, { feature: "pdf" });
  assert.deepEqual([old.ok, old.reason, old.needed.extras, old.found.extras], [false, "old", "0.3.0", "0.2.0"]);
  assert.match(extrasProblem(old), /0\.2\.0 is too old; 0\.3\.0 or newer/);
  const noFn = checkExtras({ PlexusExtras: fakePdfExtras({ withPdf: false }) }, { feature: "pdf" });
  assert.equal(noFn.reason, "old", "0.3.0 by number but without PDF pages counts as old");
  assert.equal(checkExtras({ PlexusExtras: fakePdfExtras({ versions: { api: 2, extras: "0.3.0" } }) }, { feature: "pdf" }).reason, "api");
  const failed = checkExtras({ PlexusExtras: fakePdfExtras({ failed: true }) }, { feature: "pdf" });
  assert.equal(failed.reason, "failed");
  assert.match(extrasProblem(failed), /could not start PDF pages/);
  const ok = checkExtras({ PlexusExtras: fakePdfExtras() }, { feature: "pdf" });
  assert.deepEqual([ok.ok, ok.found.pdf], [true, "4.10.38"]);
  // LaTeX keeps its own minimum and wording.
  const tex = checkExtras({ PlexusExtras: fakePdfExtras({ versions: { api: 1, extras: "0.2.0", tex: "3.2.2" }, withPdf: false }) });
  assert.deepEqual([tex.ok, tex.needed.extras], [true, "0.1.0"]);
  assert.match(extrasProblem({ reason: "failed" }), /could not start LaTeX/);
});

test("pdfGate reads the PDF feature and survives a missing or throwing one", () => {
  assert.deepEqual(pdfGate({ PlexusExtras: fakePdfExtras({ mode: "off" }) }), { active: false, mode: "off", label: "" });
  assert.deepEqual(pdfGate({ PlexusExtras: fakePdfExtras() }), { active: true, mode: "always", label: "" });
  assert.deepEqual(pdfGate({}), { active: false, mode: "ask", label: "" });
  assert.deepEqual(pdfGate({ get PlexusExtras() { throw new Error("x"); } }), { active: false, mode: "ask", label: "" });
});

// ---- the renderer ---------------------------------------------------------------------------------------------------

test("createPdfRenderer inspects a real PDF with pdf.js", async () => {
  const bytes = createPDF([SVG_PAGE, SVG_PAGE, SVG_PAGE], { pageSize: "A4", orientation: "landscape" });
  const r = createPdfRenderer();
  const info = await r.inspect(bytes);
  assert.equal(info.numPages, 3);
  assert.deepEqual(info.pages.map((p) => [p.page, p.width, p.height]), [[1, 842, 595], [2, 842, 595], [3, 842, 595]]);
  assert.equal(bytes.byteLength > 0, true, "the caller's bytes stay usable");
  await assert.rejects(r.inspect(new TextEncoder().encode("%PDF-nope")), (e) => e.code === "PDF_OPEN_FAILED");
  await assert.rejects(r.inspect(new Uint8Array(0)), (e) => e.code === "PDF_BAD_INPUT");
  await assert.rejects(r.inspect("x"), (e) => e.code === "PDF_BAD_INPUT");
  await assert.rejects(r.inspect(new ArrayBuffer(PDF_MAX_BYTES + 1)), (e) => e.code === "PDF_TOO_LARGE");
});

function fakePdfjs({ pageSize = [612, 792], numPages = 4 } = {}) {
  const log = { opened: [], destroyed: 0, cleaned: [], rendered: [] };
  const getDocument = (opts) => {
    log.opened.push(opts);
    return {
      promise: Promise.resolve({
        numPages,
        getPage: async (n) => ({
          getViewport: ({ scale }) => ({ width: pageSize[0] * scale, height: pageSize[1] * scale, scale }),
          render: ({ canvasContext, viewport }) => { log.rendered.push({ n, viewport, fills: [...canvasContext.fills] }); return { promise: Promise.resolve() }; },
          cleanup: () => { log.cleaned.push(n); },
        }),
        destroy: async () => { log.destroyed += 1; },
      }),
    };
  };
  return { log, getDocument };
}

function fakeCanvas(w, h) {
  const ctx = { fills: [], fillStyle: null, fillRect(x, y, fw, fh) { this.fills.push([this.fillStyle, x, y, fw, fh]); } };
  return { width: w, height: h, getContext: () => ctx, toDataURL: (type, q) => `data:${type};q=${q};${w}x${h}` };
}

test("renderPages: white background, render, export and cleanup per page; options pass through", async () => {
  const pdfjs = fakePdfjs();
  const made = [];
  const r = createPdfRenderer({ loadPdfjs: async () => pdfjs });
  const out = await r.renderPages(new Uint8Array([1, 2, 3]), { pages: "2, 4", scale: 1.5, format: "image/jpeg", quality: 0.8, createCanvas: (w, h) => { made.push([w, h]); return fakeCanvas(w, h); } });
  assert.equal(pdfjs.log.opened[0].isEvalSupported, false);
  assert.equal(pdfjs.log.opened[0].useSystemFonts, true);
  assert.equal(out.numPages, 4);
  assert.deepEqual(made, [[918, 1188], [918, 1188]]);
  assert.deepEqual(out.rendered.map((p) => p.page), [2, 4]);
  assert.deepEqual(out.rendered[0], { page: 2, width: 612, height: 792, pixelWidth: 918, pixelHeight: 1188, dataURL: "data:image/jpeg;q=0.8;918x1188", mimeType: "image/jpeg" });
  assert.deepEqual(pdfjs.log.rendered[0].fills, [["#ffffff", 0, 0, 918, 1188]], "white goes down before the page");
  assert.deepEqual(pdfjs.log.cleaned, [2, 4]);
  assert.equal(pdfjs.log.destroyed, 1);
});

test("renderPages clamps the pixel size to maxDim and keeps the page size in points", async () => {
  const pdfjs = fakePdfjs({ pageSize: [1000, 2000] });
  const r = createPdfRenderer({ loadPdfjs: async () => pdfjs });
  const out = await r.renderPages(new Uint8Array([1]), { pages: "1", scale: 3, maxDim: 2400, createCanvas: fakeCanvas });
  assert.deepEqual([out.rendered[0].pixelWidth, out.rendered[0].pixelHeight], [1200, 2400]);
  assert.deepEqual([out.rendered[0].width, out.rendered[0].height], [1000, 2000]);
});

test("renderPages destroys the document on a bad range and loads pdf.js once", async () => {
  const pdfjs = fakePdfjs({ numPages: 2 });
  let loads = 0;
  const r = createPdfRenderer({ loadPdfjs: async () => { loads += 1; return pdfjs; } });
  await assert.rejects(r.renderPages(new Uint8Array([1]), { pages: "3", createCanvas: fakeCanvas }), (e) => e.code === "PDF_BAD_RANGE");
  assert.equal(pdfjs.log.destroyed, 1);
  await assert.rejects(r.renderPages(new Uint8Array([1]), { scale: 0 }), (e) => e.code === "PDF_BAD_INPUT");
  await r.renderPages(new Uint8Array([1]), { createCanvas: fakeCanvas });
  assert.equal(pdfjs.log.rendered.length, 2, "all pages by default");
  assert.equal(loads, 1);
});

// ---- the command ----------------------------------------------------------------------------------------------------

function fakeEnv({ scripted = false, answers = [], extras = fakePdfExtras(), hasEditor = true, upload = null, file = { name: "Slides.pdf", size: 1000 } } = {}) {
  const log = { toasts: [], inserts: [], added: [], forms: [], needed: [], uploads: [], picks: 0 };
  const app = { state: {}, files: {} };
  const editor = { app, drawingUid: "d" };
  let n = 0;
  class File { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts?.type; } }
  const win = { PlexusExtras: extras ?? undefined, File, navigator: {} };
  const env = {
    win, doc: { body: {} },
    api: upload ? { file: { upload: async (arg) => { log.uploads.push(arg); return upload(arg); } } } : {},
    editor: () => (hasEditor ? editor : null),
    need: () => { if (!hasEditor) { log.toasts.push("Open a drawing full-screen first"); return null; } return editor; },
    selected: () => [],
    toast: (m) => log.toasts.push(m),
    newId: () => `n${++n}`,
    center: () => ({ x: 0, y: 0 }),
    scripted: () => scripted,
    form: async (spec) => { log.forms.push(spec); const a = answers.shift(); return a ? { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a } : null; },
    addFiles: (_ed, list) => { log.added.push(...list); return true; },
    apply: () => true,
    insert: (_ed, label, elements) => { log.inserts.push({ label, elements }); return true; },
  };
  const deps = {
    openNeeded: (spec) => { log.needed.push(spec); return { close() {} }; },
    openTex: () => ({ close() {} }),
    pickPdfFile: async () => { log.picks += 1; return file; },
    readPdfBytes: async () => new Uint8Array([37, 80, 68, 70]),
  };
  return { env, deps, log, extras };
}
const pdfRow = (t) => pack.commands(t.env, t.deps).find((r) => r.id === "pdf-pages");

test("the Insert PDF pages row: id, label, keywords, when, hint", () => {
  const r = pdfRow(fakeEnv());
  assert.equal(r.label, "Insert PDF pages…");
  assert.deepEqual(r.keywords, ["pdf", "document", "pages", "import", "extras", "annotate", "slides"]);
  assert.equal(r.when, "any");
  assert.equal(r.interactive, true);
  assert.ok(r.hint.length <= 60 && /Plexus Extras/.test(r.hint));
});

test("pdf-pages without Extras: a scripted run gets DEPENDENCY_UNAVAILABLE, a person the dialog", async () => {
  const s = fakeEnv({ scripted: true, extras: null });
  const result = await pdfRow(s).run();
  assert.deepEqual([result.ok, result.code, result.reason], [false, "DEPENDENCY_UNAVAILABLE", "missing"]);
  assert.deepEqual(s.log.needed, []);
  const p = fakeEnv({ extras: null });
  await pdfRow(p).run();
  assert.equal(p.log.needed.length, 1);
  assert.equal(p.log.picks, 0);
});

test("pdf-pages with an Extras from before PDF pages opens the dialog naming 0.3.0", async () => {
  const t = fakeEnv({ extras: fakePdfExtras({ versions: { api: 1, extras: "0.2.0", tex: "3.2.2" }, withPdf: false }) });
  await pdfRow(t).run();
  assert.equal(t.log.needed[0].check.reason, "old");
  assert.match(t.log.needed[0].problem, /0\.3\.0 or newer/);
  assert.equal(t.log.picks, 0);
});

test("pdf-pages with the gate Off says where to turn it on and picks nothing", async () => {
  const t = fakeEnv({ extras: fakePdfExtras({ mode: "off" }) });
  await pdfRow(t).run();
  assert.deepEqual(t.log.toasts, ["PDF import is off. Turn it on in Roam Settings, Plexus Extras, PDF pages"]);
  assert.equal(t.log.picks, 0);
  const s = fakeEnv({ scripted: true, extras: fakePdfExtras({ mode: "off" }) });
  assert.equal((await pdfRow(s).run()).code, "FEATURE_OFF");
});

test("pdf-pages set to ask: a person is asked and can allow or cancel; a script is not asked", async () => {
  const cancel = fakeEnv({ extras: fakePdfExtras({ mode: "ask" }), answers: [] });
  await pdfRow(cancel).run();
  assert.equal(cancel.log.forms[0].title, "Allow PDF pages?");
  assert.deepEqual(cancel.extras.log.enabled, []);
  assert.equal(cancel.log.picks, 0);
  const allow = fakeEnv({ extras: fakePdfExtras({ mode: "ask" }), answers: [{ allow: "session" }, {}] });
  await pdfRow(allow).run();
  assert.deepEqual(allow.extras.log.enabled, ["session"]);
  assert.equal(allow.log.picks, 1);
  const s = fakeEnv({ scripted: true, extras: fakePdfExtras({ mode: "ask" }), answers: [{}] });
  const result = await pdfRow(s).run();
  assert.equal(result.code, "FEATURE_OFF");
  assert.deepEqual(s.log.forms, [], "a scripted run never asks");
});

test("pdf-pages: a cancelled picker or options form writes nothing", async () => {
  const none = fakeEnv({ file: null });
  await pdfRow(none).run();
  assert.equal(none.log.picks, 1);
  assert.equal(none.extras.log.inspected, 0);
  const back = fakeEnv({ answers: [] });
  await pdfRow(back).run();
  assert.equal(back.extras.log.inspected, 1);
  assert.deepEqual(back.extras.log.renders, []);
  assert.deepEqual(back.log.inserts, []);
});

test("pdf-pages: no drawing open toasts and picks nothing", async () => {
  const t = fakeEnv({ hasEditor: false });
  await pdfRow(t).run();
  assert.deepEqual(t.log.toasts, ["Open a drawing full-screen first"]);
  assert.equal(t.log.picks, 0);
});

test("pdf-pages: a person inserts three pages in frames, locked, uploaded, in one undo step", async () => {
  const t = fakeEnv({ extras: fakePdfExtras({ numPages: 9 }), answers: [{ pages: "2-4", scale: "3", layout: "grid", frame: true, lock: true }], upload: (arg) => `![](https://firebasestorage.googleapis.com/${arg.file.name})` });
  await pdfRow(t).run();
  const options = t.log.forms[0];
  assert.match(options.title, /Slides\.pdf \(9 pages\)/);
  assert.equal(options.fields.find((f) => f.key === "pages").value, "1-5", "more than 5 pages defaults to 1-5");
  assert.equal(options.fields.find((f) => f.key === "pages").hint, "e.g. 1-5 or 1, 3, 7 (up to 30 pages)");
  assert.deepEqual(options.fields.find((f) => f.key === "layout").options.map((o) => o.label), ["Column (vertical)", "Row (horizontal)", "Grid"]);
  assert.deepEqual(t.extras.log.renders, [{ pages: "2,3,4", scale: 3 }]);
  assert.deepEqual(t.log.uploads.map((u) => u.file.name), ["Slides-p2.png", "Slides-p3.png", "Slides-p4.png"]);
  assert.equal(t.log.added.length, 3);
  assert.equal(t.log.inserts.length, 1);
  const { label, elements } = t.log.inserts[0];
  assert.equal(label, "Insert PDF pages");
  const images = elements.filter((e) => e.type === "image");
  const frames = elements.filter((e) => e.type === "frame");
  assert.equal(images.length, 3);
  assert.deepEqual(frames.map((f) => f.name), ["Slides · p.2", "Slides · p.3", "Slides · p.4"]);
  assert.ok(images.every((i) => i.locked && frames.some((f) => f.id === i.frameId)));
  assert.deepEqual(images.map((i) => i.fileId), t.log.added.map((f) => f.id));
  assert.equal(images[0].customData.firebaseUrl, "https://firebasestorage.googleapis.com/Slides-p2.png");
  assert.deepEqual(images[1].customData.plexusPdf, { page: 3, totalPages: 9, sourceName: "Slides" });
  assert.deepEqual(t.log.toasts, ["Rendering 3 PDF pages…", "Inserted 3 PDF pages"]);
});

test("pdf-pages: the options default to the whole of a short PDF, and a bad page list writes nothing", async () => {
  const one = fakeEnv({ extras: fakePdfExtras({ numPages: 1 }), answers: [{}] });
  await pdfRow(one).run();
  assert.equal(one.log.forms[0].fields.find((f) => f.key === "pages").value, "1");
  assert.deepEqual(one.log.toasts, ["Inserted 1 PDF page"]);
  assert.equal("firebaseUrl" in one.log.inserts[0].elements[0].customData, false, "no upload: the picture stays in the drawing");
  const three = fakeEnv({ extras: fakePdfExtras({ numPages: 3 }), answers: [{ pages: "7" }] });
  await pdfRow(three).run();
  assert.equal(three.log.forms[0].fields.find((f) => f.key === "pages").value, "1-3");
  assert.match(three.log.toasts[0], /Page 7 is not in this PDF/);
  assert.deepEqual(three.extras.log.renders, []);
  assert.deepEqual(three.log.inserts, []);
});

test("pdf-pages: a PDF Extras cannot open toasts its message", async () => {
  const t = fakeEnv({ extras: fakePdfExtras({ inspectError: { code: "PDF_OPEN_FAILED", message: "Could not open that PDF: bad XRef" } }) });
  await pdfRow(t).run();
  assert.deepEqual(t.log.toasts, ["Could not open that PDF: bad XRef"]);
  assert.deepEqual(t.log.inserts, []);
});

test("pdf-pages scripted: bytes or a data URL and the options in one answer; a coded result", async () => {
  const t = fakeEnv({ scripted: true, answers: [{ bytes: new Uint8Array([37, 80, 68, 70]), fileName: "Report.pdf", pages: "1, 3", scale: "1.5", layout: "row" }] });
  const result = await pdfRow(t).run();
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.equal(result.ids.length, 2);
  assert.deepEqual(result.frameIds, []);
  assert.equal(result.uploaded, 0);
  assert.equal(t.log.picks, 0, "a script never opens the picker");
  assert.deepEqual(t.extras.log.renders, [{ pages: "1,3", scale: 1.5 }]);
  const [a, b] = t.log.inserts[0].elements;
  assert.equal(a.y, b.y, "row layout");
  assert.equal(a.customData.plexusPdf.sourceName, "Report");

  const url = fakeEnv({ scripted: true, answers: [{ bytes: "data:application/pdf;base64,JVBERg==", frame: true }] });
  const r2 = await pdfRow(url).run();
  assert.equal(r2.ok, true);
  assert.equal(r2.count, 3, "no pages given: the default list");
  assert.equal(r2.frameIds.length, 3);
  assert.deepEqual([...url.extras.log.inspectBytes], [37, 80, 68, 70]);

  const bad = fakeEnv({ scripted: true, answers: [{ bytes: "nope" }] });
  assert.equal((await pdfRow(bad).run()).code, "BAD_INPUT");
  const range = fakeEnv({ scripted: true, answers: [{ bytes: new Uint8Array([1]), pages: "0" }] });
  const r3 = await pdfRow(range).run();
  assert.deepEqual([r3.ok, r3.code], [false, "BAD_INPUT"]);
  assert.match(r3.error, /Page 0/);
  const noAnswer = fakeEnv({ scripted: true, answers: [] });
  assert.equal((await pdfRow(noAnswer).run()).code, "BAD_INPUT");
});

test("pdf-pages aborts without uploading or inserting when the drawing closes during rendering", async () => {
  let open = true;
  const extras = fakePdfExtras({ numPages: 2 });
  const origRender = extras.renderPdfPages;
  extras.renderPdfPages = async (...args) => {
    const res = await origRender(...args);
    open = false;
    return res;
  };
  const t = fakeEnv({ extras, answers: [{ pages: "1-2" }], upload: async () => ({ url: "https://roam/p.png" }) });
  const baseEditor = t.env.editor;
  t.env.editor = () => (open ? baseEditor() : null);
  await pdfRow(t).run();
  assert.equal(t.log.uploads.length, 0, "no orphaned uploads after closing drawing");
  assert.equal(t.log.added.length, 0);
  assert.equal(t.log.inserts.length, 0);
  assert.ok(t.log.toasts.includes("Open a drawing full-screen first"));
});

test("createPdfRenderer inspect skips getPage when pages:false and caps default inspect at PDF_MAX_PAGES", async () => {
  let pageCalls = 0;
  const fakePdfjs = {
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: 500,
        getPage: async () => { pageCalls += 1; return { getViewport: () => ({ width: 612, height: 792 }), cleanup() {} }; },
        destroy: async () => {},
      }),
    }),
  };
  const r = createPdfRenderer({ loadPdfjs: async () => fakePdfjs });
  const fast = await r.inspect(new Uint8Array([1]), { pages: false });
  assert.deepEqual(fast, { numPages: 500, pages: [] });
  assert.equal(pageCalls, 0);
  const capped = await r.inspect(new Uint8Array([1]));
  assert.equal(capped.numPages, 500);
  assert.equal(capped.pages.length, 30);
  assert.equal(pageCalls, 30);
});
