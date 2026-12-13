import assert from "node:assert/strict";
import test from "node:test";

import * as flipstudy from "../src/packs/flipstudy.js";
import {
  arrowOutlineChunks, arrowOutlinePlan, drawingBackUids, hasOutgoingFlow, outlineChunks, outlineEntries, studyDeck,
} from "../src/model/flip-study.js";
import { createFlipStudy } from "../src/view/flip-study.js";

// ---- fixtures ----

const NA = "noteaaaa1";
const NB = "notebbbb1";
const NC = "notecccc1";
const ND = "notedddd1";
const NESTED = "nested001";
const NESTED_NOTES = "nestnote1";
const BARE = "baredraw1";
const ALLDRAW = "alldraw01";
const CHILD_DRAW = "childdrw1";
const DRAW = "drawuid01";
const NOTES = "notesuid1";

const BLOCKS = {
  [NA]: { uid: NA, string: "alpha back", children: [] },
  [NB]: { uid: NB, string: "beta back", children: [] },
  [NC]: { uid: NC, string: "gamma back", children: [] },
  [ND]: { uid: ND, string: "delta back", children: [] },
  [NESTED]: {
    uid: NESTED, string: "{{[[excalidraw]]}}",
    children: [{ uid: "nestname1", string: "Name:: Inner map", order: 0 }, { uid: NESTED_NOTES, string: "Notes", order: 1 }],
  },
  [NESTED_NOTES]: {
    uid: NESTED_NOTES, string: "Notes",
    children: [{ uid: "nnstatus1", string: "Status:: Draft", order: 0, children: [] }, { uid: "nnbody001", string: "inner body", order: 1, children: [] }],
  },
  [BARE]: { uid: BARE, string: "{{[[excalidraw]]}}", children: [{ uid: "barename1", string: "Name:: Bare", order: 0 }] },
  [ALLDRAW]: {
    uid: ALLDRAW, string: "{{[[excalidraw]]}}",
    children: [
      { uid: "allname01", string: "Name:: All", order: 0 },
      { uid: "allplain1", string: "plain child", order: 1 },
      { uid: CHILD_DRAW, string: "{{[[excalidraw]]}}", order: 2 },
      { uid: "allintern", string: "{{[[plexus-regions]]}}", order: 3 },
    ],
  },
  "allplain1": { uid: "allplain1", string: "plain child", children: [] },
  [CHILD_DRAW]: { uid: CHILD_DRAW, string: "{{[[excalidraw]]}}", children: [] },
  [NOTES]: { uid: NOTES, string: "Notes", children: [{ uid: "kid000002", string: "a note" }] },
  [DRAW]: { uid: DRAW, string: "{{[[excalidraw]]}}", children: [{ uid: NOTES, string: "Notes" }] },
};
const readBlock = (uid) => BLOCKS[uid] ?? null;

const card = (id, uid, x, y, text) => [
  { id, type: "rectangle", x, y, width: 200, height: 100, angle: 0, isDeleted: false, groupIds: [], link: `((${uid}))` },
  ...(text ? [{ id: `${id}t`, type: "text", containerId: id, text, x, y, width: 50, height: 20, isDeleted: false, groupIds: [] }] : []),
];
const plain = (id, x, y, text) => [
  { id, type: "rectangle", x, y, width: 200, height: 100, angle: 0, isDeleted: false, groupIds: [] },
  ...(text ? [{ id: `${id}t`, type: "text", containerId: id, text, x, y, width: 50, height: 20, isDeleted: false, groupIds: [] }] : []),
];
const arrow = (id, from, to, { label = "", deleted = false } = {}) => [
  {
    id, type: "arrow", x: 0, y: 0, width: 10, height: 10, isDeleted: deleted, groupIds: [],
    startBinding: from ? { elementId: from } : null, endBinding: to ? { elementId: to } : null,
  },
  ...(label ? [{ id: `${id}l`, type: "text", containerId: id, text: label, x: 0, y: 0, width: 10, height: 10, isDeleted: false, groupIds: [] }] : []),
];

// A valid Roam outline for fromMarkdown: "- " bullets, 2-space indents, first line at depth 0, no jump of 2+ levels.
function assertValidOutline(markdown) {
  const lines = markdown.split("\n");
  let prev = -1;
  for (const line of lines) {
    assert.match(line, /^( {2})*- \S/, `bad line: ${JSON.stringify(line)}`);
    const depth = (line.length - line.trimStart().length) / 2;
    assert.ok(depth <= prev + 1, `indent jumps from ${prev} to ${depth}: ${JSON.stringify(line)}`);
    prev = depth;
  }
}

