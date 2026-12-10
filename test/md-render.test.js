import assert from "node:assert/strict";
import test from "node:test";

import { MD_LINE_CAP, escapeXml, fontOf, mdPlainText, parseInline, renderBlockSvg, wrapRuns } from "../src/model/md-render.js";
import { budget } from "./helpers-bench.js";

// Every character is 8 px wide whatever the font.
const measure = (text) => Array.from(String(text)).length * 8;
const block = (string, children = [], heading = 0) => ({ string, heading, children });
const texts = (svg) => [...svg.matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]);
const lineCount = (svg) => (svg.match(/<text /g) ?? []).length;

test("parseInline: every mark becomes a styled run", () => {
  const runs = parseInline("a **b** __i__ ^^h^^ ~~s~~ `c` [[Page]] #tag #[[Long tag]] [label](https://x.y) {{[[TODO]]}} {{embed: ((abc))}} ![alt](u.png)");
  const by = (text) => runs.find((r) => r.text === text)?.st;
  assert.equal(by("b").b, true);
  assert.equal(by("i").i, true);
  assert.equal(by("h").h, true);
  assert.equal(by("s").s, true);
  assert.equal(by("c").code, true);
  assert.equal(by("Page").link, true);
  assert.equal(by("#tag").link, true);
  assert.equal(by("#Long tag").link, true);
  assert.deepEqual([by("label").link, by("label").u], [true, true]);
  assert.equal(by("☐").muted, true);
  assert.equal(by("{{embed}}").muted, true);
  assert.equal(by("image").muted, true);
  assert.equal(runs.map((r) => r.text).join(""), "a b i h s c Page #tag #Long tag label ☐ {{embed}} image");
});

test("parseInline: nested marks, nested page links and unclosed marks", () => {
  const runs = parseInline("**bold __both__** [[a [[b]]]] **open");
  assert.deepEqual(runs.find((r) => r.text === "both").st, { b: true, i: true });
  assert.ok(runs.some((r) => r.text === "a b" && r.st.link));
  assert.ok(runs.at(-1).text.endsWith("**open"));
});

test("parseInline: refs resolve through the caller and stop at depth two", () => {
  const refs = { aaaaaaaaa: "see **((bbbbbbbbb))**", bbbbbbbbb: "deep ((ccccccccc))", ccccccccc: "never" };
  const runs = parseInline("x ((aaaaaaaaa)) ((missing01))", { resolveRef: (u) => refs[u] ?? null });
  const all = runs.map((r) => r.text).join("");
  assert.equal(all, "x see deep ((ccccccccc)) ((missing01))");
  assert.equal(runs.find((r) => r.text === "((missing01))").st.muted, true);
  const thrower = parseInline("((aaaaaaaaa))", { resolveRef: () => { throw new Error("x"); } });
  assert.equal(thrower[0].text, "((aaaaaaaaa))");
});

test("parseInline: a tag needs a word start and drops trailing punctuation", () => {
  const runs = parseInline("a#b and #done.");
  assert.equal(runs.find((r) => r.st.link).text, "#done");
  assert.ok(runs[0].text.startsWith("a#b"));
});

test("wrapRuns: wraps at spaces, breaks long words, honours newlines", () => {
  const lines = wrapRuns([{ text: "aaaa bbbb cccc", st: {} }], { width: 80, measure });
  assert.deepEqual(lines.map((l) => l.segs.map((s) => s.text).join("")), ["aaaa bbbb", "cccc"]);
  const long = wrapRuns([{ text: "x".repeat(25), st: {} }], { width: 80, measure });
  assert.deepEqual(long.map((l) => l.segs[0].text.length), [10, 10, 5]);
  const nl = wrapRuns([{ text: "one\ntwo", st: {} }], { width: 400, measure });
  assert.equal(nl.length, 2);
  for (const line of [...lines, ...long]) assert.ok(line.w <= 80);
});

test("wrapRuns: a word across runs keeps both styles and positions are cumulative", () => {
  const [line] = wrapRuns([{ text: "ab", st: { b: true } }, { text: "cd e", st: {} }], { width: 400, measure });
  assert.deepEqual(line.segs.map((s) => [s.text, s.x, s.w]), [["ab", 0, 16], ["cd e", 16, 32]]);
});

test("fontOf builds a CSS font for each style", () => {
  assert.match(fontOf({ b: true, i: true }, 14), /^italic bold 14px -apple-system/);
  assert.match(fontOf({ code: true }, 14), /^12\.6px ui-monospace/);
  assert.match(fontOf({}, 22, true), /^bold 22px/);
});

test("renderBlockSvg: headings, nested children with bullets, sizes", () => {
  const tree = block("Title", [block("child", [block("grandchild")]), block("Sub", [], 2)], 1);
  const out = renderBlockSvg(tree, { measure });
  assert.equal(out.width, 500);
  assert.equal(out.lines, 4);
  assert.match(out.svg, /font-size="22"[^>]*><tspan x="12" font-weight="bold">Title/);
  assert.match(out.svg, /<tspan x="30">child/);
  assert.match(out.svg, /<tspan x="48">grandchild/);
  assert.match(out.svg, /font-size="18"/);
  assert.equal((out.svg.match(/rx="2.5"/g) ?? []).length, 3);
  assert.ok(Number.isFinite(out.height) && out.height > 4 * 20);
  assert.match(out.svg, new RegExp(`width="500" height="${out.height}"`));
});

