import assert from "node:assert/strict";
import test from "node:test";

import { RETENTION_MAX_DAYS, createCropCache, retentionMs } from "../src/host/cache.js";
import {
  FIGURE_WIDTH_MIN, REF_ANCHORS, SVG_ELEMENT_LIMIT, WIDTH_MAX, anchorPosition, copyablePatch, figureWidthPx, overrideKey,
  parseOverrides, pickRenderFormat, pickRenderScale, serializeOverrides, withOverride, withOverrideMany,
} from "../src/model/refdisplay.js";
import { sharpScale } from "../src/packs/viewer.js";
import {
  REMEMBERED_CHOICES_ID, createPackEnv, defaultChoiceStore, keptChoice, parseRememberedChoices, recallChoice,
} from "../src/packs/env.js";
import { openFormPrompt } from "../src/view/form-prompt.js";

const DAY = 24 * 60 * 60 * 1000;

// ---- SET-74: time-based cache retention

test("retentionMs turns days into milliseconds, with 0 meaning no limit", () => {
  assert.equal(retentionMs(0), 0);
  assert.equal(retentionMs(""), 0);
  assert.equal(retentionMs(-3), 0);
  assert.equal(retentionMs("abc"), 0);
  assert.equal(retentionMs(2), 2 * DAY);
  assert.equal(retentionMs(1e9), RETENTION_MAX_DAYS * DAY);
});

function fakeUrls() {
  let n = 0;
  const live = new Set();
  return { live, createObjectURL: () => { const u = `blob:${++n}`; live.add(u); return u; }, revokeObjectURL: (u) => live.delete(u) };
}

test("a memory-only cache drops pictures unused for longer than the limit, and use keeps them", async () => {
  const urls = fakeUrls();
  let t = 0;
  const cache = createCropCache({ graph: "g", persist: false, idb: undefined, urls, maxAgeDays: 1, now: () => t });
  await cache.put("old", { size: 1, type: "image/png" }, { w: 1, h: 1 });
  await cache.put("used", { size: 1, type: "image/png" }, { w: 1, h: 1 });
  t = DAY / 2;
  assert.ok(cache.peek("used"), "use refreshes the clock");
  t = DAY + 1000;
  assert.equal(cache.peek("old"), null);
  assert.ok(cache.peek("used"));
  t = 3 * DAY;
  assert.equal(await cache.prune(), 1);
  assert.equal(cache.peek("used"), null);
  assert.equal(urls.live.size, 0, "dropped pictures release their object URLs");
});

test("without a limit nothing expires, and a memory-only cache never opens the disk", async () => {
  let t = 0;
  let opened = 0;
  const idb = { open: () => { opened++; throw new Error("no disk"); } };
  const cache = createCropCache({ graph: "g", persist: false, idb, urls: fakeUrls(), now: () => t });
  await cache.put("k", { size: 1, type: "image/png" }, { w: 1, h: 1 });
  t = 1e12;
  assert.ok(cache.peek("k"));
  assert.equal(await cache.prune(), 0);
  assert.equal(await cache.get("missing"), null);
  assert.equal(opened, 0);
});

// ---- NEW-19: reference anchor, applied to one or every reference

test("a reference keeps its anchor, and a bad anchor is dropped", () => {
  assert.deepEqual(REF_ANCHORS, ["top", "center", "bottom"]);
  const map = withOverride({}, "blk000001", "reg000001", { anchor: "bottom" });
  const back = parseOverrides(serializeOverrides(map));
  assert.equal(back[overrideKey("blk000001", "reg000001")].anchor, "bottom");
  const bad = withOverride({}, "blk000001", "reg000001", { anchor: "sideways" });
  assert.equal(bad[overrideKey("blk000001", "reg000001")]?.anchor, undefined);
  assert.equal(anchorPosition("top"), "center top");
  assert.equal(anchorPosition("bottom"), "center bottom");
  assert.equal(anchorPosition(null), "");
});

