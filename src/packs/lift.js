// Lift (RP-E3): a photo of a printed sheet is lifted back onto the drawing it was printed from. The sheet record written at
// print time says which part of the drawing the paper showed; the shared lift core (src/vendor/lift) finds the paper in the
// photo, lines it up with that picture, and separates pen and highlighter. The dialog shows the result; nothing is written
// until Apply. Planning: model/lift-apply.js, model/lift-lookup.js, model/pdf-highlight-write.js. DOM: view/lift-dialog.js.
// Roam and pdf.js: host/lift-photo.js.
import {
  BAND_OPACITY, FINGERPRINT_CAP, LIFT_KEY, cleanFingerprints, graphWords, highlightLinkCount, liftedFingerprints, applyBoundUpdates, overlayShapes, planLiftApply,
  planNoteWrites, separateOptionsFor, sheetLabel, toggleInkPlan,
} from "../model/lift-apply.js";
import { clipOf, paintList } from "../model/clip.js";
import { mergePlexusData } from "../model/embeds.js";
import { labelMessage, marginOf } from "../model/margin.js";
import { DEFAULT_LABEL, checkLabel } from "../vendor/margin/core/index.js";
import { createMarginRoam } from "../host/margin-roam.js";
import { LOCKED_OUT, buildScene, locked, writeNoteBlock } from "./margin.js";
import { dropChoice, dropCandidate, lookupSheet, pickList, PROBE_MS, PROBE_SIDE, sheetSizes, textInBox } from "../model/lift-lookup.js";
import { planHighlightWrites } from "../model/pdf-highlight-write.js";
import { liftPhoto, probeMarks } from "../vendor/lift/index.js";
import { vetoed, transferFiles, transferTypes } from "../host/script-hooks.js";
import { LiftError, createLiftRoam, decodePhoto, openPdfDocument, photoUrl, readPageText, renderPrintedSheet } from "../host/lift-photo.js";
import { openLiftDialog } from "../view/lift-dialog.js";
import { refreshClippingsById } from "./clip.js";
import { pickImageFileIn } from "./images.js";

export const id = "lift";
export const group = "Lift";

const NO_DRAWING = "Open a drawing first";
const NO_PAGE = "Could not find the page in that photo. Put the four handles on the paper corners";
const TOO_MUCH_INK = "This photo has too much ink or texture to lift. Take a photo of the printed sheet on a plain surface.";
const NO_SHEET_SIZE = "No printed sheet on this drawing to lift against. Print it with lift marks first.";
const NO_LINE_UP = "Could not line this photo up with the sheet. Try a flatter photo taken straight on, or move the corner handles";
export const GRAPH_FAILED = "Could not write to the graph, so nothing was drawn. Apply again to try again";
const NOT_DRAWN = "The drawing could not be changed, so the new notes were taken back out of the graph. Apply again to try again";

// Thrown by renderOriginal when the photo's sheet is not known yet: the dialog asks, the lift stops there.
export class NeedSheet extends Error {
  constructor(look, info) { super(look?.message ?? "Which sheet is this?"); this.look = look; this.info = info; }
}

// The one open lift session, so unloading and closing the drawing can finish it.
let openSession = null;
const closeOpenSession = () => {
  const s = openSession;
  if (!s) return;
  try { s.dialog?.close(); } catch (error) { console.warn("[plexus] lift dialog close failed", error); }
  s.finish?.();
};

// Thrown inside a lift run that a newer run (or a closed dialog) made stale; the run ends quietly.
export class StaleRun extends Error {
  constructor() { super("stale lift run"); }
}

// One printed-sheet render at a time (each one switches the drawing's frame names and puts them back), and a request that went
// stale while it waited never starts. run(...args) -> promise; call(args, stale) -> promise.
export function serialRenders(run) {
  let chain = Promise.resolve();
  return (args, stale) => {
    const mine = chain.then(() => {
      if (stale?.()) throw new StaleRun();
      return run(...args);
    });
    chain = mine.then(() => {}, () => {});
    return mine;
  };
}

const later = (env, ms = 0) => new Promise((resolve) => (env.win?.setTimeout ?? setTimeout)(resolve, ms));

export const clipsOf = (elements) => (elements ?? []).flatMap((el) => {
  const clip = clipOf(el);
  return clip ? [{ id: el.id, x: el.x, y: el.y, width: el.width, height: el.height, angle: el.angle, crop: el.crop ?? null, scale: el.scale, clip }] : [];
});

