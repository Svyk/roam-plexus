import assert from "node:assert/strict";
import test from "node:test";

import * as pack from "../src/packs/lift.js";
import { LOCKED_OUT } from "../src/packs/margin.js";
import { anchorOf, marginOf } from "../src/model/margin.js";
import { clip, fakeRoam } from "./helpers-margin.js";
import { readLinks } from "../src/vendor/margin/core/index.js";

// A made-up sheet printed from a drawing with one clipping of an essay on bridges: A4 (210 x 297 mm) over the scene rectangle
// 0..420 x 0..594 (2 scene px per mm). The clipping (helpers-margin) spans scene 100..500 x 50..250, page fractions FRAC.
const clipEl = clip("clip1");
const fr = (x, y, w, h) => ({ x: x / 210, y: y / 297, w: w / 210, h: h / 297 });
const pt = (x, y) => ({ x: x / 210, y: y / 297 });
const line = (x0, y0, x1, y1) => ({ color: "#202020", width: 0.5, points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }] });
// Strokes: 0 the note's writing, 1 an arrow to highlight 0, 2 a line to highlight 1, 3 an arrow to highlight 2 (below the clipping).
const strokes = [line(150, 200, 190, 202), line(150, 198, 95, 55), line(160, 198, 150, 77), line(170, 208, 60, 252)];
const highlights = [{ color: "yellow", ...fr(80, 50, 30, 5) }, { color: "green", ...fr(130, 70, 40, 5) }, { color: "yellow", ...fr(40, 250, 40, 6) }];
const hlMark = (id, i) => ({ id, kind: "highlight", color: highlights[i].color, box: { ...highlights[i] }, strokes: [], highlights: [i], lines: [] });
const arrowMark = (id, s, to, headless = false) => ({
  id, kind: "arrow", color: "#202020", box: fr(40, 50, 150, 160), strokes: [s], highlights: [], lines: [],
  tail: pt(strokes[s].points[0].x, strokes[s].points[0].y), head: pt(strokes[s].points[1].x, strokes[s].points[1].y), from: "n1", to, linksNote: "n1", headless,
});
const marks = (anchors, extra) => [
  hlMark("h1", 0), hlMark("h2", 1), hlMark("h3", 2),
  { id: "n1", kind: "note", color: "#202020", box: fr(150, 195, 45, 12), strokes: [0], highlights: [], lines: [], anchor: anchors[0]?.mark ?? null, anchors },
  ...extra,
];
const TWO = { anchors: [{ mark: "h1", via: "arrow", by: "a1" }, { mark: "h2", via: "line", by: "l2" }], extra: [arrowMark("a1", 1, "h1"), arrowMark("l2", 2, "h2", true)] };
const PLAIN = { anchors: [{ mark: "h3", via: "arrow", by: "a3" }], extra: [arrowMark("a3", 3, "h3")] };

