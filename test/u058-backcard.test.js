import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { createFlipCardActions } from "../src/actions-flip.js";
import { exportBacks } from "../src/model/back-text.js";
import { frontLabel } from "../src/model/card-order.js";
import { parseBackTemplate, writeBackTemplate } from "../src/model/card-tools.js";
import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import { backsInScene } from "../src/model/embed-index.js";
import { backOf, badgeCandidates, drawingBackContent, facesOf, hasBackContent, isDrawingLink, peekLines } from "../src/model/flip-card.js";
import { findChildDrawing, siblingBackBlocks } from "../src/model/flip-draw.js";
import { arrowOutlineChunks, arrowOutlinePlan, hasOutgoingFlow, outlineChunks, outlineEntries, studyDeck } from "../src/model/flip-study.js";
import { CARD_PRESETS, FRAME_PRESETS, cardFrame } from "../src/model/frames.js";
import * as cardsPack from "../src/packs/cards.js";
import * as flipPack from "../src/packs/flip.js";
import * as flipStudyPack from "../src/packs/flipstudy.js";
import { CARD_HOMES, SETTING_IDS, createSettingsPanel, readSettings } from "../src/settings.js";
import { plexusCanvasItems } from "../src/view/context-menus.js";
import { createDrawingFlip } from "../src/view/flip-draw.js";
import { createFlipLayer } from "../src/view/flip-layer.js";
import { SETTING_FIELDS } from "../src/view/settings-dialog.js";
import { FakeDoc, FakeNode, fire } from "./helpers-fake-dom.js";

FakeNode.prototype.querySelectorAll = function querySelectorAll(sel) {
  const classes = sel.split(",").map((s) => s.trim().replace(/^\./, ""));
  const out = [];
  this.walk((n) => { if (n !== this && classes.some((c) => n.className.split(/\s+/).includes(c))) out.push(n); });
  return out;
};

const DRAW = "{{[[excalidraw]]}}";
const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 160, 100), ...extra });
const txt = (id, containerId, t, x = 0, y = 0) => ({ ...baseElement(id, "text", x, y, 80, 20), text: t, originalText: t, containerId });
const arrow = (id, from, to, extra = {}) => ({
  ...baseElement(id, "arrow", 0, 0, 80, 0),
  points: [[0, 0], [80, 0]],
  startBinding: from ? { elementId: from, focus: 0, gap: 2 } : null,
  endBinding: to ? { elementId: to, focus: 0, gap: 2 } : null,
  ...extra,
});

function makeStore(initial = {}) {
  const map = new Map(Object.entries(initial).map(([uid, b]) => [uid, { uid, string: b.string ?? "", children: [...(b.children ?? [])], parentUid: b.parentUid ?? null, parentIsPage: !!b.parentIsPage, order: b.order ?? 0, pageTitle: b.pageTitle ?? "Page" }]));
  let seq = 0;
  const pullBlock = (uid) => {
    const b = map.get(uid);
    if (!b) return null;
    return {
      uid: b.uid,
      string: b.string,
      children: b.children.map((c) => {
        const kid = map.get(c);
        return kid ? { uid: kid.uid, string: kid.string } : null;
      }).filter(Boolean),
    };
  };
  const createBlock = async ({ parentUid, order = "last", string = "" }) => {
    const uid = `new${String(++seq).padStart(6, "0")}`;
    map.set(uid, { uid, string, children: [], parentUid, parentIsPage: false, order: 0, pageTitle: "Page" });
    const parent = map.get(parentUid);
    if (parent) {
      if (order === 0) parent.children.unshift(uid);
      else parent.children.push(uid);
    }
    return uid;
  };
  const moveBlock = async ({ location, block }) => {
    const b = map.get(block.uid);
    if (!b) return;
    const oldParent = map.get(b.parentUid);
    if (oldParent) oldParent.children = oldParent.children.filter((c) => c !== b.uid);
    const nextParent = map.get(location["parent-uid"]);
    b.parentUid = location["parent-uid"];
    if (nextParent) nextParent.children.push(b.uid);
  };
  const blockInfo = (uid) => {
    const b = map.get(uid);
    if (!b) return null;
    return { uid: b.uid, string: b.string, order: b.order, parentUid: b.parentUid, parentIsPage: b.parentIsPage, pageUid: b.parentIsPage ? b.parentUid : "page00001", pageTitle: b.pageTitle };
  };
  return { map, pullBlock, createBlock, moveBlock, blockInfo };
}

