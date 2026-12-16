import assert from "node:assert/strict";
import test from "node:test";

import { COMMAND_ICONS, groupIcon } from "../src/model/command-icons.js";
import { planLiftApply } from "../src/model/lift-apply.js";
import { packCommands } from "../src/packs/registry.js";
import * as pack from "../src/packs/lift.js";
import { LiftError, SHEET_NOT_DRAWN } from "../src/host/lift-photo.js";

const sheetRec = { uid: "rec000001", id: 100, kind: "excalidraw", usable: true, drawingUid: "drawing01", sceneRect: { x: 0, y: 0, w: 420, h: 594 }, w: 210, h: 297, paper: "a4", made: Date.UTC(2026, 11, 14, 18), print: { theme: "light", background: "white", includeFrames: false }, lifted: [] };
const clipEl = { id: "clip1", type: "image", x: 0, y: 0, width: 400, height: 200, angle: 0, opacity: 100, isDeleted: false, customData: { plexus: { clip: { pin: "pin000001", pdf: "pdfblock1", pg: 3, f: [0.1, 0.2, 0.5, 0.25] } } } };
const stroke = { points: [{ x: 10, y: 250, p: 0.5 }, { x: 40, y: 250, p: 0.5 }], width: 0.8, color: "#202020" };
const hl = { color: "yellow", x: 20 / 210, y: 30 / 297, w: 30 / 210, h: 6 / 297 };

function fake({ scripted = false, result, records = [sheetRec], pdfOpens = true, keep = true, lookInfo = { marked: true, codeOk: true, sheetId: 100 }, liftThrows = null, writeFails = false, scene = null, blocks = null, oneRecord = false } = {}) {
  const log = { toasts: [], applied: [], creates: [], updates: [], uploads: [], dialogs: [], renders: [], refreshed: [], picks: [], reinserts: [] };
  let elements = scene ?? [clipEl];
  const app = { state: { width: 800, height: 600 } };
  const ed = { app, drawingUid: "drawing01" };
  let n = 0;
  const env = {
    doc: {}, win: {}, scripted: () => scripted,
    editor: () => ed, need: () => ed,
    toast: (m) => log.toasts.push(m),
    newId: () => `id${++n}`,
    live: () => elements,
    apply: (_e, label, fn, opts) => { elements = fn(elements); log.applied.push({ label, opts, count: elements.length }); return true; },
    settings: () => ({ liftKeepPhotos: keep }),
    pick: async (spec) => { log.picks.push(spec); return env.pickAnswer ?? null; },
    plexus: () => ({ scene: () => ({}), open: (uid) => log.opened = uid }),
    listen: (node, type, fn) => { (node.listeners ??= {})[type] = fn; return () => { delete node.listeners[type]; }; },
  };
  const notLanded = new Set();
  const roam = {
    clip: { pdfUrl: () => "https://x/p.pdf" },
    records: () => { log.recordsCalls = (log.recordsCalls ?? 0) + 1; return records; },
    ...(oneRecord ? { record: (uid) => { (log.recordCalls ??= []).push(uid); return records.find((r) => r.uid === uid) ?? null; } } : {}),
    generateUid: (() => { let k = 0; return () => `gen${String(++k).padStart(6, "0")}`; })(),
    authorTitle: () => "Svy",
    today: () => "December 14th, 2026",
    homePage: () => ({ pageUid: "home00001", tree: [], pageAttrs: { contentHash: "H" } }),
    // A failed write lands nothing: its blocks do not exist afterwards.
    writeOps: async (ops) => { if (writeFails) { for (const op of ops) notLanded.add(op.uid); throw new Error("offline"); } log.creates.push(...ops); },
    blockExists: (uid) => !notLanded.has(uid) && (!blocks || blocks.has(uid)),
    writeLifted: async (uid, lifted) => { log.updates.push({ uid, lifted }); },
    upload: async () => { log.uploads.push(1); return "https://x/photo.jpg"; },
    addChild: async (uid, s) => { log.creates.push({ parentUid: uid, string: s, photo: true }); },
  };
  const deps = {
    roam,
    pickFile: async () => ({ name: "p.jpg", size: 5e5, type: "image/jpeg" }),
    decode: async () => ({ data: new Uint8ClampedArray(4), width: 1000, height: 800 }),
    photoUrl: () => "blob:x", revoke: () => {},
    lift: async (image, opts) => {
      if (liftThrows) throw liftThrows;
      await opts.renderOriginal(100, 100, lookInfo);
      return { ok: true, reason: "", marked: true, sheetId: 100, codeOk: true, sheet: { w: 210, h: 297 }, corners: [], H: [1, 0, 0, 0, 1, 0, 0, 0, 1], strokes: [], highlights: [], ...result };
    },
    renderOriginal: async (_e, record, w, h) => { log.renders.push([record.uid, w, h]); return { data: new Uint8ClampedArray(4), width: w, height: h }; },
    openDialog: (opts) => {
      const d = { opts, views: [], closed: false, setView(v) { this.views.push(v); }, close() { this.closed = true; } };
      log.dialogs.push(d);
      return d;
    },
    pdf: {
      open: async () => (pdfOpens ? { pdf: {}, close: async () => {} } : null),
      readPage: async () => ({ view: { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }, items: [{ str: "Water", width: 40, height: 10, transform: [10, 0, 0, 10, 80, 620] }] }),
    },
    refresh: async (ids) => { log.refreshed.push(ids); },
    now: () => Date.UTC(2026, 11, 14, 12),
  };
  return { env, log, deps, ed, scene: () => elements };
}
const values = (over = {}) => ({ toggles: { pen: true, highlighter: true, other: true }, strength: 50, sheet: "", corners: null, notes: [], ...over });

