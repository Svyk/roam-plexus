import assert from "node:assert/strict";
import test from "node:test";

import { findTokens, wrapTokenAware } from "../src/model/tokens.js";
import { tokenLabel, tokenTarget } from "../src/view/text-links.js";
import {
  ALIAS_KEY, aliasMarkdown, aliasPatches, aliasedReferenceLines, classifyLink, cleanAlias, linkAliasOf, splitAliasInput,
} from "../src/model/link-tools.js";
import * as links from "../src/packs/links.js";

const text = (id, t, extra = {}) => ({ id, type: "text", x: 0, y: 0, width: 80, height: 20, text: t, originalText: t, fontSize: 20, containerId: null, version: 1, versionNonce: 1, isDeleted: false, ...extra });
const rect = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 100, height: 50, version: 1, versionNonce: 1, isDeleted: false, ...extra });

// ---- VIEWB-37: token grammar

test("web aliases are tokens only when asked, with their label and address", () => {
  const src = "see [the doc](https://example.com/a_(b)) now";
  assert.deepEqual(findTokens(src), []);
  const [tok] = findTokens(src, { urls: true });
  assert.deepEqual(tok, { kind: "url", url: "https://example.com/a_(b)", label: "the doc", start: 4, end: 40 });
});

test("page and block aliases carry their label; tags in both forms keep working", () => {
  const toks = findTokens("[Plan]([[Big Plan]]) [here](((abcdefghi))) #idea #[[two words]]");
  assert.deepEqual(toks.map((t) => [t.kind, t.title ?? t.uid, t.label ?? null]), [
    ["page", "Big Plan", "Plan"],
    ["block", "abcdefghi", "here"],
    ["tag", "idea", null],
    ["tag", "two words", null],
  ]);
});

test("a tag inside a web alias label is not a separate token, and aliases in code are ignored", () => {
  const toks = findTokens("[#notatag](https://x.org) `[x](https://y.org)`", { urls: true });
  assert.deepEqual(toks.map((t) => t.kind), ["url"]);
  assert.equal(toks[0].label, "#notatag");
});

test("wrapTokenAware wraps at the column and never splits a ref, tag or alias", () => {
  assert.equal(wrapTokenAware("one two [[Long Page Title]] three", 12), "one two\n[[Long Page Title]]\nthree");
  assert.equal(wrapTokenAware("a [label](https://example.com/x) b", 8), "a\n[label](https://example.com/x)\nb");
  assert.equal(wrapTokenAware("keep\nlines", 80), "keep\nlines");
  assert.equal(wrapTokenAware("no wrap at all here", 0), "no wrap at all here");
  assert.equal(wrapTokenAware("no wrap", 3), "no wrap");
});

test("text-link targets and chooser labels know web aliases", () => {
  assert.deepEqual(tokenTarget({ kind: "url", url: "https://a.b" }), { type: "url", url: "https://a.b" });
  assert.deepEqual(tokenTarget({ kind: "block", uid: "abcdefghi" }), { type: "block", uid: "abcdefghi" });
  assert.equal(tokenLabel({ kind: "url", url: "https://a.b", label: "Site" }), "Site");
  assert.equal(tokenLabel({ kind: "url", url: "https://a.b", label: "" }), "https://a.b");
  assert.equal(tokenLabel({ kind: "page", title: "P", label: "Alias" }), "Alias");
  assert.equal(tokenLabel({ kind: "tag", title: "t" }), "#t");
  assert.equal(tokenLabel({ kind: "block", uid: "abcdefghi" }, () => "Block text"), "Block text");
});

// ---- CMD-065: link alias helpers

test("cleanAlias folds space, drops brackets and caps the length", () => {
  assert.equal(cleanAlias("  My [big]\n label "), "My big label");
  assert.equal(cleanAlias(""), "");
  assert.equal(cleanAlias("x".repeat(500)).length, 200);
});

test("aliasMarkdown writes the Roam alias form for pages, blocks and web addresses", () => {
  assert.equal(aliasMarkdown(classifyLink("[[Page]]"), "See"), "[See]([[Page]])");
  assert.equal(aliasMarkdown(classifyLink("((abcdefghi))"), "Block"), "[Block](((abcdefghi)))");
  assert.equal(aliasMarkdown(classifyLink("https://a.org/x"), "Web"), "[Web](https://a.org/x)");
  assert.equal(aliasMarkdown(classifyLink("[[Page]]"), ""), "[[Page]]");
  assert.equal(aliasMarkdown(classifyLink("odd thing"), "A"), "odd thing");
});