test("nested drawing cards resolve to kind 'drawing', ignore Plexus internals for badges, and expose Notes in faces/peek/label/export", async () => {
  const s = makeStore({
    parentDrw: { string: DRAW, children: [] },
    emptyDrw1: { string: DRAW, children: ["name00001", "meta00001", "regc00001", "empN00001"] },
    name00001: { string: "Name:: Shipping Container", parentUid: "emptyDrw1" },
    meta00001: { string: "roam/meta::", parentUid: "emptyDrw1" },
    regc00001: { string: "{{[[plexus-regions]]}}", parentUid: "emptyDrw1" },
    empN00001: { string: "Notes", children: [], parentUid: "emptyDrw1" },
    richDrw01: { string: DRAW, children: ["name00002", "richN0001"] },
    name00002: { string: "Name:: Atomic Idea", parentUid: "richDrw01" },
    richN0001: { string: "Notes", children: ["body00001", "body00002"], parentUid: "richDrw01" },
    body00001: { string: "Summary:: Visual cards keep ideas atomic", parentUid: "richN0001" },
    body00002: { string: "Source:: Zsolt Visual PKM", parentUid: "richN0001" },
    plainBlk1: { string: "Regular block", children: ["plainKid1"] },
    plainKid1: { string: "Child note", parentUid: "plainBlk1" },
  });

  const [emptyCard] = makeEmbedAnchor({ ref: "((emptyDrw1))", label: "x", x: 0, y: 0, width: 200, height: 150 });
  const [richCard] = makeEmbedAnchor({ ref: "((richDrw01))", label: "x", x: 240, y: 0, width: 200, height: 150 });
  const [plainCard] = makeEmbedAnchor({ ref: "((plainBlk1))", label: "x", x: 480, y: 0, width: 200, height: 150 });
  const linkedShape = rect("linkDrw", 0, 200, { link: "((richDrw01))" });

  const allCards = [emptyCard, richCard, plainCard, linkedShape];
  assert.equal(isDrawingLink("emptyDrw1", s.pullBlock), true);
  assert.equal(isDrawingLink("plainBlk1", s.pullBlock), false);
  assert.deepEqual(backOf(allCards, emptyCard, { pull: s.pullBlock }), { kind: "drawing", uid: "emptyDrw1" });
  assert.deepEqual(backOf(allCards, linkedShape, { pull: s.pullBlock }), { kind: "drawing", uid: "richDrw01" });
  assert.deepEqual(backOf(allCards, plainCard, { pull: s.pullBlock }), { kind: "children", uid: "plainBlk1" });

  // No false dog-ear on an empty nested drawing whose only children are Name::, roam/meta::, plexus-regions, empty Notes
  assert.equal(hasBackContent(s.pullBlock("emptyDrw1"), "drawing", s.pullBlock), false);
  assert.equal(hasBackContent(s.pullBlock("richDrw01"), "drawing", s.pullBlock), true);
  assert.equal(hasBackContent(s.pullBlock("plainBlk1"), "children", s.pullBlock), true);
  const withContent = badgeCandidates([emptyCard, richCard, plainCard], { pull: s.pullBlock })
    .filter((c) => hasBackContent(s.pullBlock(c.uid), c.kind, s.pullBlock));
  assert.deepEqual(withContent.map((c) => c.id), [richCard.id, plainCard.id]);

  // Safety guard through createFlipCardActions: nested drawing flips cleanly, while self/ancestor drawing refuses
  const flipped = [];
  const toasts = [];
  const [selfCard] = makeEmbedAnchor({ ref: "((parentDrw))", label: "Self", x: 0, y: 400, width: 200, height: 150 });
  const [ancCard] = makeEmbedAnchor({ ref: "((ancest001))", label: "Anc", x: 240, y: 400, width: 200, height: 150 });
  s.map.set("ancest001", { uid: "ancest001", string: DRAW, children: ["parentDrw"], parentUid: null, parentIsPage: false, order: 0, pageTitle: "Page" });
  s.map.get("parentDrw").parentUid = "ancest001";
  const allScene = [richCard, selfCard, ancCard];
  let sel = [richCard.id];
  const flipAct = createFlipCardActions({
    doc: {},
    native: {
      activeEditor: () => ({ app: { getSceneElementsIncludingDeleted: () => allScene }, drawingUid: "parentDrw" }),
      selectedElementIds: () => sel,
    },
    host: {
      graphName: () => "g",
      pullBlock: s.pullBlock,
      createBlock: s.createBlock,
    },
    api: {
      data: {
        pull: (_p, [, uid]) => (uid === "parentDrw" ? { ":block/parents": [{ ":block/uid": "ancest001" }] } : null),
      },
    },
    toaster: { show: (m) => toasts.push(m) },
    guard: { guardedWrite: () => true },
    getLayer: () => ({ isFlipped: () => false, flip: (u) => { flipped.push({ id: u.id, back: u.back }); return true; }, flipBack: () => {}, flippedIds: () => [] }),
  });
  await flipAct.flipSelection();
  assert.deepEqual(flipped, [{ id: richCard.id, back: { kind: "drawing", uid: "richDrw01" } }]);
  sel = [selfCard.id];
  await flipAct.flipSelection();
  assert.equal(flipped.length, 1);
  assert.equal(toasts.at(-1), "This block cannot flip here");
  sel = [ancCard.id];
  await flipAct.flipSelection();
  assert.equal(flipped.length, 1);
  assert.equal(toasts.at(-1), "This block cannot flip here");

  assert.deepEqual(facesOf({ kind: "drawing", uid: "richDrw01" }).map((f) => f.label), ["Notes", "References"]);
  assert.deepEqual(peekLines(s.pullBlock("richDrw01"), "drawing", null, 8, { pull: s.pullBlock }), ["Summary:: Visual cards keep ideas atomic", "Source:: Zsolt Visual PKM"]);
  assert.equal(drawingBackContent(s.pullBlock("richDrw01"), s.pullBlock).notesUid, "richN0001");
  assert.equal(frontLabel([richCard], richCard, 120, { pull: s.pullBlock }), "Atomic Idea");

  const exported = exportBacks({ elements: [emptyCard, richCard], pull: s.pullBlock });
  assert.equal(exported.cards.length, 1);
  assert.equal(exported.cards[0].label, "Atomic Idea");
  assert.match(exported.cards[0].lines.join("\n"), /Visual cards keep ideas atomic/);
});

