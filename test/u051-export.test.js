import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { backLines, backRows, exportBacks } from "../src/model/back-text.js";
import { notesPanel, paginateBacks, svgWithBacks } from "../src/model/back-export.js";
import { cardOrder } from "../src/model/card-order.js";
import { elementsToOutline, outlineToMarkdown } from "../src/model/outline.js";
import { buildSheetsHtml, printFields, readPrintChoice } from "../src/model/print-tools.js";
import { exportFields, readChoice } from "../src/model/export-tools.js";
import { runExport } from "../src/packs/options.js";
import * as print from "../src/packs/print.js";
import { readSettings, SETTING_IDS } from "../src/settings.js";
import { makeDom } from "./viewer-dom.js";

// ---- fixtures: a tiny block store and shapes whose link is a block ref ----
const uidOf = (n) => `blk${String(n).padStart(6, "0")}`;
function store(rows) {
  const byUid = new Map(Object.entries(rows).map(([uid, [string, kids = []]]) => [uid, { uid, string, children: kids.map((k) => ({ uid: k, string: rows[k]?.[0] ?? "" })) }]));
  return (uid) => byUid.get(uid) ?? null;
}
const card = (id, x, y, uid, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), link: uid ? `((${uid}))` : null, ...extra });

test("back-text resolves refs one level, strips links and macros, indents and skips empty blocks", () => {
  const pull = store({
    top: ["Top **bold** and [[Page]] #[[Other Page]] [link](https://x.y) {{[[TODO]]}} {{embed: ((refblk001))}}", ["kid000001", "empty0001", "kid000002"]],
    kid000001: ["Sees ((refblk001)) here", ["deep00001"]],
    empty0001: ["   "],
    kid000002: ["Plain"],
    deep00001: ["Deeper", ["deeper0002"]],
    deeper0002: ["Deepest", ["toodeep001"]],
    toodeep001: ["Past depth three"],
    refblk001: ["Target with ((nested001)) ref"],
    nested001: ["gone"],
  });
  const lines = backLines({ uid: "top", string: pull("top").string }, pull);
  assert.deepEqual(lines, [
    "Top bold and Page Other Page link",
    "  Sees Target with ref here",
    "    Deeper",
    "      Deepest",
    "  Plain",
  ]);
  assert.deepEqual(backLines({ uid: "top", string: "x" }, pull, { self: false }).slice(0, 1), ["Sees Target with ref here"]);
});

test("back-text caps a back at 40 lines and ends with an ellipsis", () => {
  const kids = Array.from({ length: 60 }, (_, i) => `k${String(i).padStart(8, "0")}`);
  const rows = { root: ["Root", kids] };
  for (const k of kids) rows[k] = [`line ${k}`];
  const lines = backLines({ uid: "root", string: "Root" }, store(rows));
  assert.equal(lines.length, 41);
  assert.equal(lines.at(-1), "…");
});

test("cards are numbered in card order and a front whose back is empty gets no number", () => {
  const pull = store({
    aaaaaaaaa: ["First"], bbbbbbbbb: ["   "], ccccccccc: ["Third", ["ddddddddd"]], ddddddddd: ["child of third"],
  });
  const els = [card("c", 0, 200, "ccccccccc"), card("a", 0, 0, "aaaaaaaaa"), card("b", 200, 0, "bbbbbbbbb")];
  assert.deepEqual(cardOrder(els).map((c) => [c.id, c.n]), [["a", 1], ["b", 2], ["c", 3]]);
  const backs = exportBacks({ elements: els, drawingUid: null, pull });
  assert.deepEqual(backs.cards.map((c) => [c.n, c.id]), [[1, "a"], [2, "c"]]);
  assert.deepEqual(backs.cards[1].lines, ["Third", "  child of third"]);
  assert.equal(backs.any, true);
});

test("the drawing Notes back comes first, then the numbered cards", () => {
  const pull = store({
    drawuid01: ["{{[[plexus-drawing]]}}", ["notesblk1", "other0001"]],
    notesblk1: ["Notes", ["note00001"]],
    other0001: ["not part of the back"],
    note00001: ["Hello [[World]]"],
    aaaaaaaaa: ["First"],
  });
  const backs = exportBacks({ elements: [card("a", 0, 0, "aaaaaaaaa")], drawingUid: "drawuid01", pull });
  assert.deepEqual(backs.notes, ["Hello World"]);
  const rows = backRows(backs);
  assert.deepEqual(rows.map((r) => r.text), ["Notes", "Hello World", "1. Shape", "First"]);
  const all = exportBacks({ elements: [], drawingUid: "drawuid01", pull, mode: "all" });
  assert.ok(all.notes.includes("not part of the back"));
});

test("at most 50 cards go into the notes and the rest are counted", () => {
  const rows = {};
  const els = [];
  for (let i = 0; i < 62; i++) {
    rows[uidOf(i)] = [`back ${i}`];
    els.push(card(`e${i}`, (i % 8) * 200, Math.floor(i / 8) * 100, uidOf(i)));
  }
  const backs = exportBacks({ elements: els, pull: store(rows) });
  assert.equal(backs.cards.length, 50);
  assert.equal(backs.more, 12);
  assert.equal(backs.cards.at(-1).n, 50);
  assert.equal(backRows(backs).at(-1).text, "and 12 more");
});

