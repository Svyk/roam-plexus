import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { createMaskRevealState, slideMasks } from "../src/model/occlusion-tools.js";
import { isHiddenMotionPath, motionOf, visibleAt } from "../src/model/slides.js";
import {
  clearStepPatches, easeInOut, motionPatches, nextStepWaitMs, pathPosition, pointAtFraction, polylineLength, slideExtras, stepPatches,
} from "../src/model/slide-steps.js";
import {
  MAX_INTERVAL_DAYS, parseReviewCard, planReviewWrite, planStopReview, reviewCardMarkdown, reviewCardTitle, scheduleReview,
} from "../src/model/review-schedule.js";
import { answerReviewCard, findDueReviewCards, resolveClickedReviewCard, stopReviewingCard, writeReviewCard } from "../src/host/review-store.js";
import { createWriteLimiter } from "../src/host/write-limiter.js";

const frame = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: id, ...extra });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const mask = (id, x, y, extra = {}) => rect(id, x, y, 40, 20, { frameId: "f", customData: { plexus: { mask: true } }, ...extra });
const line = (id, x, y, points, extra = {}) => ({ ...baseElement(id, "arrow", x, y, 100, 100), points, ...extra });
const apply = (els, patches) => els.map((el) => patches.get(el.id) ?? el);
const byIdOf = (els) => new Map(els.map((el) => [el.id, el]));
const DAY = new Date(2026, 11, 10);

// ----- REL-01 reveal masks while presenting -----

test("slideMasks: masks in the frame, reading order, as fractions of the frame", () => {
  const els = [frame("f", 0, 0, 200, 100), mask("b", 100, 10), mask("a", 10, 10), mask("c", 10, 60), mask("out", 500, 500, { frameId: null })];
  const got = slideMasks(els, els[0]);
  assert.deepEqual(got.map((m) => m.id), ["a", "b", "c"]);
  assert.equal(got[0].x, 0.05);
  assert.equal(got[0].w, 0.2);
  assert.deepEqual(slideMasks(els, els[0], new Set(["b"])).map((m) => m.id), ["a", "c"], "a mask still hidden by a build is left out");
});

test("reveal state: Space and Right reveal in reading order, then hand over to the next slide", () => {
  const st = createMaskRevealState(["a", "b"]);
  assert.deepEqual(st.handleKey(" "), { action: "reveal", id: "a" });
  assert.deepEqual(st.handleKey("ArrowRight"), { action: "reveal", id: "b" });
  assert.deepEqual(st.handleKey(" "), { action: "next" });
  assert.equal(st.allRevealed(), true);
});

test("reveal state: R reveals all, H hides all, a click toggles one, other keys pass", () => {
  const st = createMaskRevealState(["a", "b", "c"]);
  assert.deepEqual(st.toggle("b"), { changed: true, id: "b", revealed: true });
  assert.deepEqual(st.handleKey("R"), { action: "reveal-all", changed: ["a", "c"] });
  assert.deepEqual(st.handleKey("h"), { action: "hide-all", changed: ["a", "b", "c"] });
  assert.deepEqual(st.toggle("b"), { changed: true, id: "b", revealed: true });
  assert.deepEqual(st.toggle("b"), { changed: true, id: "b", revealed: false });
  assert.equal(st.toggle("zzz").changed, false);
  assert.deepEqual(st.handleKey("x"), { action: "pass" });
  assert.equal(st.nextUnrevealed(), "a");
  assert.deepEqual(createMaskRevealState([]).handleKey(" "), { action: "pass" });
  assert.deepEqual(st.handleKey(" ", { enabled: false }), { action: "pass" }, "the option off leaves the keys alone");
});

test("slideExtras: a slide with masks lists them, view state only (nothing is patched)", () => {
  const els = [frame("f", 0, 0, 200, 100), rect("pic", 0, 0, 200, 100, { frameId: "f" }), mask("m1", 10, 10)];
  const before = JSON.stringify(els);
  const [extra] = slideExtras(els, [{ frameId: "f", build: 0 }]);
  assert.deepEqual(extra.masks.map((m) => m.id), ["m1"]);
  assert.equal(JSON.stringify(els), before);
});

// ----- SCR-48 timed triggers and auto-advance -----