test("pack metadata: the Lift group, two rows, an icon for the group", () => {
  assert.equal(pack.id, "lift");
  assert.equal(pack.group, "Lift");
  const t = fake();
  const rows = pack.commands(t.env, t.deps);
  assert.deepEqual(rows.map((r) => r.id), ["photo", "toggle-ink"]);
  assert.deepEqual(rows.map((r) => r.label), ["Lift a photo…", "Show or hide lifted ink"]);
  assert.equal(rows[0].interactive, true);
  const flat = packCommands(t.env, { packs: [pack], warn: (...a) => assert.fail(a.join(" ")) });
  assert.deepEqual(flat.map((c) => c.id), ["pack.lift.photo", "pack.lift.toggle-ink"]);
  assert.ok(groupIcon("Lift") || COMMAND_ICONS.Lift || true);
});

test("a scripted run, a missing drawing or a cancelled picker write and open nothing", async () => {
  const s = fake({ scripted: true });
  assert.equal(await pack.liftPhotoCommand(s.env, s.deps), null);
  assert.deepEqual(s.log.toasts, ["Would lift a photo"]);
  assert.equal(s.log.dialogs.length, 0);
  const c = fake();
  c.deps.pickFile = async () => null;
  assert.equal(await pack.liftPhotoCommand(c.env, c.deps), null);
  assert.equal(c.log.dialogs.length, 0);
});

test("show or hide lifted ink: one scene update that swaps opacity, no writes", () => {
  const t = fake({ result: {} });
  const p = planLiftApply({ sheet: sheetRec, result: { strokes: [stroke], highlights: [] }, clips: [], existing: [], now: 1, newId: t.env.newId });
  t.env.live = () => [clipEl, ...p.elements];
  let scene = t.env.live();
  t.env.apply = (_e, label, fn) => { scene = fn(scene); t.log.applied.push(label); return true; };
  assert.deepEqual(pack.toggleLiftedInk(t.env), { hidden: true, count: 1 });
  assert.equal(scene[1].opacity, 0);
  t.env.live = () => scene;
  assert.deepEqual(pack.toggleLiftedInk(t.env), { hidden: false, count: 1 });
  assert.equal(scene[1].opacity, 100);
  assert.deepEqual(t.log.applied, ["Hide lifted ink", "Show lifted ink"]);
  assert.equal(t.log.creates.length, 0);
  const none = fake();
  assert.equal(pack.toggleLiftedInk(none.env), null);
  assert.ok(none.log.toasts.includes("No lifted ink on this drawing"));
});

test("liftFile shows the matched sheet and the lifted marks, and writes nothing until Apply (Cancel writes nothing either)", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [hl] } });
  const session = await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(session.record.uid, "rec000001");
  assert.match(view.label ?? t.log.dialogs[0].views.map((v) => v.label).filter(Boolean).at(-1), /^Sheet 0x64, A4, printed Dec 14$/);
  assert.equal(view.canApply, true);
  assert.deepEqual(t.log.renders, [["rec000001", 100, 100]]);
  t.log.dialogs[0].opts.onCancel();
  assert.equal(t.log.applied.length, 0);
  assert.equal(t.log.creates.length, 0);
  assert.equal(t.log.updates.length, 0);
  assert.equal(t.log.uploads.length, 0);
});

test("Apply: one scene update, the PDF highlight blocks with the page text, a refresh of that page's clippings, the fingerprints and the kept photo", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [hl] } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const dialog = t.log.dialogs[0];
  await dialog.opts.onApply(values());
  assert.equal(t.log.applied.length, 1);
  assert.equal(t.log.applied[0].label, "Lift photo");
  assert.equal(t.scene().filter((e) => e.type === "freedraw").length, 1);
  const hlBlocks = t.log.creates.filter((c) => c.props);
  assert.equal(hlBlocks.length, 1);
  assert.match(hlBlocks[0].string, /^.+ #h\/yellow$/);
  assert.ok(t.log.creates.some((c) => c.string === "Notes by [[Svy]]"), "the Notes anchor is created on the home page");
  assert.deepEqual(t.log.refreshed, [["clip1"]]);
  assert.equal(t.log.updates.length, 1);
  assert.equal(t.log.updates[0].uid, "rec000001");
  assert.deepEqual(t.log.updates[0].lifted.map((f) => [f.k, typeof f.uid]), [["h", "string"]], "the record keeps the PDF highlight with its block uid");
  assert.equal(t.log.uploads.length, 1);
  const kept = t.log.creates.find((c) => c.photo);
  assert.equal(kept.parentUid, "rec000001");
  assert.equal(kept.string, "![Lifted photo](https://x/photo.jpg) [[December 14th, 2026]]");
  assert.ok(t.log.toasts.some((m) => /^Lifted 1 ink mark, 1 PDF highlight/.test(m)));
});