// ---- 1. nested drawing backs in the outline ----

test("visual fronts: a nested drawing without Notes writes its ((uid)) once, never twice", () => {
  const els = card("b", BARE, 0, 0, "Bare map");
  const entries = outlineEntries(els, readBlock, { onlyText: false });
  assert.deepEqual(entries.map((c) => c.back.kind), ["drawing"]);
  const visual = outlineChunks({ entries, readBlock, includeVisual: true })[0].markdown;
  assert.equal(visual, ["- **Bare map**", `  - ((${BARE}))`].join("\n"));
  assert.equal(visual.split(`((${BARE}))`).length - 1, 1);
  const noVisual = outlineChunks({ entries, readBlock, includeVisual: false })[0].markdown;
  assert.equal(noVisual, "- **Bare map**");
  assert.ok(!noVisual.includes(`((${BARE}))`));
});

test("visual fronts: a nested drawing with Notes writes the visual ref, then the Notes embed", () => {
  const els = card("n", NESTED, 0, 0, "Inner");
  const entries = outlineEntries(els, readBlock, { onlyText: true });
  assert.equal(entries.length, 1);
  assert.equal(outlineChunks({ entries, readBlock, includeVisual: true })[0].markdown,
    ["- **Inner**", `  - ((${NESTED}))`, `  - {{[[embed]]: ((${NESTED_NOTES}))}}`].join("\n"));
  assert.equal(outlineChunks({ entries, readBlock })[0].markdown,
    ["- **Inner**", `  - {{[[embed]]: ((${NESTED_NOTES}))}}`].join("\n"));
});

test("all-children mode: the back is every non-internal child, never Name::, a container, or another drawing", () => {
  assert.deepEqual(drawingBackUids(ALLDRAW, readBlock, "all"), ["allplain1"]);
  assert.deepEqual(drawingBackUids(ALLDRAW, readBlock, "notes"), []);
  assert.deepEqual(drawingBackUids(NESTED, readBlock, "notes"), [NESTED_NOTES]);
  assert.deepEqual(drawingBackUids(NESTED, readBlock, "all"), [NESTED_NOTES]);
  assert.deepEqual(drawingBackUids("missing01", readBlock, "all"), []);
  assert.deepEqual(drawingBackUids(NESTED, () => { throw new Error("gone"); }), []);
  const els = card("a", ALLDRAW, 0, 0, "All");
  assert.equal(outlineEntries(els, readBlock, { onlyText: true }).length, 0);
  const entries = outlineEntries(els, readBlock, { onlyText: true, mode: "all" });
  assert.equal(entries.length, 1);
  const md = outlineChunks({ entries, readBlock, mode: "all" })[0].markdown;
  assert.equal(md, ["- **All**", "  - {{[[embed]]: ((allplain1))}}"].join("\n"));
  assert.ok(!md.includes(CHILD_DRAW) && !md.includes("allname01") && !md.includes("allintern"));
});

// ---- 2. root selection in the arrow walk ----

const chain = () => [
  ...card("A", NA, 0, 300, "Alpha"),
  ...card("B", NB, 400, 0, "Beta"), // B sits above A on the canvas
  ...card("C", NC, 800, 600, "Gamma"),
  ...arrow("ab", "A", "B"),
  ...arrow("bc", "B", "C"),
];
const order = (plan) => plan.entries.map((e) => e[0].trim());

test("marquee over a whole A -> B -> C flow starts at A even when B is higher on the canvas", () => {
  const plan = arrowOutlinePlan(chain(), ["A", "B", "C", "At", "ab", "bc"], readBlock);
  assert.deepEqual(order(plan), ["- **Alpha**", "- **Beta**", "- **Gamma**"]);
  assert.equal(plan.cards, 3);
  // Selecting the ends only, in any order, still walks A first.
  assert.deepEqual(order(arrowOutlinePlan(chain(), ["C", "A"], readBlock)), ["- **Alpha**", "- **Beta**", "- **Gamma**"]);
});

test("a selection that is a pure cycle starts at its topmost node and visits each node once", () => {
  const els = [...chain(), ...arrow("ca", "C", "A")];
  const plan = arrowOutlinePlan(els, ["A", "B", "C"], readBlock);
  assert.deepEqual(order(plan), ["- **Beta**", "- **Gamma**", "- **Alpha**"]);
  assert.equal(plan.cards, 3);
});

