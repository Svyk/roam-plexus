import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { applies, whyNot } from "../src/model/command-rank.js";
import { hasMask } from "../src/model/mask-tools.js";
import * as pack from "../src/packs/mask.js";

const shape = (type, id, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const image = (x, y, w, h, extra = {}) => ({ ...baseElement("img", "image", x, y, w, h), fileId: "f0", status: "saved", scale: [1, 1], crop: null, ...extra });
const closedLine = (id, x, y) => ({ ...baseElement(id, "line", x, y, 60, 60), points: [[0, 0], [60, 0], [60, 60], [0, 60], [0, 0]] });
const NAT = { width: 400, height: 200 };

function fakeEnv({ scene = [], files = { f0: { id: "f0", dataURL: "data:image/png;base64,AAAA", mimeType: "image/png" } }, hasEditor = true, answer, scripted = false } = {}) {
  const log = { toasts: [], writes: [], added: [], forms: [] };
  const app = { files };
  let n = 0;
  let selection = null;
  return {
    log, app,
    need: () => (hasEditor ? { app, drawingUid: "u" } : null),
    selected: () => (selection ?? scene).filter((el) => !el.isDeleted),
    pick: (ids) => { selection = scene.filter((el) => ids.includes(el.id)); },
    toast: (m) => log.toasts.push(m),
    newId: () => `n${++n}`,
    scripted: () => scripted,
    form: async (spec) => { log.forms.push(spec); return answer === undefined ? { keepShapes: false, feather: 0 } : answer; },
    addFiles: (_ed, list) => { log.added.push(...list); return true; },
    apply: (_ed, label, next, opts) => { log.writes.push({ label, result: next(scene), opts }); return true; },
  };
}
const rows = (env, deps) => Object.fromEntries(pack.commands(env, deps).map((r) => [r.id, r]));
const FAKE = { load: async () => ({ ...NAT, source: "SRC" }), render: async () => "data:image/png;base64,MASKED" };

test("pack shape: two rows in the Images group with when, hint, and the mask row interactive", () => {
  const list = pack.commands(fakeEnv());
  assert.equal(pack.id, "mask");
  assert.equal(pack.group, "Images");
  assert.deepEqual(list.map((r) => r.id), ["mask-image", "remove-mask"]);
  assert.deepEqual(list.map((r) => r.label), ["Mask image with shapes…", "Remove image mask"]);
  for (const r of list) { assert.ok(r.when); assert.ok(r.hint.length > 0 && r.hint.length <= 60); }
  assert.equal(list[0].interactive, true);
  assert.equal(new Set(list.map((r) => r.label.toLowerCase())).size, 2);
  assert.doesNotThrow(() => pack.commands({}));
});

const sel = (...els) => ({ open: true, count: els.length, byType: els.reduce((m, e) => ({ ...m, [e.type]: (m[e.type] ?? 0) + 1 }), {}), selected: els });

test("when: mask needs one image and at least one closed shape; remove needs an image that has a mask", () => {
  const { "mask-image": mask, "remove-mask": remove } = rows(fakeEnv());
  const img = image(0, 0, 100, 100);
  const rect = shape("rectangle", "r", 0, 0, 10, 10);
  assert.equal(applies(mask.when, sel(img, rect)), "yes");
  assert.equal(applies(mask.when, sel(img, closedLine("c", 0, 0))), "yes");
  assert.equal(applies(mask.when, sel(img)), "no");
  assert.equal(whyNot(mask.when, sel(img)), "select a shape");
  assert.equal(applies(mask.when, sel(img, { ...closedLine("c", 0, 0), points: [[0, 0], [5, 5]] })), "no");
  assert.equal(applies(mask.when, sel(img, image(0, 0, 10, 10))), "no");
  assert.equal(applies(mask.when, sel(img, rect, { id: "tx", type: "text" })), "yes");
  assert.equal(applies(mask.when, sel(rect)), "no");
  assert.equal(applies(mask.when, sel(rect, shape("ellipse", "e", 0, 0, 5, 5), closedLine("c", 0, 0))), "no");
  assert.equal(applies(mask.when, sel({ ...img, width: 0 }, rect)), "no");
  assert.equal(applies(mask.when, { open: false, count: 0, byType: {} }), "no");
  const masked = { ...img, customData: { plexusMask: { fileId: "f0", x: 0, y: 0, width: 100, height: 100, crop: null } } };
  assert.equal(applies(remove.when, sel(masked)), "yes");
  assert.equal(applies(remove.when, sel(img)), "no");
  assert.equal(applies(remove.when, sel(masked, img)), "yes");
});

test("mask: no editor, nothing selected, no image or no shape write nothing", async () => {
  const closed = fakeEnv({ hasEditor: false });
  await rows(closed, FAKE)["mask-image"].run({});
  assert.deepEqual(closed.log.toasts, []);
  for (const scene of [[], [image(0, 0, 100, 100)], [shape("rectangle", "r", 0, 0, 10, 10)], [image(0, 0, 100, 100), { ...image(0, 0, 50, 50), id: "i2" }, shape("rectangle", "r", 0, 0, 10, 10)]]) {
    const env = fakeEnv({ scene });
    await rows(env, FAKE)["mask-image"].run({});
    assert.deepEqual(env.log.toasts, ["Select one image and the shapes that cut it out"]);
    assert.equal(env.log.writes.length + env.log.added.length, 0);
  }
});

test("mask: a locked image or locked shapes are left alone", async () => {
  const env = fakeEnv({ scene: [image(0, 0, 100, 100, { locked: true }), shape("rectangle", "r", 0, 0, 10, 10)] });
  await rows(env, FAKE)["mask-image"].run({});
  assert.equal(env.log.writes.length, 0);
  const env2 = fakeEnv({ scene: [image(0, 0, 100, 100), shape("rectangle", "r", 0, 0, 10, 10, { locked: true })] });
  await rows(env2, FAKE)["mask-image"].run({});
  assert.equal(env2.log.writes.length, 0);
});

test("mask: an image whose file is missing says so", async () => {
  const env = fakeEnv({ scene: [image(0, 0, 100, 100), shape("rectangle", "r", 0, 0, 10, 10)], files: {} });
  await rows(env, FAKE)["mask-image"].run({});
  assert.deepEqual(env.log.toasts, ["Could not read that image"]);
  assert.equal(env.log.forms.length, 0);
});

test("mask: a cancelled form writes nothing", async () => {
  const env = fakeEnv({ scene: [image(0, 0, 100, 100), shape("rectangle", "r", 0, 0, 10, 10)], answer: null });
  await rows(env, FAKE)["mask-image"].run({});
  assert.equal(env.log.writes.length + env.log.added.length, 0);
  assert.deepEqual(env.log.toasts, []);
});

test("mask: a bad feather shows a toast and writes nothing", async () => {
  for (const feather of [-1, 9, "abc"]) {
    const env = fakeEnv({ scene: [image(0, 0, 100, 100), shape("rectangle", "r", 0, 0, 10, 10)], answer: { keepShapes: false, feather } });
    await rows(env, FAKE)["mask-image"].run({});
    assert.deepEqual(env.log.toasts, ["Feather is 0 to 8 px"]);
    assert.equal(env.log.writes.length, 0);
  }
});

test("mask: one write that swaps the file, trims the box, deletes the shapes and keeps the image id", async () => {
  const img = image(100, 50, 200, 100);
  const rect = shape("rectangle", "r", 150, 75, 100, 50);
  const env = fakeEnv({ scene: [img, rect] });
  const jobs = [];
  await rows(env, { ...FAKE, render: async (job) => { jobs.push(job); return "data:image/png;base64,MASKED"; } })["mask-image"].run({});
  assert.equal(env.log.writes.length, 1);
  assert.equal(env.log.added.length, 1);
  assert.deepEqual([env.log.added[0].mimeType, env.log.added[0].dataURL, env.log.added[0].id], ["image/png", "data:image/png;base64,MASKED", "n1"]);
  assert.equal(jobs[0].source, "SRC");
  assert.deepEqual([jobs[0].plan.out.width, jobs[0].plan.out.height], [200, 100]);
  const { label, result, opts } = env.log.writes[0];
  assert.equal(label, "Mask image with shapes");
  assert.deepEqual(opts, { select: ["img"] });
  const [after, gone] = result;
  assert.equal(after.id, "img");
  assert.equal(after.fileId, "n1");
  assert.deepEqual([after.x, after.y, after.width, after.height, after.crop], [150, 75, 100, 50, null]);
  assert.deepEqual(after.customData.plexusMask, { fileId: "f0", x: 100, y: 50, width: 200, height: 100, crop: null, firebaseUrl: null });
  assert.equal(gone.isDeleted, true);
  assert.equal(rect.isDeleted, false);
  assert.equal(img.fileId, "f0");
});

test("mask: Keep the shapes leaves them and scripted answers feed the form", async () => {
  const img = image(0, 0, 200, 100);
  const rect = shape("rectangle", "r", 10, 10, 50, 50);
  const env = fakeEnv({ scene: [img, rect], scripted: true, answer: { keepShapes: true, feather: 3 } });
  const jobs = [];
  await rows(env, { ...FAKE, render: async (job) => { jobs.push(job); return "data:image/png;base64,M"; } })["mask-image"].run({});
  const { result } = env.log.writes[0];
  assert.equal(result[1].isDeleted, false);
  assert.equal(jobs[0].plan.feather, 3);
  assert.deepEqual(env.log.forms[0].fields.map((f) => f.key), ["keepShapes", "feather"]);
  assert.equal(env.log.forms[0].fields[1].max, 8);
});

test("mask: the last answers come back as the form's defaults", async () => {
  const scene = [image(0, 0, 200, 100), shape("rectangle", "r", 10, 10, 50, 50)];
  const first = fakeEnv({ scene, answer: { keepShapes: true, feather: 2.5 } });
  await rows(first, FAKE)["mask-image"].run({});
  const second = fakeEnv({ scene });
  await rows(second, FAKE)["mask-image"].run({});
  assert.deepEqual(second.log.forms[0].fields.map((f) => f.value), [true, 2.5]);
  const reset = fakeEnv({ scene, answer: { keepShapes: false, feather: 0 } });
  await rows(reset, FAKE)["mask-image"].run({});
});

test("mask: a container shape takes its text with it", async () => {
  const box = shape("rectangle", "r", 10, 10, 50, 50, { boundElements: [{ id: "tx", type: "text" }] });
  const label = { ...baseElement("tx", "text", 20, 20, 20, 10), text: "hi", containerId: "r" };
  const env = fakeEnv({ scene: [image(0, 0, 200, 100), box, label] });
  env.pick(["img", "r"]);
  await rows(env, FAKE)["mask-image"].run({});
  const out = env.log.writes[0].result;
  assert.deepEqual(out.map((e) => e.isDeleted), [false, true, true]);
});

test("mask: shapes that miss the image, an unreadable file or a failed render write nothing", async () => {
  const scene = [image(0, 0, 100, 100), shape("rectangle", "r", 500, 500, 10, 10)];
  const miss = fakeEnv({ scene });
  await rows(miss, FAKE)["mask-image"].run({});
  assert.deepEqual(miss.log.toasts, ["The shapes do not cover the image"]);
  const ok = [image(0, 0, 100, 100), shape("rectangle", "r", 0, 0, 10, 10)];
  const bad = fakeEnv({ scene: ok });
  await rows(bad, { ...FAKE, load: async () => { throw new Error("x"); } })["mask-image"].run({});
  assert.deepEqual(bad.log.toasts, ["Could not read that image"]);
  const broken = fakeEnv({ scene: ok });
  await rows(broken, { ...FAKE, render: async () => { throw new Error("x"); } })["mask-image"].run({});
  assert.deepEqual(broken.log.toasts, ["Could not make the masked image"]);
  for (const env of [miss, bad, broken]) assert.equal(env.log.writes.length + env.log.added.length, 0);
});

test("mask: a huge picture is capped and the toast says so", async () => {
  const env = fakeEnv({ scene: [image(0, 0, 800, 400), shape("rectangle", "r", 0, 0, 800, 400)] });
  await rows(env, { ...FAKE, load: async () => ({ width: 8192, height: 4096, source: "S" }) })["mask-image"].run({});
  assert.deepEqual(env.log.toasts, ["Image reduced to 4096 px on its long side"]);
});

test("mask: the file is refused when it cannot be added", async () => {
  const env = fakeEnv({ scene: [image(0, 0, 100, 100), shape("rectangle", "r", 0, 0, 10, 10)] });
  env.addFiles = () => false;
  await rows(env, FAKE)["mask-image"].run({});
  assert.deepEqual(env.log.toasts, ["Could not add the image file"]);
  assert.equal(env.log.writes.length, 0);
});

test("remove: restores the picture, box and crop exactly and leaves other data", async () => {
  const crop = { x: 5, y: 6, width: 100, height: 50, naturalWidth: 400, naturalHeight: 200 };
  const original = image(100, 50, 200, 100, { crop, customData: { keep: 1 } });
  const env = fakeEnv({ scene: [original, shape("rectangle", "r", 150, 75, 100, 50)], files: { f0: { dataURL: "data:x" }, n1: { dataURL: "data:y" } } });
  await rows(env, { ...FAKE, render: async () => "data:image/png;base64,M" })["mask-image"].run({});
  const masked = env.log.writes[0].result[0];
  assert.equal(hasMask(masked), true);
  const env2 = fakeEnv({ scene: [masked], files: { f0: { dataURL: "data:x" }, n1: { dataURL: "data:y" } } });
  await rows(env2)["remove-mask"].run({});
  const [back] = env2.log.writes[0].result;
  assert.equal(env2.log.writes.length, 1);
  assert.deepEqual([back.fileId, back.x, back.y, back.width, back.height, back.crop], ["f0", 100, 50, 200, 100, crop]);
  assert.deepEqual(back.customData, { keep: 1 });
  assert.deepEqual(env2.log.writes[0].opts, { select: ["img"] });
});

test("remove: no editor, no mask, a missing original, a locked image", async () => {
  const masked = image(150, 75, 100, 50, { fileId: "n1", customData: { plexusMask: { fileId: "f0", x: 100, y: 50, width: 200, height: 100, crop: null } } });
  const closed = fakeEnv({ hasEditor: false });
  await rows(closed)["remove-mask"].run({});
  assert.deepEqual(closed.log.toasts, []);
  const plain = fakeEnv({ scene: [image(0, 0, 10, 10)] });
  await rows(plain)["remove-mask"].run({});
  assert.deepEqual(plain.log.toasts, ["Select an image that has a mask"]);
  const gone = fakeEnv({ scene: [masked], files: { n1: { dataURL: "data:y" } } });
  await rows(gone)["remove-mask"].run({});
  assert.deepEqual(gone.log.toasts, ["The original image is no longer in this drawing"]);
  const locked = fakeEnv({ scene: [{ ...masked, locked: true }], files: { f0: { dataURL: "x" } } });
  await rows(locked)["remove-mask"].run({});
  assert.deepEqual(locked.log.toasts, ["Select an image that has a mask"]);
  for (const env of [closed, plain, gone, locked]) assert.equal(env.log.writes.length, 0);
});

test("remove: after a reopen the original is fetched from its upload url, staged under its file id, then restored", async () => {
  const url = "https://firebasestorage.example/o/a.png";
  const saved = { fileId: "f0", x: 100, y: 50, width: 200, height: 100, crop: null, firebaseUrl: url };
  const masked = image(150, 75, 100, 50, { fileId: "n1", customData: { firebaseUrl: "https://x/masked.png", plexusMask: saved } });
  const env = fakeEnv({ scene: [masked], files: {} });
  const fetched = [];
  await rows(env, { fetchFile: async (u) => { fetched.push(u); return { dataURL: "data:image/png;base64,ORIG", mimeType: "image/png" }; } })["remove-mask"].run({});
  assert.deepEqual(fetched, [url]);
  assert.equal(env.log.added.length, 1);
  assert.deepEqual([env.log.added[0].id, env.log.added[0].dataURL], ["f0", "data:image/png;base64,ORIG"]);
  assert.equal(env.log.writes.length, 1);
  const [back] = env.log.writes[0].result;
  assert.equal(back.fileId, "f0");
  assert.deepEqual(back.customData, { firebaseUrl: url });
  assert.deepEqual(env.log.toasts, []);
  // when does not ask for the file: the url is enough.
  assert.equal(applies(rows(env)["remove-mask"].when, sel(masked)), "yes");

  const failing = fakeEnv({ scene: [masked], files: {} });
  await rows(failing, { fetchFile: async () => { throw new Error("offline"); } })["remove-mask"].run({});
  assert.deepEqual(failing.log.toasts, ["The original image is no longer in this drawing"]);
  assert.equal(failing.log.writes.length, 0);

  const nourl = fakeEnv({ scene: [image(150, 75, 100, 50, { fileId: "n1", customData: { plexusMask: { ...saved, firebaseUrl: null } } })], files: {} });
  let called = 0;
  await rows(nourl, { fetchFile: async () => { called += 1; return null; } })["remove-mask"].run({});
  assert.equal(called, 0);
  assert.deepEqual(nourl.log.toasts, ["The original image is no longer in this drawing"]);
});

// ---- the canvas step, against a fake canvas that records what it was told ----------------------------------------

function fakeCanvasDoc() {
  const canvases = [];
  const doc = {
    createElement(tag) {
      assert.equal(tag, "canvas");
      const calls = [];
      const rec = (name) => (...args) => { calls.push([name, ...args]); };
      const ctx = {
        calls,
        set filter(v) { calls.push(["filter", v]); },
        set fillStyle(v) { calls.push(["fillStyle", v]); },
        set globalCompositeOperation(v) { calls.push(["composite", v]); },
        setTransform: rec("setTransform"), beginPath: rec("beginPath"), moveTo: rec("moveTo"), lineTo: rec("lineTo"),
        ellipse: rec("ellipse"), closePath: rec("closePath"), clip: rec("clip"), fill: rec("fill"), drawImage: rec("drawImage"),
      };
      const canvas = { width: 0, height: 0, calls, getContext: () => ctx, toDataURL: (type) => `data:${type};base64,CANVAS${canvases.indexOf(canvas)}` };
      canvases.push(canvas);
      return canvas;
    },
  };
  return { doc, canvases };
}

test("renderMaskIn without feather clips to the shapes, then draws only the planned region", async () => {
  const { planMask } = await import("../src/model/mask-tools.js");
  const { doc, canvases } = fakeCanvasDoc();
  const img = image(0, 0, 200, 100);
  const plan = planMask(img, [shape("ellipse", "e", 20, 10, 100, 60), closedLine("l", 130, 20)], NAT);
  const out = pack.renderMaskIn(doc)({ source: "SRC", plan });
  assert.equal(out, "data:image/png;base64,CANVAS0");
  assert.equal(canvases.length, 1);
  assert.deepEqual([canvases[0].width, canvases[0].height], [plan.out.width, plan.out.height]);
  const names = canvases[0].calls.map((c) => c[0]);
  assert.deepEqual(names, ["setTransform", "beginPath", "moveTo", "ellipse", "closePath", "moveTo", "lineTo", "lineTo", "lineTo", "closePath", "clip", "setTransform", "drawImage"]);
  assert.deepEqual(canvases[0].calls[0].slice(1), plan.matrix);
  assert.deepEqual(canvases[0].calls[3].slice(1), [70, 40, 50, 30, 0, 0, Math.PI * 2]);
  const draw = canvases[0].calls.at(-1);
  assert.deepEqual(draw, ["drawImage", "SRC", plan.region.x, plan.region.y, plan.region.width, plan.region.height, 0, 0, plan.out.width, plan.out.height]);
});

test("renderMaskIn with feather blurs a second canvas and uses it as the edge", async () => {
  const { planMask } = await import("../src/model/mask-tools.js");
  const { doc, canvases } = fakeCanvasDoc();
  const plan = planMask(image(0, 0, 200, 100), [shape("rectangle", "r", 20, 10, 100, 60)], NAT, { feather: 4 });
  pack.renderMaskIn(doc)({ source: "SRC", plan });
  assert.equal(canvases.length, 2);
  const [main, edge] = canvases;
  assert.deepEqual([edge.width, edge.height], [main.width, main.height]);
  assert.deepEqual(edge.calls.slice(0, 2), [["filter", "blur(4px)"], ["fillStyle", "#000"]]);
  assert.ok(edge.calls.some((c) => c[0] === "fill"));
  assert.ok(!main.calls.some((c) => c[0] === "clip"));
  const compose = main.calls.map((c) => c[0] === "composite" ? c[1] : c[0]);
  assert.deepEqual(compose, ["drawImage", "destination-in", "drawImage", "source-over"]);
  assert.equal(main.calls[2][1], edge);
});

test("renderMaskIn reports a missing canvas context", async () => {
  const { planMask } = await import("../src/model/mask-tools.js");
  const doc = { createElement: () => ({ width: 0, height: 0, getContext: () => null }) };
  const plan = planMask(image(0, 0, 200, 100), [shape("rectangle", "r", 20, 10, 100, 60)], NAT);
  assert.throws(() => pack.renderMaskIn(doc)({ source: "S", plan }), /No canvas/);
});

test("loadImageIn resolves the natural size and rejects empty or broken images", async () => {
  class Img {
    set src(v) { setTimeout(() => (v === "bad" ? this.onerror() : (this.naturalWidth = v === "empty" ? 0 : 30, this.naturalHeight = 20, this.onload())), 0); }
  }
  const load = pack.loadImageIn({ Image: Img });
  const got = await load("ok");
  assert.deepEqual([got.width, got.height], [30, 20]);
  await assert.rejects(load("empty"));
  await assert.rejects(load("bad"));
  await assert.rejects(pack.loadImageIn({})("x"));
});