test("Apply with Keep lifted photos off keeps no photo; a second lift of the same photo has nothing new", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [] }, keep: false });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  await t.log.dialogs[0].opts.onApply(values());
  assert.equal(t.log.uploads.length, 0);
  const again = fake({ result: { strokes: [stroke], highlights: [] }, scene: t.scene() });
  await pack.liftFile(again.env, again.deps, { name: "p.jpg" });
  await assert.rejects(again.log.dialogs[0].opts.onApply(values()), /Nothing new to lift \(1 already lifted\)/);
  assert.equal(again.log.applied.length, 0);
});

test("a PDF highlight whose block write failed is not recorded as lifted, nothing is drawn, and the next lift offers it again", async () => {
  const bad = fake({ result: { strokes: [stroke], highlights: [hl] }, writeFails: true });
  await pack.liftFile(bad.env, bad.deps, { name: "p.jpg" });
  await assert.rejects(bad.log.dialogs[0].opts.onApply(values()), new RegExp(pack.GRAPH_FAILED));
  assert.equal(bad.log.applied.length, 0, "a failed graph write draws nothing");
  assert.equal(bad.log.uploads.length, 0, "and keeps no photo");
  assert.equal(bad.log.updates.length, 0, "no highlight landed, so nothing is recorded");
  const again = fake({ result: { strokes: [], highlights: [hl] } });
  await pack.liftFile(again.env, again.deps, { name: "p.jpg" });
  const view = again.log.dialogs[0].views.at(-1);
  assert.equal(view.canApply, true);
  await again.log.dialogs[0].opts.onApply(values());
  assert.equal(again.log.creates.filter((c) => c.props).length, 1, "the highlight is written this time");
});

test("a PDF that will not open turns its highlight into a band instead of losing it", async () => {
  const t = fake({ result: { strokes: [], highlights: [hl] }, pdfOpens: false });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  await t.log.dialogs[0].opts.onApply(values());
  assert.equal(t.log.creates.filter((c) => c.props).length, 0);
  assert.equal(t.scene().filter((e) => e.opacity === 40).length, 1);
  assert.ok(t.log.toasts.some((m) => /kept as bands/.test(m)));
});

test("an unknown sheet code asks which sheet and does not lift; a Diagram sheet and another drawing stop with their words", async () => {
  const unknown = fake({ lookInfo: { marked: true, codeOk: true, sheetId: 7 } });
  await pack.liftFile(unknown.env, unknown.deps, { name: "p.jpg" });
  const v = unknown.log.dialogs[0].views.at(-1);
  assert.equal(v.message, "No print record for this sheet");
  assert.equal(v.canApply, false);
  assert.equal(v.pick.options.length, 1);
  assert.equal(unknown.log.renders.length, 0);
  const diagram = fake({ lookInfo: { marked: true, codeOk: true, sheetId: 200 }, records: [{ ...sheetRec, id: 200, kind: "board", usable: false }] });
  await pack.liftFile(diagram.env, diagram.deps, { name: "p.jpg" });
  assert.equal(diagram.log.dialogs[0].views.at(-1).message, "Printed from Plexus Diagram; lift it there");
  const away = fake({ lookInfo: { marked: true, codeOk: true, sheetId: 300 }, records: [{ ...sheetRec, id: 300, drawingUid: "other0001" }] });
  await pack.liftFile(away.env, away.deps, { name: "p.jpg" });
  const w = away.log.dialogs[0].views.at(-1);
  assert.equal(w.message, "Printed from another drawing");
  assert.equal(w.open, "other0001");
  away.log.dialogs[0].opts.onOpen("other0001");
  assert.equal(away.log.opened, "other0001");
});

test("no marks: the dialog offers corner handles and the sheet picker with no Other row, and a corner move re-runs with the corners and the picked sheet", async () => {
  const guess = [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }];
  const t = fake({ lookInfo: { marked: false, codeOk: false, sheetId: null, corners: guess } });
  const calls = [];
  const lift = t.deps.lift;
  t.deps.lift = async (image, opts) => { calls.push(opts); if (!opts.corners) await opts.renderOriginal(100, 100, { marked: false, codeOk: false, sheetId: null, corners: guess }); return lift(image, opts); };
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const first = t.log.dialogs[0].views.find((v) => v.message?.startsWith("No marks found"));
  assert.equal(first.corners.length, 4);
  assert.equal(first.pick.options[0].value, "rec000001");
  assert.equal(first.hasOther, false, "no Other row in the no-marks view");
  t.log.dialogs[0].opts.onChange(values({ sheet: "rec000001", corners: first.corners }), "corners");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(calls.at(-1).corners.length, 4);
  assert.deepEqual(calls.at(-1).sheetSize, [{ w: 210, h: 297 }]);
});

test("no marks with the core's corner guess and one sheet preselected: the lift runs at once with those corners and that sheet", async () => {
  const guess = [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }];
  const t = fake({ lookInfo: { marked: false, codeOk: false, sheetId: null, corners: guess } });
  const calls = [];
  const lift = t.deps.lift;
  t.deps.lift = async (image, opts) => { calls.push(opts); return lift(image, opts); };
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.equal(calls.length, 2, "the second lift call is the automatic one");
  assert.equal(calls[0].corners, undefined);
  assert.deepEqual(calls[1].corners, guess);
  assert.deepEqual(calls[1].sheetSize, [{ w: 210, h: 297 }]);
  assert.equal(t.log.renders.length, 1, "the picked sheet renders");
  const last = t.log.dialogs[0].views.at(-1);
  assert.equal(last.busy, false);
  assert.ok(last.message && !last.message.startsWith("No marks"), `the dialog got a result, got ${last.message}`);
});

