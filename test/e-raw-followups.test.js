import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { toHidden, rawText } from "../src/model/raw-text.js";
import { joinTexts, splitTextLines, textsToSticky } from "../src/model/text-tools.js";
import { withRawText } from "../src/api.js";
import { createSettingsNotifier, settingKey } from "../src/settings-notify.js";

const measure = (s, f) => String(s).length * f * 0.5;
let n = 0;
const newId = () => `id${++n}`;
const ctx = { newId, measure };
const text = (id, body, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 100, 25), text: body, originalText: body, fontSize: 20, lineHeight: 1.25, ...extra });
const hidden = (el) => ({ ...el, ...toHidden(el, { measure }) });

test("split: a hidden text keeps the [[links]] of every new line", () => {
  const t = hidden(text("t", "see [[A]]\n\nand #[[Two words]]\nplain", { x: 10, y: 100 }));
  assert.equal(t.text, "see A\n\nand #Two words\nplain");
  const plan = splitTextLines([t], ctx);
  assert.deepEqual(plan.added.map((e) => e.text), ["see [[A]]", "and #[[Two words]]", "plain"]);
  assert.deepEqual(plan.added.map((e) => e.originalText), plan.added.map((e) => e.text));
  assert.deepEqual(plan.added.map((e) => e.y), [100, 100 + 2 * 25, 100 + 3 * 25]);
  assert.ok(plan.added.every((e) => Number.isFinite(e.x) && Number.isFinite(e.width)));
});

test("split: an element without hidden links splits as before", () => {
  const plan = splitTextLines([text("t", "one\ntwo")], ctx);
  assert.deepEqual(plan.added.map((e) => e.text), ["one", "two"]);
});

test("join: hidden texts join with their [[links]] in place", () => {
  const a = hidden(text("a", "[[A]]", { x: 0, y: 0 }));
  const b = text("b", "plain", { x: 0, y: 50 });
  const plan = joinTexts([a, b], ctx);
  assert.equal(plan.added[0].text, "[[A]]\nplain");
});

test("sticky: a hidden text keeps its [[links]] in the note", () => {
  const plan = textsToSticky([hidden(text("a", "go to [[A]]"))], ctx);
  const label = plan.added.find((e) => e.type === "text");
  assert.equal(label.text.includes("[[A]]"), true);
});

test("withRawText adds the words as written to text copies only", () => {
  const t = hidden(text("t", "see [[A]]"));
  const box = baseElement("r", "rectangle", 0, 0, 10, 10);
  const out = withRawText([structuredClone(t), structuredClone(box)]);
  assert.equal(out[0].rawText, "see [[A]]");
  assert.equal(out[0].text, "see A");
  assert.equal(out[1].rawText, undefined);
  assert.equal(rawText(t), "see [[A]]");
});

test("settings notifier fires the packs for each setting that changed, once", () => {
  let state = { linkBrackets: "show", linkGlyphs: true, figureHeight: 280 };
  const seen = [];
  const changed = createSettingsNotifier({ read: () => state, notify: (k, v) => seen.push([k, v]) });
  assert.deepEqual(changed(), []);
  state = { ...state, linkBrackets: "hide" };
  assert.deepEqual(changed(), ["linkBrackets"]);
  assert.deepEqual(seen, [["linkBrackets", "hide"]]);
  assert.deepEqual(changed(), []);
  state = { ...state, linkGlyphs: false, figureHeight: 300 };
  assert.deepEqual(changed().sort(), ["figureHeight", "linkGlyphs"]);
});

test("settings notifier survives a throwing listener", () => {
  let state = { linkBrackets: "show" };
  const changed = createSettingsNotifier({ read: () => state, notify: () => { throw new Error("x"); } });
  state = { linkBrackets: "hide" };
  const warn = console.warn;
  console.warn = () => {};
  try { assert.deepEqual(changed(), ["linkBrackets"]); } finally { console.warn = warn; }
});

test("settingKey maps a stored id to the key the packs listen for", () => {
  assert.equal(settingKey("link-brackets"), "linkBrackets");
  assert.equal(settingKey("not-a-setting"), "not-a-setting");
});
