import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { attributeLines, matchesRules, parseDiscoveryRules, ruleTags } from "../src/model/browser-rules.js";
import { fitIntoFrame, namedFrames } from "../src/model/browser-frame-fit.js";
import {
  THUMB_ANCHORS, anchorPoint, anchorPosition, anchoredCrop, fitAnchored, parseValue, planOption, readOptions,
} from "../src/model/drawing-options.js";
import * as browser from "../src/packs/browser.js";
import * as options from "../src/packs/options.js";
import { closeSidePanel } from "../src/view/side-panel.js";
import { FakeDoc } from "./helpers-fake-dom.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });

// ---- NEW-06: Browse discovery rules

test("parseDiscoveryRules reads patterns, attributes, tags and words", () => {
  const { rules, error } = parseDiscoveryRules("/^Plan/i; Status:: Active\n#garden; #[[two words]]; [[Big Page]]; red  pump");
  assert.equal(error, null);
  assert.deepEqual(rules.map((r) => r.type), ["regex", "attr", "tag", "tag", "tag", "text"]);
  assert.equal(rules[0].re.flags, "i");
  assert.deepEqual(rules[1], { type: "attr", name: "status", value: "active" });
  assert.deepEqual(ruleTags(rules), ["garden", "two words", "Big Page"]);
  assert.deepEqual(rules[5].words, ["red", "pump"]);
  assert.deepEqual(parseDiscoveryRules("").rules, []);
});

test("a bad pattern is reported and left out, other clauses still count", () => {
  const out = parseDiscoveryRules("/(unclosed/; pump");
  assert.match(out.error, /Not a valid pattern/);
  assert.deepEqual(out.rules.map((r) => r.type), ["text"]);
  assert.match(parseDiscoveryRules(`/${"a".repeat(300)}/`).error, /too long/);
  assert.equal(parseDiscoveryRules("/x/gy").rules[0].re.flags, "", "only i, m, s and u flags are kept");
});

test("attributeLines folds names, values and refs", () => {
  assert.deepEqual(attributeLines(["Status:: [[Active]]", "plain", "#[[Owner]]:: Svy"]), [
    { name: "status", value: "active" },
    { name: "owner", value: "svy" },
  ]);
});

test("matchesRules needs every clause to hold", () => {
  const item = { id: "drw000001", name: "Pump room plan", meta: "Plant page" };
  const lines = ["Status:: Active", "Area:: north wing"];
  const tagged = new Map([["garden", new Set(["drw000001"])]]);
  const ok = (text) => matchesRules(item, parseDiscoveryRules(text).rules, { lines, tagged });
  assert.equal(ok(""), true);
  assert.equal(ok("/pump\\s+room/i"), true);
  assert.equal(ok("/Plant page/"), true, "page title is searched");
  assert.equal(ok("/^Plant/"), false, "the name comes first");
  assert.equal(ok("Status:: active"), true);
  assert.equal(ok("Area:: north"), true, "a value may be part of the attribute");
  assert.equal(ok("Status::"), true, "any value");
  assert.equal(ok("Owner::"), false);
  assert.equal(ok("#garden"), true);
  assert.equal(ok("#kitchen"), false);
  assert.equal(ok("pump plan"), true);
  assert.equal(ok("pump; Status:: done"), false);
  const g = parseDiscoveryRules("/Pump/g").rules;
  assert.equal(matchesRules(item, g, { lines }), true);
  assert.equal(matchesRules(item, g, { lines }), true, "a reused pattern starts from the beginning each time");
});

// ---- NEW-33: insert into a named frame

test("namedFrames lists frames with a name or Frame N", () => {
  const els = [el("a", "rectangle", 0, 0, 1, 1), el("f1", "frame", 0, 0, 10, 10, { name: "Garden" }), el("f2", "magicframe", 0, 0, 10, 10), el("f3", "frame", 0, 0, 1, 1, { isDeleted: true })];
  assert.deepEqual(namedFrames(els).map((f) => [f.id, f.name]), [["f1", "Garden"], ["f2", "Frame 2"]]);
});

