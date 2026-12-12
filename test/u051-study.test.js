import assert from "node:assert/strict";
import test from "node:test";

import * as flipstudy from "../src/packs/flipstudy.js";
import { barText, isTextTarget, outlineChunks, outlineEntries, shuffled, studyDeck, studyKey } from "../src/model/flip-study.js";
import { createFlipStudy } from "../src/view/flip-study.js";

const U1 = "abcdefghi";
const U2 = "bcdefghij";
const U3 = "cdefghijk";
const U4 = "defghijkl";
const NOTES = "notesuid1";
const DRAW = "drawuid01";

const shape = (id, uid, x, y, text) => [
  { id, type: "rectangle", x, y, width: 200, height: 100, angle: 0, isDeleted: false, groupIds: [], link: `((${uid}))` },
  ...(text ? [{ id: `${id}t`, type: "text", containerId: id, text, x, y, width: 50, height: 20, isDeleted: false, groupIds: [] }] : []),
];
const pageCard = (id, x, y, title) => ({ id, type: "rectangle", x, y, width: 200, height: 100, angle: 0, isDeleted: false, groupIds: [], customData: { plexus: { embed: `[[${title}]]` } } });

const BLOCKS = {
  [U1]: { uid: U1, string: "first back", children: [] },
  [U2]: { uid: U2, string: "", children: [] },
  [U3]: { uid: U3, string: "third back", children: [] },
  [U4]: { uid: U4, string: "", children: [{ uid: "kid000001", string: "child" }] },
  [NOTES]: { uid: NOTES, string: "Notes", children: [{ uid: "kid000002", string: "a note" }] },
  [DRAW]: { uid: DRAW, string: "{{[[excalidraw]]}}", children: [{ uid: NOTES, string: "Notes" }] },
};
const readBlock = (uid) => BLOCKS[uid] ?? null;

// Three fronts in a row (b is left of c), one with an empty back; a second row below.
const scene = () => [
  ...shape("c", U3, 3000, 0, "Gamma"),
  ...shape("a", U1, 0, 0, "Alpha"),
  ...shape("e", U2, 1500, 0, "Empty"),
  ...shape("d", U4, 0, 2000, "Delta"),
];

test("study deck follows cardOrder and skips fronts whose back is empty", () => {
  const deck = studyDeck(scene(), readBlock);
  assert.deepEqual(deck.map((c) => c.id), ["a", "c", "d"]);
  assert.deepEqual(deck.map((c) => c.label), ["Alpha", "Gamma", "Delta"]);
  assert.deepEqual(studyDeck([], readBlock), []);
  assert.deepEqual(studyDeck(scene(), () => null), []);
});

test("bar text, keys, shuffle", () => {
  assert.equal(barText(2, 12), "3 of 12 · Space flip · → next · ← previous · Esc stop");
  assert.equal(studyKey({ key: " " }), "flip");
  assert.equal(studyKey({ key: "ArrowRight" }), "next");
  assert.equal(studyKey({ key: "ArrowLeft" }), "prev");
  assert.equal(studyKey({ key: "Escape" }), "stop");
  assert.equal(studyKey({ key: "a" }), null);
  assert.equal(studyKey({ key: " ", metaKey: true }), null);
  assert.equal(studyKey({ key: " " }, { typing: true }), null);
  assert.equal(isTextTarget({ tagName: "TEXTAREA" }), true);
  assert.equal(isTextTarget({ tagName: "DIV", isContentEditable: true }), true);
  assert.equal(isTextTarget({ tagName: "DIV", closest: (sel) => (sel.includes("contenteditable") ? {} : null) }), true);
  assert.equal(isTextTarget({ tagName: "DIV", closest: () => null }), false);
  assert.equal(isTextTarget(null), false);
  const out = shuffled([1, 2, 3, 4], () => 0);
  assert.deepEqual([...out].sort(), [1, 2, 3, 4]);
  assert.notDeepEqual(out, [1, 2, 3, 4]);
});

// ---- the study run ----

class El {
  constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.style = {}; this.className = ""; this.textContent = ""; this.listeners = {}; this.parentNode = null; }
  append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(t, fn) { (this.listeners[t] ??= []).push(fn); }
}