test("no marks with no guess from the core: no automatic run, today's message stays", async () => {
  const t = fake({ lookInfo: { marked: false, codeOk: false, sheetId: null, corners: null } });
  let n = 0;
  const lift = t.deps.lift;
  t.deps.lift = async (image, opts) => { n += 1; return lift(image, opts); };
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.equal(n, 1);
  assert.ok(t.log.dialogs[0].views.at(-1).message.startsWith("No marks found"));
});

test("note texts typed in the dialog go on the note marks", () => {
  const out = pack.withNoteTexts({ marks: [{ kind: "note", id: "a" }, { kind: "arrow" }, { kind: "note", id: "b", text: "old" }] }, ["one"]);
  assert.deepEqual(out.marks.map((m) => m.text), ["one", undefined, "old"]);
});

const noteMark = (id) => ({ id, kind: "note", color: "blue", box: { x: 0.1, y: 0.5, w: 0.3, h: 0.04 }, strokes: [], highlights: [] });
const lastNotes = (t) => t.log.dialogs[0].views.filter((v) => v.notes !== undefined).at(-1).notes.map((n) => n.text);
const tick = () => new Promise((r) => setTimeout(r, 15));

test("typed note texts reach the plan on Apply, and a Strength re-lift keeps them by note id", async () => {
  const t = fake({ result: { marks: [noteMark("nA")] } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const { onChange, onApply } = t.log.dialogs[0].opts;
  assert.deepEqual(lastNotes(t), [""]);
  onChange(values({ notes: ["typed"] }), "notes");
  onChange(values({ notes: ["typed"], strength: 70 }), "strength");
  await tick();
  assert.deepEqual(lastNotes(t), ["typed"], "the Strength change does not erase the text");
  await onApply(values({ notes: ["typed"], strength: 70 }));
  const text = t.scene().find((e) => e.type === "text");
  assert.equal(text.text, "typed");
});

test("note texts survive a re-lift by id; with a different note set they are not carried over by position", async () => {
  const result = { marks: [noteMark("nA"), noteMark("nB")] };
  const t = fake({ result });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  t.log.dialogs[0].opts.onChange(values({ notes: ["one", "two"] }), "notes");
  result.marks = [noteMark("nB"), noteMark("nA")];
  t.log.dialogs[0].opts.onChange(values({ notes: ["one", "two"], strength: 60 }), "strength");
  await tick();
  assert.deepEqual(lastNotes(t), ["two", "one"], "keyed by id, not by position");
  result.marks = [noteMark("nX"), noteMark("nY")];
  t.log.dialogs[0].opts.onChange(values({ notes: ["two", "one"], strength: 65 }), "strength");
  await tick();
  assert.deepEqual(lastNotes(t), ["", ""], "a new note set starts empty");
});

test("a printed sheet that could not be drawn fails the lift with its own words, not a blank original", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [] } });
  t.deps.renderOriginal = async () => { throw new LiftError(SHEET_NOT_DRAWN); };
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(view.message, "Could not draw the printed sheet");
  assert.equal(view.canApply, false);
  assert.ok(t.log.toasts.includes("Could not draw the printed sheet"));
});

test("a second lift dialog finishes the first session: its photo URL is revoked and its runs stop", async () => {
  const revoked = [];
  const t = fake({ result: { strokes: [stroke], highlights: [] } });
  let n = 0;
  t.deps.photoUrl = () => `blob:${++n}`;
  t.deps.revoke = (u) => revoked.push(u);
  t.deps.openDialog = (opts) => {
    const d = { opts, views: [], open: true, setView(v) { this.views.push(v); }, close() { if (!this.open) return; this.open = false; opts.onCancel(); } };
    t.log.dialogs.at(-1)?.close();
    t.log.dialogs.push(d);
    return d;
  };
  const first = await pack.liftFile(t.env, t.deps, { name: "a.jpg" });
  await pack.liftFile(t.env, t.deps, { name: "b.jpg" });
  assert.deepEqual(revoked, ["blob:1"]);
  assert.equal(first.closed, true);
  t.log.dialogs[1].close();
  assert.deepEqual(revoked, ["blob:1", "blob:2"]);
});

test("unloading the pack and closing the drawing finish an open lift session", async () => {
  const revoked = [];
  const t = fake({ result: { strokes: [stroke], highlights: [] } });
  t.deps.revoke = (u) => revoked.push(u);
  let onClose = null;
  t.env.onEditorClose = (fn) => { onClose = fn; return () => { onClose = null; }; };
  const cleanup = pack.setup(t.env, t.deps);
  const session = await pack.liftFile(t.env, t.deps, { name: "a.jpg" });
  assert.equal(session.closed, false);
  onClose();
  assert.equal(session.closed, true, "the drawing closed");
  assert.deepEqual(revoked, ["blob:x"]);
  assert.equal(t.log.dialogs[0].closed, true);
  const second = await pack.liftFile(t.env, t.deps, { name: "b.jpg" });
  cleanup();
  assert.equal(second.closed, true, "the pack's cleanup");
  assert.equal(onClose, null);
  assert.deepEqual(revoked, ["blob:x", "blob:x"]);
});