function fake({ shape = TWO, scene = null, record = null, failNotes = false, failHighlights = false, lock = "free", applyOk = true, margin = fakeRoam() } = {}) {
  const rec = record ?? { uid: "rec000001", id: 100, kind: "excalidraw", usable: true, drawingUid: "drawing01", sceneRect: { x: 0, y: 0, w: 420, h: 594 }, w: 210, h: 297, paper: "a4", made: 1, lifted: [] };
  const log = { order: [], toasts: [], applied: [], creates: [], updates: [], uploads: [], dialogs: [], refreshed: [] };
  let elements = scene ?? [clipEl];
  const ed = { app: { state: {} }, drawingUid: "drawing01" };
  let n = 0;
  const env = {
    doc: {}, win: {}, scripted: () => false, editor: () => ed, need: () => ed,
    toast: (m) => log.toasts.push(m),
    newId: () => `id${++n}`,
    live: () => elements,
    apply: (_e, label, fn, opts) => {
      if (!applyOk) return false;
      elements = fn(elements);
      log.order.push("apply");
      log.applied.push({ label, opts });
      return true;
    },
    measure: (t, fs) => String(t).length * fs * 0.5,
    settings: () => ({ liftKeepPhotos: true }),
  };
  let u = 0;
  const notLanded = new Set();
  const roam = {
    clip: { pdfUrl: () => "https://x/p.pdf" },
    records: () => [rec],
    record: () => rec,
    generateUid: () => `gen${String(++u).padStart(6, "0")}`,
    authorTitle: () => "Reader",
    today: () => "December 15th, 2026",
    homePage: () => ({ pageUid: "home00001", tree: [], pageAttrs: { contentHash: "H" } }),
    // failHighlights: true fails the whole call; a function throws for the op it refuses, after the ops before it landed.
    writeOps: async (ops) => {
      if (failHighlights === true) { for (const op of ops) notLanded.add(op.uid); throw new Error("offline"); }
      for (const [i, op] of ops.entries()) {
        try { if (failHighlights) failHighlights(op); } catch (error) { for (const o of ops.slice(i)) notLanded.add(o.uid); throw error; }
        log.creates.push(op);
      }
      log.order.push("highlights");
    },
    blockExists: (uid) => !notLanded.has(uid),
    writeLifted: async (uid, lifted) => { log.updates.push({ uid, lifted }); rec.lifted = lifted; },
    upload: async () => { log.uploads.push(1); return "https://x/photo.jpg"; },
    addChild: async () => {},
  };
  const run = (margin.roam.baseRun ??= margin.roam.run);
  margin.roam.run = async (ops) => {
    if (failNotes && ops.some((o) => o.op === "create")) throw new Error("offline");
    log.order.push(ops.every((o) => o.op === "delete") ? "take-back" : "links");
    return run(ops);
  };
  const createBlock = (margin.roam.baseCreate ??= margin.roam.createBlock);
  margin.roam.createBlock = async (...a) => { log.order.push("note"); return createBlock(...a); };
  const locks = lock === "none" ? undefined : { request: async (name, opts, fn) => { log.lockName = name; return fn(lock === "busy" ? null : { name }); } };
  const deps = {
    roam, margin: margin.roam, locks,
    decode: async () => ({ data: new Uint8ClampedArray(4), width: 1000, height: 800 }),
    photoUrl: () => "blob:x", revoke: () => {},
    lift: async (_image, opts) => {
      await opts.renderOriginal(100, 100, { marked: true, codeOk: true, sheetId: 100 });
      return { ok: true, reason: "", marked: true, sheetId: 100, codeOk: true, sheet: { w: 210, h: 297 }, corners: [], H: [1, 0, 0, 0, 1, 0, 0, 0, 1], strokes, highlights, marks: marks(shape.anchors, shape.extra) };
    },
    renderOriginal: async (_e, _r, w, h) => ({ data: new Uint8ClampedArray(4), width: w, height: h }),
    openDialog: (opts) => { const d = { opts, views: [], setView(v) { this.views.push(v); }, close() {} }; log.dialogs.push(d); return d; },
    pdf: {
      open: async () => ({ pdf: {}, close: async () => {} }),
      readPage: async () => ({ view: { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }, items: [{ str: "Arches", width: 40, height: 10, transform: [10, 0, 0, 10, 80, 620] }] }),
    },
    refresh: async (ids) => { log.order.push("refresh"); log.refreshed.push(ids); },
    now: () => Date.UTC(2026, 11, 15, 12),
  };
  return { env, deps, log, rec, margin, scene: () => elements };
}
const values = (over = {}) => ({ toggles: { pen: true, highlighter: true, other: true }, strength: 50, sheet: "", corners: null, notes: ["Arches carry load by compression"], ...over });
const lift = async (t, over) => {
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  return t.log.dialogs.at(-1).opts.onApply(values(over));
};
const liveOf = (t) => t.scene().filter((e) => !e.isDeleted);
const noteBlockOf = (t) => {
  const notes = t.margin.tree.get("drawing01").children.find((c) => t.margin.tree.get(c).string === "Notes");
  return notes ? t.margin.tree.get(notes).children : [];
};

test("Apply: a note with two highlight links becomes a block under Notes with its links, and one scene change draws note, anchors and arrows", async () => {
  const t = fake();
  await lift(t, { links: { n1: [{ mark: "h1", label: "supports" }, { mark: "h2", label: "" }] } });
  assert.deepEqual(t.log.order, ["highlights", "note", "links", "apply", "refresh"], "graph writes first, then one scene change, then the clip refresh");
  assert.equal(t.log.lockName, "plexus:g:drawing01", "under the drawing lock");
  assert.equal(t.log.applied.length, 1);
  assert.equal(t.log.applied[0].label, "Lift photo");
  const hlUids = t.log.creates.filter((c) => c.props).map((c) => c.uid);
  assert.equal(hlUids.length, 2, "the two highlights on the clipping are written; the third is a band");
  const [noteUid] = noteBlockOf(t);
  assert.ok(noteUid);
  assert.equal(t.margin.tree.get(noteUid).string, "Arches carry load by compression");
  const links = readLinks(t.margin.node(noteUid));
  assert.deepEqual(links.map((l) => l.label), ["supports", "about"]);
  assert.ok(links.every((l) => hlUids.includes(l.target)));
  const live = liveOf(t);
  const text = live.find((e) => e.type === "text" && e.link === `((${noteUid}))`);
  assert.ok(text, "the note's text is tied to its block");
  assert.ok(live.some((e) => e.type === "freedraw" && e.groupIds[0] === text.groupIds[0]), "its ink is grouped with it");
  const anchors = live.filter((e) => anchorOf(e));
  assert.deepEqual(anchors.map((a) => anchorOf(a).uid).sort(), links.map((l) => l.target).sort());
  const arrows = live.filter((e) => marginOf(e));
  assert.equal(arrows.length, 2);
  for (const a of arrows) {
    assert.equal(a.startBinding.elementId, text.id);
    assert.ok(anchors.some((x) => x.id === a.endBinding.elementId));
    assert.equal(a.customData.plexus.lift.layer, "arrow");
    assert.equal(a.customData.plexus.lift.fp.k, "a", "each margin arrow carries the fingerprint of the arrow on paper");
  }
  assert.deepEqual(arrows.map((a) => marginOf(a).label).sort(), ["about", "supports"]);
  assert.ok(t.log.toasts.some((m) => /1 note, 2 links/.test(m)));
});

