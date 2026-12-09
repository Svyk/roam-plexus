import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { annotatePlan, shapeOutline } from "../src/model/file-tools.js";
import { invertDarkOf, withInvertDark } from "../src/model/image-tools.js";
import * as files from "../src/packs/files.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const image = (id, x, y, w, h, extra = {}) => ({ ...el(id, "image", x, y, w, h), fileId: `f-${id}`, status: "saved", scale: [1, 1], crop: null, ...extra });
const PNG = "data:image/png;base64,AAAA";
const WEB = "https://site.org/pic.png";

function fakeEnv({ scene = [], selection = null, held = {}, hasEditor = true, scripted = false, forms = [], theme = "light", upload = null, apiMissing = false } = {}) {
  const log = { toasts: [], writes: [], inserts: [], added: [], selects: [], states: [], uploads: [], formSpecs: [] };
  const app = { files: held, state: { theme, width: 1200, height: 900, zoom: { value: 1 } } };
  let n = 0;
  const env = {
    log, app,
    need: () => (hasEditor ? { app, drawingUid: "u" } : null),
    selected: () => selection ?? scene,
    live: () => scene.filter((e) => !e.isDeleted),
    toast: (m) => log.toasts.push(m),
    newId: () => `n${++n}`,
    scripted: () => scripted,
    addFiles: (_ed, list) => { log.added.push(...list); return true; },
    apply: (_ed, label, next, opts) => { log.writes.push({ label, result: next(scene), opts }); return true; },
    insert: (_ed, label, elements, opts) => { log.inserts.push({ label, elements, opts }); return true; },
    select: (_ed, ids) => { log.selects.push(ids); return true; },
    setAppState: (_ed, patch) => { log.states.push(patch); return true; },
    form: async (spec) => { log.formSpecs.push(spec); const v = forms.shift(); return v === undefined ? null : v; },
    center: () => ({ x: 300, y: 200 }),
    measure: (t, s) => t.length * s * 0.5,
    win: null, doc: null,
    api: apiMissing ? {} : { file: { upload: async ({ file }) => { log.uploads.push(file); return upload ? upload(file) : `![](https://f.test/${file.name})`; } } },
  };
  return env;
}
const row = (env, id, deps) => files.commands(env, deps).find((r) => r.id === id);
const sizes = { loadSize: async () => ({ width: 400, height: 200 }) };
const none = () => fakeEnv({ scene: [el("r", "rectangle", 0, 0, 5, 5), image("l", 0, 0, 5, 5, { locked: true })] });
const toBlobLike = (type, size = 4) => ({ type, size });

test("rows: ids, unique short sentence-case labels, group, when and hint", () => {
  const rows = files.commands(fakeEnv());
  assert.deepEqual(rows.map((r) => r.id), ["insert-file", "keep-copy", "annotate", "finish-annotating", "crop-shape", "invert-dark", "match-theme"]);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  assert.equal(files.id, "files");
  assert.equal(files.group, "Images");
  for (const r of rows) {
    assert.ok(r.label.length <= 30, r.label);
    assert.ok(r.hint && r.hint.length <= 60, r.hint);
    assert.ok(r.when === "any" || typeof r.when === "object");
  }
});

for (const rowId of ["keep-copy", "annotate", "crop-shape", "invert-dark"]) {
  test(`${rowId}: no editor and nothing suitable selected write nothing`, async () => {
    const closed = fakeEnv({ hasEditor: false });
    await row(closed, rowId, sizes).run({});
    assert.equal(closed.log.writes.length + closed.log.inserts.length + closed.log.toasts.length, 0);
    const nope = none();
    await row(nope, rowId, sizes).run({});
    assert.equal(nope.log.toasts.length, 1);
    assert.equal(nope.log.writes.length + nope.log.inserts.length, 0);
  });
}

