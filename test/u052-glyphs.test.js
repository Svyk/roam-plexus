import assert from "node:assert/strict";
import test from "node:test";

import { blockWords, createWordCache } from "../src/model/block-words.js";
import { planWriteBack } from "../src/model/bind-tools.js";
import { embedCardLabel } from "../src/model/embeds.js";
import { transcludePatch, refreshTransclusions } from "../src/model/nesting.js";
import { stripTaskGlyph, taskGlyphs } from "../src/model/task-glyphs.js";
import { SETTING_IDS, readSettings } from "../src/settings.js";
import { wordsFor } from "../src/view/link-brackets.js";

const U = "abcdefghi";

test("taskGlyphs: TODO, DONE, both, mid-line, forms", () => {
  assert.equal(taskGlyphs("{{[[TODO]]}} buy milk"), "☐ buy milk");
  assert.equal(taskGlyphs("{{[[DONE]]}} buy milk"), "☑ buy milk");
  assert.equal(taskGlyphs("{{[[TODO]]}} a {{[[DONE]]}} b"), "☐ a ☑ b");
  assert.equal(taskGlyphs("see {{[[TODO]]}} later"), "see ☐ later");
  assert.equal(taskGlyphs("{{TODO}} x"), "☐ x");
  assert.equal(taskGlyphs("{{[[DONE]]}}"), "☑");
  assert.equal(taskGlyphs("no macro"), "no macro");
});

test("taskGlyphs: code spans untouched and idempotent", () => {
  assert.equal(taskGlyphs("`{{[[TODO]]}}` and {{[[TODO]]}}"), "`{{[[TODO]]}}` and ☐");
  assert.equal(taskGlyphs("```\n{{[[DONE]]}}\n```"), "```\n{{[[DONE]]}}\n```");
  const once = taskGlyphs("{{[[TODO]]}} a {{[[DONE]]}} b");
  assert.equal(taskGlyphs(once), once);
});

test("blockWords: glyphs option", () => {
  assert.equal(blockWords("{{[[TODO]]}} call **Ann**", { glyphs: true }), "☐ call Ann");
  assert.equal(blockWords("{{[[TODO]]}} call **Ann**"), "call Ann");
  const lookup = (uid) => (uid === "bcdefghij" ? "{{[[DONE]]}} inner" : null);
  assert.equal(blockWords("see ((bcdefghij))", { glyphs: true, lookup }), "see ☑ inner");
});

test("word cache keeps glyph and plain words apart", () => {
  const cache = createWordCache({ pull: (uid) => (uid === U ? { string: "{{[[TODO]]}} x", time: 1 } : null) });
  assert.equal(cache.words(U, "show"), "x");
  assert.equal(cache.words(U, "show", true), "☐ x");
  assert.equal(wordsFor(cache, "show", true)(U), "☐ x");
});

test("transclude shows the glyph and keeps the ref as raw text", () => {
  const el = { id: "t1", type: "text", text: `((${U}))`, originalText: `((${U}))`, version: 1, customData: {} };
  const patch = transcludePatch(el, "{{[[TODO]]}} ship it", { glyphs: true });
  assert.equal(patch.text, "☐ ship it");
  assert.equal(patch.customData.plexusRawText, `((${U}))`);
  assert.equal(transcludePatch(el, "{{[[TODO]]}} ship it").text, "ship it");
  const next = refreshTransclusions([el], () => "{{[[DONE]]}} ship it", { glyphs: true });
  assert.equal(next[0].text, "☑ ship it");
});

test("embedded text shows glyphs; the setting turns them off", () => {
  assert.equal(embedCardLabel("{{[[TODO]]}} write", {}).label, "☐ write");
  assert.equal(embedCardLabel("{{[[DONE]]}} write", { embedTaskGlyphs: true }).label, "☑ write");
  assert.equal(embedCardLabel("{{[[TODO]]}} write", { embedTaskGlyphs: false }).label, "{{[[TODO]]}} write");
});

test("setting defaults on and reads back", () => {
  assert.equal(readSettings({ settings: { get: () => undefined } }).embedTaskGlyphs, true);
  assert.equal(SETTING_IDS.embedTaskGlyphs, "embed-task-glyphs");
  const off = readSettings({ settings: { get: (id) => (id === "embed-task-glyphs" ? false : undefined) } });
  assert.equal(off.embedTaskGlyphs, false);
});

test("write-back never puts a glyph into the block", () => {
  assert.equal(stripTaskGlyph("☐ call Ann"), "call Ann");
  assert.equal(stripTaskGlyph("call Ann"), "call Ann");
  const unchanged = planWriteBack("{{[[TODO]]}} call Ann", "☐ call Ann");
  assert.equal(unchanged.changed, false);
  const edited = planWriteBack("{{[[TODO]]}} call Ann", "☑ call Bob");
  assert.equal(edited.string, "{{[[TODO]]}} call Bob");
  assert.ok(!/[☐☑]/.test(edited.string));
  const plain = planWriteBack("call Ann", "☐ call Ann");
  assert.ok(plain.string.startsWith("☐"));
});