test("splitAliasInput splits a typed Markdown alias", () => {
  assert.deepEqual(splitAliasInput("[Go](((abcdefghi)))"), { alias: "Go", link: "((abcdefghi))" });
  assert.deepEqual(splitAliasInput("[Go]([[My Page]])"), { alias: "Go", link: "[[My Page]]" });
  assert.deepEqual(splitAliasInput("[Go](https://x.org)"), { alias: "Go", link: "https://x.org" });
  assert.deepEqual(splitAliasInput("[[My Page]]"), { alias: null, link: "[[My Page]]" });
});

test("aliasPatches sets and clears the alias, skips locked shapes and relabels a free text on request", () => {
  const a = rect("a", { link: "[[P]]" });
  const locked = rect("b", { link: "[[P]]", locked: true });
  const set = aliasPatches([a, locked], ["a", "b"], "Shown");
  assert.deepEqual([...set.keys()], ["a"]);
  assert.equal(set.get("a").customData[ALIAS_KEY], "Shown");
  const cleared = aliasPatches([set.get("a")], ["a"], "");
  assert.equal(cleared.get("a").customData[ALIAS_KEY], undefined);
  assert.equal(aliasPatches([a], ["a"], "").size, 0, "nothing to clear writes nothing");

  const t = text("t", "[[P]]", { link: "[[P]]" });
  const out = aliasPatches([t], ["t"], "Nice", { relabel: true, measure: (s) => s.length * 10 }).get("t");
  assert.equal(out.text, "Nice");
  assert.equal(out.originalText, "Nice");
  assert.equal(out.width, 40);
  const other = text("u", "Words of my own", { link: "[[P]]" });
  assert.equal(aliasPatches([other], ["u"], "Nice", { relabel: true }).get("u").text, "Words of my own", "own words stay");
});

test("aliasedReferenceLines copies an aliased shape as Markdown and plain ones as before", () => {
  const els = [rect("a", { link: "((abcdefghi))", customData: { [ALIAS_KEY]: "Card" } }), rect("b", { link: "[[Q]]" })];
  assert.deepEqual(aliasedReferenceLines(els, els), ["[Card](((abcdefghi)))", "[[Q]]"]);
  assert.equal(linkAliasOf(els[0]), "Card");
});

// ---- the links pack command

function fakeEnv({ elements, answers }) {
  let scene = elements;
  const toasts = [];
  const applies = [];
  const ed = { app: {}, drawingUid: "drawing01" };
  const env = {
    need: () => ed,
    all: () => scene,
    live: () => scene.filter((el) => !el.isDeleted),
    selected: () => scene,
    toast: (m) => toasts.push(m),
    form: async () => answers.shift() ?? null,
    apply: (_ed, label, next) => { scene = next(scene); applies.push(label); return true; },
    measure: (s) => String(s).length * 10,
    settings: () => ({}),
    scripted: () => true,
  };
  return { env, toasts, applies, scene: () => scene };
}

test("Edit link and alias saves the target and the alias in one undo step", async () => {
  const t = fakeEnv({ elements: [rect("a", { link: "[[Old]]" })], answers: [{ link: "[Fresh](((abcdefghi)))", alias: "ignored" }] });
  const row = links.commands(t.env).find((r) => r.id === "link-alias");
  assert.ok(row.label.length <= 30 && row.hint.length <= 60);
  await row.run({});
  assert.deepEqual(t.applies, ["Edit link and alias"]);
  const [el] = t.scene();
  assert.equal(el.link, "((abcdefghi))");
  assert.equal(el.customData[ALIAS_KEY], "Fresh");
  assert.match(t.toasts[0], /\[Fresh\]\(\(\(abcdefghi\)\)\)/);
});

test("Edit link and alias refuses a bad target and says when nothing changed", async () => {
  const bad = fakeEnv({ elements: [rect("a", { link: "[[Old]]" })], answers: [{ link: "((nope))", alias: "" }] });
  await links.commands(bad.env).find((r) => r.id === "link-alias").run({});
  assert.deepEqual(bad.applies, []);
  assert.match(bad.toasts[0], /Enter \[\[page\]\]/);
  const same = fakeEnv({ elements: [rect("a", { link: "[[Old]]", customData: { [ALIAS_KEY]: "A" } })], answers: [{ link: "[[Old]]", alias: "A" }] });
  await links.commands(same.env).find((r) => r.id === "link-alias").run({});
  assert.deepEqual(same.applies, []);
  assert.deepEqual(same.toasts, ["Nothing changed"]);
});

test("Copy links copies aliases as Markdown", async () => {
  const t = fakeEnv({ elements: [rect("a", { link: "[[P]]", customData: { [ALIAS_KEY]: "Pretty" } })], answers: [] });
  let copied = null;
  t.env.win = { navigator: { clipboard: { writeText: async (s) => { copied = s; } } } };
  await links.commands(t.env).find((r) => r.id === "copy").run({});
  assert.equal(copied, "[Pretty]([[P]])");
});