function hostFor(env, deps = {}) {
  const renders = serialRenders((ed, record, w, h) => renderPrintedSheet({ env, ed, scene: env.plexus?.()?.scene?.(ed.drawingUid), record, w, h }));
  const roam = deps.roam ?? createLiftRoam(env.api);
  let margin = deps.margin ?? null;
  return {
    roam,
    // Notes, links and the drawing lock name (RP-A's Roam side), made on first use.
    margin: () => (margin ??= createMarginRoam(env.api)),
    locks: "locks" in deps ? deps.locks : globalThis.navigator?.locks,
    pickFile: deps.pickFile ?? (() => pickImageFileIn(env.doc, "image/*")),
    decode: deps.decode ?? ((file, opts) => decodePhoto(env.win, env.doc, file, opts)),
    lift: deps.lift ?? liftPhoto,
    probe: deps.probe ?? probeMarks,
    sheetSizes: deps.sheetSizes ?? sheetSizes,
    renderOriginal: deps.renderOriginal ?? ((ed, record, w, h, stale) => renders([ed, record, w, h], stale)),
    openDialog: deps.openDialog ?? openLiftDialog,
    photoUrl: deps.photoUrl ?? ((file) => photoUrl(env.win, file)),
    revoke: deps.revoke ?? ((url) => { try { env.win?.URL?.revokeObjectURL?.(url); } catch { /* gone */ } }),
    pdf: deps.pdf ?? { open: (pdfUid, url) => openPdfDocument({ api: env.api, win: env.win, doc: env.doc, pdfUid, url }), readPage: readPageText },
    keepPhotos: deps.keepPhotos ?? (() => env.settings?.()?.liftKeepPhotos !== false),
    now: deps.now ?? (() => env.now?.() ?? Date.now()),
    refresh: deps.refresh ?? ((ids) => refreshClippingsById(env, deps.clip ?? {}, ids, { quiet: true, undo: false })),
    reinsert: deps.reinsert,
  };
}

// The words and page sizes under the highlights a plan wants to write, per PDF: { pdfUid: { url, close, pages: Map(page -> read) } }.
async function readPdfPages(h, plan, roam) {
  const open = new Map();
  for (const hl of plan.pdfHighlights) {
    let entry = open.get(hl.pdfUid);
    if (!entry) {
      const url = roam.clip.pdfUrl(hl.pdfUid);
      const doc = await h.pdf.open(hl.pdfUid, url);
      entry = { url, doc, pages: new Map(), failed: !doc };
      open.set(hl.pdfUid, entry);
    }
    if (entry.failed || entry.pages.has(hl.page)) continue;
    const read = await h.pdf.readPage(entry.doc.pdf, hl.page);
    if (read) entry.pages.set(hl.page, read); else entry.failed = true;
  }
  return open;
}

const closeAll = async (open) => { for (const e of open.values()) { try { await e.doc?.close?.(); } catch { /* gone */ } } };

// The user's pass-through attribute names (read once per lift session): a link label may not be one.
const passThroughOf = (h, session) => (session.passThrough ??= (() => { try { return h.margin().passThrough() ?? []; } catch { return []; } })());

// The inputs of planLiftApply, shared by the dialog's count and Apply so both plan the same way. links: the dialog's link ticks
// and labels per note mark id.
export function planArgs(env, h, session, toggles, notes, links = session.links) {
  const record = h.roam.record?.(session.record.uid) ?? session.record;
  const live = env.live(session.ed.app);
  const result = withNoteTexts(session.result, notes);
  // Ink, bands, notes and arrows are known by the lifted elements on the drawing; only a PDF highlight whose block still exists is
  // known by the record (an entry without a block uid is an old one and counts for nothing).
  const highlights = cleanFingerprints(record.lifted).filter((f) => f.uid && (h.roam.blockExists?.(f.uid) ?? true));
  return {
    record, live,
    args: {
      sheet: record, result, toggles, elements: live, existing: [...liftedFingerprints(live), ...highlights], now: h.now(), newId: env.newId,
      links: links ?? null, newUid: () => h.roam.generateUid(), passThrough: passThroughOf(h, session),
    },
  };
}

// What Apply would add, counted from its plan: new pen strokes, highlights (PDF highlights and merged bands), notes, arrows (the
// margin arrows Apply draws for links to highlights included), and in plain words what goes to the graph ("1 note, 2 links").
export function planCounts(plan) {
  const bands = (el) => el.customData?.plexus?.[LIFT_KEY]?.op === BAND_OPACITY;
  const layer = (el) => el.customData?.plexus?.[LIFT_KEY]?.layer;
  const strokes = plan.elements.filter((el) => el.type === "freedraw" && !bands(el)).length;
  const highlights = plan.pdfHighlights.length + plan.elements.filter((el) => el.type === "freedraw" && bands(el)).length;
  const notes = plan.elements.filter((el) => layer(el) === "note").length;
  const margin = (plan.notes ?? []).reduce((t, n) => t + highlightLinkCount(n.links), 0);
  const arrows = plan.elements.filter((el) => layer(el) === "arrow").length + margin;
  return { strokes, highlights, notes, arrows, total: strokes + highlights + notes + arrows, graph: graphWords(plan.notes) };
}

// ---- the dialog's link rows ----

const KIND_WORDS = { highlight: "Highlight", underline: "Underline", sidebar: "Side bar" };
const VIA_WORDS = { arrow: "arrow", line: "line", near: "nearest" };
const linkKey = (noteId, mark) => `${noteId}>${mark}`;