test("stepPatches stores a non-click trigger and its delay; click clears them", () => {
  const els = [frame("f", 0, 0, 200, 100), rect("p", 10, 10, 10, 10, { frameId: "f" })];
  const after = apply(els, stepPatches(els, ["p"], { trigger: "after-previous", delayMs: 1500 }).patches);
  const p = after.find((e) => e.id === "p").customData.plexus;
  assert.deepEqual([p.step, p.stepTrigger, p.stepDelayMs], [1, "after-previous", 1500]);
  const big = apply(els, stepPatches(els, ["p"], { trigger: "with-previous", delayMs: 99_000 }).patches);
  assert.equal(big.find((e) => e.id === "p").customData.plexus.stepDelayMs, 10_000, "delay caps at 10 s");
  const back = apply(after, stepPatches(after, ["p"], { start: 1, trigger: "click", delayMs: 0 }).patches);
  assert.equal(back.find((e) => e.id === "p").customData.plexus.stepTrigger, undefined);
});

test("nextStepWaitMs: with previous waits only its delay", () => {
  const slides = [{ group: "f", build: 0 }, { group: "f", build: 1, trigger: "with-previous", delayMs: 300 }];
  assert.deepEqual(nextStepWaitMs(slides, 0), { kind: "step", to: 1, waitMs: 300 });
});

test("nextStepWaitMs: after previous waits for the current animation plus its delay", () => {
  const slides = [
    { group: "f", build: 1, effect: "fade", ms: 480 },
    { group: "f", build: 2, trigger: "after-previous", delayMs: 2000 },
  ];
  assert.deepEqual(nextStepWaitMs(slides, 0), { kind: "step", to: 1, waitMs: 2480 });
  assert.deepEqual(nextStepWaitMs(slides, 0, { reduced: true }), { kind: "step", to: 1, waitMs: 2000 }, "reduced motion has no animation");
  const instant = [{ group: "f", build: 0 }, { group: "f", build: 1, trigger: "after-previous", delayMs: 0 }];
  assert.equal(nextStepWaitMs(instant, 0, { transitionMs: 240 }).waitMs, 240, "a fresh slide waits for its transition");
});

test("nextStepWaitMs: on click waits for the presenter; a timed slide auto-advances at its last build", () => {
  const slides = [{ group: "f", build: 0, advance: 5 }, { group: "f", build: 1, trigger: "click", advance: 5 }, { group: "g", build: 0 }];
  assert.equal(nextStepWaitMs(slides, 0), null);
  assert.deepEqual(nextStepWaitMs(slides, 1), { kind: "auto-advance", to: 2, waitMs: 5000 });
  assert.equal(nextStepWaitMs(slides, 1, { globalTimer: true }), null, "Present with timer keeps its own clock");
  assert.equal(nextStepWaitMs(slides, 2), null, "the last slide stays");
});

test("nextStepWaitMs: timer seconds alone never auto-advance ordinary presenting", () => {
  const slides = [{ group: "f", build: 0, seconds: 5 }, { group: "g", build: 0, seconds: 5 }];
  assert.equal(nextStepWaitMs(slides, 0), null);
  assert.equal(nextStepWaitMs(slides, 0, { globalTimer: true }), null);
  const both = [{ group: "f", build: 0, seconds: 30, advance: 4 }, { group: "g", build: 0 }];
  assert.deepEqual(nextStepWaitMs(both, 0), { kind: "auto-advance", to: 1, waitMs: 4000 });
});

// ----- NEW-44 motion along a path -----

test("easeInOut: ends fixed, symmetric, slow at both ends", () => {
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(1), 1);
  assert.equal(easeInOut(0.5), 0.5);
  assert.ok(easeInOut(0.1) < 0.1);
  assert.ok(easeInOut(0.9) > 0.9);
  assert.ok(Math.abs(easeInOut(0.25) + easeInOut(0.75) - 1) < 1e-12);
});

