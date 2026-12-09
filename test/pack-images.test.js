import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { svgDataURLFromText, svgTextFromDataURL } from "../src/model/image-tools.js";
import * as images from "../src/packs/images.js";

const image = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "image", x, y, w, h), fileId: `f-${id}`, status: "saved", scale: [1, 1], crop: null, ...extra });
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="5" height="5"/></svg>';

function fakeEnv({ scene = [], files = {}, hasEditor = true, scripted = false } = {}) {
  const log = { toasts: [], writes: [], inserts: [], added: [] };
  const app = { files };
  let n = 0;
  return {
    log, app,
    need: () => (hasEditor ? { app, drawingUid: "u" } : null),
    selected: () => scene,
    live: () => scene.filter((el) => !el.isDeleted),
    toast: (m) => log.toasts.push(m),
    newId: () => `n${++n}`,
    scripted: () => scripted,
    addFiles: (_ed, list) => { log.added.push(...list); return true; },
    apply: (_ed, label, next, opts) => { log.writes.push({ label, result: next(scene), opts }); return true; },
    insert: (_ed, label, elements) => { log.inserts.push({ label, elements }); return true; },
  };
}
const row = (env, rowId, deps) => images.commands(env, deps).find((r) => r.id === rowId);
const sizes = { loadSize: async () => ({ width: 400, height: 200 }) };
const ROWS = ["duplicate", "original-size", "restore-ratio", "invert", "replace", "fit-frame"];

test("pack rows and labels are the expected six, all different", () => {
  const rows = images.commands(fakeEnv());
  assert.deepEqual(rows.map((r) => r.id), ROWS);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, 6);
  assert.equal(images.group, "Images");
  assert.equal(images.id, "images");
});

for (const rowId of ROWS) {
  test(`${rowId}: no editor and nothing selected write nothing`, async () => {
    const closed = fakeEnv({ hasEditor: false });
    await row(closed, rowId, sizes).run({});
    assert.deepEqual(closed.log.toasts, []);
    assert.equal(closed.log.writes.length + closed.log.inserts.length, 0);
    const none = fakeEnv({ scene: [baseElement("r", "rectangle", 0, 0, 5, 5), image("l", 0, 0, 5, 5, { locked: true })] });
    await row(none, rowId, sizes).run({});
    assert.deepEqual(none.log.toasts, ["Select an image first"]);
    assert.equal(none.log.writes.length + none.log.inserts.length, 0);
  });
}

test("duplicate: copies with new file ids holding the same data, one insert", async () => {
  const files = { "f-a": { id: "f-a", dataURL: "data:image/png;base64,AAAA", mimeType: "image/png" } };
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], files });
  await row(env, "duplicate").run({});
  assert.equal(env.log.inserts.length, 1);
  const [copy] = env.log.inserts[0].elements;
  assert.notEqual(copy.id, "a");
  assert.notEqual(copy.fileId, "f-a");
  assert.equal(env.log.added[0].id, copy.fileId);
  assert.equal(env.log.added[0].dataURL, files["f-a"].dataURL);
  assert.equal(copy.x, 24);
});

test("duplicate: a missing file toasts and writes nothing", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], files: {} });
  await row(env, "duplicate").run({});
  assert.deepEqual(env.log.toasts, ["Could not read that image"]);
  assert.equal(env.log.inserts.length, 0);
});

test("original size: loads the size, one write, selection kept, input not mutated", async () => {
  const a = image("a", 100, 100, 200, 100);
  const env = fakeEnv({ scene: [a], files: { "f-a": { dataURL: "data:image/png;base64,AAAA" } } });
  await row(env, "original-size", sizes).run({});
  assert.equal(env.log.writes.length, 1);
  const out = env.log.writes[0].result[0];
  assert.deepEqual([out.x, out.y, out.width, out.height], [0, 50, 400, 200]);
  assert.equal(out.version, a.version + 1);
  assert.equal(a.width, 200);
  assert.deepEqual(env.log.writes[0].opts, { select: ["a"] });
});

test("original size: a cropped image needs no load; a failed load toasts and writes nothing", async () => {
  const cropped = image("a", 0, 0, 10, 10, { crop: { x: 0, y: 0, width: 60, height: 30, naturalWidth: 90, naturalHeight: 90 } });
  const env = fakeEnv({ scene: [cropped], files: {} });
  await row(env, "original-size", { loadSize: async () => assert.fail("no load for a crop") }).run({});
  assert.equal(env.log.writes[0].result[0].width, 60);
  const broken = fakeEnv({ scene: [image("b", 0, 0, 10, 10)], files: { "f-b": { dataURL: "data:image/png;base64,AAAA" } } });
  await row(broken, "original-size", { loadSize: async () => { throw new Error("bad"); } }).run({});
  assert.deepEqual(broken.log.toasts, ["Could not read that image"]);
  assert.equal(broken.log.writes.length, 0);
});

test("restore ratio: height follows the natural ratio", async () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 200, 200)], files: { "f-a": { dataURL: "data:image/png;base64,AAAA" } } });
  await row(env, "restore-ratio", sizes).run({});
  const out = env.log.writes[0].result[0];
  assert.deepEqual([out.width, out.height], [200, 100]);
});