for (const rowId of ["insert-file", "finish-annotating", "match-theme"]) {
  test(`${rowId}: no editor writes nothing`, async () => {
    const closed = fakeEnv({ hasEditor: false });
    await row(closed, rowId, { ...sizes, pickFile: async () => null }).run({});
    assert.equal(closed.log.writes.length + closed.log.inserts.length + closed.log.toasts.length, 0);
  });
}

// ---- insert file ----

const fileOf = (name, type, size = 1000) => ({ name, type, size });

test("insert-file: a picked image uploads once, registers the file and inserts one image element", async () => {
  const env = fakeEnv({ forms: [{ size: "fit" }] });
  await row(env, "insert-file", { ...sizes, pickFile: async () => fileOf("pic.png", "image/png", 2048), readDataURL: async () => PNG }).run({});
  assert.equal(env.log.uploads.length, 1);
  assert.deepEqual(env.log.toasts, ["Uploaded pic.png (2.0 KB)"]);
  assert.equal(env.log.added.length, 1);
  assert.equal(env.log.inserts.length, 1);
  const [img] = env.log.inserts[0].elements;
  assert.equal(img.type, "image");
  assert.equal(img.fileId, env.log.added[0].id);
  assert.equal(img.customData.firebaseUrl, "https://f.test/pic.png");
  assert.deepEqual([img.width, img.height], [400, 200]);
  assert.equal(img.x + img.width / 2, 300);
});

test("insert-file: full size keeps the natural size; a big picture fits by default", async () => {
  const deps = { loadSize: async () => ({ width: 3000, height: 1500 }), pickFile: async () => fileOf("big.png", "image/png"), readDataURL: async () => PNG };
  const fit = fakeEnv({ forms: [{ size: "fit" }] });
  await row(fit, "insert-file", deps).run({});
  assert.deepEqual([fit.log.inserts[0].elements[0].width, fit.log.inserts[0].elements[0].height], [400, 200]);
  const full = fakeEnv({ forms: [{ size: "full" }] });
  await row(full, "insert-file", deps).run({});
  assert.deepEqual([full.log.inserts[0].elements[0].width, full.log.inserts[0].elements[0].height], [3000, 1500]);
});

test("insert-file: a PDF becomes a link card with the uploaded address, one insert", async () => {
  const env = fakeEnv({ forms: [{ place: "card" }], upload: () => "{{[[pdf]]: https://f.test/doc.pdf}}" });
  await row(env, "insert-file", { pickFile: async () => fileOf("doc.pdf", "application/pdf", 5 * 1024 * 1024) }).run({});
  assert.equal(env.log.inserts.length, 1);
  const [rect, text] = env.log.inserts[0].elements;
  assert.equal(rect.link, "https://f.test/doc.pdf");
  assert.match(text.text, /doc\.pdf\nPDF · 5\.0 MB/);
  assert.deepEqual(env.log.selects, [[rect.id]]);
  assert.deepEqual(env.log.toasts, ["Uploaded doc.pdf (5.0 MB)"]);
});

test("insert-file: the frame choice wraps the card in a frame named after the file", async () => {
  const env = fakeEnv({ forms: [{ place: "frame" }] });
  await row(env, "insert-file", { pickFile: async () => fileOf("notes.txt", "text/plain") }).run({});
  const frame = env.log.inserts[0].elements.find((e) => e.type === "frame");
  assert.equal(frame.name, "notes.txt");
  assert.deepEqual(env.log.selects, [[frame.id]]);
});

test("insert-file: cancel and no file write and upload nothing; the form remembers its answers", async () => {
  const cancel = fakeEnv({ forms: [null] });
  await row(cancel, "insert-file", { pickFile: async () => fileOf("a.pdf", "application/pdf") }).run({});
  assert.equal(cancel.log.uploads.length + cancel.log.inserts.length, 0);
  const nopick = fakeEnv();
  await row(nopick, "insert-file", { pickFile: async () => null }).run({});
  assert.equal(nopick.log.formSpecs.length, 0);
  const again = fakeEnv({ forms: [{ place: "frame" }, null] });
  const deps = { pickFile: async () => fileOf("a.pdf", "application/pdf") };
  await row(again, "insert-file", deps).run({});
  await row(again, "insert-file", deps).run({});
  assert.equal(again.log.formSpecs[1].fields.find((f) => f.key === "place").value, "frame");
});