test("path position is measured along the length, not by point index", () => {
  const pts = [[0, 0], [10, 0], [10, 30]];
  assert.equal(polylineLength(pts), 40);
  assert.deepEqual(pointAtFraction(pts, 0.25), { x: 10, y: 0 });
  assert.deepEqual(pointAtFraction(pts, 0.5), { x: 10, y: 10 });
  assert.deepEqual(pathPosition(pts, 0), { x: 0, y: 0 });
  assert.deepEqual(pathPosition(pts, 1), { x: 10, y: 30 });
  assert.deepEqual(pathPosition(pts, 0.5), { x: 10, y: 10 }, "eased t 0.5 is still half way");
  assert.deepEqual(pathPosition(pts, 0.25, { ease: null }), { x: 10, y: 0 });
  assert.ok(pathPosition(pts, 0.1).x < 4, "eased start moves slower than linear");
  assert.deepEqual(pathPosition(pts, 7), { x: 10, y: 30 }, "past the end stays at the end");
  assert.equal(pointAtFraction([], 0.5), null);
});

test("motionPatches: one shape plus one line; stored in step data; the path hides while presenting", () => {
  const els = [frame("f", 0, 0, 400, 200), rect("s", 10, 10, 20, 20, { frameId: "f" }), line("l", 20, 20, [[0, 0], [100, 0]], { frameId: "f" })];
  assert.match(motionPatches(els, ["s"]).error, /one shape and one line/);
  assert.match(motionPatches(els.map((e) => (e.id === "l" ? { ...e, points: [[0, 0]] } : e)), ["s", "l"]).error, /two points/);
  const { patches, step } = motionPatches(els, ["s", "l"], { duration: "slow", trigger: "after-previous", delayMs: 500 });
  const after = apply(els, patches);
  const s = after.find((e) => e.id === "s");
  const l = after.find((e) => e.id === "l");
  assert.equal(step, 1);
  assert.deepEqual(motionOf(s), { step: 1, pathId: "l", ms: 480, hidePath: true });
  assert.equal(s.customData.plexus.motionTrigger, "after-previous");
  assert.equal(isHiddenMotionPath(l), true);
  assert.equal(visibleAt(l, byIdOf(after), 0), false, "the path is not drawn on any slide");
  assert.equal(visibleAt(s, byIdOf(after), 0), true);
  assert.equal(visibleAt(s, byIdOf(after), 1), false, "the presenter draws the moving shape itself");
  const [b0, b1] = slideExtras(after, [{ frameId: "f", build: 0 }, { frameId: "f", build: 1 }]);
  assert.equal(b0.motions, undefined);
  assert.equal(b1.motions[0].state, "moving");
  assert.equal(b1.motions[0].ms, 480);
  assert.deepEqual(b1.motions[0].points, [[0.05, 0.1], [0.3, 0.1]]);
  assert.equal(b1.trigger, "after-previous");
  const kept = motionPatches(after, ["s", "l"], { hidePath: false });
  const shown = apply(after, kept.patches);
  assert.equal(isHiddenMotionPath(shown.find((e) => e.id === "l")), false, "Hide path off shows it again");
  const cleared = apply(after, clearStepPatches(after, ["s"]));
  assert.equal(motionOf(cleared.find((e) => e.id === "s")), null);
  assert.equal(isHiddenMotionPath(cleared.find((e) => e.id === "l")), false, "removing the step frees the path");
});

// ----- Flashcards with Better Tasks -----

test("scheduleReview: every button from a first review", () => {
  const got = Object.fromEntries(["again", "hard", "good", "easy"].map((r) => [r, scheduleReview(0, r, DAY)]));
  assert.deepEqual(Object.values(got).map((g) => g.intervalDays), [1, 1, 3, 7]);
  assert.equal(got.again.dueTitle, "December 11th, 2026");
  assert.equal(got.easy.dueTitle, "December 17th, 2026");
  assert.equal(got.good.dueLine, "BT_attrDue:: [[December 13th, 2026]]");
  assert.equal(got.good.reviewLine, "Plexus review:: 3");
  assert.equal(got.hard.shortDate, "Dec 11");
});

test("scheduleReview: multipliers, minimums, the 365 day cap and bad input", () => {
  assert.equal(scheduleReview(10, "again", DAY).intervalDays, 1);
  assert.equal(scheduleReview(10, "hard", DAY).intervalDays, 12);
  assert.equal(scheduleReview(10, "good", DAY).intervalDays, 25);
  assert.equal(scheduleReview(10, "easy", DAY).intervalDays, 40);
  assert.equal(scheduleReview(1, "good", DAY).intervalDays, 3);
  assert.equal(scheduleReview(1, "easy", DAY).intervalDays, 7);
  assert.equal(scheduleReview(200, "easy", DAY).intervalDays, MAX_INTERVAL_DAYS);
  assert.equal(scheduleReview(5000, "hard", DAY).intervalDays, MAX_INTERVAL_DAYS);
  assert.equal(scheduleReview(200, "easy", DAY).dueTitle, "December 10th, 2027");
  assert.equal(scheduleReview(10, "bogus", DAY), null);
  assert.equal(scheduleReview("junk", "good", DAY).intervalDays, 3);
});