test("fitIntoFrame centres what fits and shrinks what does not, as children of the frame", () => {
  const frame = el("fr", "frame", 100, 100, 400, 200);
  const small = fitIntoFrame([el("a", "rectangle", 0, 0, 100, 50)], frame);
  assert.deepEqual([small[0].x, small[0].y, small[0].width, small[0].frameId], [250, 175, 100, "fr"]);
  const big = fitIntoFrame([el("t", "text", 0, 0, 736, 84, { fontSize: 40 }), el("l", "line", 0, 84, 736, 0, { points: [[0, 0], [736, 0]] })], frame);
  const [t, l] = big;
  const s = (400 - 32) / 736;
  assert.ok(Math.abs(t.width - 736 * s) < 1e-9);
  assert.ok(Math.abs(t.fontSize - 40 * s) < 1e-9);
  assert.ok(Math.abs(l.points[1][0] - 736 * s) < 1e-9);
  assert.ok(t.x >= 100 && t.x + t.width <= 500 && t.y >= 100 && t.y + t.height <= 300);
  const list = [el("a", "rectangle", 0, 0, 1, 1)];
  assert.equal(fitIntoFrame(list, el("r", "rectangle", 0, 0, 10, 10)), list, "not a frame");
  assert.equal(fitIntoFrame(list, el("f", "frame", 0, 0, 0, 10)), list, "no size");
});

function browseEnv(elements) {
  const doc = new FakeDoc();
  const toasts = [];
  const inserts = [];
  const picks = [];
  const app = { state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0 }, getSceneElementsIncludingDeleted: () => elements, files: {} };
  const ed = { app, el: doc.createElement("div"), drawingUid: "uid000001" };
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: () => ed,
    need: () => ed,
    all: (a) => a.getSceneElementsIncludingDeleted(),
    live: (a) => a.getSceneElementsIncludingDeleted().filter((e) => !e.isDeleted),
    select: () => true,
    setAppState: () => true,
    insert: (_e, label, els) => { inserts.push({ label, els }); return true; },
    apply: () => true,
    toast: (m) => toasts.push(m),
    scripted: () => false,
    form: async () => null,
    pick: async (spec) => { env.lastPick = spec; const want = picks.shift(); return spec.items.find((i) => i.id === want) ?? null; },
    newId: (() => { let k = 0; return () => `n${++k}`; })(),
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ thumbnail: async () => null, open: async () => {}, run: async () => ({ ok: true }) }),
    host: { blockInfo: () => ({ pageUid: "pageUid01" }) },
    api: { data: { q: () => [] } },
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };
  return { env, toasts, inserts, picks };
}

test("Insert into frame… says when there are no frames, and asks which frame when there are several", async () => {
  const none = browseEnv([el("a", "rectangle", 0, 0, 10, 10)]);
  const cleanupNone = browser.setup(none.env);
  await browser.commands(none.env).find((r) => r.id === "insert-into-frame").run({});
  assert.deepEqual(none.toasts, ["This drawing has no frames"]);
  cleanupNone?.();
  closeSidePanel();

  const two = browseEnv([el("f1", "frame", 0, 0, 100, 100, { name: "Garden" }), el("f2", "frame", 200, 0, 100, 100, { name: "Shed" })]);
  const cleanup = browser.setup(two.env);
  two.picks.push("f2");
  await browser.commands(two.env).find((r) => r.id === "insert-into-frame").run({});
  assert.deepEqual(two.env.lastPick.items.map((i) => i.label), ["Garden", "Shed"]);
  assert.deepEqual(two.toasts, ["Pick what to insert; it goes into Shed"]);
  cleanup?.();
  closeSidePanel();
});

// ---- SET-11: thumbnail anchor