test("flip-layer mounts nested drawing Notes (never the drawing macro), seeds template on empty write, and shows Open drawing + Flip back buttons", async () => {
  const doc = new FakeDoc();
  const container = doc.createElement("div");
  container.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
  doc.body.append(container);
  const s = makeStore({
    richDrw01: { string: DRAW, children: ["richN0001"] },
    richN0001: { string: "Notes", children: ["body00001"], parentUid: "richDrw01" },
    body00001: { string: "Existing back", parentUid: "richN0001" },
    bareDrw01: { string: DRAW, children: [] },
    plainNote: { string: "Plain note", children: [] },
  });
  const [richCard] = makeEmbedAnchor({ ref: "((richDrw01))", label: "Rich", x: 50, y: 50, width: 240, height: 180 });
  const [bareCard] = makeEmbedAnchor({ ref: "((bareDrw01))", label: "Bare", x: 350, y: 50, width: 240, height: 180 });
  const shape = rect("s1", 50, 300, { link: "((plainNote))" });
  const scene = [richCard, bareCard, shape];
  const rendered = [];
  const openedDrawings = [];
  const host = { graphName: () => "g", pullBlock: s.pullBlock, createBlock: s.createBlock };
  const api = {
    data: { pull: () => null },
    ui: { components: { renderBlock: ({ uid, el }) => { rendered.push(uid); el.append(doc.createElement("div")); }, renderString: () => {}, unmountNode: () => {} } },
  };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 },
    getSceneElements: () => scene,
    getSceneElementsIncludingDeleted: () => scene,
    subscribe: () => () => {},
  };
  const layer = createFlipLayer({
    doc, api, host, app, containerEl: container, drawingUid: "parentDrw",
    sleep: () => Promise.resolve(),
    reduceMotion: () => true,
    onOpenDrawing: (uid) => openedDrawings.push(uid),
    getBackTemplate: () => "Summary::\\nSource::",
  });
  const flipCards = () => doc.body.children.filter((n) => String(n.className).split(/\s+/).includes("plexus-flip"));

  // 1. Nested drawing with existing Notes renders richN0001 (NOT richDrw01), has Open drawing + Flip back buttons
  assert.equal(layer.flip({ id: richCard.id, back: { kind: "drawing", uid: "richDrw01" } }), true);
  assert.deepEqual(rendered, ["richN0001"]);
  const flipEl = flipCards()[0];
  const openBtn = flipEl.findAll("plexus-flip-open-drawing")[0];
  const closeBtn = flipEl.findAll("plexus-flip-close")[0];
  assert.ok(openBtn, "Open drawing button shown for nested drawing");
  assert.ok(closeBtn, "Flip back button shown");
  fire(openBtn, "click");
  assert.deepEqual(openedDrawings, ["richDrw01"]);
  fire(closeBtn, "click");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(layer.isFlipped(richCard.id), false);
  assert.equal(flipCards().length, 0);

  // 2. Empty nested drawing shows Click to write, seeds Notes + template lines on click
  assert.equal(layer.flip({ id: bareCard.id, back: { kind: "drawing", uid: "bareDrw01" } }), true);
  const bareEl = flipCards()[0];
  const clickRow = bareEl.findAll("plexus-flip-new")[0];
  assert.ok(clickRow);
  fire(clickRow, "click");
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  const bareNotes = s.pullBlock("bareDrw01").children.find((c) => c.string === "Notes");
  assert.ok(bareNotes, "created Notes under nested drawing");
  assert.deepEqual(s.pullBlock(bareNotes.uid).children.map((c) => c.string), ["Summary::", "Source::"]);
  assert.equal(rendered.at(-1), bareNotes.uid);

  // 3. Plain note shape has Flip back button and NO Open drawing button
  assert.equal(layer.flip({ id: shape.id, back: { kind: "note", uid: "plainNote" } }), true);
  const shapeEl = flipCards().at(-1);
  assert.equal(shapeEl.findAll("plexus-flip-open-drawing").length, 0);
  assert.equal(shapeEl.findAll("plexus-flip-close").length, 1);
  layer.dispose();
});