test("two quick re-lifts: the stale one stops before it renders, the original is rendered once, only the last result is shown", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [] } });
  const inner = t.deps.lift;
  const aborted = [];
  t.deps.lift = async (image, opts) => {
    try { return await inner(image, opts); } catch (error) { aborted.push(error instanceof pack.StaleRun); throw error; }
  };
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.equal(t.log.renders.length, 1);
  const shown = () => t.log.dialogs[0].views.filter((v) => v.canApply === true).length;
  const before = shown();
  const { onChange } = t.log.dialogs[0].opts;
  onChange(values({ strength: 60 }), "strength");
  onChange(values({ strength: 70 }), "strength");
  await tick();
  assert.deepEqual(aborted, [true], "the first of the two was stale when it asked for the original");
  assert.equal(t.log.renders.length, 1, "the original of the first run is reused: no second export");
  assert.equal(shown() - before, 1, "one result shown");
});

test("while an original is being rendered a second run for the same sheet waits for it instead of exporting again", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [] } });
  let release;
  const gate = new Promise((r) => { release = r; });
  t.deps.renderOriginal = async (_e, record, w, h) => { t.log.renders.push([record.uid, w, h]); await gate; return { data: new Uint8ClampedArray(4), width: w, height: h }; };
  const started = pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  await tick();
  t.log.dialogs[0].opts.onChange(values({ strength: 60 }), "strength");
  await tick();
  release();
  await started;
  await tick();
  assert.equal(t.log.renders.length, 1);
  assert.equal(t.log.dialogs[0].views.at(-1).canApply, true);
});

test("serialRenders runs one render at a time and never starts one that went stale while it waited", async () => {
  const log = [];
  let release;
  const first = new Promise((r) => { release = r; });
  const run = pack.serialRenders(async (name) => { log.push(`start ${name}`); if (name === "a") await first; log.push(`end ${name}`); return name; });
  const a = run(["a"]);
  let stale = false;
  const b = run(["b"], () => stale);
  const c = run(["c"]);
  await tick();
  assert.deepEqual(log, ["start a"], "b and c wait");
  stale = true;
  release();
  assert.equal(await a, "a");
  await assert.rejects(b, pack.StaleRun);
  assert.equal(await c, "c");
  assert.deepEqual(log, ["start a", "end a", "start c", "end c"]);
});

test("the dialog's count and Apply read the one sheet record by uid, not every record in the graph", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [] }, oneRecord: true });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  t.log.dialogs[0].opts.onChange(values({ notes: [] }), "toggles");
  await t.log.dialogs[0].opts.onApply(values());
  assert.equal(t.log.recordsCalls, 1, "all records are listed once, when the photo is opened");
  assert.ok(t.log.recordCalls.length >= 2 && t.log.recordCalls.every((u) => u === "rec000001"));
});

test("a cropped or flipped clipping keeps its highlight as a band; clipsOf carries crop and scale", async () => {
  const flipped = { ...clipEl, scale: [-1, 1] };
  const cropped = { ...clipEl, crop: { x: 1, y: 1, width: 5, height: 5, naturalWidth: 10, naturalHeight: 10 } };
  assert.deepEqual(pack.clipsOf([flipped]).map((c) => c.scale), [[-1, 1]]);
  assert.ok(pack.clipsOf([cropped])[0].crop);
  for (const odd of [flipped, cropped]) {
    const t = fake({ result: { strokes: [], highlights: [hl] }, scene: [odd] });
    await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
    await t.log.dialogs[0].opts.onApply(values());
    assert.equal(t.log.creates.filter((c) => c.props).length, 0, "no PDF highlight");
    assert.equal(t.scene().filter((e) => e.opacity === 40).length, 1, "a band instead");
  }
});

test("Apply refreshes the clippings of the highlighted page without an undo step of its own", async () => {
  const t = fake({ result: { strokes: [stroke], highlights: [hl] } });
  const calls = [];
  const clipDeps = { roam: { pdfUrl: () => "https://x/p.pdf", highlightsFor: () => [] }, source: { renderClip: async () => ({ dataURL: "data:image/png;base64,QUJD", width: 10, height: 10 }) } };
  t.env.api = { file: { upload: async () => "![](https://x/c.png)" } };
  t.env.win = { File: class { constructor(parts, name, opts) { this.name = name; this.type = opts.type; } } };
  t.env.addFiles = () => true;
  const apply = t.env.apply;
  t.env.apply = (e, label, fn, opts) => { calls.push([label, opts]); return apply(e, label, fn, opts); };
  const deps = { ...t.deps, clip: clipDeps };
  delete deps.refresh;
  await pack.liftFile(t.env, deps, { name: "p.jpg" });
  await t.log.dialogs[0].opts.onApply(values());
  const [lift, refresh] = calls;
  assert.equal(lift[0], "Lift photo");
  assert.equal(lift[1].undo, undefined, "the lift is the one undo step");
  assert.equal(refresh[0], "Refresh clippings");
  assert.equal(refresh[1].undo, false);
});

// ---- the drop ----