test("a second selected flow that is not connected is still walked, top to bottom", () => {
  const els = [...chain(), ...card("D", ND, 0, 2000, "Delta"), ...card("E", NA, 400, 2000, "Echo"), ...arrow("de", "D", "E")];
  const plan = arrowOutlinePlan(els, ["D", "A", "B", "C"], readBlock);
  assert.deepEqual(order(plan), ["- **Alpha**", "- **Beta**", "- **Gamma**", "- **Delta**", "- **Echo**"]);
});

// ---- 3. attribute filtering on nested drawing cards ----

const kw = (node) => node && ({
  ":block/uid": node.uid,
  ":block/string": node.string ?? "",
  ":block/order": node.order ?? 0,
  ":block/children": (node.children ?? []).map((k) => kw(BLOCKS[k.uid] ? { ...BLOCKS[k.uid], order: k.order } : k)),
});
const pull = (_pattern, lookup) => (lookup?.[0] === ":block/uid" ? kw(BLOCKS[lookup[1]]) : null);

function world({ answers, elements, selected = [], settings = {} } = {}) {
  const calls = { md: [], toasts: [], forms: [], starts: [] };
  const api = {
    data: { pull, q: () => [], block: { fromMarkdown: async (args) => { calls.md.push(args); } } },
    ui: { mainWindow: { openPage: async () => {} } },
  };
  const ed = { app: { state: { selectedElementIds: Object.fromEntries(selected.map((id) => [id, true])) } }, drawingUid: DRAW };
  const env = {
    doc: {}, api,
    host: { pullBlock: readBlock, ensurePage: async () => "pageuid01" },
    need: () => ed,
    all: () => elements,
    form: async (spec) => { calls.forms.push(spec); return answers; },
    toast: (m, o) => calls.toasts.push([m, o]),
    editor: () => null, flip: () => null, settings: () => settings, onEditorClose: () => () => {},
  };
  const rows = flipstudy.commands(env);
  return { calls, run: (id) => rows.find((r) => r.id === id).run() };
}

test("cardAttrs reads a nested drawing's Status:: from its Notes block, and Name:: never counts", () => {
  const read = (target) => {
    const tree = BLOCKS[target.uid];
    return (tree?.children ?? []).map((c) => /^(\w+)::\s*(.*)$/.exec(c.string)).filter(Boolean).map((m) => ({ name: m[1], values: [{ text: m[2] }] }));
  };
  const attrs = flipstudy.cardAttrs(read, { back: { kind: "drawing", uid: NESTED } }, readBlock);
  assert.deepEqual(attrs.map((a) => a.name), ["Status"]);
  assert.deepEqual(flipstudy.cardAttrs(read, { back: { kind: "drawing", uid: BARE } }, readBlock), []);
  assert.deepEqual(flipstudy.cardAttrs(read, { back: { kind: "note", uid: NA } }, readBlock), []);
  assert.deepEqual(flipstudy.cardAttrs(read, null, readBlock), []);
});

test("Backs to outline where Status is Draft keeps the nested drawing card (reading order)", async () => {
  const elements = [...card("a", NA, 0, 0, "Alpha"), ...card("n", NESTED, 0, 400, "Inner")];
  const w = world({ elements, answers: { page: "Draft", onlyText: true, attr: "Status", attrValue: "draft" } });
  await w.run("backs-to-outline");
  assert.equal(w.calls.md.length, 1);
  const md = w.calls.md[0]["markdown-string"];
  assert.ok(md.includes("- **Inner**") && md.includes(`{{[[embed]]: ((${NESTED_NOTES}))}}`));
  assert.ok(!md.includes("**Alpha**"));
  assert.equal(w.calls.toasts.at(-1)[0], "Wrote 1 card to Draft");
});

test("Backs to outline where Status is Draft keeps the nested drawing card (follow arrows)", async () => {
  const elements = [...card("a", NA, 0, 0, "Alpha"), ...card("n", NESTED, 400, 0, "Inner"), ...arrow("an", "a", "n")];
  const w = world({ elements, selected: ["a"], answers: { page: "Draft", order: "arrows", onlyText: true, attr: "Status", attrValue: "Draft" } });
  await w.run("backs-to-outline");
  assert.equal(w.calls.forms[0].fields.find((f) => f.key === "order").value, "arrows");
  const md = w.calls.md[0]["markdown-string"];
  assert.ok(md.includes(`{{[[embed]]: ((${NESTED_NOTES}))}}`));
  assert.ok(!md.includes(`((${NA}))`));
  assertValidOutline(md);
  assert.equal(w.calls.toasts.at(-1)[0], "Wrote 1 card to Draft");
});