test("review card markdown: TODO title, due tomorrow, review state, question with the answer under it", () => {
  assert.equal(reviewCardTitle("Heart :: valves", "#card"), "{{[[TODO]]}} Review: Heart valves #card");
  assert.equal(reviewCardMarkdown({ label: "Heart", qUrl: "q.png", aUrl: "a.png", dueTitle: "December 11th, 2026" }), [
    "- {{[[TODO]]}} Review: Heart",
    "    - BT_attrDue:: [[December 11th, 2026]]",
    "    - Plexus review:: 0",
    "    - ![](q.png)",
    "        - ![](a.png)",
  ].join("\n"));
});

const cardTree = () => ({
  uid: "card00001",
  string: "{{[[TODO]]}} Review: Heart",
  children: [
    { uid: "note00001", string: "my own note" },
    { uid: "due000001", string: "BT_attrDue:: [[December 10th, 2026]]" },
    { uid: "rev000001", string: "Plexus review:: 10" },
    { uid: "q00000001", string: "![](q.png)", children: [{ uid: "a00000001", string: "![](a.png)" }] },
  ],
});

test("planReviewWrite rewrites BT_attrDue and Plexus review in place: same uids, other children untouched, still TODO", () => {
  const plan = planReviewWrite(cardTree(), "good", DAY);
  assert.deepEqual(plan.ops, [
    { action: "update", uid: "due000001", string: "BT_attrDue:: [[January 4th, 2027]]" },
    { action: "update", uid: "rev000001", string: "Plexus review:: 25" },
  ]);
  assert.ok(!plan.ops.some((op) => op.uid === "card00001" || op.uid === "note00001" || op.uid === "q00000001"));
  const missing = planReviewWrite({ uid: "card00001", string: "{{[[TODO]]}} x", children: [] }, "again", DAY);
  assert.deepEqual(missing.ops.map((o) => [o.action, o.parentUid]), [["create", "card00001"], ["create", "card00001"]]);
  assert.deepEqual(planStopReview(cardTree()), { action: "update", uid: "card00001", string: "{{[[DONE]]}} Review: Heart" });
  assert.equal(planStopReview({ uid: "x", string: "{{[[DONE]]}} y" }), null);
});

test("parseReviewCard reads the card; a block without review state is not a card", () => {
  const card = parseReviewCard(cardTree());
  assert.deepEqual([card.uid, card.questionUrl, card.answerUrl, card.intervalDays, card.dueTitle], ["card00001", "q.png", "a.png", 10, "December 10th, 2026"]);
  assert.equal(parseReviewCard({ uid: "x", string: "{{[[TODO]]}} y", children: [{ uid: "q", string: "![](q.png)" }] }), null);
  assert.equal(parseReviewCard({ ...cardTree(), string: "{{[[DONE]]}} Review: Heart" }), null);
});

// ----- the Roam side through a fake graph -----

function fakeGraph() {
  const store = new Map();
  const put = (uid, string, parent, extra = {}) => { store.set(uid, { uid, string, parent, kids: [], ...extra }); store.get(parent)?.kids.push(uid); };
  put("cont00001", "Flashcards", null);
  let n = 0;
  const writes = [];
  const tree = (uid) => {
    const b = store.get(uid);
    return b ? { uid, string: b.string, children: b.kids.map((k) => ({ uid: k, string: store.get(k).string })) } : null;
  };
  const env = {
    api: {
      data: {
        block: { update: async ({ block }) => { writes.push(["update", block.uid]); if (block.string != null) store.get(block.uid).string = block.string; } },
        q: () => [...store.values()].filter((b) => b.string.startsWith("{{[[TODO]]}}")).map((b) => [b.uid]),
      },
    },
    host: {
      pullBlock: tree,
      createBlock: async ({ parentUid, string, order }) => {
        const uid = `blk${String(++n).padStart(6, "0")}`;
        writes.push(["create", uid]);
        put(uid, string, parentUid);
        if (order === 0 || order === 1) { const p = store.get(parentUid); p.kids.pop(); p.kids.splice(order, 0, uid); }
        return uid;
      },
      deleteBlock: async (uid) => { store.delete(uid); },
      parentOf: (uid) => (store.get(uid)?.parent ? { uid: store.get(uid).parent } : null),
    },
  };
  return { env, store, writes, tree };
}