test("renderBlockSvg: marks draw rects and lines, colours come from opts", () => {
  const out = renderBlockSvg(block("^^hi^^ `code` ~~gone~~ [l](u) [[P]]"), { measure, accent: "#ff0000", highlight: "#00ff00" });
  assert.match(out.svg, /<rect [^>]*fill="#00ff00"\/>/);
  assert.match(out.svg, /<rect [^>]*fill="#f1f3f5"\/>/);
  assert.equal((out.svg.match(/<line /g) ?? []).length, 2);
  assert.match(out.svg, /fill="#ff0000">P</);
  assert.match(out.svg, /font-family="ui-monospace[^"]*" font-size="12.6">code/);
});

test("renderBlockSvg: card style and dark palette", () => {
  const card = renderBlockSvg(block("x"), { measure, style: "card" });
  assert.match(card.svg, /<rect x="0.5" y="0.5" [^>]*rx="8" fill="#ffffff" stroke="#dee2e6"\/>/);
  const dark = renderBlockSvg(block("x"), { measure, style: "card", theme: "dark" });
  assert.match(dark.svg, /fill="#1e1e1e" stroke="#373a40"/);
  assert.match(dark.svg, /fill="#e9ecef"/);
  const plain = renderBlockSvg(block("x"), { measure });
  assert.doesNotMatch(plain.svg, /rx="8"/);
});

test("renderBlockSvg: refs resolve and text is escaped for XML", () => {
  const out = renderBlockSvg(block(`a < b & "c" 'd' > ((aaaaaaaaa)) \u0001`), { measure, resolveRef: () => "R&D" });
  assert.match(out.svg, /a &lt; b &amp; &quot;c&quot; &#39;d&#39; &gt; R&amp;D /);
  assert.doesNotMatch(out.svg, /\u0001/);
  assert.equal(escapeXml("<&>"), "&lt;&amp;&gt;");
});

test("renderBlockSvg: every palette colour is XML-escaped once in its attribute", () => {
  const bad = `red" onload="x`;
  const tree = { string: "a ^^hi^^ [[P]] `c`", children: [{ string: "kid" }] };
  for (const style of ["plain", "card"]) {
    const out = renderBlockSvg(tree, { measure, style, text: bad, muted: bad, accent: bad, highlight: bad, bg: "#fff&x" });
    assert.doesNotMatch(out.svg, /onload="/);
    assert.match(out.svg, /fill="red&quot; onload=&quot;x"/);
    if (style === "plain") assert.match(out.svg, /fill="#fff&amp;x"/);
    assert.doesNotMatch(out.svg, /&amp;amp;/);
  }
});

test("renderBlockSvg: wraps to the width option and breaks long words", () => {
  const out = renderBlockSvg(block("y".repeat(100)), { measure, width: 200 });
  assert.equal(out.width, 200);
  const parts = texts(out.svg);
  assert.equal(parts.join(""), "y".repeat(100));
  for (const p of parts) assert.ok(p.length * 8 <= 200 - 24);
});

test("renderBlockSvg: caps at 200 lines with a final ellipsis line", () => {
  const tree = block("root", Array.from({ length: 300 }, (_, k) => block(`line ${k}`)));
  const out = renderBlockSvg(tree, { measure });
  assert.equal(out.capped, true);
  assert.equal(out.lines, MD_LINE_CAP + 1);
  assert.equal(lineCount(out.svg), MD_LINE_CAP + 1);
  assert.equal(texts(out.svg).at(-1), "…");
});

test("renderBlockSvg: never foreignObject, deterministic, fenced code, empty tree", () => {
  const tree = block("**a** ((x)) {{[[embed]]: ((y))}}", [block("```js\nlet a = 1;\nlet b = 2;\n```")]);
  const a = renderBlockSvg(tree, { measure });
  const b = renderBlockSvg(tree, { measure });
  assert.equal(a.svg, b.svg);
  assert.doesNotMatch(a.svg, /foreignObject/i);
  assert.match(a.svg, />let a = 1;</);
  assert.match(a.svg, />let b = 2;</);
  const empty = renderBlockSvg(block(""), { measure });
  assert.ok(empty.height >= 24);
  assert.doesNotMatch(empty.svg, /NaN|undefined/);
  const none = renderBlockSvg(null);
  assert.ok(Number.isFinite(none.height));
});

test("renderBlockSvg: does not mutate the tree and works without a measurer", () => {
  const tree = block("x", [block("y")]);
  const copy = JSON.stringify(tree);
  const out = renderBlockSvg(tree);
  assert.equal(JSON.stringify(tree), copy);
  assert.doesNotMatch(out.svg, /NaN/);
});

test("mdPlainText: marks dropped, refs resolved, children as bullets", () => {
  const tree = block("**Top** ((aaaaaaaaa))", [block("[[kid]]", [block("~~deep~~")])]);
  assert.equal(mdPlainText(tree, { resolveRef: () => "ref" }), "Top ref\n• kid\n  • deep");
});

test("bench: a 200-line tree renders well under budget", () => {
  const tree = block("Heading", Array.from({ length: 200 }, (_, k) => block(`**item ${k}** with __some__ [[links]] and ^^marks^^ ${"word ".repeat(8)}`)), 1);
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    renderBlockSvg(tree, { measure });
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});