test("an anchor that is not a highlight: the note block has no attribute, the arrow is plain", async () => {
  const t = fake({ shape: PLAIN });
  await lift(t);
  const [noteUid] = noteBlockOf(t);
  assert.equal(t.margin.node(noteUid).children.length, 0);
  const live = liveOf(t);
  assert.equal(live.filter((e) => marginOf(e)).length, 0);
  const text = live.find((e) => e.type === "text" && e.link === `((${noteUid}))`);
  assert.equal(live.filter((e) => e.type === "arrow" && e.startBinding?.elementId === text.id).length, 1);
  assert.ok(t.log.toasts.some((m) => /1 note, 0 links/.test(m)));
});

test("lifting the same photo twice adds nothing: no note block, no link, no highlight, no scene change", async () => {
  const t = fake();
  await lift(t);
  const blocks = noteBlockOf(t).length;
  const creates = t.log.creates.length;
  const again = fake({ scene: t.scene(), record: t.rec, margin: t.margin });
  await assert.rejects(lift(again), /Nothing new to lift/);
  assert.equal(noteBlockOf(again).length, blocks);
  assert.equal(again.log.creates.length, 0);
  assert.equal(again.log.applied.length, 0);
  assert.equal(creates > 0, true);
});

test("a failed note write draws nothing, takes the new note block back out, keeps the landed highlights, and a retry links to them", async () => {
  const t = fake({ failNotes: true });
  await assert.rejects(lift(t), new RegExp(pack.GRAPH_FAILED));
  assert.equal(t.log.applied.length, 0, "no half-made arrows: the canvas is not changed");
  assert.deepEqual(noteBlockOf(t), [], "the note block made by this Apply is gone");
  assert.ok(t.log.order.includes("take-back"));
  assert.equal(t.log.uploads.length, 0);
  assert.equal(t.log.updates.length, 1, "the highlights that landed are recorded with their uids");
  const landed = t.log.updates[0].lifted.map((f) => f.uid);
  assert.equal(landed.length, 2);
  const retry = fake({ scene: t.scene(), record: t.rec, margin: t.margin });
  await lift(retry);
  assert.equal(retry.log.creates.filter((c) => c.props).length, 0, "the highlights are not written twice");
  const [noteUid] = noteBlockOf(retry);
  assert.ok(readLinks(retry.margin.node(noteUid)).every((l) => landed.includes(l.target)));
  assert.equal(liveOf(retry).filter((e) => marginOf(e)).length, 2);
});

test("a failed highlight write draws nothing and writes no note", async () => {
  const t = fake({ failHighlights: true });
  await assert.rejects(lift(t), new RegExp(pack.GRAPH_FAILED));
  assert.equal(t.log.applied.length, 0);
  assert.deepEqual(noteBlockOf(t), []);
  assert.equal(t.log.updates.length, 0);
});