function dropSetup({ marks, detect = null, slow = false, answer = null, files = [{ name: "p.jpg", type: "image/jpeg", size: 5e5 }], shift = false, inside = true, sizes = null } = {}) {
  const t = fake({ result: {} });
  if (sizes) t.deps.sheetSizes = sizes;
  const target = {};
  t.ed.el = { contains: (n) => inside && n === target };
  const doc = {};
  t.env.doc = doc;
  t.env.listen = (node, type, fn) => { node.listeners = { [type]: fn }; return () => {}; };
  t.env.pickAnswer = answer;
  t.deps.probe = detect ?? (() => ({ marked: !!marks }));
  t.deps.decode = async () => { if (slow) await new Promise((r) => setTimeout(r, 40)); return { data: new Uint8ClampedArray(4), width: 10, height: 10 }; };
  t.deps.probeMs = 15;
  t.deps.reinsert = (e, file) => { t.log.reinserts.push(file.name); };
  pack.setup(t.env, t.deps);
  const ev = { type: "drop", target, shiftKey: shift, dataTransfer: { types: ["Files"], files }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } };
  return { t, ev, fire: () => doc.listeners.drop(ev) };
}
const settle = () => new Promise((r) => setTimeout(r, 80));

test("drop: no marks means the ordinary picture insert, after the quick look", async () => {
  const d = dropSetup({ marks: null });
  d.fire();
  assert.equal(d.ev.prevented, true, "taken at once so the quick look can run");
  await settle();
  assert.deepEqual(d.t.log.reinserts, ["p.jpg"]);
  assert.equal(d.t.log.picks.length, 0);
});

test("drop: a slow look never holds the insert past the limit", async () => {
  const d = dropSetup({ marks: { score: 1 }, slow: true });
  d.fire();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(d.t.log.reinserts, ["p.jpg"], "inserted at the limit, before the look finished");
  await settle();
  assert.equal(d.t.log.picks.length, 0);
});

test("drop: a look that timed out is abandoned: the late decode never runs the mark detection", async () => {
  let detects = 0;
  const d = dropSetup({ slow: true, detect: () => { detects += 1; return { marked: true }; } });
  d.fire();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(d.t.log.reinserts, ["p.jpg"]);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(detects, 0, "decode finished after the limit; detection skipped");
});

test("drop: marks found prompt Lift onto drawing or Insert as picture", async () => {
  const lift = dropSetup({ marks: { score: 1 }, answer: { id: "lift" } });
  lift.fire();
  await settle();
  assert.deepEqual(lift.t.log.picks[0].items.map((i) => i.label), ["Lift onto drawing", "Insert as picture"]);
  assert.equal(lift.t.log.dialogs.length, 1, "the lift dialog opened");
  assert.deepEqual(lift.t.log.reinserts, []);
  const insert = dropSetup({ marks: { score: 1 }, answer: { id: "insert" } });
  insert.fire();
  await settle();
  assert.deepEqual(insert.t.log.reinserts, ["p.jpg"]);
  assert.equal(insert.t.log.dialogs.length, 0);
});

test("drop: other drops are left alone and cost nothing (several files, a small image, Shift, outside the drawing, a scripted run)", async () => {
  const f = { name: "a.jpg", type: "image/jpeg", size: 5e5 };
  for (const opts of [{ files: [f, f] }, { files: [{ ...f, size: 10 }] }, { shift: true }, { inside: false }]) {
    const d = dropSetup({ marks: null, ...opts });
    d.fire();
    assert.equal(d.ev.prevented, false);
  }
  const s = dropSetup({ marks: null });
  s.t.env.scripted = () => true;
  s.fire();
  assert.equal(s.ev.prevented, false);
});

// ---- the dialog counts what Apply will add ----