// The dialog's notes for a result: per note its text, its mark id and one row per anchor, with the ticks and labels typed
// before (typed: Map "noteId>markId" -> { on, label }).
export function noteViews(result, texts = [], typed = new Map()) {
  const marks = new Map((Array.isArray(result?.marks) ? result.marks : []).map((m) => [m?.id, m]));
  return noteList(result).map((n, i) => {
    const id = typeof n?.id === "string" ? n.id : "";
    const links = id ? (Array.isArray(n.anchors) ? n.anchors : []).filter((a) => a?.mark).map((a) => {
      const t = typed.get(linkKey(id, a.mark));
      return { mark: a.mark, words: `${KIND_WORDS[marks.get(a.mark)?.kind] ?? "Mark"} (${VIA_WORDS[a.via] ?? "nearest"})`, label: t?.label ?? DEFAULT_LABEL, on: t?.on ?? true };
    }) : [];
    return { text: texts[i] ?? "", id, links };
  });
}

// The link choices planLiftApply reads, from the dialog's notes: { [note id]: [{ mark, on, label }] }.
export const linkChoices = (views) => Object.fromEntries(views.filter((v) => v.id).map((v) => [v.id, v.links.map((l) => ({ mark: l.mark, on: l.on, label: l.label }))]));

// What Apply does with each link, per note and per link, from the plan: [[text]].
export function linkHints(views, plan, links = {}) {
  const planned = new Map((plan?.notes ?? []).map((n) => [n.mark, n]));
  return views.map((v) => v.links.map((l) => {
    const choice = (links?.[v.id] ?? []).find((c) => c?.mark === l.mark);
    if (choice?.on === false) return "Left out: not linked";
    const link = planned.get(v.id)?.links.find((x) => x.mark === l.mark);
    if (!link) return planned.has(v.id) ? "" : v.text.trim() ? "Already lifted" : "Type the note to link it";
    return link.kind === "highlight" ? `Writes ${link.label}:: ((highlight)) under the note` : "Not a highlight in a clipping: an arrow only, nothing in the graph";
  }));
}

// "" when the label is fine, else why it is refused (the core's checkLabel; a blank label is the default).
export function linkLabelProblem(label, passThrough = []) {
  const raw = String(label ?? "");
  const check = checkLabel(raw.trim() === "" ? DEFAULT_LABEL : raw, { passThrough });
  return check.ok ? "" : labelMessage(raw, check.reason);
}

// The scene change of Apply, run on the live scene: the planned elements, the bound updates, then RP-A's anchors and margin arrows
// for the links to highlights (buildScene), each margin arrow carrying the fingerprint of the arrow drawn on paper.
// notes: planNoteWrites(...).notes. Returns { next, arrowIds }.
export function liftScene(current, plan, notes, { sheetId, now, newId, measure }) {
  let next = [...applyBoundUpdates(current, plan.boundUpdates), ...plan.elements];
  const jobs = [];
  const fps = new Map();
  const paints = new Map();
  for (const n of notes ?? []) {
    for (const l of n.links) {
      jobs.push({ noteId: n.elId, note: n.uid, target: l.target, label: l.label, clipId: l.clipId });
      const key = `${n.uid}|${l.target}|${l.label}`;
      if (l.fp && !fps.has(key)) fps.set(key, l.fp);
      const rect = { x: l.page.x1, y: l.page.y1, w: l.page.x2 - l.page.x1, h: l.page.y2 - l.page.y1 };
      paints.set(l.clipId, [...(paints.get(l.clipId) ?? []), { uid: l.target, color: l.colour, rects: [rect] }]);
    }
  }
  if (!jobs.length) return { next, arrowIds: [] };
  const clips = [];
  for (const [id, highlights] of paints) {
    const el = next.find((e) => e.id === id && !e.isDeleted);
    const clip = el ? clipOf(el) : null;
    if (clip) clips.push({ el, paint: paintList(highlights, clip.f) });
  }
  const built = buildScene(next, { jobs, clips, newId, measure });
  const made = new Set(built.arrowIds);
  next = built.next.map((el) => {
    if (!made.has(el.id)) return el;
    const m = marginOf(el);
    const fp = m ? fps.get(`${m.note}|${m.target}|${m.label}`) : null;
    return { ...el, customData: mergePlexusData(el.customData, { [LIFT_KEY]: { sheet: sheetId, layer: "arrow", at: now, ...(fp ? { fp: { k: fp.k, b: fp.b } } : {}) } }) };
  });
  return { next, arrowIds: built.arrowIds };
}