test("invert: an svg gets a new file with the filter, the elements point to it, one write", async () => {
  const files = { "f-a": { id: "f-a", mimeType: "image/svg+xml", dataURL: svgDataURLFromText(SVG) } };
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10), image("b", 0, 0, 10, 10, { fileId: "f-a" })], files });
  await row(env, "invert").run({});
  assert.equal(env.log.added.length, 1);
  assert.match(svgTextFromDataURL(env.log.added[0].dataURL), /feColorMatrix/);
  assert.equal(env.log.writes.length, 1);
  assert.equal(env.log.writes[0].result[0].fileId, env.log.added[0].id);
  assert.equal(env.log.writes[0].result[1].fileId, env.log.added[0].id);
  assert.equal(files["f-a"].dataURL, svgDataURLFromText(SVG));
});

test("invert: raster goes through the injected canvas function and becomes png", async () => {
  const files = { "f-a": { id: "f-a", mimeType: "image/jpeg", dataURL: "data:image/jpeg;base64,AAAA" } };
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], files });
  await row(env, "invert", { invertRaster: async () => "data:image/png;base64,BBBB" }).run({});
  assert.equal(env.log.added[0].mimeType, "image/png");
  assert.equal(env.log.added[0].dataURL, "data:image/png;base64,BBBB");
  assert.equal(env.log.writes[0].result[0].fileId, env.log.added[0].id);
});

test("invert: a failing raster conversion writes nothing", async () => {
  const files = { "f-a": { id: "f-a", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA" } };
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)], files });
  await row(env, "invert", { invertRaster: async () => { throw new Error("no canvas"); } }).run({});
  assert.deepEqual(env.log.toasts, ["Could not read that image"]);
  assert.equal(env.log.added.length + env.log.writes.length, 0);
});

test("replace: scripted runs refuse, a cancelled picker and a big file write nothing", async () => {
  const scene = [image("a", 0, 0, 10, 10)];
  const scripted = fakeEnv({ scene, scripted: true });
  await row(scripted, "replace", { pickFile: async () => assert.fail("no picker in a scripted run") }).run({});
  assert.deepEqual(scripted.log.toasts, ["Replace image needs a file picker"]);
  const cancelled = fakeEnv({ scene });
  await row(cancelled, "replace", { pickFile: async () => null }).run({});
  assert.equal(cancelled.log.toasts.length + cancelled.log.writes.length, 0);
  const big = fakeEnv({ scene });
  await row(big, "replace", { pickFile: async () => ({ name: "a.png", type: "image/png", size: 5 * 1024 * 1024 }) }).run({});
  assert.deepEqual(big.log.toasts, ["That image is over 4 MB"]);
  assert.equal(big.log.writes.length + big.log.added.length, 0);
});

test("replace: keeps centre and width, takes the new file and ratio, clears the crop", async () => {
  const el = image("a", 0, 0, 100, 100, { crop: { x: 0, y: 0, width: 5, height: 5, naturalWidth: 9, naturalHeight: 9 } });
  const env = fakeEnv({ scene: [el] });
  await row(env, "replace", {
    pickFile: async () => ({ name: "x.png", type: "image/png", size: 100 }),
    readDataURL: async () => "data:image/png;base64,CCCC",
    loadSize: async () => ({ width: 200, height: 50 }),
  }).run({});
  const out = env.log.writes[0].result[0];
  assert.deepEqual([out.x, out.y, out.width, out.height], [0, 37.5, 100, 25]);
  assert.equal(out.crop, null);
  assert.equal(out.fileId, env.log.added[0].id);
  assert.equal(env.log.added[0].mimeType, "image/png");
});

test("replace: an unreadable image or an unknown type writes nothing; two images are refused", async () => {
  const one = fakeEnv({ scene: [image("a", 0, 0, 10, 10)] });
  await row(one, "replace", { pickFile: async () => ({ name: "x.png", type: "image/png", size: 1 }), readDataURL: async () => "data:image/png;base64,C", loadSize: async () => { throw new Error("x"); } }).run({});
  assert.deepEqual(one.log.toasts, ["Could not read that image"]);
  const odd = fakeEnv({ scene: [image("a", 0, 0, 10, 10)] });
  await row(odd, "replace", { pickFile: async () => ({ name: "x.pdf", type: "application/pdf", size: 1 }) }).run({});
  assert.equal(odd.log.writes.length, 0);
  const two = fakeEnv({ scene: [image("a", 0, 0, 10, 10), image("b", 0, 0, 10, 10)] });
  await row(two, "replace", { pickFile: async () => assert.fail("not asked") }).run({});
  assert.deepEqual(two.log.toasts, ["Select one image to replace"]);
});

test("fit to frame: images in a frame scale, others are skipped with a count", () => {
  const frame = baseElement("fr", "frame", 0, 0, 400, 200);
  const inside = image("a", 10, 10, 100, 100, { frameId: "fr" });
  const outside = image("b", 600, 0, 100, 100);
  const env = fakeEnv({ scene: [frame, inside, outside] });
  env.selected = () => [inside, outside];
  row(env, "fit-frame").run({});
  assert.equal(env.log.writes.length, 1);
  const out = env.log.writes[0].result.find((e) => e.id === "a");
  assert.deepEqual([out.x, out.y, out.width, out.height], [116, 16, 168, 168]);
  assert.equal(env.log.writes[0].result.find((e) => e.id === "b").x, 600);
  assert.deepEqual(env.log.writes[0].opts, { select: ["a"] });
  assert.deepEqual(env.log.toasts, ["Skipped 1 image outside a frame"]);
});

test("fit to frame: nothing in a frame toasts and writes nothing", () => {
  const env = fakeEnv({ scene: [image("a", 0, 0, 10, 10)] });
  row(env, "fit-frame").run({});
  assert.deepEqual(env.log.toasts, ["That image is not in a frame"]);
  assert.equal(env.log.writes.length, 0);
});
