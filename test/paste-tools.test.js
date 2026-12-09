import assert from "node:assert/strict";
import test from "node:test";

import {
  CODE_CHAR_EM, CODE_FONT_FAMILY, cardsGrid, cleanCode, codeBlockElements, parseCardLine, parseGrid, parseHttpUrl, tableElements, urlCardElements, urlLabel,
} from "../src/model/paste-tools.js";

let n = 0;
const newId = () => `p${n++}`;
const measure = (t, s) => t.length * s * 0.6;
const finite = (els) => els.every((el) => [el.x, el.y, el.width, el.height].every(Number.isFinite));
const base = { measure, newId };

test("cleanCode: tabs, trailing blanks, caps", () => {
  assert.deepEqual(cleanCode("a\n\tb  \n\n\n"), { text: "a\n  b", cut: false });
  assert.equal(cleanCode(Array(300).fill("x").join("\n")).cut, true);
  assert.equal(cleanCode(Array(300).fill("x").join("\n")).text.split("\n").length, 200);
  const long = cleanCode("y".repeat(30000));
  assert.equal(long.text.length, 20000);
  assert.equal(long.cut, true);
  assert.deepEqual(cleanCode(""), { text: "", cut: false });
});

test("codeBlockElements: one rounded rect with monospace bound text sized to the longest line", () => {
  const { elements } = codeBlockElements({ text: "ab\nabcdef\n", center: { x: 100, y: 50 }, ...base });
  const [rect, text] = elements;
  assert.equal(elements.length, 2);
  assert.equal(rect.type, "rectangle");
  assert.deepEqual(rect.roundness, { type: 3 });
  assert.equal(rect.backgroundColor, "#f1f3f5");
  assert.equal(rect.strokeColor, "#868e96");
  assert.equal(rect.roughness, 0);
  assert.equal(text.containerId, rect.id);
  assert.deepEqual(rect.boundElements, [{ id: text.id, type: "text" }]);
  assert.equal(text.fontFamily, CODE_FONT_FAMILY);
  assert.equal(text.fontSize, 16);
  assert.equal(text.textAlign, "left");
  assert.equal(text.verticalAlign, "top");
  assert.equal(text.width, Math.ceil(measure("abcdef", 16)));
  assert.equal(rect.x + rect.width / 2, 100);
  assert.ok(finite(elements));
  assert.throws(() => codeBlockElements({ text: " \n\n", ...base }), /Nothing/);
  assert.throws(() => codeBlockElements({ text: undefined, ...base }), /Nothing/);
});

test("parseHttpUrl and urlLabel", () => {
  assert.equal(parseHttpUrl(" https://example.com/a "), "https://example.com/a");
  assert.equal(parseHttpUrl("javascript:alert(1)"), null);
  assert.equal(parseHttpUrl("ftp://x.org"), null);
  assert.equal(parseHttpUrl("two words"), null);
  assert.equal(parseHttpUrl(null), null);
  assert.equal(urlLabel("https://www.example.com/"), "example.com");
  assert.equal(urlLabel("https://example.com/a/b?x=1"), "example.com/a/b?x=1");
  const label = urlLabel(`https://example.com/${"a".repeat(100)}`);
  assert.equal(label.length, 48);
  assert.ok(label.endsWith("…"));
});

test("urlCardElements: link, title and fallback text, bad url throws", () => {
  const withTitle = urlCardElements({ url: "https://a.org/x", title: " My page ", ...base }).elements;
  assert.equal(withTitle[0].link, "https://a.org/x");
  assert.equal(withTitle[1].text, "My page");
  assert.deepEqual(withTitle[0].roundness, { type: 3 });
  const plain = urlCardElements({ url: "https://a.org/x", ...base }).elements;
  assert.equal(plain[1].text, "a.org/x");
  assert.ok(finite(plain));
  assert.throws(() => urlCardElements({ url: "mailto:a@b.c", ...base }), /web address/);
});

test("parseCardLine strips markers and detects refs", () => {
  assert.deepEqual(parseCardLine("- plain"), { title: "plain", link: null });
  assert.deepEqual(parseCardLine("1. [[Some Page]]"), { title: "Some Page", link: "[[Some Page]]" });
  assert.deepEqual(parseCardLine("* ((abcdefghi))"), { title: "((abcdefghi))", link: "((abcdefghi))" });
  assert.deepEqual(parseCardLine("see [[Page]] here"), { title: "see [[Page]] here", link: null });
  assert.equal(parseCardLine("  "), null);
});