test("Backs to outline with Include visual fronts on a Notes-less drawing writes one visual ref", async () => {
  const elements = card("b", BARE, 0, 0, "Bare");
  const w = world({ elements, answers: { page: "Draft", onlyText: false, includeVisual: true } });
  await w.run("backs-to-outline");
  const md = w.calls.md[0]["markdown-string"];
  assert.equal(md.split(`((${BARE}))`).length - 1, 1);
  assert.equal(w.calls.forms[0].fields.find((f) => f.key === "includeVisual").value, false);
});

test("Backs to outline follows the Drawing back shows setting for nested drawings", async () => {
  const elements = card("a", ALLDRAW, 0, 0, "All");
  const w = world({ elements, answers: { page: "Draft", onlyText: true }, settings: { flipBack: "All children of the drawing block" } });
  await w.run("backs-to-outline");
  assert.equal(w.calls.md[0]["markdown-string"], `- {{[[embed]]: ((${NOTES}))}}\n- **All**\n  - {{[[embed]]: ((allplain1))}}`);
});

// ---- 4. study mode with nested drawing cards ----

test("study deck: a nested drawing joins when Flip would show something on its back", () => {
  const els = [...card("n", NESTED, 0, 0, "Inner"), ...card("b", BARE, 0, 400, "Bare"), ...card("a", ALLDRAW, 0, 800, "All")];
  assert.deepEqual(studyDeck(els, readBlock).map((c) => c.id), ["n"]);
  assert.deepEqual(studyDeck(els, readBlock, { mode: "all" }).map((c) => c.id), ["n", "a"]);
});

test("study: a nested drawing card is turned by the flip layer; study renders no block itself", async () => {
  const els = card("n", NESTED, 0, 0, "Inner");
  const deck = studyDeck(els, readBlock);
  const flipLog = [];
  const flipped = new Set();
  let selection = [];
  const app = {
    state: { selectedElementIds: {}, zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 800, height: 600 },
    getSceneElementsIncludingDeleted: () => els,
    updateScene: () => {},
  };
  const el = { closest: () => null, append: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }) };
  const node = () => ({ style: {}, setAttribute() {}, addEventListener() {}, append() {}, remove() {}, getBoundingClientRect: () => ({ width: 100 }) });
  const doc = { createElement: node, querySelectorAll: () => [], defaultView: null, activeElement: null };
  const study = createFlipStudy({
    doc, editor: () => ({ app, el }), motion: () => false, listen: () => () => {},
    select: (_ed, ids) => { selection = ids; },
    flip: () => ({
      flipSelection: () => { for (const id of selection) { flipped.add(id); flipLog.push(`flip:${id}`); } },
      layer: { isFlipped: (id) => flipped.has(id), flipBack: async (id) => { flipped.delete(id); flipLog.push(`back:${id}`); } },
    }),
  });
  assert.equal(await study.start(deck), true);
  study.turn();
  assert.deepEqual(flipLog, ["flip:n"]);
  study.stop();
  assert.deepEqual(flipLog, ["flip:n", "back:n"]);
});

// ---- 5. outline markdown is valid for fromMarkdown ----

test("an unlabelled shape that forks passes its branches through without an orphan indent", () => {
  const els = [
    ...plain("hub", 0, 0, ""),
    ...card("x", NA, 400, 0, "Left"),
    ...card("y", NB, 400, 300, "Right"),
    ...arrow("hx", "hub", "x"),
    ...arrow("hy", "hub", "y"),
  ];
  const plan = arrowOutlinePlan(els, ["hub"], readBlock);
  assert.equal(plan.cards, 2);
  const [chunk] = arrowOutlineChunks(plan);
  assertValidOutline(chunk.markdown);
  assert.ok(!chunk.markdown.includes("**Shape**"));
  assert.equal(chunk.markdown.split("\n")[0], "- **Left**");
});

test("headings, labelled arrows and forks nest cleanly; a long root tree stays one chunk", () => {
  const els = [
    ...plain("h", 0, 0, "Intro\nsection"),
    ...card("a", NA, 0, 200, "Alpha"),
    ...card("b", NB, 0, 400, "Beta"),
    ...card("c", NC, 400, 400, "Gamma"),
    ...card("d", ND, 0, 600, "Delta"),
    ...arrow("ha", "h", "a"),
    ...arrow("ab", "a", "b", { label: "because\n  of   this" }),
    ...arrow("ac", "a", "c"),
    ...arrow("bd", "b", "d"),
  ];
  const plan = arrowOutlinePlan(els, ["h"], readBlock);
  const chunks = arrowOutlineChunks(plan, { notesUid: NOTES });
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].count, 2);
  const md = chunks[0].markdown;
  assertValidOutline(md);
  assert.equal(md, [
    `- {{[[embed]]: ((${NOTES}))}}`,
    "- **Intro section**",
    "  - **Alpha**",
    `    - {{[[embed]]: ((${NA}))}}`,
    "    - **because of this**",
    "      - **Beta**",
    `        - {{[[embed]]: ((${NB}))}}`,
    "      - **Delta**",
    `        - {{[[embed]]: ((${ND}))}}`,
    "    - **Gamma**",
    `      - {{[[embed]]: ((${NC}))}}`,
  ].join("\n"));
});