// Everything Apply does, as one user action. Every graph write is planned first (the PDF highlights, then each linked note's
// block and its links). Under the drawing lock the highlights and the notes are written, then the scene changes once. A failed
// graph write draws nothing: the note blocks this Apply made are taken out again, the highlights that landed are kept in the
// sheet record (so the next Apply links to them instead of writing them twice), and one message says so. After the lock: the
// refresh of the highlighted clippings and the kept photo.
export async function applyLift(env, h, session, values) {
  const ed = env.editor?.();
  if (!ed || ed.app !== session.ed.app) { env.toast(NO_DRAWING); return null; }
  const roam = h.roam;
  const { record, live, args } = planArgs(env, h, session, values.toggles, values.notes, values.links ?? session.links);
  const now = args.now;
  let plan = planLiftApply({ ...args, clips: clipsOf(live) });
  let pages = new Map();
  let unreadable = 0;
  if (plan.pdfHighlights.length) {
    pages = await readPdfPages(h, plan, roam);
    const bad = new Set([...pages].filter(([, e]) => e.failed).map(([uid]) => uid));
    if (bad.size) {
      // A PDF that will not open cannot hold a highlight: its marks become translucent bands instead.
      unreadable = plan.pdfHighlights.filter((x) => bad.has(x.pdfUid)).length;
      plan = planLiftApply({ ...args, clips: clipsOf(live).filter((c) => !bad.has(c.clip.pdf)) });
    }
  }
  if (plan.refused.length) {
    await closeAll(pages);
    throw new Error(labelMessage(plan.refused[0].label, plan.refused[0].reason));
  }
  if (!plan.elements.length && !plan.pdfHighlights.length) {
    await closeAll(pages);
    throw new Error(plan.skipped ? `Nothing new to lift (${plan.skipped} already lifted)` : "Nothing to lift");
  }

  // The PDF highlight blocks, one batch per PDF home page, planned with their uids.
  const batches = [];
  const uidOf = new Map();
  const byPdf = new Map();
  plan.pdfHighlights.forEach((hl, i) => byPdf.set(hl.pdfUid, [...(byPdf.get(hl.pdfUid) ?? []), { hl, i }]));
  let planFailed = false;
  for (const [pdfUid, list] of byPdf) {
    const entry = pages.get(pdfUid);
    const home = roam.homePage(pdfUid);
    const highlights = list.map(({ hl }) => {
      const read = entry?.pages.get(hl.page);
      const text = read ? textInBox(read.items, read.view, hl.box) : "";
      return { page: { pageNumber: hl.page, width: read?.view.width, height: read?.view.height }, box: hl.box, text, colour: hl.colour };
    });
    const writes = entry && home ? planHighlightWrites({
      tree: home.tree, pageUid: home.pageUid, authorTitle: roam.authorTitle(), dateTitle: roam.today(now), pageAttrs: home.pageAttrs, highlights, generateUid: () => roam.generateUid(),
    }) : { ok: false, reason: "no home page" };
    if (!writes.ok) { console.warn("[plexus] lift highlight plan failed", writes.reason); planFailed = true; break; }
    for (const w of writes.written) uidOf.set(list[w.index].i, w.uid);
    batches.push({ list, writes });
  }
  await closeAll(pages);
  if (planFailed) throw new Error(GRAPH_FAILED);
  const notes = planNoteWrites(plan.notes, { uidOf: (i) => uidOf.get(i) ?? null, newUid: () => roam.generateUid(), passThrough: args.passThrough });
  if (!notes.ok) throw new Error(notes.message);
  const margin = notes.notes.length ? h.margin() : null;

  const held = await locked(env, { roam: { graphName: () => { try { return h.margin().graphName(); } catch { return ""; } } }, locks: h.locks }, ed, async () => {
    const landed = [];
    const made = [];
    let failed = false;
    let written = 0;
    for (const { list, writes } of batches) {
      try {
        await roam.writeOps(writes.ops);
      } catch (error) {
        console.warn("[plexus] lift highlight write failed", error);
        failed = true;
        // The batch stopped partway: the highlights it wrote before the failure are recorded like the others, so Apply again
        // links to them instead of writing them a second time.
        for (const w of writes.written) {
          let there = false;
          try { there = !!roam.blockExists?.(w.uid); } catch { there = false; }
          if (!there) continue;
          written += 1;
          landed.push({ ...list[w.index].hl.fp, uid: w.uid });
        }
        break;
      }
      written += writes.uids.length;
      for (const w of writes.written) landed.push({ ...list[w.index].hl.fp, uid: w.uid });
    }
    for (const n of failed ? [] : notes.notes) {
      try {
        await writeNoteBlock(margin, ed.drawingUid, n);
        made.push(n.uid);
        await margin.run(n.ops);
      } catch (error) {
        console.warn("[plexus] lift note write failed", error);
        failed = true;
        break;
      }
    }
    let scene = null;
    if (!failed) {
      const built = { arrowIds: [] };
      const ids = plan.elements.filter((el) => !el.containerId).map((el) => el.id);
      const ok = env.apply(ed, "Lift photo", (current) => {
        const out = liftScene(current, plan, notes.notes, { sheetId: record.id, now, newId: env.newId, measure: env.measure });
        built.arrowIds = out.arrowIds;
        return out.next;
      }, { select: ids });
      scene = ok === false ? null : built;
    }
    if (failed || !scene) {
      // Nothing was drawn: the note blocks made here go again (their link attributes with them), so a retry does not make two.
      for (const uid of made.reverse()) {
        try { await margin.run([{ op: "delete", uid }]); } catch (error) { console.warn("[plexus] lift note take-back failed", error); }
      }
    }
    // The sheet record remembers the PDF highlights that landed, each with its block uid: a failed one is offered again, one whose
    // block was deleted is lifted again, and one that landed is linked to, not written twice.
    let kept = null;
    if (landed.length) {
      kept = [...cleanFingerprints(record.lifted).filter((f) => f.uid), ...landed].slice(-FINGERPRINT_CAP);
      try { await roam.writeLifted(record.uid, kept); } catch (error) {
        console.warn("[plexus] lift fingerprints failed", error);
        env.toast("Lifted, but the sheet record could not be updated", { kind: "error" });
      }
    }
    return { failed, scene, written, kept };
  }, { quiet: true });
  if (!held) throw new Error(LOCKED_OUT);
  const { failed, scene, written, kept } = held.value;
  if (written && plan.refreshClips.length) {
    try { await h.refresh(plan.refreshClips); } catch (error) { console.warn("[plexus] lift refresh failed", error); }
  }
  if (failed) throw new Error(GRAPH_FAILED);
  if (!scene) throw new Error(notes.notes.length ? NOT_DRAWN : "Could not apply the lift");

  if (h.keepPhotos() && session.file) {
    try {
      const url = await roam.upload(session.file);
      if (url) await roam.addChild(record.uid, `![Lifted photo](${url}) [[${roam.today(now)}]]`);
      else env.toast("The photo could not be kept", { kind: "error" });
    } catch (error) {
      console.warn("[plexus] lift photo keep failed", error);
      env.toast("The photo could not be kept", { kind: "error" });
    }
  }
  const parts = [];
  const strokes = plan.elements.filter((el) => el.type === "freedraw").length;
  if (strokes) parts.push(`${strokes} ink mark${strokes === 1 ? "" : "s"}`);
  if (written) parts.push(`${written} PDF highlight${written === 1 ? "" : "s"}`);
  const words = graphWords(notes.notes);
  if (words) parts.push(words);
  const dropped = notes.notes.reduce((t, n) => t + n.dropped, 0);
  if (dropped) parts.push(`${dropped} link${dropped === 1 ? "" : "s"} not made (no highlight block)`);
  if (plan.skipped) parts.push(`${plan.skipped} already lifted`);
  if (unreadable) parts.push(`${unreadable} kept as bands (the PDF would not open)`);
  env.toast(`Lifted ${parts.join(", ") || "nothing"}`);
  return { drawn: plan.elements.length + scene.arrowIds.length, highlights: written, skipped: plan.skipped, fingerprints: kept?.length ?? cleanFingerprints(record.lifted).filter((f) => f.uid).length, notes: notes.notes.map((n) => n.uid), arrows: scene.arrowIds };
}