test("copyablePatch sets every field, so another reference ends up the same", () => {
  const patch = copyablePatch({ mode: "thumbnail", anchor: "top", w: 300 });
  assert.equal(patch.mode, "thumbnail");
  assert.equal(patch.anchor, "top");
  assert.equal(patch.w, 300);
  assert.ok(Object.values(patch).includes(null), "fields not set are cleared");
  const other = withOverride({}, "blk000002", "reg000001", { mode: "link", caption: "hide" });
  const same = withOverride(other, "blk000002", "reg000001", patch);
  assert.deepEqual(same[overrideKey("blk000002", "reg000001")], withOverride({}, "blk000003", "reg000001", patch)[overrideKey("blk000003", "reg000001")]);
});

test("withOverrideMany writes the patch once for each block", () => {
  const map = withOverrideMany({}, ["blk000001", "blk000002", "blk000001", "", null], "reg000001", { anchor: "center" });
  assert.deepEqual(Object.keys(map).sort(), [overrideKey("blk000001", "reg000001"), overrideKey("blk000002", "reg000001")].sort());
  assert.equal(map[overrideKey("blk000002", "reg000001")].anchor, "center");
});

// ---- VIEWB-7: render scale and format

test("pickRenderScale picks the smallest sharp tier", () => {
  assert.equal(pickRenderScale({ displayWidth: 400, dpr: 1, naturalWidth: 800 }), 1);
  assert.equal(pickRenderScale({ displayWidth: 800, dpr: 2, naturalWidth: 800 }), 2);
  assert.equal(pickRenderScale({ displayWidth: 1000, dpr: 2, naturalWidth: 800 }), 3);
  assert.equal(pickRenderScale({ displayWidth: 9000, dpr: 3, naturalWidth: 100 }), 3);
  assert.equal(pickRenderScale({ displayWidth: 0, naturalWidth: 100 }), 1);
});

test("pickRenderFormat keeps bitmaps and very large drawings as PNG", () => {
  assert.equal(pickRenderFormat({ kind: "area", elementCount: 10 }), "svg");
  assert.equal(pickRenderFormat({ kind: "imgrect" }), "png");
  assert.equal(pickRenderFormat({ kind: "frame", hasImages: true }), "png");
  assert.equal(pickRenderFormat({ kind: "area", elementCount: SVG_ELEMENT_LIMIT + 1 }), "png");
});

test("the quick look loads 2x on ordinary screens and 3x only where it is needed", () => {
  assert.equal(sharpScale({ naturalWidth: 800, viewWidth: 1200, dpr: 1 }), 2);
  assert.equal(sharpScale({ naturalWidth: 800, viewWidth: 1200, dpr: 2 }), 3);
  assert.equal(sharpScale({ naturalWidth: 4000, viewWidth: 1200, dpr: 2 }), 2);
});

// ---- SET-79: figure width

test("figureWidthPx is 0 when off and clamped otherwise", () => {
  assert.equal(figureWidthPx(0), 0);
  assert.equal(figureWidthPx(""), 0);
  assert.equal(figureWidthPx("x"), 0);
  assert.equal(figureWidthPx(10), FIGURE_WIDTH_MIN);
  assert.equal(figureWidthPx(640.4), 640);
  assert.equal(figureWidthPx(1e9), WIDTH_MAX);
});

// ---- VIEWB-35: remember my choice

class El extends EventTarget {
  constructor(tag) { super(); this.tag = tag; this.children = []; this.style = {}; this.className = ""; this.textContent = ""; this.value = ""; this.attrs = {}; }
  append(...nodes) { this.children.push(...nodes); }
  remove() { this.removed = true; }
  focus() {}
  select() {}
  setAttribute(k, v) { this.attrs[k] = v; }
}
const findAll = (root, cls, out = []) => {
  if (String(root.className).split(" ").includes(cls)) out.push(root);
  for (const c of root.children) findAll(c, cls, out);
  return out;
};
const buttons = (root) => { const out = []; const walk = (n) => { if (n.tag === "button") out.push(n); n.children.forEach(walk); }; walk(root); return out; };
const tick = () => new Promise((r) => setTimeout(r, 0));