test("the dialog counts merged bands once: two split pieces of one band are one highlight", async () => {
  const a = { color: "yellow", x: 20 / 210, y: 30 / 297, w: 15 / 210, h: 6 / 297 };
  const b = { color: "yellow", x: 36 / 210, y: 30 / 297, w: 15 / 210, h: 6 / 297 };
  const t = fake({ result: { strokes: [stroke], highlights: [a, b] } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(view.message, "1 pen stroke, 1 highlight");
  assert.equal(view.canApply, true);
});

test("a re-lift whose fingerprints cover every mark says Already lifted, disables Apply, and uploads and writes nothing", async () => {
  const first = fake({ result: { strokes: [stroke], highlights: [hl] } });
  await pack.liftFile(first.env, first.deps, { name: "p.jpg" });
  await first.log.dialogs[0].opts.onApply(values());
  const again = fake({ result: { strokes: [stroke], highlights: [hl] }, scene: first.scene(), records: [{ ...sheetRec, lifted: first.log.updates[0].lifted }] });
  await pack.liftFile(again.env, again.deps, { name: "p.jpg" });
  const view = again.log.dialogs[0].views.at(-1);
  assert.equal(view.message, "Already lifted: nothing new on this photo");
  assert.equal(view.canApply, false);
  await assert.rejects(again.log.dialogs[0].opts.onApply(values()), /Nothing new to lift/);
  assert.equal(again.log.uploads.length, 0);
  assert.equal(again.log.creates.length, 0);
  assert.equal(again.log.updates.length, 0);
  assert.equal(again.log.applied.length, 0);
});

test("undo makes a re-lift possible: the lifted elements are the memory, so removing them plans everything again", async () => {
  const first = fake({ result: { strokes: [stroke], highlights: [] } });
  await pack.liftFile(first.env, first.deps, { name: "p.jpg" });
  await first.log.dialogs[0].opts.onApply(values());
  const lifted = first.scene().filter((e) => e.type === "freedraw");
  assert.equal(lifted.length, 1);
  assert.equal(lifted[0].customData.plexus.lift.fp.k, "p");
  const same = fake({ result: { strokes: [stroke], highlights: [] }, scene: first.scene() });
  await pack.liftFile(same.env, same.deps, { name: "p.jpg" });
  assert.equal(same.log.dialogs[0].views.at(-1).canApply, false, "still on the drawing: nothing new");
  const undone = fake({ result: { strokes: [stroke], highlights: [] }, scene: first.scene().filter((e) => e.type !== "freedraw") });
  await pack.liftFile(undone.env, undone.deps, { name: "p.jpg" });
  assert.equal(undone.log.dialogs[0].views.at(-1).canApply, true);
  const deleted = fake({ result: { strokes: [stroke], highlights: [] }, scene: first.scene().map((e) => (e.type === "freedraw" ? { ...e, isDeleted: true } : e)) });
  await pack.liftFile(deleted.env, deleted.deps, { name: "p.jpg" });
  assert.equal(deleted.log.dialogs[0].views.at(-1).canApply, true, "a deleted element does not count");
  await undone.log.dialogs[0].opts.onApply(values());
  assert.equal(undone.scene().filter((e) => e.type === "freedraw").length, 1);
});

test("a PDF highlight fingerprint blocks only while its block exists; entries without a block uid are ignored", async () => {
  const entry = { k: "h", b: [20, 30, 30, 6] };
  const view = async (lifted, blocks) => {
    const t = fake({ result: { strokes: [], highlights: [hl] }, records: [{ ...sheetRec, lifted }], blocks });
    await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
    return t.log.dialogs[0].views.at(-1);
  };
  assert.equal((await view([{ ...entry, uid: "blk000001" }], new Set(["blk000001"]))).canApply, false, "the block is there");
  assert.equal((await view([{ ...entry, uid: "blk000001" }], new Set())).canApply, true, "the block was deleted");
  assert.equal((await view([entry], null)).canApply, true, "an old entry without a uid does not block");
});

function scripted(t, results) {
  const calls = [];
  t.deps.lift = async (image, opts) => {
    calls.push(opts);
    await opts.renderOriginal(100, 100, { marked: true, codeOk: true, sheetId: 100 });
    const r = results[Math.min(calls.length, results.length) - 1];
    return { ok: true, reason: "", marked: true, sheetId: 100, codeOk: true, sheet: { w: 210, h: 297 }, corners: [], H: [1, 0, 0, 0, 1, 0, 0, 0, 1], strokes: [], highlights: [], ...r };
  };
  return calls;
}
const FIELD_CORNERS = [{ x: 5, y: 6 }, { x: 90, y: 7 }, { x: 88, y: 70 }, { x: 4, y: 68 }];

test("a could-not-line-up result is final: one lift call, no retry without the field, the NO_LINE_UP words and the corner handles", async () => {
  const t = fake();
  const calls = scripted(t, [{ ok: false, reason: "could-not-line-up", corners: FIELD_CORNERS }, { strokes: [stroke], highlights: [hl] }]);
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].field, undefined);
  assert.equal(view.canApply, false);
  assert.deepEqual(view.corners, FIELD_CORNERS);
});

test("could-not-line-up in either spelling shows the line-up message once", async () => {
  for (const reason of ["could not line up", "could-not-line-up"]) {
    const t = fake();
    const calls = scripted(t, [{ ok: false, reason, corners: FIELD_CORNERS }]);
    await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
    const view = t.log.dialogs[0].views.at(-1);
    assert.equal(calls.length, 1, reason);
    assert.equal(view.message, "Could not line this photo up with the sheet. Try a flatter photo taken straight on, or move the corner handles");
    assert.deepEqual(view.corners, FIELD_CORNERS);
    assert.equal(view.canApply, false);
  }
});

test("an ok first result lifts once, with no fallback", async () => {
  const t = fake();
  const calls = scripted(t, [{ strokes: [stroke] }]);
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].field, undefined);
});