// The note texts the user typed in the dialog, set on the note marks (a legacy result.notes list takes them too).
export function withNoteTexts(result, texts = []) {
  let n = 0;
  const marks = Array.isArray(result.marks) ? result.marks.map((m) => (m?.kind === "note" ? { ...m, text: texts[n++] ?? m.text ?? "" } : m)) : result.marks;
  const notes = Array.isArray(result.notes) ? result.notes.map((m, i) => ({ ...m, text: texts[i] ?? m.text ?? "" })) : result.notes;
  return { ...result, ...(marks ? { marks } : {}), ...(notes ? { notes } : {}) };
}
// The texts for the notes of a new result: what was typed, by note mark id (a note the core reports again keeps its text over a
// re-lift), else by position when the note set is the same as before; otherwise the core's own text. Sets session.noteIds.
export function keepNoteTexts(session, list) {
  const ids = list.map((n) => (typeof n?.id === "string" ? n.id : ""));
  const before = session.noteIds;
  const unchanged = Array.isArray(before) && before.length === ids.length && ids.every((id, i) => id === before[i]);
  session.noteIds = ids;
  return list.map((n, i) => (ids[i] && session.typed.has(ids[i]) ? session.typed.get(ids[i]) : unchanged ? session.notes[i] : undefined) ?? n.text ?? "");
}
export const noteList = (result) => (Array.isArray(result?.marks) && result.marks.length ? result.marks.filter((m) => m?.kind === "note") : result?.notes ?? []);

const defaultCorners = (image) => {
  const { width: w, height: h } = image;
  return [{ x: w * 0.1, y: h * 0.1 }, { x: w * 0.9, y: h * 0.1 }, { x: w * 0.9, y: h * 0.9 }, { x: w * 0.1, y: h * 0.9 }];
};