test("insert-file: a file over 25 MB asks first and uploads nothing without a yes", async () => {
  const no = fakeEnv({ forms: [{ confirm: false }] });
  const big = fileOf("movie.mov", "video/quicktime", 30 * 1024 * 1024);
  await row(no, "insert-file", { pickFile: async () => big }).run({});
  assert.ok(no.log.formSpecs[0].fields.some((f) => f.key === "confirm"));
  assert.equal(no.log.uploads.length, 0);
  assert.deepEqual(no.log.toasts, ["Large file not uploaded"]);
  const yes = fakeEnv({ forms: [{ confirm: true }], upload: () => "{{[[video]]: https://f.test/movie.mov}}" });
  await row(yes, "insert-file", { pickFile: async () => big }).run({});
  assert.equal(yes.log.uploads.length, 1);
  assert.match(yes.log.inserts[0].elements[1].text, /Video · 30 MB/);
});

test("insert-file: a failed or missing upload toasts and writes nothing", async () => {
  const bad = fakeEnv({ forms: [{ place: "card" }], upload: () => "" });
  await row(bad, "insert-file", { pickFile: async () => fileOf("a.pdf", "application/pdf") }).run({});
  assert.deepEqual(bad.log.toasts, ["Could not upload a.pdf"]);
  assert.equal(bad.log.inserts.length, 0);
  const missing = fakeEnv({ forms: [{ place: "card" }], apiMissing: true });
  await row(missing, "insert-file", { pickFile: async () => fileOf("a.pdf", "application/pdf") }).run({});
  assert.deepEqual(missing.log.toasts, ["Roam file upload is not available"]);
});

test("insert-file: scripted runs never open a picker and take a data URL or a link from the form", async () => {
  let picked = 0;
  const pickFile = async () => { picked += 1; return null; };
  const makeFile = (bytes, name, type) => ({ name, type, size: bytes.length });
  const data = fakeEnv({ scripted: true, forms: [{ source: "data:application/pdf;base64,aGk=", name: "x.pdf" }] });
  await row(data, "insert-file", { pickFile, makeFile }).run({});
  assert.equal(picked, 0);
  assert.equal(data.log.uploads.length, 1);
  assert.equal(data.log.inserts[0].elements[0].link, "https://f.test/x.pdf");
  const link = fakeEnv({ scripted: true, forms: [{ source: "https://site.org/talk.pdf" }] });
  await row(link, "insert-file", { pickFile, makeFile }).run({});
  assert.equal(link.log.uploads.length, 0);
  assert.equal(link.log.inserts[0].elements[0].link, "https://site.org/talk.pdf");
  assert.match(link.log.inserts[0].elements[1].text, /talk\.pdf\nPDF/);
  const bad = fakeEnv({ scripted: true, forms: [{ source: "nonsense" }] });
  await row(bad, "insert-file", { pickFile, makeFile }).run({});
  assert.deepEqual(bad.log.toasts, ["Give a data URL or a link"]);
  const img = fakeEnv({ scripted: true, forms: [{ source: PNG, name: "p.png" }] });
  await row(img, "insert-file", { pickFile, makeFile, ...sizes }).run({});
  assert.equal(img.log.inserts[0].elements[0].type, "image");
});

// ---- keep a copy ----

test("keep-copy: nothing from the web toasts and does not fetch", async () => {
  let fetched = 0;
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], held: { "f-a": { dataURL: PNG, mimeType: "image/png" } } });
  await row(env, "keep-copy", { fetchBlob: async () => { fetched += 1; return null; } }).run({});
  assert.deepEqual(env.log.toasts, ["That image is already stored in Roam"]);
  assert.equal(fetched + env.log.writes.length, 0);
});