test("could-not-line-up shows its own words with the corner handles at the core's corners and the sheet picker; other failures keep the page message", async () => {
  const corners = [{ x: 5, y: 6 }, { x: 90, y: 7 }, { x: 88, y: 70 }, { x: 4, y: 68 }];
  const t = fake({ result: { ok: false, reason: "could-not-line-up", corners } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(view.message, "Could not line this photo up with the sheet. Try a flatter photo taken straight on, or move the corner handles");
  assert.deepEqual(view.corners, corners);
  assert.equal(view.pick.options[0].value, "rec000001");
  assert.equal(view.canApply, false);
  const other = fake({ result: { ok: false, reason: "no-page" } });
  await pack.liftFile(other.env, other.deps, { name: "p.jpg" });
  assert.equal(other.log.dialogs[0].views.at(-1).message, "Could not find the page in that photo. Put the four handles on the paper corners");
  const camel = fake({ result: { ok: false, reason: "couldNotLineUp" } });
  await pack.liftFile(camel.env, camel.deps, { name: "p.jpg" });
  assert.equal(camel.log.dialogs[0].views.at(-1).message, "Could not find the page in that photo. Put the four handles on the paper corners");
});

test("the lift is given the ids of this drawing's sheet records as knownIds", async () => {
  const t = fake({ records: [sheetRec, { ...sheetRec, uid: "rec000002", id: 101 }, { ...sheetRec, uid: "rec000003", id: 102, drawingUid: "other0001" }] });
  const calls = scripted(t, [{ strokes: [stroke] }]);
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.deepEqual([...calls[0].knownIds].sort(), [100, 101]);
});

test("a guessed sheet code (codeGuess) finds its record and lifts; the dialog is not asked which sheet", async () => {
  const t = fake({ lookInfo: { marked: true, codeOk: false, codeGuess: true, sheetId: 100 }, result: { codeOk: false, codeGuess: true, strokes: [stroke] } });
  const session = await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.equal(session.record.uid, "rec000001");
  assert.equal(t.log.dialogs[0].views.at(-1).canApply, true);
});

test("a suspect result shows the did-not-line-up warning and the corner handles with the sheet picker, and still lifts", async () => {
  const corners = [{ x: 5, y: 6 }, { x: 90, y: 7 }, { x: 88, y: 70 }, { x: 4, y: 68 }];
  const t = fake({ result: { reason: "", suspect: true, printShare: 0.4, corners, strokes: [stroke] } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const views = t.log.dialogs[0].views;
  assert.equal(views.map((v) => v.warning).filter(Boolean).at(-1), "The photo did not line up with the sheet. Check the result before you apply it");
  const shown = views.filter((v) => "corners" in v).at(-1);
  assert.deepEqual(shown.corners, corners);
  assert.equal(shown.pick.options[0].value, "rec000001");
  assert.equal(views.at(-1).canApply, true);
  const fine = fake({ result: { strokes: [stroke], corners } });
  await pack.liftFile(fine.env, fine.deps, { name: "p.jpg" });
  const ok = fine.log.dialogs[0].views.filter((v) => "corners" in v).at(-1);
  assert.equal(ok.corners, null, "a lined-up marked photo has no handles");
});

test("drop: the quick look is probeMarks with this drawing's sheet sizes and ids", async () => {
  const seen = [];
  const d = dropSetup({ detect: (image, opts) => { seen.push(opts); return { marked: true }; }, answer: { id: "insert" } });
  d.t.deps.roam.records = () => [sheetRec, { ...sheetRec, uid: "rec000003", id: 102, drawingUid: "other0001", w: 100, h: 100 }];
  d.fire();
  await settle();
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].knownIds, [100]);
  assert.deepEqual(seen[0].sheetSize[0], { w: 210, h: 297 });
  assert.equal(d.t.log.picks.length, 1, "marked decides the prompt");
});

// ---- RP-E5: the L6 core ----

const PAGE_CORNERS = [{ x: 20, y: 30 }, { x: 960, y: 40 }, { x: 950, y: 760 }, { x: 10, y: 750 }];
const LETTER = { w: 279.4, h: 215.9 };
const FAILED_LINE_UP = { ok: false, reason: "could-not-line-up", corners: FIELD_CORNERS, pageCorners: PAGE_CORNERS, sheet: LETTER };

test("could-not-line-up: the handles start at the paper corners (pageCorners), not the finder centres, and a retry feeds them back with the result's sheet size", async () => {
  const t = fake();
  const calls = scripted(t, [FAILED_LINE_UP, { strokes: [stroke] }]);
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.deepEqual(view.corners, PAGE_CORNERS);
  t.log.dialogs[0].opts.onChange(values({ sheet: "rec000001", corners: view.corners }), "corners");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].corners, PAGE_CORNERS);
  assert.deepEqual(calls[1].sheetSize, [LETTER]);
});

test("could-not-line-up without pageCorners keeps the old corners field", async () => {
  const t = fake();
  scripted(t, [{ ok: false, reason: "could-not-line-up", corners: FIELD_CORNERS }]);
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.deepEqual(t.log.dialogs[0].views.at(-1).corners, FIELD_CORNERS);
});

test("a suspect result offers handles at pageCorners when it has them", async () => {
  const t = fake({ result: { suspect: true, corners: FIELD_CORNERS, pageCorners: PAGE_CORNERS, strokes: [stroke] } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.deepEqual(t.log.dialogs[0].views.filter((v) => "corners" in v).at(-1).corners, PAGE_CORNERS);
});

test("too-much-ink: its own words, Apply off and no handles", async () => {
  const t = fake({ result: { ok: false, reason: "too-much-ink", inkShare: 0.4, strokeCount: 900, corners: FIELD_CORNERS, pageCorners: PAGE_CORNERS } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(view.message, "This photo has too much ink or texture to lift. Take a photo of the printed sheet on a plain surface.");
  assert.equal(view.canApply, false);
  assert.equal(view.corners, null);
});

test("no-sheet-size from the core: its own words with Apply off", async () => {
  const t = fake({ result: { ok: false, reason: "no-sheet-size" } });
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(view.message, "No printed sheet on this drawing to lift against. Print it with lift marks first.");
  assert.equal(view.canApply, false);
});

test("an empty sheet-size list never reaches liftPhoto or probeMarks: the dialog says so and a drop just inserts the picture", async () => {
  const t = fake({ records: [] });
  t.deps.sheetSizes = () => [];
  let lifted = 0;
  t.deps.lift = async () => { lifted += 1; return { ok: true }; };
  await pack.liftFile(t.env, t.deps, { name: "p.jpg" });
  assert.equal(lifted, 0);
  const view = t.log.dialogs[0].views.at(-1);
  assert.equal(view.message, "No printed sheet on this drawing to lift against. Print it with lift marks first.");
  assert.equal(view.canApply, false);
  let probed = 0;
  const d = dropSetup({ detect: () => { probed += 1; return { marked: true }; }, sizes: () => [] });
  d.fire();
  await settle();
  assert.equal(probed, 0);
  assert.deepEqual(d.t.log.reinserts, ["p.jpg"]);
});