test("the form shows Remember my choice only with a rememberKey, and passes whether it was ticked", async () => {
  const doc = { body: new El("body"), createElement: (t) => new El(t) };
  const got = [];
  openFormPrompt({ doc, fields: [{ key: "mode", type: "select", value: "a", options: [{ value: "a", label: "A" }] }], rememberKey: "k", onSubmit: (v, meta) => got.push([v, meta]) });
  const root = doc.body.children.at(-1);
  const [box] = findAll(root, "plexus-form-remember-box");
  assert.ok(box);
  assert.equal(box.type, "checkbox");
  box.checked = true;
  buttons(root)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.deepEqual(got, [[{ mode: "a" }, { remember: true }]]);

  const plainDoc = { body: new El("body"), createElement: (t) => new El(t) };
  const plain = [];
  openFormPrompt({ doc: plainDoc, fields: [{ key: "n", type: "number", value: 1 }], onSubmit: (v, meta) => plain.push(meta) });
  const plainRoot = plainDoc.body.children.at(-1);
  assert.equal(findAll(plainRoot, "plexus-form-remember").length, 0);
  buttons(plainRoot)[0].dispatchEvent(new Event("click"));
  await tick();
  assert.deepEqual(plain, [{ remember: false }]);
});

const SPEC = {
  title: "Export",
  rememberKey: "export.format",
  fields: [
    { key: "format", type: "select", value: "png", options: [{ value: "png", label: "PNG" }, { value: "svg", label: "SVG" }] },
    { key: "name", type: "text", value: "Drawing" },
    { key: "scale", type: "number", value: 2 },
    { key: "dark", type: "checkbox", value: false },
  ],
};

test("keptChoice keeps choice fields only, or the fields asked for", () => {
  assert.deepEqual(keptChoice(SPEC, { format: "svg", name: "Mine", scale: 3, dark: true }), { format: "svg", scale: 3, dark: true });
  assert.deepEqual(keptChoice({ ...SPEC, rememberFields: ["name"] }, { format: "svg", name: "Mine" }), { name: "Mine" });
  assert.equal(keptChoice({ fields: [{ key: "t", type: "text" }] }, { t: "x" }), null);
});

test("recallChoice fills the other fields and refuses an answer that is no longer offered", () => {
  assert.deepEqual(recallChoice(SPEC, { format: "svg", scale: 3 }), { format: "svg", name: "Drawing", scale: 3, dark: false });
  assert.equal(recallChoice(SPEC, { format: "gif" }), null);
  assert.equal(recallChoice(SPEC, { scale: "lots" }), null);
  assert.equal(recallChoice(SPEC, {}), null);
  assert.equal(recallChoice(SPEC, null), null);
});

test("parseRememberedChoices reads JSON or an object and drops anything odd", () => {
  assert.deepEqual(parseRememberedChoices('{"a":{"x":1},"b":3,"c":[1]}'), { a: { x: 1 } });
  assert.deepEqual(parseRememberedChoices("not json"), {});
  assert.deepEqual(parseRememberedChoices(["x"]), {});
  const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, { i }]));
  const kept = parseRememberedChoices(many);
  assert.equal(Object.keys(kept).length, 100);
  assert.ok(kept.k149 && !kept.k0, "the newest are kept");
});