test("a highlight batch that fails on its second highlight records the first, and Apply again leaves exactly two highlight blocks", async () => {
  let armed = true;
  let seen = 0;
  const t = fake({ failHighlights: (op) => { if (op.props && armed && ++seen === 2) { armed = false; throw new Error("offline"); } } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const dialog = t.log.dialogs.at(-1);
  await assert.rejects(() => dialog.opts.onApply(values()), new RegExp(pack.GRAPH_FAILED));
  const first = t.log.creates.filter((c) => c.props).map((c) => c.uid);
  assert.equal(first.length, 1);
  assert.deepEqual(t.rec.lifted.map((f) => f.uid), first, "the highlight that landed is in the sheet record");
  await dialog.opts.onApply(values());
  const all = t.log.creates.filter((c) => c.props);
  assert.equal(all.length, 2, "two highlights on the sheet, two highlight blocks");
  assert.equal(new Set(all.map((c) => c.uid)).size, 2);
});

test("a scene change that does not happen takes the note blocks back out", async () => {
  const t = fake({ applyOk: false });
  await assert.rejects(lift(t), /taken back out of the graph/);
  assert.deepEqual(noteBlockOf(t), []);
});

test("the drawing busy in another window: nothing is written or drawn", async () => {
  const t = fake({ lock: "busy" });
  await assert.rejects(lift(t), new RegExp(LOCKED_OUT));
  assert.equal(t.log.creates.length, 0);
  assert.deepEqual(noteBlockOf(t), []);
  assert.equal(t.log.applied.length, 0);
});

test("a bad label refuses the Apply before any write", async () => {
  const t = fake();
  await assert.rejects(lift(t, { links: { n1: [{ mark: "h1", label: "see: also" }] } }), /has a colon/);
  assert.equal(t.log.creates.length, 0);
  assert.equal(t.log.applied.length, 0);
});

test("preview: the dialog lists each note's links with a label, says what Apply writes, and writes nothing before Apply", async () => {
  const t = fake();
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const d = t.log.dialogs[0];
  const notesView = d.views.find((v) => v.notes !== undefined).notes;
  assert.deepEqual(notesView.map((n) => [n.id, n.links.map((l) => [l.mark, l.words, l.label, l.on])]), [
    ["n1", [["h1", "Highlight (arrow)", "about", true], ["h2", "Highlight (line)", "about", true]]],
  ]);
  assert.equal(d.opts.checkLabel("see: also"), "Label “see: also” has a colon");
  assert.equal(d.opts.checkLabel(""), "", "a blank label is the default");
  assert.equal(d.opts.checkLabel("quote"), "Label “quote” is a reserved name");
  // Nothing typed yet: the note is blank and nothing would go to the graph.
  assert.deepEqual(d.views.at(-1).linkHints, [["Type the note to link it", "Type the note to link it"]]);
  d.opts.onChange(values({ links: { n1: [{ mark: "h1", on: true, label: "supports" }, { mark: "h2", on: true, label: "" }] } }), "notes");
  let view = d.views.at(-1);
  assert.match(view.message, /To the graph: 1 note, 2 links$/);
  assert.match(view.message, /2 arrows/);
  assert.deepEqual(view.linkHints, [["Writes supports:: ((highlight)) under the note", "Writes about:: ((highlight)) under the note"]]);
  d.opts.onChange(values({ links: { n1: [{ mark: "h1", on: true, label: "supports" }, { mark: "h2", on: false, label: "" }] } }), "links");
  view = d.views.at(-1);
  assert.match(view.message, /To the graph: 1 note, 1 link$/);
  assert.equal(view.linkHints[0][1], "Left out: not linked");
  assert.equal(t.log.creates.length, 0);
  assert.deepEqual(noteBlockOf(t), []);
  assert.equal(t.log.applied.length, 0);
  // Apply uses the ticks and labels the dialog last had.
  await d.opts.onApply(values({ links: { n1: [{ mark: "h1", on: true, label: "supports" }, { mark: "h2", on: false, label: "" }] } }));
  const [noteUid] = noteBlockOf(t);
  assert.deepEqual(readLinks(t.margin.node(noteUid)).map((l) => l.label), ["supports"]);
});

test("preview: a link that is not a highlight says it is an arrow only", async () => {
  const t = fake({ shape: PLAIN });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const d = t.log.dialogs[0];
  d.opts.onChange(values(), "notes");
  const view = d.views.at(-1);
  assert.deepEqual(view.linkHints, [["Not a highlight in a clipping: an arrow only, nothing in the graph"]]);
  assert.match(view.message, /To the graph: 1 note, 0 links$/);
});

test("preview: ticks and labels typed before a re-lift are kept by note and mark", async () => {
  const t = fake();
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const d = t.log.dialogs[0];
  d.opts.onChange(values({ links: { n1: [{ mark: "h1", on: false, label: "" }, { mark: "h2", on: true, label: "questions" }] } }), "links");
  d.opts.onChange(values({ strength: 70, links: { n1: [{ mark: "h1", on: false, label: "" }, { mark: "h2", on: true, label: "questions" }] } }), "strength");
  await new Promise((r) => setTimeout(r, 5));
  const views = d.views.filter((v) => v.notes !== undefined);
  assert.equal(views.length, 2);
  assert.deepEqual(views.at(-1).notes[0].links.map((l) => [l.on, l.label]), [[false, ""], [true, "questions"]]);
});