test("keep-copy: a web image whose file is held uploads that data and repoints, with no fetch", async () => {
  let fetched = 0;
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10, { link: WEB })], held: { "f-a": { dataURL: PNG, mimeType: "image/png" } } });
  await row(env, "keep-copy", { fetchBlob: async () => { fetched += 1; }, makeFile: (b, name, type) => ({ name, type, size: b.length }) }).run({});
  assert.equal(fetched, 0);
  assert.equal(env.log.uploads.length, 1);
  assert.equal(env.log.writes.length, 1);
  const [out] = env.log.writes[0].result;
  assert.equal(out.customData.firebaseUrl, "https://f.test/pic.png");
  assert.equal(out.link, "https://f.test/pic.png");
  assert.equal(out.fileId, env.log.added[0].id);
  assert.equal(env.log.added[0].dataURL, PNG);
});

test("keep-copy: without a held file it fetches once on this command; two images share one upload", async () => {
  let fetched = 0;
  const blob = toBlobLike("image/png");
  const env = fakeEnv({
    scene: [image("a", 0, 0, 10, 10, { link: WEB, fileId: "same" }), image("b", 20, 0, 10, 10, { link: WEB, fileId: "same" })],
  });
  await row(env, "keep-copy", {
    fetchBlob: async () => { fetched += 1; return blob; }, readDataURL: async () => PNG, makeFile: (b, name, type) => ({ name, type, size: 4 }),
  }).run({});
  assert.equal(fetched, 1);
  assert.equal(env.log.uploads.length, 1);
  const out = env.log.writes[0].result;
  assert.equal(out[0].fileId, out[1].fileId);
});

test("keep-copy: a site that blocks the fetch toasts and changes nothing", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10, { link: WEB })] });
  await row(env, "keep-copy", { fetchBlob: async () => { throw new TypeError("Failed to fetch"); } }).run({});
  assert.deepEqual(env.log.toasts, ["That site does not allow copying"]);
  assert.equal(env.log.uploads.length + env.log.writes.length + env.log.added.length, 0);
  const notImage = fakeEnv({ scene: [image("a", 0, 0, 10, 10, { link: WEB })] });
  await row(notImage, "keep-copy", { fetchBlob: async () => toBlobLike("text/html") }).run({});
  assert.deepEqual(notImage.log.toasts, ["That link is not an image"]);
});

test("keep-copy: a failed upload leaves the scene alone", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10, { link: WEB })], held: { "f-a": { dataURL: PNG, mimeType: "image/png" } }, upload: () => "" });
  await row(env, "keep-copy", { makeFile: (b, name, type) => ({ name, type, size: 1 }) }).run({});
  assert.equal(env.log.writes.length, 0);
  assert.equal(env.log.toasts[0], "Could not upload pic.png");
});

// ---- annotate ----

test("annotate: one write adds the frame and locks the image; the pen starts; one toast", async () => {
  const env = fakeEnv({ scene: [image("a", 10, 10, 100, 50)] });
  await row(env, "annotate").run({});
  assert.equal(env.log.writes.length, 1);
  const out = env.log.writes[0].result;
  const frame = out.find((e) => e.type === "frame");
  assert.deepEqual([frame.x, frame.y, frame.width, frame.height], [10, 10, 100, 50]);
  const img = out.find((e) => e.id === "a");
  assert.equal(img.locked, true);
  assert.equal(img.frameId, frame.id);
  assert.deepEqual(env.log.writes[0].opts, { select: [] });
  assert.equal(env.log.states[0].activeTool.type, "freedraw");
  assert.equal(env.log.states[0].currentItemStrokeColor, "#e03131");
  assert.equal(env.log.toasts.length, 1);
});