test("cardsGrid: columns, gap, widest column, linked cards, cap", () => {
  const out = cardsGrid({ text: "a\n\nbbbbbb\n[[P]]\n((abcdefghi))\n- e", columns: 2, center: { x: 0, y: 0 }, ...base });
  const rects = out.elements.filter((e) => e.type === "rectangle");
  assert.equal(rects.length, 5);
  assert.equal(rects[0].width, rects[2].width);
  assert.equal(rects[0].x, rects[2].x);
  assert.equal(rects[1].x, rects[0].x + rects[0].width + 24);
  assert.equal(rects[2].y > rects[0].y + rects[0].height, true);
  assert.equal(rects[2].link, "[[P]]");
  assert.equal(rects[3].link, "((abcdefghi))");
  assert.equal(rects[0].link, null);
  assert.ok(finite(out.elements));
  const many = cardsGrid({ text: Array.from({ length: 250 }, (_, i) => `l${i}`).join("\n"), columns: 99, ...base });
  assert.equal(many.cut, true);
  assert.equal(many.elements.filter((e) => e.type === "rectangle").length, 200);
  assert.equal(new Set(many.elements.filter((e) => e.type === "rectangle").map((e) => e.x)).size, 8);
  assert.throws(() => cardsGrid({ text: "\n \n", ...base }), /Nothing/);
  const one = cardsGrid({ text: "solo", columns: 0, ...base });
  assert.equal(one.elements.length, 2);
});

test("parseGrid: tab, comma, markdown, header detection", () => {
  assert.deepEqual(parseGrid("a\tb\n1\t2").rows, [["a", "b"], ["1", "2"]]);
  assert.equal(parseGrid("a\tb\n1\t2").header, true);
  assert.equal(parseGrid("1,2\n3,4").header, false);
  assert.equal(parseGrid("1,2\n3,4", "yes").header, true);
  assert.equal(parseGrid("a,b\n1,2", "no").header, false);
  const md = parseGrid("| Name | Qty |\n| --- | ---: |\n| x | 3 |");
  assert.deepEqual(md.rows, [["Name", "Qty"], ["x", "3"]]);
  assert.equal(md.header, true);
  assert.deepEqual(parseGrid("a,b\n1").rows, [["a", "b"], ["1", ""]]);
  assert.deepEqual(parseGrid('"a,b",c').rows, [["a,b", "c"]]);
  assert.throws(() => parseGrid("  \n"), /Nothing/);
});

test("tableElements: one group, header fill, widths and heights, cap", () => {
  const out = tableElements({ text: "Name,Qty\nlonger name,3\nx,", center: { x: 10, y: 20 }, ...base });
  const rects = out.elements.filter((e) => e.type === "rectangle");
  assert.equal(rects.length, 6);
  assert.equal(new Set(out.elements.map((e) => e.groupIds[0])).size, 1);
  assert.equal(rects[0].backgroundColor, "#e9ecef");
  assert.equal(rects[2].backgroundColor, "transparent");
  assert.equal(rects[0].width, rects[2].width);
  assert.equal(rects[0].width, rects[4].width);
  assert.equal(rects[0].height, rects[1].height);
  assert.equal(rects[1].x, rects[0].x + rects[0].width);
  assert.equal(out.elements.filter((e) => e.type === "text").length, 5);
  assert.ok(finite(out.elements));
  const big = tableElements({ text: Array.from({ length: 60 }, (_, r) => Array.from({ length: 20 }, (_, c) => `${r}${c}`).join(",")).join("\n"), ...base });
  assert.equal(big.cut, true);
  assert.equal(big.rows, 40);
  assert.equal(big.cols, 12);
  assert.equal(big.elements.filter((e) => e.type === "rectangle").length, 480);
});

test("inputs are not mutated and ids are unique", () => {
  const out = cardsGrid({ text: "a\nb\nc", columns: 3, ...base });
  const ids = out.elements.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
  const text = "a\tb\n1\t2";
  tableElements({ text, ...base });
  assert.equal(text, "a\tb\n1\t2");
});

test("code block width ignores measure and counts expanded tabs", () => {
  const { elements } = codeBlockElements({ text: "ab\n\tabc", measure: () => 9999, newId });
  assert.equal(elements[1].width, Math.ceil(5 * 16 * CODE_CHAR_EM));
  assert.equal(elements[0].width, elements[1].width + 24);
  const long = codeBlockElements({ text: "x".repeat(31), newId }).elements[1];
  assert.equal(long.width, Math.ceil(31 * 16 * 0.6));
});

test("block-ref cards use resolved text, cut at 60, fall back to the ref", () => {
  const ref = "((abcdefghi))";
  const titleOf = (blockText) => cardsGrid({ text: ref, blockText, ...base }).elements[1].text;
  const linkOf = (blockText) => cardsGrid({ text: ref, blockText, ...base }).elements[0].link;
  assert.equal(titleOf(() => "  Hello   world \nsecond"), "Hello world");
  assert.equal(linkOf(() => "Hello"), ref);
  const cut = titleOf(() => "y".repeat(80));
  assert.equal([...cut].length, 60);
  assert.ok(cut.endsWith("…"));
  assert.equal(titleOf(() => "z".repeat(60)), "z".repeat(60));
  assert.equal(titleOf(() => null), ref);
  assert.equal(titleOf(() => ""), ref);
  assert.equal(titleOf(() => { throw new Error("x"); }), ref);
  assert.equal(linkOf(() => { throw new Error("x"); }), ref);
  assert.equal(titleOf(undefined), ref);
  const page = cardsGrid({ text: "[[P]]", blockText: () => assert.fail("not for pages"), ...base }).elements[1].text;
  assert.equal(page, "P");
});