test("writeReviewCard writes the card under the container through the limiter, and its uid survives every answer", async () => {
  const g = fakeGraph();
  let runs = 0;
  const base = createWriteLimiter();
  const limiter = { run: (fn) => { runs += 1; return base.run(fn); } };
  const uid = await writeReviewCard(g.env, { parentUid: "cont00001", label: "Heart", qUrl: "q.png", aUrl: "a.png", dueTitle: "December 11th, 2026" }, { limiter });
  assert.equal(runs, g.writes.length, "every write went through the limiter");
  assert.equal(g.store.get("cont00001").kids[0], uid);
  assert.deepEqual(g.tree(uid).children.map((c) => c.string), ["BT_attrDue:: [[December 11th, 2026]]", "Plexus review:: 0", "![](q.png)"]);
  const childUids = g.tree(uid).children.map((c) => c.uid);
  const next = await answerReviewCard(g.env, uid, "easy", { today: DAY, limiter });
  assert.equal(next.intervalDays, 7);
  assert.equal(g.tree(uid).string, "{{[[TODO]]}} Review: Heart", "reviewing never marks it done");
  assert.deepEqual(g.tree(uid).children.map((c) => c.uid), childUids, "same blocks, rewritten in place");
  assert.deepEqual(g.tree(uid).children.map((c) => c.string).slice(0, 2), ["BT_attrDue:: [[December 17th, 2026]]", "Plexus review:: 7"]);
  assert.equal(await stopReviewingCard(g.env, uid, { limiter }), true);
  assert.equal(g.tree(uid).string, "{{[[DONE]]}} Review: Heart");
  assert.ok(![...g.store.values()].some((b) => /^[A-Z][a-z]+ \d+(st|nd|rd|th), \d{4}$/.test(b.string)), "nothing on a daily page");
});

test("findDueReviewCards lists due cards oldest first; a click on the question picture finds its card", async () => {
  const g = fakeGraph();
  const limiter = createWriteLimiter();
  const a = await writeReviewCard(g.env, { parentUid: "cont00001", label: "A", qUrl: "qa.png", aUrl: "aa.png", dueTitle: "December 9th, 2026" }, { limiter });
  const b = await writeReviewCard(g.env, { parentUid: "cont00001", label: "B", qUrl: "qb.png", aUrl: "ab.png", dueTitle: "December 8th, 2026" }, { limiter });
  await writeReviewCard(g.env, { parentUid: "cont00001", label: "C", qUrl: "qc.png", aUrl: "ac.png", dueTitle: "December 20th, 2026" }, { limiter });
  const qOfA = g.tree(a).children[2].uid;
  g.env.host.pullBlock = (uid) => {
    const t = g.tree(uid);
    if (t && uid === qOfA) t.children = [{ uid: "ansA", string: "![](aa.png)" }];
    return t;
  };
  const qOfB = g.tree(b).children[2].uid;
  const pull0 = g.env.host.pullBlock;
  g.env.host.pullBlock = (uid) => {
    const t = pull0(uid);
    if (t && uid === qOfB) t.children = [{ uid: "ansB", string: "![](ab.png)" }];
    return t;
  };
  const due = findDueReviewCards(g.env, { today: DAY });
  assert.deepEqual(due.map((c) => c.uid), [b, a]);
  const img = { getAttribute: () => "qa.png", closest: () => ({ getAttribute: () => qOfA }) };
  assert.equal(resolveClickedReviewCard(g.env, img)?.uid, a);
  const other = { getAttribute: () => "elsewhere.png", closest: () => ({ getAttribute: () => "cont00001" }) };
  assert.equal(resolveClickedReviewCard(g.env, other), null);
});

// ----- the pack: "Make flashcards from masks…" with review on, and the click that opens the review -----

import * as occlusion from "../src/packs/occlusion.js";