test("annotate: two images ask for one", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10), image("b", 20, 0, 10, 10)] });
  await row(env, "annotate").run({});
  assert.deepEqual(env.log.toasts, ["Select one image to annotate"]);
  assert.equal(env.log.writes.length, 0);
});

test("finish-annotating: groups strokes with the image and unlocks it; nothing annotating toasts", async () => {
  const img = image("a", 0, 0, 100, 50);
  const plan = annotatePlan(img, { newId: () => "frm" });
  const stroke = el("s", "freedraw", 5, 5, 10, 10, { frameId: "frm" });
  const env = fakeEnv({ scene: [{ ...img, ...plan.imagePatch }, stroke, plan.frame] });
  await row(env, "finish-annotating").run({});
  assert.equal(env.log.writes.length, 1);
  const out = env.log.writes[0].result;
  assert.equal(out[0].locked, false);
  assert.equal(out[0].groupIds[0], out[1].groupIds[0]);
  assert.deepEqual(new Set(env.log.writes[0].opts.select), new Set(["a", "s"]));
  const idle = fakeEnv({ scene: [image("a", 0, 0, 10, 10)] });
  await row(idle, "finish-annotating").run({});
  assert.deepEqual(idle.log.toasts, ["No image is being annotated"]);
  assert.equal(idle.log.writes.length, 0);
});

// ---- crop to shape ----

const renderMask = async () => "data:image/png;base64,MASK";

test("crop-shape: replaces the image, removes the shape, one write, one new file", async () => {
  const scene = [image("a", 0, 0, 200, 100), el("s", "ellipse", 20, 10, 80, 80)];
  const env = fakeEnv({ scene, held: { "f-a": { dataURL: PNG, mimeType: "image/png" } }, forms: [{ keep: false }] });
  await row(env, "crop-shape", { ...sizes, renderMask }).run({});
  assert.equal(env.log.writes.length, 1);
  const out = env.log.writes[0].result;
  const img = out.find((e) => e.id === "a");
  assert.deepEqual([img.x, img.y, img.width, img.height], [20, 10, 80, 80]);
  assert.equal(img.fileId, env.log.added[0].id);
  assert.equal(env.log.added[0].dataURL, "data:image/png;base64,MASK");
  assert.equal(out.find((e) => e.id === "s").isDeleted, true);
  assert.deepEqual(env.log.writes[0].opts, { select: ["a"] });
});

test("crop-shape: keep leaves the shape; cancel and a shape off the image write nothing", async () => {
  const held = { "f-a": { dataURL: PNG, mimeType: "image/png" } };
  const keep = fakeEnv({ scene: [image("a", 0, 0, 200, 100), el("s", "rectangle", 20, 10, 80, 80)], held, forms: [{ keep: true }] });
  await row(keep, "crop-shape", { ...sizes, renderMask }).run({});
  assert.equal(keep.log.writes[0].result.find((e) => e.id === "s").isDeleted, false);
  const cancel = fakeEnv({ scene: [image("a", 0, 0, 200, 100), el("s", "rectangle", 20, 10, 80, 80)], held, forms: [null] });
  await row(cancel, "crop-shape", { ...sizes, renderMask }).run({});
  assert.equal(cancel.log.writes.length + cancel.log.added.length, 0);
  const off = fakeEnv({ scene: [image("a", 0, 0, 200, 100), el("s", "rectangle", 900, 900, 80, 80)], held, forms: [{ keep: false }] });
  await row(off, "crop-shape", { ...sizes, renderMask }).run({});
  assert.deepEqual(off.log.toasts, ["The shape is not over the image"]);
  assert.equal(off.log.writes.length, 0);
  const failed = fakeEnv({ scene: [image("a", 0, 0, 200, 100), el("s", "rectangle", 20, 10, 80, 80)], held, forms: [{ keep: false }] });
  await row(failed, "crop-shape", { ...sizes, renderMask: async () => { throw new Error("canvas"); } }).run({});
  assert.deepEqual(failed.log.toasts, ["Could not cut the image"]);
  assert.equal(failed.log.writes.length, 0);
});