function studyWorld({ elements = scene() } = {}) {
  const doc = { activeElement: null, createElement: (tag) => new El(tag), addEventListener() {}, removeEventListener() {} };
  const el = new El();
  const app = {
    state: { scrollX: 11, scrollY: 22, zoom: { value: 0.5 }, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, selectedElementIds: { a: true } },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene({ appState }) { Object.assign(app.state, appState); },
  };
  const flipped = new Set();
  const flipLog = [];
  const layer = {
    isFlipped: (id) => flipped.has(id),
    flipBack: async (id) => { flipped.delete(id); flipLog.push(`back:${id}`); },
  };
  const api = {
    flipSelection: () => { const ids = Object.keys(app.state.selectedElementIds).filter((k) => app.state.selectedElementIds[k]); for (const id of ids) { flipped.add(id); flipLog.push(`flip:${id}`); } return true; },
    layer,
  };
  let handler = null;
  let unlistened = 0;
  const selections = [];
  const study = createFlipStudy({
    doc, editor: () => ({ app, el }), flip: () => api, motion: () => false,
    listen: (_t, type, fn) => { handler = fn; return () => { unlistened += 1; handler = null; }; },
    select: (_ed, ids) => { selections.push([...ids]); app.state.selectedElementIds = Object.fromEntries(ids.map((id) => [id, true])); },
  });
  const key = (k, extra = {}) => { const e = { key: k, target: null, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra }; handler?.(e); return e; };
  return { study, app, el, doc, flipped, flipLog, selections, key, hasHandler: () => !!handler, unlistened: () => unlistened };
}

const bar = (w) => w.el.children[0];
const barLabel = (w) => bar(w).children[0].textContent;

test("study: starts on the first front, zoomed to it, back hidden, bar shown", async () => {
  const w = studyWorld();
  const deck = studyDeck(scene(), readBlock);
  assert.equal(await w.study.start(deck), true);
  assert.equal(barLabel(w), "1 of 3 · Space flip · → next · ← previous · Esc stop");
  assert.deepEqual(w.selections.at(-1), ["a"]);
  assert.equal(w.flipped.size, 0);
  assert.notEqual(w.app.state.zoom.value, 0.5);
  assert.ok(w.hasHandler());
});

test("study: Space flips the front, arrows move and flip it back, wraps around", async () => {
  const w = studyWorld();
  await w.study.start(studyDeck(scene(), readBlock));
  const space = w.key(" ");
  assert.equal(space.prevented, true);
  assert.deepEqual([...w.flipped], ["a"]);
  w.key(" ");
  assert.equal(w.flipped.size, 0);
  w.key(" ");
  assert.deepEqual([...w.flipped], ["a"]);
  w.key("ArrowRight");
  await new Promise((r) => setImmediate(r));
  assert.equal(w.flipped.size, 0);
  assert.equal(w.study.current().id, "c");
  assert.deepEqual(w.selections.at(-1), ["c"]);
  assert.match(barLabel(w), /^2 of 3/);
  w.key("ArrowLeft");
  await new Promise((r) => setImmediate(r));
  assert.equal(w.study.current().id, "a");
  w.key("ArrowLeft");
  await new Promise((r) => setImmediate(r));
  assert.equal(w.study.current().id, "d");
  assert.match(barLabel(w), /^3 of 3/);
});

test("study: Esc ends, flips back what the mode flipped, restores the viewport and selection", async () => {
  const w = studyWorld();
  await w.study.start(studyDeck(scene(), readBlock));
  w.key(" ");
  assert.equal(w.flipped.size, 1);
  w.key("Escape");
  assert.equal(w.study.active(), false);
  assert.equal(w.flipped.size, 0);
  assert.equal(w.app.state.scrollX, 11);
  assert.equal(w.app.state.scrollY, 22);
  assert.equal(w.app.state.zoom.value, 0.5);
  assert.deepEqual(Object.keys(w.app.state.selectedElementIds), ["a"]);
  assert.equal(w.el.children.length, 0);
  assert.equal(w.hasHandler(), false);
  assert.equal(w.unlistened(), 1);
});

test("study: keys are ignored while focus is in a text editor", async () => {
  const w = studyWorld();
  await w.study.start(studyDeck(scene(), readBlock));
  w.doc.activeElement = { tagName: "TEXTAREA" };
  const typed = w.key(" ");
  w.key("ArrowRight");
  w.key("Escape");
  assert.equal(typed.prevented, false);
  assert.equal(w.flipped.size, 0);
  assert.equal(w.study.current().id, "a");
  assert.equal(w.study.active(), true);
  w.doc.activeElement = null;
  w.key(" ");
  assert.equal(w.flipped.size, 1);
});

test("study: a flipped front is flipped back by the next card; shuffle keeps the current card", async () => {
  const w = studyWorld();
  await w.study.start(studyDeck(scene(), readBlock));
  w.key(" ");
  await w.study.step(1);
  assert.deepEqual(w.flipLog, ["flip:a", "back:a"]);
  w.study.toggleShuffle();
  assert.equal(w.study.current().id, "c");
  w.study.stop();
});

// ---- Backs to outline ----