test("Make flashcards with Review with Better Tasks writes TODO cards due tomorrow under Flashcards and records them", async () => {
  const g = fakeGraph();
  g.store.get("cont00001").parent = "drw000001";
  g.store.set("drw000001", { uid: "drw000001", string: "{{[[excalidraw]]}}", parent: null, kids: ["cont00001"] });
  const pic = { ...baseElement("pic", "image", 0, 0, 300, 200) };
  let scene = [pic, mask("m1", 10, 10, { frameId: null }), mask("m2", 100, 10, { frameId: null })];
  const forms = [];
  const ed = { app: { state: {} }, drawingUid: "drw000001" };
  const env = {
    ...g.env,
    win: { File: class extends Blob { constructor(parts, name, opts) { super(parts, opts); this.name = name; } } },
    api: { ...g.env.api, file: { upload: async ({ file }) => `![](https://files.example/${file.name})` } },
    host: { ...g.env.host, blockInfo: () => ({ pageTitle: "Heart anatomy" }) },
    need: () => ed, all: () => scene, selectedIds: () => [], toast: () => {}, scripted: () => false,
    form: async (spec) => { forms.push(spec); const v = {}; for (const f of spec.fields) v[f.key] = f.value; return { ...v, review: true }; },
    apply: (_ed, _label, next) => { scene = next(scene); return true; },
    plexus: () => ({ scene: () => ({ exportSvg: async () => '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"></svg>' }) }),
  };
  const rows = occlusion.commands(env, { render: async (svg) => new Blob([svg]) });
  const res = await rows.find((r) => r.id === "make-cards").run({});
  assert.equal(res.made, 2);
  assert.ok(forms[0].fields.some((f) => f.key === "review" && f.label === "Review with Better Tasks"));
  const cards = g.tree("cont00001").children;
  assert.deepEqual(cards.map((c) => c.string), ["{{[[TODO]]}} Review: Heart anatomy", "{{[[TODO]]}} Review: Heart anatomy"]);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  const kids = g.tree(cards[0].uid).children.map((c) => c.string);
  assert.match(kids[0], /^BT_attrDue:: \[\[[A-Z][a-z]+ \d+(st|nd|rd|th), \d{4}\]\]$/);
  assert.ok(kids[0].includes(`, ${tomorrow.getFullYear()}]]`));
  assert.equal(kids[1], "Plexus review:: 0");
  assert.match(kids[2], /question\.png\)$/);
  assert.deepEqual(scene.filter((e) => e.customData?.plexus?.cards).map((e) => e.customData.plexus.cards[0]), cards.map((c) => c.uid));
});

test("setup: a click on a review card's question picture opens the review; unload removes the listener", () => {
  const listeners = new Map();
  const appended = [];
  const el = (tag) => ({
    tagName: tag.toUpperCase(), style: {}, children: [], hidden: false, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
    addEventListener() {}, removeEventListener() {}, append(...c) { this.children.push(...c); }, remove() { this.removed = true; }, focus() {},
    set textContent(v) { this.children = []; this._t = v; }, get textContent() { return this._t ?? ""; },
  });
  const doc = {
    body: { append: (n) => appended.push(n) },
    createElement: el,
    addEventListener: (t, fn) => listeners.set(t, fn),
    removeEventListener: (t) => listeners.delete(t),
  };
  const tree = cardTree();
  const env = {
    doc, toast: () => {},
    host: {
      pullBlock: (uid) => (uid === "card00001" ? tree : uid === "q00000001" ? { uid, string: "![](q.png)", children: tree.children[3].children } : null),
      parentOf: (uid) => (uid === "q00000001" ? { uid: "card00001" } : null),
    },
  };
  const off = occlusion.setup(env);
  let stopped = 0;
  const event = (target) => ({ button: 0, target, preventDefault() {}, stopPropagation() { stopped += 1; } });
  const img = { tagName: "IMG", getAttribute: () => "q.png", closest: (sel) => (sel.includes("plexus-portal") ? null : { getAttribute: () => "q00000001" }) };
  listeners.get("click")(event(img));
  assert.equal(stopped, 1);
  assert.equal(appended.length, 1, "the popover opened");
  listeners.get("click")(event({ tagName: "DIV" }));
  assert.equal(appended.length, 1);
  off();
  assert.equal(listeners.has("click"), false);
  assert.equal(appended[0].removed, true, "unload closes the popover");
});