test("anchorPoint and anchorPosition cover the nine anchors and fall back to the centre", () => {
  assert.equal(THUMB_ANCHORS.length, 9);
  assert.deepEqual(anchorPoint("top-left"), { x: 0, y: 0 });
  assert.deepEqual(anchorPoint("bottom"), { x: 0.5, y: 1 });
  assert.deepEqual(anchorPoint("right"), { x: 1, y: 0.5 });
  assert.deepEqual(anchorPoint("nonsense"), { x: 0.5, y: 0.5 });
  assert.equal(anchorPosition("bottom-left"), "0% 100%");
  assert.equal(anchorPosition(undefined), "50% 50%");
});

test("fitAnchored crops away from the anchor in cover mode and leaves room away from it in contain mode", () => {
  assert.deepEqual(fitAnchored({ contentW: 200, contentH: 100, boxW: 100, boxH: 100, anchor: "left" }), { x: 0, y: 0, width: 200, height: 100 });
  assert.deepEqual(fitAnchored({ contentW: 200, contentH: 100, boxW: 100, boxH: 100, anchor: "right" }), { x: -100, y: 0, width: 200, height: 100 });
  assert.deepEqual(fitAnchored({ contentW: 200, contentH: 100, boxW: 100, boxH: 100, anchor: "bottom", mode: "contain" }), { x: 0, y: 50, width: 100, height: 50 });
  assert.equal(fitAnchored({ contentW: 0, contentH: 1, boxW: 1, boxH: 1 }), null);
});

test("anchoredCrop keeps a matching crop and shifts a mismatched one toward the anchor", () => {
  const crop = { aspect: 2, width: 100, left: 0, top: 0 };
  assert.equal(anchoredCrop(crop, { anchor: "left", boxAspect: 2 }), crop);
  const left = anchoredCrop(crop, { anchor: "left", boxAspect: 1 });
  const right = anchoredCrop(crop, { anchor: "right", boxAspect: 1 });
  assert.equal(left.aspect, 1);
  assert.equal(left.left, 0);
  assert.ok(right.left < left.left);
  assert.equal(anchoredCrop(null, { boxAspect: 1 }), null);
});

test("the anchor is a stored drawing option like the others", () => {
  assert.equal(parseValue("anchor", "Bottom-Left"), "bottom-left");
  assert.equal(parseValue("anchor", "middle"), undefined);
  const read = readOptions([{ uid: "o1", string: "Drawing thumbnail anchor:: top" }], null);
  assert.equal(read.options.anchor, "top");
  assert.deepEqual(planOption({ children: [], metaChildren: [], metaUid: "meta00001" }, "anchor", "top-right"), { action: "create", parentUid: "meta00001", string: "Drawing thumbnail anchor:: top-right" });
  assert.equal(planOption({ children: [], metaChildren: null }, "anchor", "sideways").action, "refuse");
});

// ---- VIEWB-35: Reset remembered choices

test("Reset remembered choices forgets every remembered answer and says how many", async () => {
  const toasts = [];
  let kept = { "export.format": { format: "svg" }, "paste.mode": { how: "link" } };
  const env = {
    toast: (m, o) => toasts.push([m, o]),
    rememberedChoices: () => kept,
    forgetChoice: async () => { kept = {}; return true; },
    need: () => null,
    settings: () => ({}),
  };
  const row = options.commands(env).find((r) => r.id === "reset-remembered");
  assert.ok(row.label.length <= 30 && row.hint.length <= 60);
  await row.run({});
  assert.deepEqual(toasts, [["Forgot 2 remembered choices", undefined]]);
  await row.run({});
  assert.deepEqual(toasts.at(-1), ["Nothing is remembered", undefined]);
  const failing = { ...env, rememberedChoices: () => ({ a: {} }), forgetChoice: async () => false };
  await options.commands(failing).find((r) => r.id === "reset-remembered").run({});
  assert.equal(toasts.at(-1)[0], "Could not reset the remembered choices");
  const bare = { toast: (m) => toasts.push([m]) };
  await options.commands(bare).find((r) => r.id === "reset-remembered").run({});
  assert.deepEqual(toasts.at(-1), ["Nothing is remembered"]);
});