test("defaultChoiceStore reads either setting name and writes JSON under remembered-choices", async () => {
  const writes = [];
  const store = defaultChoiceStore({ getSettings: () => ({ "remembered-choices": '{"a":{"x":1}}' }), setSetting: async (id, v) => writes.push([id, v]) });
  assert.deepEqual(store.read(), { a: { x: 1 } });
  assert.equal(await store.write({ b: { y: 2 } }), true);
  assert.deepEqual(writes, [[REMEMBERED_CHOICES_ID, '{"b":{"y":2}}']]);
  assert.deepEqual(store.read(), { b: { y: 2 } }, "this session sees its own write");
  const camel = defaultChoiceStore({ getSettings: () => ({ rememberedChoices: { c: { z: 3 } } }) });
  assert.deepEqual(camel.read(), { c: { z: 3 } });
  assert.equal(await camel.write({}), false, "no writer: nothing stored");
});

function packEnv(initial = {}) {
  let saved = { ...initial };
  const opened = [];
  const toasts = [];
  const choiceStore = { read: () => saved, write: async (m) => { saved = { ...m }; return true; } };
  const openForm = (spec) => { opened.push(spec); return { close() {} }; };
  const env = createPackEnv({ doc: { defaultView: null }, native: {}, guard: {}, toaster: { show: (m, o) => toasts.push([m, o]) }, openForm, openList: () => ({ close() {} }), choiceStore });
  return { env, opened, toasts, saved: () => saved };
}

test("env.form asks with a remember box and stores the choice when it is ticked", async () => {
  const p = packEnv();
  const answer = p.env.form(SPEC);
  assert.equal(p.opened.length, 1);
  assert.equal(p.opened[0].rememberKey, "export.format");
  p.opened[0].onSubmit({ format: "svg", name: "Mine", scale: 2, dark: false }, { remember: true });
  p.opened[0].onClose();
  assert.deepEqual(await answer, { format: "svg", name: "Mine", scale: 2, dark: false });
  await tick();
  assert.deepEqual(p.saved(), { "export.format": { format: "svg", scale: 2, dark: false } });

  const again = await p.env.form(SPEC);
  assert.equal(p.opened.length, 1, "no second form");
  assert.deepEqual(again, { format: "svg", name: "Drawing", scale: 2, dark: false });
  assert.match(p.toasts.at(-1)[0], /Used your saved choice for Export/);
  assert.equal(p.toasts.at(-1)[1].action.label, "Ask again");
  p.toasts.at(-1)[1].action.run();
  await tick();
  assert.deepEqual(p.saved(), {});
});

test("env.form stores nothing when the box is not ticked, and forms without a key never remember", async () => {
  const p = packEnv();
  const answer = p.env.form(SPEC);
  p.opened[0].onSubmit({ format: "svg", name: "x", scale: 1, dark: false }, { remember: false });
  p.opened[0].onClose();
  await answer;
  await tick();
  assert.deepEqual(p.saved(), {});
  const plain = p.env.form({ title: "Plain", fields: SPEC.fields });
  assert.equal(p.opened[1].rememberKey, undefined);
  p.opened[1].onClose();
  assert.equal(await plain, null);
});

test("a scripted run ignores remembered choices and uses its own answers", async () => {
  const p = packEnv({ "export.format": { format: "svg" } });
  const out = await p.env.runScripted(() => p.env.form(SPEC), [{ format: "png" }]);
  assert.deepEqual(out, { format: "png", name: "Drawing", scale: 2, dark: false });
  assert.equal(p.opened.length, 0);
  assert.deepEqual(p.toasts, []);
});

test("forgetChoice forgets one key or all of them, and rememberedChoices lists them", async () => {
  const p = packEnv({ a: { x: 1 }, b: { y: 2 } });
  assert.deepEqual(Object.keys(p.env.rememberedChoices()).sort(), ["a", "b"]);
  assert.equal(await p.env.forgetChoice("a"), true);
  assert.deepEqual(p.saved(), { b: { y: 2 } });
  assert.equal(await p.env.forgetChoice("missing"), false);
  assert.equal(await p.env.forgetChoice(), true);
  assert.deepEqual(p.saved(), {});
  assert.equal(await p.env.forgetChoice(), false, "nothing left");
});