// The paper corners a result offers for handles and a retry: pageCorners (what opts.corners means) when the core gives them, else the old field.
export function resultCorners(result) {
  for (const list of [result?.pageCorners, result?.corners]) {
    if (Array.isArray(list) && list.length === 4 && list.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return list.map((p) => ({ x: p.x, y: p.y }));
  }
  return null;
}

// Lifts one photo file into the open drawing: decode, look up the sheet, run the core, show the dialog. Returns the session.
export async function liftFile(env, deps, file, ed = env.editor?.()) {
  if (!ed) { env.toast(NO_DRAWING); return null; }
  const h = hostFor(env, deps);
  env.toast("Lifting…");
  await later(env);
  let image;
  try { image = await h.decode(file); } catch (error) {
    console.warn("[plexus] lift decode failed", error);
    env.toast("Could not read that photo", { kind: "error" });
    return null;
  }
  const records = h.roam.records();
  const mine = pickList(records, ed.drawingUid);
  const session = { ed, file, image, records, picked: "", corners: null, sheet: null, strength: 50, toggles: { pen: true, highlighter: true, other: true }, notes: [], noteIds: null, typed: new Map(), linkTyped: new Map(), links: {}, views: [], originals: new Map(), result: null, record: null, run: 0, closed: false };
  const url = h.photoUrl(file);
  const finish = () => {
    if (openSession === session) openSession = null;
    if (!session.closed) { session.closed = true; if (url) h.revoke(url); }
  };
  const dialog = h.openDialog({
    doc: env.doc, photo: { url, width: image.width, height: image.height }, zIndex: 100003,
    checkLabel: (label) => linkLabelProblem(label, passThroughOf(h, session)),
    onChange: (values, reason) => {
      session.toggles = values.toggles;
      session.notes = values.notes ?? session.notes;
      (session.noteIds ?? []).forEach((id, i) => { if (id) session.typed.set(id, session.notes[i] ?? ""); });
      session.views.forEach((v, i) => { v.text = session.notes[i] ?? v.text; });
      if (values.links) {
        session.links = values.links;
        for (const [id, rows] of Object.entries(values.links)) for (const r of rows ?? []) session.linkTyped.set(linkKey(id, r.mark), { on: r.on !== false, label: String(r.label ?? "") });
      }
      if (reason === "toggles" || reason === "notes" || reason === "links") { show(); return; }
      session.strength = values.strength;
      if (session.picked && values.sheet && values.sheet !== session.picked) session.sheet = null;
      session.picked = values.sheet || session.picked;
      session.corners = values.corners ?? session.corners;
      rerun();
    },
    onApply: async (values) => {
      if (!session.result || !session.record) throw new Error("Nothing lifted yet");
      session.toggles = values.toggles;
      if (values.links) session.links = values.links;
      const out = await applyLift(env, h, session, values);
      if (!out) throw new Error("Could not apply the lift");
      finish();
    },
    onCancel: finish,
    onOpen: (uid) => { finish(); try { env.plexus?.()?.open?.(uid); } catch { env.toast("Could not open that drawing"); } },
  });
  if (!dialog) { finish(); return null; }
  session.dialog = dialog;
  session.finish = finish;
  openSession = session;

  // What Apply would add, from the same plan Apply runs; null when nothing is lifted yet.
  function pending() {
    if (!session.result || !session.record) return null;
    const { live, args } = planArgs(env, h, session, session.toggles, session.notes);
    const plan = planLiftApply({ ...args, clips: clipsOf(live) });
    return { plan, counts: planCounts(plan) };
  }

  function show() {
    const r = session.result;
    if (!r) return;
    const p = pending();
    const counts = p?.counts ?? { strokes: 0, highlights: 0, notes: 0, arrows: 0, total: 0 };
    const typing = (p?.plan.blankNotes ?? 0) > 0;
    const can = counts.total > 0 || typing;
    const hasMarks = (r.strokes?.length ?? 0) + (r.other?.length ?? 0) + (r.highlights?.length ?? 0) + (r.underlines?.length ?? 0) + (r.marks?.length ?? 0) + (r.notes?.length ?? 0) + (r.arrows?.length ?? 0) > 0;
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const parts = [plural(counts.strokes, "pen stroke"), plural(counts.highlights, "highlight")];
    if (counts.notes) parts.push(plural(counts.notes, "note"));
    if (counts.arrows) parts.push(plural(counts.arrows, "arrow"));
    const graph = counts.graph ? `. To the graph: ${counts.graph}` : "";
    dialog.setView({
      busy: false, overlay: overlayShapes(r, session.toggles), size: image, canApply: can && !!session.record,
      message: can ? `${parts.join(", ")}${graph}` : hasMarks && (p?.plan.skipped ?? 0) > 0 ? "Already lifted: nothing new on this photo" : "Nothing lifted: no pen or highlighter found",
      linkHints: linkHints(session.views, p?.plan, session.links),
    });
  }

  async function rerun() {
    const token = ++session.run;
    dialog.setView({ busy: true, canApply: false });
    await later(env);
    let looked = null;
    try {
      const picked = session.picked ? records.find((r) => r.uid === session.picked) : null;
      // A retry from corners the core gave lifts against the sheet size it found, as the core's own pageCorners do.
      const sizes = session.corners && session.sheet ? [{ w: session.sheet.w, h: session.sheet.h }] : picked ? [{ w: picked.w, h: picked.h }] : h.sheetSizes(records);
      if (!sizes.length) {
        session.result = null;
        dialog.setView({ busy: false, canApply: false, message: NO_SHEET_SIZE, label: "", warning: "", overlay: { strokes: [], bands: [] }, corners: null, size: image, hasOther: false, pick: null });
        return;
      }
      const opts = {
        sheetSize: sizes,
        knownIds: mine.map((r) => r.id),
        ...(session.corners ? { corners: session.corners } : {}),
        separate: separateOptionsFor(session.strength),
        renderOriginal: async (w, hh, info) => {
          const stale = () => token !== session.run || session.closed;
          if (stale()) throw new StaleRun();
          const look = lookupSheet({ info, records, drawingUid: ed.drawingUid, picked: session.picked });
          looked = look;
          if (look.status !== "ok") throw new NeedSheet(look, info);
          // One render per sheet and size for the whole session: a Strength change lifts again from the same original.
          const key = `${look.record.uid}:${w}:${hh}`;
          let made = session.originals.get(key);
          if (!made) {
            made = Promise.resolve(h.renderOriginal(ed, look.record, w, hh, stale));
            session.originals.set(key, made);
            made.catch(() => session.originals.delete(key));
          }
          const original = await made;
          if (stale()) throw new StaleRun();
          return original;
        },
      };
      const couldNotLineUp = (r) => r === "could-not-line-up" || r === "could not line up";
      const result = await h.lift(image, opts);
      if (token !== session.run || session.closed) return;
      if (!result?.ok) {
        session.result = null;
        const fixed = result?.reason === "too-much-ink" || result?.reason === "no-sheet-size";
        const offered = couldNotLineUp(result?.reason) ? resultCorners(result) : null;
        if (offered) { session.corners = offered; session.sheet = result.sheet ?? null; }
        session.corners = session.corners ?? defaultCorners(image);
        const message = result?.reason === "too-much-ink" ? TOO_MUCH_INK : result?.reason === "no-sheet-size" ? NO_SHEET_SIZE : couldNotLineUp(result?.reason) ? NO_LINE_UP : NO_PAGE;
        dialog.setView({ busy: false, canApply: false, message, label: "", warning: "", overlay: { strokes: [], bands: [] }, corners: fixed ? null : session.corners, size: image, hasOther: false, pick: fixed ? null : { options: mine.map((r) => ({ value: r.uid, label: sheetLabel(r) })), value: session.picked || mine[0]?.uid || "" } });
        return;
      }
      session.result = result;
      session.sheet = result.sheet ?? null;
      session.record = looked?.record ?? null;
      session.notes = keepNoteTexts(session, noteList(result));
      session.views = noteViews(result, session.notes, session.linkTyped);
      session.links = linkChoices(session.views);
      dialog.setView({
        busy: false, label: session.record ? sheetLabel(session.record) : "",
        warning: result.reason === "not-lined-up" || result.suspect ? "The photo did not line up with the sheet. Check the result before you apply it" : "",
        corners: result.marked && !result.suspect ? null : resultCorners(result), pick: result.marked && !result.suspect ? null : { options: mine.map((r) => ({ value: r.uid, label: sheetLabel(r) })), value: session.picked },
        notes: session.views, hasOther: (result.other?.length ?? 0) > 0, open: null,
      });
      show();
    } catch (error) {
      if (token !== session.run || session.closed || error instanceof StaleRun) return;
      if (error instanceof NeedSheet) {
        session.result = null;
        const look = error.look;
        const options = mine.map((r) => ({ value: r.uid, label: sheetLabel(r) }));
        const asks = look.status === "pick";
        const guess = error.info?.corners;
        const firstLook = !session.corners;
        const guessed = Array.isArray(guess) && guess.length === 4;
        if (look.reason === "no-marks" && firstLook) session.corners = guessed ? guess.map((p) => ({ x: p.x, y: p.y })) : defaultCorners(image);
        dialog.setView({
          busy: false, canApply: false, message: look.message, label: "", warning: "", overlay: { strokes: [], bands: [] }, size: image, hasOther: false,
          pick: asks && options.length ? { options, value: session.picked || options[0].value } : null,
          corners: asks && look.reason === "no-marks" ? session.corners : null, open: look.open ?? null,
        });
        // The core's own corner guess with the preselected sheet: lift once at once, as if a handle had been released.
        if (asks && look.reason === "no-marks" && firstLook && guessed && options.length) {
          session.picked = session.picked || options[0].value;
          await rerun();
        }
        return;
      }
      console.warn("[plexus] lift failed", error);
      const words = error instanceof LiftError ? error.message : "Could not lift that photo";
      dialog.setView({ busy: false, canApply: false, message: words });
      env.toast(words, { kind: "error" });
    }
  }

  await rerun();
  return session;
}

export async function liftPhotoCommand(env, deps = {}) {
  if (env.scripted?.()) { env.toast("Would lift a photo"); return null; }
  const ed = env.need?.();
  if (!ed) return null;
  const h = hostFor(env, deps);
  const file = await h.pickFile();
  if (!file) return null;
  return liftFile(env, deps, file, ed);
}

export function toggleLiftedInk(env) {
  const ed = env.need?.();
  if (!ed) return null;
  const probe = toggleInkPlan(env.live(ed.app));
  if (!probe) { env.toast("No lifted ink on this drawing"); return null; }
  const ok = env.apply(ed, probe.hidden ? "Hide lifted ink" : "Show lifted ink", (current) => toggleInkPlan(current)?.next ?? current);
  if (!ok) return null;
  env.toast(probe.hidden ? "Lifted ink hidden" : "Lifted ink shown");
  return { hidden: probe.hidden, count: probe.count };
}

// A dropped image: a quick look for marks on a shrunken copy, never holding the ordinary insert for more than PROBE_MS.
export function setup(env, deps = {}) {
  const doc = env.doc;
  if (!doc || typeof env.listen !== "function") return () => closeOpenSession();
  let alive = true;
  const ours = new WeakSet();
  const h = hostFor(env, deps);

  const reinsert = (e, file) => {
    if (h.reinsert) return h.reinsert(e, file);
    const win = env.win;
    const dt = new win.DataTransfer();
    dt.items.add(file);
    const ev = new win.DragEvent("drop", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, dataTransfer: dt });
    ours.add(ev);
    e.target.dispatchEvent(ev);
    return true;
  };

  const probe = async (file, cancelled, ed) => {
    const image = await h.decode(file, { maxSide: PROBE_SIDE });
    if (cancelled()) return false;
    const mine = pickList(h.roam.records(), ed.drawingUid);
    const sizes = h.sheetSizes(mine);
    if (!sizes.length) return false;
    return !!h.probe(image, { sheetSize: sizes, knownIds: mine.map((r) => r.id) })?.marked;
  };

  async function handle(e, ed, file) {
    const timeout = Symbol("timeout");
    let timer;
    let cancelled = false;
    const marked = await Promise.race([
      probe(file, () => cancelled || !alive, ed).catch(() => false),
      new Promise((resolve) => { timer = (env.win?.setTimeout ?? setTimeout)(() => resolve(timeout), deps.probeMs ?? PROBE_MS); }),
    ]);
    (env.win?.clearTimeout ?? clearTimeout)(timer);
    if (marked === timeout) cancelled = true;
    if (!alive) return;
    const choice = dropChoice({ marked: marked === true, timedOut: marked === timeout });
    if (choice === "insert") { reinsert(e, file); return; }
    const now = env.editor?.();
    if (!now || now.app !== ed.app) return;
    const picked = await env.pick({ title: "Photo of a marked sheet", items: [{ id: "lift", label: "Lift onto drawing" }, { id: "insert", label: "Insert as picture" }] });
    if (!alive || !picked) return;
    if (picked.id === "insert") { reinsert(e, file); return; }
    await liftFile(env, deps, file, env.editor?.() ?? ed);
  }

  const onDrop = (e) => {
    if (ours.has(e) || e.shiftKey) return;
    const dt = e.dataTransfer;
    if (!dt) return;
    const types = transferTypes(dt);
    if (!types.includes("Files")) return;
    let list;
    try { list = Array.from(dt.files ?? []); } catch { return; }
    const file = dropCandidate(list);
    if (!file) return;
    if (env.scripted?.()) return;
    const ed = env.editor?.();
    if (!ed || typeof ed.el?.contains !== "function" || !ed.el.contains(e.target)) return;
    if (vetoed(env.plexus, "drop", { uid: ed.drawingUid, types, files: transferFiles(dt), text: "" })) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    Promise.resolve(handle(e, ed, file)).catch((error) => {
      console.warn("[plexus] lift drop failed", error);
      try { reinsert(e, file); } catch { env.toast("Could not add that picture"); }
    });
  };

  const off = env.listen(doc, "drop", onDrop, { capture: true });
  const offClose = env.onEditorClose?.(closeOpenSession);
  return () => {
    alive = false;
    off();
    try { offClose?.(); } catch { /* already gone */ }
    closeOpenSession();
  };
}

export function commands(env, deps = {}) {
  return [
    {
      id: "photo",
      label: "Lift a photo…",
      keywords: ["photo", "picture", "sheet", "print", "paper", "pen", "handwriting", "highlighter", "scan", "markup", "marks"],
      when: "any",
      interactive: true,
      hint: "Lifts pen and highlighter from a photo of a printed sheet",
      run: () => liftPhotoCommand(env, deps),
    },
    {
      id: "toggle-ink",
      label: "Show or hide lifted ink",
      keywords: ["photo", "lift", "pen", "handwriting", "ink", "hide", "show", "markup"],
      when: "any",
      hint: "Hides or shows the ink lifted from photos",
      run: () => toggleLiftedInk(env),
    },
  ];
}