function outlineWorld({ answers = { page: "Draft", onlyText: true }, elements = scene(), pageExists = true } = {}) {
  const calls = { ensure: [], md: [], toasts: [], forms: [], limited: 0 };
  const api = { data: { block: { fromMarkdown: async (args) => { calls.md.push(args); } } }, ui: { mainWindow: { openPage: async () => {} } } };
  const env = {
    doc: {}, api,
    host: { pullBlock: readBlock, ensurePage: async (t) => { calls.ensure.push(t); return "pageuid01"; } },
    need: () => ({ app: {}, drawingUid: DRAW }),
    all: () => elements,
    form: async (spec) => { calls.forms.push(spec); return answers; },
    toast: (m, o) => calls.toasts.push([m, o]),
    editor: () => null, flip: () => null, settings: () => ({}), onEditorClose: () => () => {},
  };
  const rows = flipstudy.commands(env);
  return { calls, env, run: (id) => rows.find((r) => r.id === id).run() };
}

test("outline markdown: Notes first, bold labels, embeds, page links, cardOrder order", () => {
  const els = [...scene(), pageCard("p", 0, 4000, "Some page")];
  const entries = outlineEntries(els, readBlock, { onlyText: true });
  assert.deepEqual(entries.map((c) => c.id), ["a", "c", "d", "p"]);
  const [chunk] = outlineChunks({ notesUid: NOTES, entries });
  assert.equal(chunk.markdown, [
    `- {{[[embed]]: ((${NOTES}))}}`,
    "- **Alpha**", `  - {{[[embed]]: ((${U1}))}}`,
    "- **Gamma**", `  - {{[[embed]]: ((${U3}))}}`,
    "- **Delta**", `  - {{[[embed]]: ((${U4}))}}`,
    "- **Some page**", "  - [[Some page]]",
  ].join("\n"));
  assert.equal(outlineEntries(els, readBlock, { onlyText: false }).length, 5);
  assert.equal(outlineChunks({ entries: [] }).length, 0);
});

test("Backs to outline writes one batch through fromMarkdown to the end of the page", async () => {
  const w = outlineWorld();
  await w.run("backs-to-outline");
  assert.deepEqual(w.calls.ensure, ["Draft"]);
  assert.equal(w.calls.md.length, 1);
  assert.deepEqual(w.calls.md[0].location, { "parent-uid": "pageuid01", order: "last" });
  const lines = w.calls.md[0]["markdown-string"].split("\n");
  assert.equal(lines[0], `- {{[[embed]]: ((${NOTES}))}}`);
  assert.equal(lines.filter((l) => l.startsWith("- **")).length, 3);
  assert.equal(w.calls.forms[0].fields.find((f) => f.key === "onlyText").value, true);
  assert.equal(w.calls.forms[0].fields.find((f) => f.key === "page").type, "page");
  assert.equal(w.calls.toasts.at(-1)[0], "Wrote 3 cards to Draft");
  assert.equal(w.calls.toasts.at(-1)[1].action.label, "Open");
});

test("Backs to outline: only-text off keeps empty backs; page is made when missing (ensurePage)", async () => {
  const w = outlineWorld({ answers: { page: "New page", onlyText: false } });
  await w.run("backs-to-outline");
  assert.deepEqual(w.calls.ensure, ["New page"]);
  assert.equal(w.calls.md[0]["markdown-string"].split("\n").filter((l) => l.startsWith("- **")).length, 4);
  assert.equal(w.calls.toasts.at(-1)[0], "Wrote 4 cards to New page");
});

test("both commands toast when no card has a back", async () => {
  const none = [{ id: "x", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, groupIds: [] }];
  const w = outlineWorld({ elements: none });
  const noNotes = { ...w.env, host: { ...w.env.host, pullBlock: (uid) => (uid === DRAW ? { uid, children: [] } : null) } };
  const rows = flipstudy.commands(noNotes);
  await rows.find((r) => r.id === "backs-to-outline").run();
  await rows.find((r) => r.id === "study-cards").run();
  assert.deepEqual(w.calls.toasts.map((t) => t[0]), ["No cards with backs yet", "No cards with backs yet"]);
  assert.equal(w.calls.md.length, 0);
});

test("the commands have ids, labels and the keywords the work order names", () => {
  const rows = flipstudy.commands({});
  assert.deepEqual(rows.map((r) => r.label), ["Study cards", "Study cards where…", "Backs to outline…"]);
  assert.ok(["review", "flashcards", "quiz", "cards", "backs"].every((k) => rows[0].keywords.includes(k)));
  assert.ok(["article", "draft", "writing", "outline", "export"].every((k) => rows[2].keywords.includes(k)));
});

test("the pack env hands packs the flip seam, and null when there is none or it throws", async () => {
  const { createPackEnv } = await import("../src/packs/env.js");
  const seam = { flipSelection: () => true, layer: {} };
  assert.equal(createPackEnv({ doc: {}, getFlip: () => seam }).flip(), seam);
  assert.equal(createPackEnv({ doc: {} }).flip(), null);
  assert.equal(createPackEnv({ doc: {}, getFlip: () => { throw new Error("x"); } }).flip(), null);
});