// ---- the picture ----
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="120" height="80"><rect x="10" y="10" width="100" height="50"/></svg>';
const notesPull = store({
  drawuid01: ["{{[[plexus-drawing]]}}", ["notesblk1"]],
  notesblk1: ["Notes", ["note00001"]],
  note00001: ["A note about the drawing that is long enough to need wrapping onto more than one line in the panel"],
  noteuid01: ["Back of the card"],
});

function exportEnv({ settings = {}, plexus } = {}) {
  const out = { copied: null, toasts: [] };
  const live = [card("r1", 10, 10, "noteuid01")];
  const env = {
    win: { Blob, navigator: { clipboard: { writeText: async (t) => { out.copied = t; } } } },
    live: () => live,
    selectedIds: () => [],
    plexus: plexus ?? (() => ({ scene: () => ({ exportSvg: async () => SVG }) })),
    setAppState() {},
    toast: (m) => out.toasts.push(m),
    scripted: () => false,
    settings: () => settings,
    host: { pullBlock: notesPull },
  };
  const ed = { app: { state: { theme: "light" } }, drawingUid: "drawuid01" };
  return { env, ed, out };
}
const choice = (over = {}) => ({ area: "all", scope: "all", format: "svg", output: "copy", background: "solid", theme: "light", padding: 10, scale: 2, scene: false, ...over });

test("option off gives the same svg as today, byte for byte", async () => {
  const t = exportEnv();
  await runExport(t.env, t.ed, choice());
  assert.equal(t.out.copied, SVG);
  const u = exportEnv();
  await runExport(u.env, u.ed, choice({ backs: false }));
  assert.equal(u.out.copied, SVG);
});