test("arrow-guided Backs to Outline follows arrows spatially, nests forks/labels/headings, avoids cycles, and supports visual fronts", async () => {
  const s = makeStore({
    drwA00001: { string: DRAW, children: ["nA0000001", "nmA000001"] },
    nmA000001: { string: "Name:: Thesis", parentUid: "drwA00001" },
    nA0000001: { string: "Notes", children: ["tA0000001"], parentUid: "drwA00001" },
    tA0000001: { string: "Core thesis", parentUid: "nA0000001" },
    bkB000001: { string: "Point Top", children: [] },
    bkC000001: { string: "Point Bottom", children: [] },
    bkD000001: { string: "Sub-detail", children: [] },
  });

  const [cardA] = makeEmbedAnchor({ ref: "((drwA00001))", label: "Thesis", x: 0, y: 100, width: 160, height: 100 });
  const boxB = rect("boxB", 260, 0, { link: "((bkB000001))" });
  const boxC = rect("boxC", 260, 220, { link: "((bkC000001))" });
  const headX = rect("headX", 520, 0);
  const headText = txt("headXt", "headX", "Evidence");
  const boxD = rect("boxD", 780, 0, { link: "((bkD000001))" });
  // Intentionally put arrow to bottom BEFORE arrow to top to verify spatial sorting beats creation order!
  const aBottom = arrow("aBot", cardA.id, "boxC");
  const aTop = arrow("aTop", cardA.id, "boxB");
  const aLabel = arrow("aLbl", "boxB", "headX");
  const aLabelText = txt("aLblT", "aLbl", "Supports");
  const aLeaf = arrow("aLeaf", "headX", "boxD");
  const aCycle = arrow("aCyc", "boxD", cardA.id);
  const scene = [cardA, boxB, boxC, headX, headText, boxD, aBottom, aTop, aLabel, aLabelText, aLeaf, aCycle];

  assert.equal(hasOutgoingFlow(scene, [cardA.id], s.pullBlock), true);
  assert.equal(hasOutgoingFlow(scene, ["boxC"], s.pullBlock), false);

  const plan = arrowOutlinePlan(scene, [cardA.id], s.pullBlock, { includeVisual: true });
  assert.equal(plan.cards, 4);
  const markdown = arrowOutlineChunks(plan).map((c) => c.markdown).join("\n");
  assert.match(markdown, /^- \*\*Thesis\*\*\n  - \(\(drwA00001\)\)\n  - \{\{\[\[embed\]\]: \(\(nA0000001\)\)\}\}/);
  // Fork sorted top-to-bottom: boxB (y=0) before boxC (y=220)
  const idxB = markdown.indexOf("((bkB000001))");
  const idxC = markdown.indexOf("((bkC000001))");
  assert.ok(idxB > 0 && idxC > idxB, "spatial order places top branch before bottom branch despite arrow creation order");
  // Arrow label "Supports" nests above plain heading "Evidence" and leaf "bkD000001"; cycle back to drwA00001 is not duplicated
  assert.match(markdown, /  - \*\*Supports\*\*\n    - \*\*Evidence\*\*\n      - /);
  assert.equal(markdown.split("((drwA00001))").length - 1, 1, "cycle back to root ignored");

  // Also test studyDeck & reading-order outlineEntries with nested drawing + visual front
  const deck = studyDeck(scene, s.pullBlock);
  assert.ok(deck.some((d) => d.id === cardA.id && d.back.kind === "drawing"));
  const entries = outlineEntries(scene, s.pullBlock, { includeVisual: true });
  const aEntry = entries.find((e) => e.id === cardA.id);
  assert.equal(aEntry.back.uid, "drwA00001");
  const chunks = outlineChunks({ entries, readBlock: s.pullBlock, includeVisual: true });
  assert.ok(chunks[0].markdown.includes("((drwA00001))"));
  assert.ok(chunks[0].markdown.includes("{{[[embed]]: ((nA0000001))}}"));

  // Run the actual flipstudy pack command in arrow mode and verify hierarchical blocks written via fromMarkdown
  const payloads = [];
  const toasts = [];
  const env = {
    host: {
      graphName: () => "g",
      pullBlock: s.pullBlock,
      createBlock: async ({ parentUid, string }) => `out_${parentUid}_${string.length}`,
      ensurePage: async () => "page00001",
      blockInfo: () => ({ pageUid: "page00001", pageTitle: "Page" }),
    },
    api: { data: { block: { fromMarkdown: async ({ "markdown-string": md }) => { payloads.push(md); } } } },
    need: () => ({ app: { state: { selectedElementIds: { [cardA.id]: true } } }, drawingUid: "parentDrw" }),
    all: () => scene,
    selected: () => [cardA],
    form: async () => ({ page: "Draft", attr: "", attrValue: "", order: "arrows", onlyText: false, includeVisual: true }),
    toast: (m) => toasts.push(m),
  };
  const cmd = flipStudyPack.commands(env).find((c) => c.id === "backs-to-outline");
  await cmd.run();
  const joined = payloads.join("\n");
  assert.ok(joined.includes("- **Thesis**"));
  assert.ok(joined.includes("((drwA00001))"));
  assert.ok(joined.includes("{{[[embed]]: ((nA0000001))}}"));
  assert.ok(joined.includes("- **Supports**"));
  assert.ok(joined.includes("- **Evidence**"));
  assert.match(toasts.at(-1), /Wrote 4 cards to Draft/);
});