test("crop-shape: two images or an open line asks for one image and one closed shape", async () => {
  const two = fakeEnv({ scene: [image("a", 0, 0, 10, 10), image("b", 0, 0, 10, 10)] });
  await row(two, "crop-shape", { ...sizes, renderMask }).run({});
  assert.deepEqual(two.log.toasts, ["Select one image and one closed shape over it"]);
  const open = fakeEnv({ scene: [image("a", 0, 0, 10, 10), el("l", "line", 0, 0, 5, 5, { points: [[0, 0], [5, 0], [5, 5]] })] });
  await row(open, "crop-shape", { ...sizes, renderMask }).run({});
  assert.equal(open.log.writes.length, 0);
  assert.equal(shapeOutline(open.log.formSpecs.length ? null : el("l", "line", 0, 0, 5, 5, { points: [[0, 0], [5, 0], [5, 5]] })), null);
});

// ---- invert in dark mode ----

const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="2" height="2"/></svg>').toString("base64")}`;

test("invert-dark: flags the image and adds an inverted twin; in light theme the picture stays", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], held: { "f-a": { dataURL: PNG, mimeType: "image/png" } } });
  await row(env, "invert-dark", { invertRaster: async () => "data:image/png;base64,INV" }).run({});
  assert.equal(env.log.added.length, 1);
  assert.equal(env.log.added[0].dataURL, "data:image/png;base64,INV");
  const out = env.log.writes[0].result[0];
  assert.deepEqual(invertDarkOf(out), { base: "f-a", inv: env.log.added[0].id });
  assert.equal(out.fileId, "f-a");
  assert.deepEqual(env.log.toasts, ["These images will invert in dark mode"]);
});

test("invert-dark: in dark theme the twin shows at once; a second run clears the flag and restores the file", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], held: { "f-a": { dataURL: SVG, mimeType: "image/svg+xml" } }, theme: "dark" });
  await row(env, "invert-dark", {}).run({});
  const out = env.log.writes[0].result[0];
  assert.equal(out.fileId, env.log.added[0].id);
  assert.match(env.log.added[0].mimeType, /svg/);
  assert.deepEqual(env.log.toasts, []);
  const flagged = { ...out };
  const off = fakeEnv({ scene: [flagged] });
  await row(off, "invert-dark", {}).run({});
  const back = off.log.writes[0].result[0];
  assert.equal(back.fileId, "f-a");
  assert.equal(invertDarkOf(back), null);
});

test("invert-dark: an unreadable image toasts and writes nothing", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], held: {} });
  await row(env, "invert-dark", {}).run({});
  assert.deepEqual(env.log.toasts, ["Could not read that image"]);
  assert.equal(env.log.writes.length, 0);
});

test("match-theme: swaps flagged images to the theme's file and says when nothing changes", async () => {
  const flagged = image("a", 0, 0, 10, 10, { customData: withInvertDark(image("a", 0, 0, 1, 1), { base: "f-a", inv: "f-inv" }) });
  const held = { "f-a": {}, "f-inv": {} };
  const dark = fakeEnv({ scene: [flagged], held, theme: "dark" });
  await row(dark, "match-theme").run({});
  assert.equal(dark.log.writes[0].result[0].fileId, "f-inv");
  const light = fakeEnv({ scene: [flagged], held, theme: "light" });
  await row(light, "match-theme").run({});
  assert.deepEqual(light.log.toasts, ["Images already match the theme"]);
  assert.equal(light.log.writes.length, 0);
  const gone = fakeEnv({ scene: [flagged], held: { "f-a": {} }, theme: "dark" });
  await row(gone, "match-theme").run({});
  assert.deepEqual(gone.log.toasts, ["1 image had no file to show"]);
  assert.equal(gone.log.writes.length, 0);
});