test("option on adds numbered markers and a notes panel with the drawing Notes first", async () => {
  const t = exportEnv();
  await runExport(t.env, t.ed, choice({ backs: true }));
  const svg = t.out.copied;
  assert.notEqual(svg, SVG);
  assert.equal((svg.match(/plexus-back-marker/g) ?? []).length, 1);
  assert.match(svg, /viewBox="0 0 120 (\d+(\.\d+)?)"/);
  const height = Number(/viewBox="0 0 120 ([\d.]+)"/.exec(svg)[1]);
  assert.ok(height > 80);
  assert.equal(Number(/ height="([\d.]+)"/.exec(svg)[1]), height);
  const texts = [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  const notesAt = texts.indexOf("Notes");
  assert.ok(notesAt >= 0);
  assert.ok(texts.indexOf("1. Shape") > notesAt);
  assert.ok(texts.join(" ").includes("Back of the card"));
  assert.ok(texts.filter((x) => x.startsWith("A note") || /^(the|line|more|wrapping)/.test(x)).length >= 1);
  assert.match(svg, /<rect x="0" y="80" width="120" height="[\d.]+" fill="#ffffff"\/>/);
});

test("a dark export gets a dark panel and the wrap helper of the API is used", async () => {
  const wraps = [];
  const t = exportEnv({ plexus: () => ({ scene: () => ({ exportSvg: async () => SVG }), wrapText: (text, w, o) => { wraps.push([w, o.fontSize]); return text; } }) });
  await runExport(t.env, t.ed, choice({ backs: true, theme: "dark" }));
  assert.match(t.out.copied, /fill="#1e1e1e"\/>/);
  assert.ok(wraps.length > 0);
});

test("nothing is added when no back has text", async () => {
  const t = exportEnv();
  t.env.host = { pullBlock: store({ drawuid01: ["x", []], noteuid01: [" "] }) };
  await runExport(t.env, t.ed, choice({ backs: true }));
  assert.equal(t.out.copied, SVG);
});

test("svgWithBacks keeps a marker inside the picture", () => {
  const backs = { notes: ["x"], cards: [{ n: 12, id: "a", label: "A", lines: ["y"] }], more: 0, any: true };
  const out = svgWithBacks(SVG, backs, { markers: [{ n: 12, x: 118, y: 0 }], map: { ox: 0, oy: 0, k: 1, x0: 0, y0: 0 } });
  assert.match(out, /<circle cx="111" cy="9" r="9"/);
  assert.equal(notesPanel({ notes: [], cards: [], more: 0 }, { width: 100 }).height, 0);
});

// ---- the dialogs and the setting ----
test("export and print dialogs carry an Include backs checkbox that starts from the setting", () => {
  const f = exportFields({ backs: true }, {}).find((x) => x.key === "backs");
  assert.deepEqual([f.type, f.label, f.value], ["checkbox", "Include backs", true]);
  assert.equal(exportFields({}, {}).find((x) => x.key === "backs").value, false);
  assert.equal(readChoice({ padding: 10, scale: 2, backs: true }).choice.backs, true);
  assert.equal("backs" in readChoice({ padding: 10, scale: 2 }).choice, false);
  const p = printFields({ backs: true }, {}).find((x) => x.key === "backs");
  assert.equal(p.value, true);
  assert.equal(readPrintChoice({ backs: true }).choice.backs, true);
  assert.equal("backs" in readPrintChoice({}).choice, false);
  assert.equal(SETTING_IDS.exportBacks, "export-backs");
  const get = (on) => readSettings({ settings: { get: (id) => (id === SETTING_IDS.exportBacks ? on : undefined) } });
  assert.equal(get(undefined).exportBacks, false);
  assert.equal(get(true).exportBacks, true);
});

// ---- print ----
test("pagination splits long notes over pages and a sheet adds them after the drawing pages", () => {
  const cards = Array.from({ length: 30 }, (_, i) => ({ n: i + 1, id: `e${i}`, label: `Card ${i + 1}`, lines: ["a line of text for the card", "  and one nested"] }));
  const backs = { notes: ["Note"], cards, more: 0, any: true };
  const pages = paginateBacks(backs, { w: 210, h: 297, margin: 10 });
  assert.ok(pages.length > 1);
  assert.equal(pages.flat().length, backRows(backs).length);
  const drawn = [{ number: 1, orient: "p", w: 210, h: 297, cells: [] }];
  const html = buildSheetsHtml(drawn, new Map(), { extra: pages.map((rows) => ({ orient: "p", w: 210, h: 297, html: `<div class="bk">${rows.length}</div>` })) });
  assert.equal((html.match(/class="pg k0"/g) ?? []).length, 1 + pages.length);
  assert.equal((html.match(/@page plx/g) ?? []).length, 1);
});

function printSetup({ settings = {}, host }) {
  print.forgetAnswers();
  const { doc, win } = makeDom();
  const iframe = doc.createElement("iframe");
  const written = [];
  iframe.contentWindow = { focus() {}, print() {}, addEventListener() {}, removeEventListener() {} };
  iframe.contentDocument = { open() {}, write(h) { written.push(h); }, close() {}, images: [] };
  const realCreate = doc.createElement;
  doc.createElement = (tag) => (tag === "iframe" ? iframe : realCreate(tag));
  win.Blob = class { constructor(parts, opts) { this.parts = parts; this.opts = opts; } };
  win.URL = { createObjectURL: () => "blob:p1", revokeObjectURL() {} };
  const frame = { ...baseElement("f", "frame", 0, 0, 400, 300), name: "F" };
  const els = [frame, card("r1", 10, 10, "noteuid01", { frameId: "f" })];
  const ed = { app: { state: { theme: "light" } }, drawingUid: "drawuid01" };
  const env = {
    doc, win, host, settings: () => settings,
    editor: () => ed, need: () => ed,
    all: () => els, live: () => els, selectedIds: () => [], selected: () => [],
    toast() {}, form: async () => null, scripted: () => false, newId: () => "n1", onEditorClose: () => () => {},
    plexus: () => ({ scene: () => ({ exportPng: async () => new win.Blob(["png"], { type: "image/png" }), exportSvg: async () => "<svg/>" }) }),
  };
  return { env, written, doc };
}
async function runPrint(t) {
  const run = print.commands(t.env).find((r) => r.id === "print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.doc.body.querySelector("div.plexus-print-dialog");
  const button = dialogNode.querySelector("button.plexus-toolbar-button");
  for (const fn of button.listeners.click) fn({ stopPropagation() {} });
  await run;
}

test("print adds notes pages after the drawing pages when the setting starts the box checked", async () => {
  const on = printSetup({ settings: { exportBacks: true }, host: { pullBlock: notesPull } });
  await runPrint(on);
  assert.equal(on.written.length, 1);
  assert.match(on.written[0], /class="bk"/);
  assert.match(on.written[0], /Back of the card/);
  assert.match(on.written[0], /<h2>Notes<\/h2>/);
  const off = printSetup({ settings: {}, host: { pullBlock: notesPull } });
  await runPrint(off);
  assert.doesNotMatch(off.written[0], /class="bk"/);
});

// ---- outline ----
test("outline export writes a live ref to the back under each card that has one, only when asked", () => {
  const els = [card("a", 0, 0, "noteuid01", { type: "rectangle" })];
  const withText = [{ ...els[0] }, { ...baseElement("t", "text", 0, 0, 80, 20), text: "Label", rawText: "Label", containerId: "a" }];
  withText[0].boundElements = [{ id: "t", type: "text" }];
  const plain = elementsToOutline(withText, {});
  assert.equal(outlineToMarkdown(plain), "- Label ((noteuid01))");
  const on = elementsToOutline(withText, { backs: new Map([["a", "noteuid01"]]) });
  assert.equal(outlineToMarkdown(on), "- Label ((noteuid01))\n  - ((noteuid01))");
  assert.equal(on.count, plain.count + 1);
});

test("back-text does not walk into the Print sheets container", () => {
  const pull = store({
    top: ["Top", ["sheets001", "kid000001"]],
    sheets001: ["Print sheets", ["rec000001"]],
    rec000001: ["{{[[plexus-sheet]]}} record"],
    kid000001: ["Plain"],
  });
  assert.deepEqual(backLines({ uid: "top", string: "Top" }, pull), ["Top", "  Plain"]);
});