test("chunks split between roots, never inside one, and drop empty plan items", () => {
  const plan = { entries: [["- **A**", "  - x"], [], ["  - y"], ["- **B**"], ["- **C**"]] };
  const chunks = arrowOutlineChunks(plan, {}, 2);
  assert.deepEqual(chunks.map((c) => c.markdown), ["- **A**\n  - x\n  - y\n- **B**", "- **C**"]);
  for (const c of chunks) assertValidOutline(c.markdown);
  // A plan that opens indented is pulled back to depth 0.
  assert.equal(arrowOutlineChunks({ entries: [["    - **Deep**", "      - z"]] })[0].markdown, "- **Deep**\n  - z");
});

// ---- 6. arrow graph edge cases ----

test("self-loops, unbound, half-bound and deleted arrows make no flow", () => {
  const base = [...card("A", NA, 0, 0, "Alpha"), ...card("B", NB, 400, 0, "Beta")];
  assert.equal(hasOutgoingFlow([...base, ...arrow("s", "A", "A")], ["A"], readBlock), false);
  assert.equal(hasOutgoingFlow([...base, ...arrow("u", null, null)], ["A"], readBlock), false);
  assert.equal(hasOutgoingFlow([...base, ...arrow("h", "A", null)], ["A"], readBlock), false);
  assert.equal(hasOutgoingFlow([...base, ...arrow("d", "A", "B", { deleted: true })], ["A"], readBlock), false);
  assert.equal(hasOutgoingFlow([...base, ...arrow("g", "A", "gone")], ["A"], readBlock), false);
  assert.equal(hasOutgoingFlow([...base, ...arrow("ok", "A", "B")], ["A"], readBlock), true);
  assert.equal(hasOutgoingFlow([...base, ...arrow("ok", "A", "B")], [], readBlock), false);
});

test("arrows bound to bound text or a group member resolve to the card", () => {
  const grouped = [
    ...card("A", NA, 0, 0, "Alpha"),
    { id: "B", type: "rectangle", x: 400, y: 0, width: 200, height: 100, isDeleted: false, groupIds: ["g1"], link: `((${NB}))` },
    { id: "Bdeco", type: "ellipse", x: 400, y: 0, width: 20, height: 20, isDeleted: false, groupIds: ["g1"] },
    ...arrow("ab", "At", "Bdeco"),
  ];
  assert.equal(hasOutgoingFlow(grouped, ["At"], readBlock), true);
  const plan = arrowOutlinePlan(grouped, ["A"], readBlock);
  assert.equal(arrowOutlineChunks(plan)[0].markdown,
    ["- **Alpha**", `  - {{[[embed]]: ((${NA}))}}`, "- **Shape**", `  - {{[[embed]]: ((${NB}))}}`].join("\n"));
  assert.equal(plan.cards, 2);
  assert.ok(plan.backUids.has(NA) && plan.backUids.has(NB));
});

test("a parallel arrow lends its label only when the first had none", () => {
  const els = [
    ...card("A", NA, 0, 0, "Alpha"), ...card("B", NB, 400, 0, "Beta"),
    ...arrow("one", "A", "B"), ...arrow("two", "A", "B", { label: "then" }),
  ];
  const plan = arrowOutlinePlan(els, ["A"], readBlock);
  assert.equal(arrowOutlineChunks(plan)[0].markdown,
    ["- **Alpha**", `  - {{[[embed]]: ((${NA}))}}`, "- **then**", "  - **Beta**", `    - {{[[embed]]: ((${NB}))}}`].join("\n"));
});

test("a matcher that throws drops the card instead of the whole outline", () => {
  const plan = arrowOutlinePlan(chain(), ["A"], readBlock, { matches: ({ id }) => { if (id === "B") throw new Error("x"); return true; } });
  assert.equal(plan.cards, 2);
  assert.ok(!plan.backUids.has(NB));
});