test("Card back template parses indented outlines, writes hierarchy, seeds shape flips, and cardHome 'notes' writes under Notes", async () => {
  const parsed = parseBackTemplate("Summary::\\n  Key detail\\nSource::\\nRelated::");
  assert.deepEqual(parsed, [
    { depth: 0, text: "Summary::" },
    { depth: 1, text: "Key detail" },
    { depth: 0, text: "Source::" },
    { depth: 0, text: "Related::" },
  ]);
  const s = makeStore({ root00001: { string: "Card", children: [] }, drw000001: { string: DRAW, children: [] } });
  const made = await writeBackTemplate(s.createBlock, "root00001", parsed);
  assert.equal(made.length, 4);
  const direct = s.pullBlock("root00001").children;
  assert.deepEqual(direct.map((c) => c.string), ["Summary::", "Source::", "Related::"]);
  assert.deepEqual(s.pullBlock(direct[0].uid).children.map((c) => c.string), ["Key detail"]);

  // Settings contract
  assert.equal(SETTING_IDS.cardBackTemplate, "card-back-template");
  assert.ok(CARD_HOMES.includes("notes"));
  const settings = readSettings({ settings: { get: (id) => (id === "card-back-template" ? "The Idea::\\nSource::" : id === "card-home" ? "notes" : undefined) } });
  assert.equal(settings.cardBackTemplate, "The Idea::\\nSource::");
  assert.equal(settings.cardHome, "notes");
  assert.ok(createSettingsPanel().settings.some((x) => x.id === "card-back-template"));
  assert.ok(SETTING_FIELDS.some((x) => x.id === "card-back-template"));

  // Flipping a plain shape with template seeds template children under the new note block
  let scene = [rect("s1")];
  const flipped = [];
  const fakeApp = { getSceneElementsIncludingDeleted: () => scene };
  const actionsFlip = createFlipCardActions({
    doc: {},
    native: { activeEditor: () => ({ app: fakeApp, drawingUid: "drw000001" }), selectedElementIds: () => ["s1"] },
    host: { graphName: () => "g", pullBlock: s.pullBlock, createBlock: s.createBlock },
    api: {},
    toaster: { show: () => {} },
    guard: { guardedWrite: (_app, { next }) => { scene = next(scene); return true; } },
    getLayer: () => ({ isFlipped: () => false, flip: (u) => { flipped.push(u); return true; }, flipBack: () => {}, flippedIds: () => [] }),
    getBackTemplate: () => "The Idea::\\nSource::",
  });
  actionsFlip.flipSelection();
  for (let i = 0; i < 10 && !flipped.length; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(flipped.length, 1);
  const noteUid = flipped[0].back.uid;
  assert.deepEqual(s.pullBlock(noteUid).children.map((c) => c.string), ["The Idea::", "Source::"]);

  // cardHome === "notes" creates new note cards under the drawing's Notes block
  const s2 = makeStore({ drw000002: { string: DRAW, children: [] } });
  let insertedEls = null;
  const cardApp = { state: {} };
  const actions = createActions({
    host: { graphName: () => "g", pullBlock: s2.pullBlock, createBlock: s2.createBlock, blockInfo: s2.blockInfo },
    native: { activeEditor: () => ({ app: cardApp, drawingUid: "drw000002" }), selectedElementIds: () => [] },
    guard: { guardedWrite: (_app, { next }) => { insertedEls = next([]); return true; } },
    getEmbedOverlay: () => ({ editState: () => "idle", hasPortal: () => true, edit: async () => {} }),
    getSettings: () => ({ cardHome: "notes" }),
    toaster: { show: () => {} },
    cache: {}, cold: {}, spotlight() {}, api: {}, doc: {},
  });
  const cardUid = await actions.newNoteCard({ x: 100, y: 100 });
  assert.ok(cardUid);
  assert.ok(insertedEls?.length);
  const notesBlk = s2.pullBlock("drw000002").children.find((c) => c.string === "Notes");
  assert.ok(notesBlk);
  assert.ok(s2.pullBlock(notesBlk.uid).children.some((c) => c.uid === cardUid));
});

test("flipped drawing offers Drawing notes | Page/Parent notes scope and never renders the drawing recursively; Flip note to drawing works both ways", async () => {
  const s = makeStore({
    page00001: { string: "Visual Note", children: ["intro0001", "drawUid01", "otherDrw1", "outro0001"], parentIsPage: false },
    intro0001: { string: "First paragraph", parentUid: "page00001" },
    drawUid01: { string: DRAW, children: ["notes0001"], parentUid: "page00001", parentIsPage: true, pageTitle: "Visual Note" },
    notes0001: { string: "Notes", children: ["dnote0001"], parentUid: "drawUid01" },
    dnote0001: { string: "Drawing-only note", parentUid: "notes0001" },
    otherDrw1: { string: DRAW, children: [], parentUid: "page00001" },
    outro0001: { string: "Second paragraph", parentUid: "page00001" },
    noteOnly1: { string: "Pure text note", children: [] },
    hasDraw01: { string: "Text with child drawing", children: ["kidDrw001"] },
    kidDrw001: { string: DRAW, children: [], parentUid: "hasDraw01" },
  });

  assert.deepEqual(siblingBackBlocks(s.pullBlock("page00001").children, "drawUid01").map((b) => b.uid), ["intro0001", "outro0001"]);
  assert.equal(findChildDrawing(s.pullBlock("hasDraw01").children)?.uid, "kidDrw001");
  assert.equal(findChildDrawing(s.pullBlock("noteOnly1").children), null);

  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  const rendered = [];
  const flip = createDrawingFlip({
    doc,
    host: { graphName: () => "g", pullBlock: s.pullBlock, createBlock: s.createBlock, blockInfo: s.blockInfo },
    components: { renderBlock: ({ uid, el }) => { rendered.push(uid); el.append(doc.createElement("div")); }, unmountNode: () => {} },
    editor: () => ({ outer, drawingUid: "drawUid01" }),
    motion: () => false,
    pause: () => Promise.resolve(),
    turnMs: 0,
  });

  await flip.open();
  assert.deepEqual(rendered, ["notes0001"]);
  const scopeBtns = flip.panel().findAll("plexus-flip-scope-btn");
  assert.deepEqual(scopeBtns.map((b) => b.textContent), ["Drawing notes", "Page notes"]);
  fire(scopeBtns[1], "click");
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(rendered.slice(1), ["intro0001", "outro0001"], "renders sibling notes on the page, excluding drawUid01 and otherDrw1");
  flip.dispose();

  // "Flip note to drawing" opens existing child drawing or creates a new one on a pure text note
  const opened = [];
  const createdDrawings = [];
  const toasts = [];
  const env = {
    host: {
      pullBlock: s.pullBlock,
      createDrawing: async (args) => { createdDrawings.push(args); return { uid: "madeDrw01" }; },
      openBlock: async (uid) => { opened.push(uid); },
    },
    plexus: () => ({ open: async (uid) => { opened.push(uid); return true; } }),
    api: { ui: { getFocusedBlock: () => null, mainWindow: { getOpenPageOrBlockUid: async () => null } } },
    toast: (m) => toasts.push(m),
  };
  const flipToDrawing = flipPack.commands(env).find((c) => c.id === "flip-to-drawing");
  await flipToDrawing.run({ focusedUid: "hasDraw01" });
  assert.deepEqual(opened, ["kidDrw001"]);
  assert.deepEqual(createdDrawings, []);

  await flipToDrawing.run({ focusedUid: "noteOnly1" });
  assert.deepEqual(createdDrawings, [{ parentUid: "noteOnly1", order: "last" }]);
  assert.deepEqual(opened, ["kidDrw001", "madeDrw01"]);
  assert.deepEqual(toasts, ["Created a drawing for this note"]);
});

test("Add back-of-note card (live embed + markdown image), enhanced Deconstruct (Name:: + moveNotes), LEGO card frames, and canvas flip menu", async () => {
  const s = makeStore({
    drawing01: { string: DRAW, children: ["notes0001"], parentUid: "page00001", order: 1, pageTitle: "Canvas" },
    notes0001: { string: "Notes", children: ["shNote001"], parentUid: "drawing01" },
    shNote001: { string: "Original shape back", parentUid: "notes0001" },
  });
  let scene = [rect("a", 0, 0, { link: "((shNote001))" }), txt("t", "a", "Concept")];
  const inserted = [];
  const filesAdded = [];
  const toasts = [];
  const pullRaw = (uid) => {
    const b = s.map.get(uid);
    if (!b) return null;
    return { ":block/uid": b.uid, ":block/string": b.string, ":block/order": 0, ":block/children": b.children.map((c, i) => ({ ...pullRaw(c), ":block/order": i })) };
  };
  const formQueue = [];
  const env = {
    host: {
      graphName: () => "g",
      pullBlock: s.pullBlock,
      blockInfo: s.blockInfo,
      createBlock: s.createBlock,
      createDrawing: async ({ parentUid }) => {
        const uid = "nested001";
        s.map.set(uid, { uid, string: DRAW, children: [], parentUid, parentIsPage: false, order: 2, pageTitle: "Canvas" });
        return { uid };
      },
      deleteBlock: async () => {},
      drawing: () => ({ elements: scene, appState: { viewBackgroundColor: "#ffffff" } }),
    },
    api: {
      data: {
        pull: (_p, [, uid]) => pullRaw(uid),
        block: { move: s.moveBlock },
      },
    },
    plexus: () => null,
    need: () => ({ app: { files: {} }, drawingUid: "drawing01" }),
    editor: () => ({ app: { files: {} }, drawingUid: "drawing01" }),
    all: () => scene,
    selected: () => scene,
    scripted: () => false,
    settings: () => ({ cardBackTemplate: "Summary::" }),
    toast: (m) => toasts.push(m),
    form: async (spec) => formQueue.shift()(spec),
    apply: (_ed, _label, next) => { scene = next(scene); return true; },
    insert: (_ed, label, els) => { inserted.push({ label, els }); return true; },
    addFiles: (_ed, files) => { filesAdded.push(files); return true; },
    newId: (() => { let i = 0; return () => `id${++i}`; })(),
    center: () => ({ x: 500, y: 300 }),
  };
  const writer = { write: async () => true };
  const rows = Object.fromEntries(cardsPack.commands(env, { writer }).map((r) => [r.id, r]));

  // 1. Add back-of-note card as live embed (seeds Card back template when body is empty)
  formQueue.push(() => ({ title: "Card One", body: "", as: "embed" }));
  await rows.backCard.run();
  assert.equal(inserted.at(-1).label, "Add back-of-note card");
  const embedRef = inserted.at(-1).els[0].customData.plexus.embed;
  const uid1 = embedRef.slice(2, -2);
  assert.equal(s.pullBlock(uid1).string, "Card One");
  assert.deepEqual(s.pullBlock(uid1).children.map((c) => c.string), ["Summary::"]);

  // 2. Add back-of-note card as markdown image (annotatable SVG)
  formQueue.push(() => ({ title: "Annotate Me", body: "Line A\nLine B", as: "mdimage" }));
  await rows.backCard.run();
  assert.equal(inserted.at(-1).els[0].type, "image");
  assert.ok(inserted.at(-1).els[0].customData.plexusMd.uid);
  assert.equal(filesAdded.length, 1);

  // 3. LEGO Card Frame presets stay separate from FRAME_PRESETS
  assert.equal(Object.keys(FRAME_PRESETS).length, 6);
  assert.deepEqual(Object.keys(CARD_PRESETS), ["Card 1×1", "Card 2×1", "Card 1×2", "Card 2×2"]);
  const f = cardFrame({ preset: "Card 2×1", x: 10, y: 20, name: "Idea" });
  assert.equal(f.width, 800);
  assert.equal(f.height, 300);
  formQueue.push(() => ({ preset: "Card 1×1", name: "LEGO Card" }));
  await rows.cardFrame.run();
  assert.equal(inserted.at(-1).els[0].type, "frame");
  assert.equal(inserted.at(-1).els[0].width, 400);
  assert.equal(inserted.at(-1).els[0].height, 300);
  assert.equal(inserted.at(-1).els[0].name, "LEGO Card");

  // 4. Enhanced Deconstruct writes Name:: and moves linked shape notes to the new nested drawing's Notes
  formQueue.push((spec) => {
    assert.ok(spec.fields.some((fld) => fld.key === "name" && fld.value === "Concept"));
    assert.ok(spec.fields.some((fld) => fld.key === "moveNotes"));
    return { name: "Concept Card", nest: true, moveNotes: true, leave: true, keep: true };
  });
  await rows.selectionToDrawing.run();
  const nestedKids = s.pullBlock("nested001").children;
  assert.ok(nestedKids.some((c) => c.string === "Name:: Concept Card"));
  const nestedNotes = nestedKids.find((c) => c.string === "Notes");
  assert.ok(nestedNotes, "created Notes on nested drawing");
  assert.deepEqual(s.pullBlock(nestedNotes.uid).children.map((c) => c.uid), ["shNote001"]);
  assert.equal(s.pullBlock("notes0001").children.some((c) => c.uid === "shNote001"), false);

  // 5. Canvas context menu exposes Flip shape and Flip drawing with hotkey
  const calls = [];
  const actions = { flipSelection: () => calls.push("shape"), flipDrawing: () => calls.push("drawing") };
  const withSel = plexusCanvasItems({ app: {}, native: { selectedElementIds: () => ["a"] }, actions, openSettings() {}, drawingUid: "drawing01", mac: false });
  assert.equal(withSel.find((i) => i.id === "flip-shape").enabled, true);
  assert.equal(withSel.find((i) => i.id === "flip-drawing").enabled, false);
  assert.match(withSel.find((i) => i.id === "flip-shape").kbd, /F$/);
  const noSel = plexusCanvasItems({ app: {}, native: { selectedElementIds: () => [] }, actions, openSettings() {}, drawingUid: "drawing01", mac: false });
  assert.equal(noSel.find((i) => i.id === "flip-shape").enabled, false);
  assert.equal(noSel.find((i) => i.id === "flip-drawing").enabled, true);
});

test("cross-module integration: backsInScene indexes drawing-linked shapes, cardAttrs skips Plexus drawing options, and flip-layer badge cache follows flipMode", async () => {
  const s = makeStore({
    drw000001: { string: DRAW, children: ["nm0000001", "plain0001"] },
    nm0000001: { string: "Name:: Atomic Card", parentUid: "drw000001" },
    plain0001: { string: "Direct child outside Notes", parentUid: "drw000001" },
  });
  const linked = rect("lnk1", 0, 0, { link: "((drw000001))" });
  const [embedCard] = makeEmbedAnchor({ ref: "((drw000001))", label: "x", x: 200, y: 0, width: 200, height: 150 });
  const backs = backsInScene([linked, embedCard], { pull: s.pullBlock });
  assert.deepEqual(backs, [{ elementId: "lnk1", uid: "drw000001", label: "Atomic Card" }], "indexes linked shape without duplicating embed card");

  const attrs = flipStudyPack.cardAttrs(
    ({ uid }) => (uid === "drw000001" ? [{ name: "Name", value: "Atomic Card" }, { name: "Export format", value: "svg" }, { name: "Status", value: "Ready" }] : []),
    { back: { kind: "drawing", uid: "drw000001" } },
    s.pullBlock,
  );
  assert.deepEqual(attrs, [{ name: "Status", value: "Ready" }], "ignores Name:: and Plexus per-drawing options");

  // Badge cache re-reads immediately when flipMode changes from "notes" to "all" (without waiting for TTL)
  const doc = new FakeDoc();
  const container = doc.createElement("div");
  container.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 });
  doc.body.append(container);
  let mode = "notes";
  const timers = [];
  const layer = createFlipLayer({
    doc,
    api: { data: { pull: () => null }, ui: { components: { renderBlock: () => {}, unmountNode: () => {} } } },
    host: { graphName: () => "g", pullBlock: s.pullBlock, createBlock: s.createBlock },
    app: { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 }, getSceneElementsIncludingDeleted: () => [embedCard] },
    containerEl: container,
    drawingUid: "parentDrw",
    now: () => 1000,
    setTimer: (fn) => { timers.push(fn); return timers.length; },
    clearTimer: () => {},
    getFlipMode: () => mode,
  });
  const flush = () => { while (timers.length) timers.shift()(); };
  layer.refresh();
  await new Promise((r) => setTimeout(r, 25));
  flush();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(doc.body.findAll("plexus-flip-badge").length, 0, "no dog-ear in notes mode when Notes is absent");
  mode = "all";
  layer.refresh();
  await new Promise((r) => setTimeout(r, 25));
  flush();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(doc.body.findAll("plexus-flip-badge").length, 1, "dog-ear appears immediately after switching to all mode");
  layer.dispose();
});
