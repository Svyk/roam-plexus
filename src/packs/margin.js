// Margin notes (RP-A): a note on the canvas linked, with labels, to highlights inside clippings. The links are graph data in the
// shared margin-notes format (src/vendor/margin/core): `label:: ((highlightUid))` under the note's block, so Plexus Diagram and
// Roam Margin Notes show the same links. Pure parts: model/margin.js and the core. Roam reads and writes: host/margin-roam.js.
// Graph writes happen only in Link, Relabel and Unlink, under the drawing lock; Draw links from the graph only reads.
import { bump, replaceById } from "../model/elements.js";
import { clipOf, paintList } from "../model/clip.js";
import { rawText } from "../model/raw-text.js";
import {
  SUB_CONTENT, anchorOf, arrowMatches, clipForAnchor, followPlan, isAnchor, isClip, isLabelFail, isPinBlock, labelMessage, linkForArrow, marginOf,
  noteBlockPlan, noteElements, noteOf, panelFields, panelPlan, panelRows, planAnchors, plainLinks, planMarginArrows, planPicks, planReason,
  relabelPatches, removeArrowPatches, selectedMarginArrow,
} from "../model/margin.js";
import { DEFAULT_LABEL, checkLabel, planRelabel, planUnlink, readLinks } from "../vendor/margin/core/index.js";
import { lockName, withLock } from "../host/locks.js";
import { createMarginRoam } from "../host/margin-roam.js";
import { openMarginPanel } from "../view/margin-panel.js";

export const id = "margin";
export const group = "Margin notes";

export const NOTE_CAP = 300;
const RECENT_CAP = 8;
export const LOCKED_OUT = "This drawing is busy in another window. Try again in a moment";
const GONE_LINK = "This link is no longer in the graph. Run Draw links from the graph";
const ELSEWHERE = "This text already links elsewhere";

// Labels used this session, newest first (memory only).
const recent = [];
const remember = (label) => {
  const at = recent.indexOf(label);
  if (at >= 0) recent.splice(at, 1);
  recent.unshift(label);
  recent.length = Math.min(recent.length, RECENT_CAP);
};
export const recentLabels = () => [...recent];
export const forgetRecentLabels = () => { recent.length = 0; };

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const partsOf = (env, deps = {}) => ({
  roam: deps.roam ?? createMarginRoam(env.api),
  openPanel: deps.openPanel ?? openMarginPanel,
  locks: "locks" in deps ? deps.locks : globalThis.navigator?.locks,
});

// fn runs under the drawing's Web Lock, only when it is free now. Null (and the message shown) when another window holds it.
// parts: { roam (graphName), locks }.
export async function locked(env, parts, ed, fn, { quiet = false } = {}) {
  const held = await withLock(lockName(parts.roam.graphName(), ed.drawingUid), fn, { ifAvailable: true, locks: parts.locks });
  if (!held.acquired) { if (!quiet) env.toast(LOCKED_OUT); return null; }
  return { value: held.value };
}

// Writes a planned note block (noteBlockPlan) under the drawing's Notes, which is made on first use.
export async function writeNoteBlock(roam, drawingUid, made) {
  const notes = await roam.notesBlock(drawingUid);
  await roam.createBlock(notes, made.string, made.uid);
}

// The clippings a selection names, with the highlights painted on each: [{ el, clip, highlights, paint }], and the highlight
// uids of the anchors in it (those are ticked first).
function clipsOf(env, parts, all, selection) {
  const byId = new Map();
  const ticked = [];
  for (const el of selection) {
    if (isClip(el)) byId.set(el.id, el);
    else if (isAnchor(el)) {
      const clip = clipForAnchor(all, el);
      if (clip) { byId.set(clip.id, clip); ticked.push(anchorOf(el).uid); }
    }
  }
  const cache = new Map();
  const read = (clip) => {
    const key = `${clip.pdf}|${clip.pg}`;
    if (!cache.has(key)) {
      let list = [];
      try { list = parts.roam.highlightsFor(clip.pdf, clip.pg) ?? []; } catch (error) { console.warn("[plexus] margin highlights read failed", error); }
      cache.set(key, list);
    }
    return cache.get(key);
  };
  const clips = [...byId.values()].map((el) => {
    const clip = clipOf(el);
    const highlights = read(clip);
    return { el, clip, highlights, paint: paintList(highlights, clip.f) };
  });
  return { clips, ticked };
}

// The scene after drawing `jobs`: the follow pass, anchors made on first use (right after their clip, in its group), the
// note's new link, and the arrows with their labels. jobs: [{ noteId, target, label, clipId?, targetId?, note, quote?, plain? }]
// (quote: the link's quote, null for a whole-block link; plain: an arrow with no quote in its record stands for this link).
// Returns { next, arrowIds, drawn, skipped }.
export function buildScene(current, { jobs, clips = [], noteLink = null, newId, measure }) {
  let scene = replaceById(current, followPlan(current));
  const byId = () => new Map(scene.filter((el) => el && !el.isDeleted).map((el) => [el.id, el]));
  const patches = new Map();
  const afterClip = new Map();
  let ids = byId();
  const anchorFor = new Map();
  for (const c of clips) {
    const clipEl = ids.get(c.el.id);
    const uids = jobs.filter((j) => j.clipId === c.el.id).map((j) => j.target);
    if (!clipEl || !uids.length) continue;
    const plan = planAnchors(scene, clipEl, c.paint, uids, newId);
    for (const [k, v] of plan.patches) patches.set(k, v);
    if (plan.added.length) afterClip.set(clipEl.id, plan.added);
    for (const [uid, el] of plan.byUid) anchorFor.set(`${clipEl.id}|${uid}`, el);
  }
  if (noteLink) {
    // Only a text with no link of its own, or with the pin link it had when picked (was), is tied: a link set meanwhile
    // (another window) is never replaced.
    const el = ids.get(noteLink.id);
    const own = String(el?.link ?? "").trim();
    if (el && (!own || own === (noteLink.was ?? "") || own === `((${noteLink.uid}))`)) patches.set(el.id, bump(el, { link: `((${noteLink.uid}))` }));
  }
  scene = scene.flatMap((el) => {
    const now = patches.get(el.id) ?? el;
    return afterClip.has(el.id) ? [now, ...afterClip.get(el.id)] : [now];
  });
  ids = byId();
  const arrowJobs = [];
  for (const j of jobs) {
    const noteEl = ids.get(j.noteId);
    const targetEl = j.clipId ? anchorFor.get(`${j.clipId}|${j.target}`) : ids.get(j.targetId);
    if (noteEl && targetEl) arrowJobs.push({ noteEl, targetEl: ids.get(targetEl.id) ?? targetEl, note: j.note, target: j.target, label: j.label, quote: j.quote ?? null, plain: j.plain ?? j.quote == null });
  }
  const arrows = planMarginArrows(scene, arrowJobs, { newId, measure });
  const ends = new Map();
  for (const [eid, bound] of arrows.ends) {
    const el = ids.get(eid);
    if (el) ends.set(eid, bump(el, { boundElements: bound }));
  }
  const next = replaceById(scene, ends, arrows.added);
  return { next, arrowIds: arrows.added.filter((el) => el.type === "arrow").map((el) => el.id), drawn: arrows.drawn, skipped: arrows.skipped };
}

// Draws the jobs in one history entry. True when the drawing changed.
function drawJobs(env, ed, label, args) {
  const snap = env.all(ed.app);
  const built = buildScene(snap, { ...args, newId: env.newId, measure: env.measure });
  if (!built.drawn && !args.noteLink) return { ok: true, ...built };
  const ok = env.apply(ed, label, (current) => (current === snap ? built.next : buildScene(current, { ...args, newId: env.newId, measure: env.measure }).next), { select: built.arrowIds });
  return { ok: ok !== false, ...built };
}

// Open Link panels with their drawing: closed when that drawing closes or another one opens (setup), and on teardown.
const panels = new Set();
function closePanels(which) {
  for (const p of [...panels]) {
    if (!which(p)) continue;
    panels.delete(p);
    try { p.handle.close(); } catch (error) { console.warn("[plexus] margin panel close failed", error); }
  }
}

export function setup(env) {
  const offOpen = env.onEditorOpen?.((ed) => closePanels((p) => p.drawingUid !== ed?.drawingUid || p.app !== ed?.app));
  const offClose = env.onEditorClose?.(({ drawingUid } = {}) => closePanels((p) => !drawingUid || p.drawingUid === drawingUid));
  return () => {
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
    closePanels(() => true);
  };
}

// Is the drawing a command started on still the open one?
const stillOpen = (env, ed) => {
  let now = null;
  try { now = typeof env.editor === "function" ? env.editor() : env.need(); } catch { now = null; }
  return !!now && now.app === ed.app && now.drawingUid === ed.drawingUid;
};

// The panel answer: through the panel on screen, or the scripted form (agents and px_run_command) with the same keys.
function ask(env, parts, rows, { passThrough, note, ed }) {
  if (env.scripted?.()) {
    return Promise.resolve(env.form({ title: "Link note to highlights", submitLabel: "Link", fields: panelFields(rows, recentLabels()) })).then((values) => {
      if (!values) return null;
      const plan = panelPlan(rows, values, { passThrough });
      if (!plan.ok) { env.toast(plan.message); return null; }
      return plan;
    });
  }
  return new Promise((resolve) => {
    let chosen = null;
    let entry = null;
    let closed = false;
    const handle = parts.openPanel({
      doc: env.doc, rows, recent: recentLabels(), defaultLabel: DEFAULT_LABEL, note,
      onSubmit: (values) => {
        const plan = panelPlan(rows, values, { passThrough });
        if (!plan.ok) throw new Error(plan.message);
        chosen = plan;
      },
      onClose: () => {
        closed = true;
        if (entry) panels.delete(entry);
        resolve(chosen);
      },
    });
    if (!handle) resolve(null);
    else if (!closed) {
      entry = { drawingUid: ed.drawingUid, app: ed.app, handle };
      panels.add(entry);
    }
  });
}

export async function linkNote(env, deps = {}) {
  const ed = env.need();
  if (!ed) return null;
  const parts = partsOf(env, deps);
  const all = env.all(ed.app);
  const selection = env.selected(ed.app, { groups: true, boundText: false });
  let note = noteOf(all, selection);
  // A text tied to a clipping's pin whose clipping is not on the drawing: the pin block is known by its string.
  if (note.uid && isPinBlock(parts.roam.noteTree(note.uid))) note = note.el.type === "text" && !note.el.locked ? { el: note.el, uid: null, pin: note.uid } : { error: "none" };
  if (note.error === "none") { env.toast("Select a note too: a text, or a shape tied to a block"); return null; }
  if (note.error === "many") { env.toast("Select only one note with the clippings"); return null; }
  if (note.error === "elsewhere") { env.toast(ELSEWHERE); return null; }
  const { clips, ticked } = clipsOf(env, parts, all, selection);
  if (!clips.length) { env.toast("Select a clipping with highlights too"); return null; }
  const rows = panelRows(clips, ticked);
  if (!rows.length) { env.toast("No highlights on the selected clippings"); return null; }
  const passThrough = parts.roam.passThrough();
  const preview = note.uid ? "" : rawText(note.el).trim().slice(0, 80);
  const answer = await ask(env, parts, rows, { passThrough, ed, note: preview ? `New note block under Notes: ${preview}` : "" });
  if (!answer) return null;
  if (!stillOpen(env, ed)) { env.toast("The drawing was closed. Nothing was linked"); return null; }
  const { picks } = answer;
  const newUid = () => parts.roam.generateUid();

  const held = await locked(env, parts, ed, async () => {
    let noteUid = note.uid;
    let tree;
    let made = null;
    if (noteUid) {
      tree = parts.roam.noteTree(noteUid);
      if (!tree) return { message: "The note's block is gone" };
    } else {
      // Plain text becomes a block under the drawing's Notes, as Text to block does. Planned against the new block first.
      noteUid = newUid();
      made = noteBlockPlan(rawText(note.el), noteUid);
      if (!made) return { message: "The note text is empty" };
      tree = { uid: noteUid, string: made.string, order: 0, children: [] };
    }
    const planned = planPicks(tree, picks, { newUid, passThrough });
    if (!planned.ok) return { message: planned.message };
    let failed = null;
    try {
      if (made) await writeNoteBlock(parts.roam, ed.drawingUid, made);
      await parts.roam.run(planned.ops);
    } catch (error) {
      console.warn("[plexus] margin link write failed", error);
      failed = "write";
    }
    let drawn = null;
    if (!failed) {
      // The scene changes under the lock too, as the lift does, so no other window changes it in between.
      const jobs = picks.map((p) => ({ noteId: note.el.id, note: noteUid, target: p.uid, label: p.label, clipId: p.clipId }));
      try { drawn = drawJobs(env, ed, "Link note to highlights", { jobs, clips, noteLink: made ? { id: note.el.id, uid: noteUid, was: String(note.el.link ?? "").trim() } : null }); } catch (error) {
        console.warn("[plexus] margin link draw failed", error);
      }
      if (!drawn?.ok) failed = "draw";
    }
    // A plain note that is not tied on the canvas cannot be found again: the block this run made goes out again.
    const takenBack = failed && made ? await takeBack(parts.roam, noteUid, planned.ops) : false;
    return { noteUid, made, present: planned.present, writes: planned.ops.length + (made ? 1 : 0), failed, takenBack, drawn };
  }).catch((error) => {
    console.warn("[plexus] margin link write failed", error);
    env.toast("Could not write the link to the graph", { kind: "error" });
    return null;
  });
  if (!held) return null;
  if (held.value.message) { env.toast(held.value.message); return null; }
  const { noteUid, made, present, writes, failed, takenBack, drawn } = held.value;
  if (failed) {
    const what = failed === "write" ? "Could not write the link to the graph" : "The drawing could not be changed";
    if (!made) env.toast(failed === "write" ? what : "Linked in the graph, but the drawing was not changed. Run Draw links from the graph", { kind: "error" });
    else if (takenBack) env.toast(`${what}. Nothing was linked`, { kind: "error" });
    else env.toast(`${what}. Nothing was linked, but the new note block under Notes could not be taken out`, { kind: "error" });
    return null;
  }
  for (const p of picks) remember(p.label);
  const extra = present ? ` (${present} already in the graph)` : "";
  env.toast(`Linked the note to ${plural(picks.length, "highlight")}${extra}`);
  return { noteUid, writes, drawn: drawn.drawn, arrows: drawn.arrowIds, made: !!made };
}

// Deletes a note block this run made, with the link blocks it wrote under it, only while the block holds nothing else.
// True when the block is gone (or never landed).
async function takeBack(roam, noteUid, ops) {
  const ours = new Set(ops.filter((o) => o.op === "create").map((o) => o.uid));
  let tree;
  try { tree = roam.noteTree(noteUid); } catch { return false; }
  if (!tree) return true;
  const foreign = (node) => (node.children ?? []).some((c) => !ours.has(c.uid) || foreign(c));
  if (foreign(tree)) return false;
  try {
    await roam.run([{ op: "delete", uid: noteUid }]);
    return true;
  } catch (error) {
    console.warn("[plexus] margin note take-back failed", error);
    return false;
  }
}

// Arrows for the links in the graph that the drawing does not show yet. No graph write.
export async function drawLinks(env, deps = {}) {
  const ed = env.need();
  if (!ed) return null;
  const parts = partsOf(env, deps);
  const all = env.all(ed.app);
  const live = all.filter((el) => el && !el.isDeleted);
  const tied = noteElements(all);
  const selection = env.selected(ed.app, { groups: true, boundText: false });
  const picked = new Map();
  for (const el of selection) {
    for (const [uid, els] of tied) if (els.some((e) => e.id === el.id)) picked.set(uid, [...(picked.get(uid) ?? []), el]);
  }
  const notes = picked.size ? picked : new Map([...tied].map(([uid, els]) => [uid, [els[0]]]));
  if (!notes.size) { env.toast("No notes tied to blocks on this drawing"); return null; }
  const passThrough = parts.roam.passThrough();
  const anchors = new Map();
  for (const el of live) {
    const hl = anchorOf(el);
    if (hl && !anchors.has(hl.uid)) anchors.set(hl.uid, el);
  }
  const clipEls = live.filter(isClip);
  let clipData = null;
  const clipWith = (uid) => {
    clipData ??= clipsOf(env, parts, all, clipEls).clips;
    return clipData.find((c) => c.paint.some((p) => !p.kind && p.uid === uid))?.el ?? null;
  };
  const jobs = [];
  let away = 0;
  let read = 0;
  for (const [uid, els] of notes) {
    if (read >= NOTE_CAP) break;
    read += 1;
    const tree = parts.roam.noteTree(uid);
    if (!tree || isPinBlock(tree)) continue;
    const links = readLinks(tree, { passThrough });
    const plain = plainLinks(links);
    for (const link of links) {
      const anchor = anchors.get(link.target);
      const clip = anchor ? clipForAnchor(all, anchor) : clipWith(link.target);
      const blockEl = clip ? null : (tied.get(link.target) ?? []).find((e) => !els.some((n) => n.id === e.id));
      if (!clip && !blockEl) { away += 1; continue; }
      const which = { quote: link.quote ?? null, plain: plain.has(link) };
      for (const noteEl of els) jobs.push({ noteId: noteEl.id, note: uid, target: link.target, label: link.label, ...which, ...(clip ? { clipId: clip.id } : { targetId: blockEl.id }) });
    }
  }
  const clipsUsed = clipData ?? [];
  const fromAnchors = [...new Set(jobs.filter((j) => j.clipId && !clipsUsed.some((c) => c.el.id === j.clipId)).map((j) => j.clipId))];
  const extraClips = fromAnchors.length ? clipsOf(env, parts, all, live.filter((el) => fromAnchors.includes(el.id))).clips : [];
  const drawn = jobs.length ? drawJobs(env, ed, "Draw links from the graph", { jobs, clips: [...clipsUsed, ...extraClips] }) : { ok: true, drawn: 0, skipped: { present: 0, room: 0 }, arrowIds: [] };
  if (!drawn.ok) return null;
  const bits = [`Drew ${plural(drawn.drawn, "link")}`];
  if (drawn.skipped.present) bits.push(`${drawn.skipped.present} already drawn`);
  if (drawn.skipped.room) bits.push(`${drawn.skipped.room} with no room for an arrow`);
  if (away) bits.push(`${away} not on this drawing`);
  if (read >= NOTE_CAP && notes.size > NOTE_CAP) bits.push(`first ${NOTE_CAP} notes only`);
  env.toast(bits.join(", "));
  return { drawn: drawn.drawn, present: drawn.skipped.present, away, arrows: drawn.arrowIds };
}

// The link a margin arrow stands for, read from the graph now (note, target, label and quote; linkForArrow says what an arrow
// saved without a quote matches): { tree, link, plain } or { message }. plain: the note's plainLinks before any change.
function linkOfArrow(parts, margin, passThrough) {
  const tree = parts.roam.noteTree(margin.note);
  if (!tree) return { message: "The note's block is gone" };
  const links = readLinks(tree, { passThrough });
  const link = linkForArrow(margin, links);
  return link ? { tree, link, plain: plainLinks(links) } : { tree, message: GONE_LINK };
}

export async function relabelLink(env, deps = {}) {
  const ed = env.need();
  if (!ed) return null;
  const parts = partsOf(env, deps);
  const all = env.all(ed.app);
  const hit = selectedMarginArrow(all, env.selected(ed.app, { groups: true, boundText: true }));
  if (!hit) { env.toast("Select one margin arrow first"); return null; }
  const values = await env.form({ title: "Relabel margin link", submitLabel: "Relabel", fields: [{ key: "label", label: "Label", type: "text", value: hit.margin.label }] });
  if (!values) return null;
  const passThrough = parts.roam.passThrough();
  const check = checkLabel(String(values.label ?? ""), { passThrough });
  if (!check.ok) { env.toast(labelMessage(values.label, check.reason)); return null; }
  if (check.label === hit.margin.label) { env.toast("Nothing to change"); return null; }
  const held = await locked(env, parts, ed, async () => {
    const found = linkOfArrow(parts, hit.margin, passThrough);
    if (!found.link) return { message: found.message };
    const plan = planRelabel(found.tree, found.link, check.label, { newUid: () => parts.roam.generateUid(), passThrough });
    if (!plan.ok) return { message: plan.reason === "sub-content" ? SUB_CONTENT : isLabelFail(plan.reason) ? labelMessage(check.label, plan.reason) : `Not relabelled: ${planReason(plan.reason)}` };
    await parts.roam.run(plan.ops);
    return { writes: plan.ops.length, link: found.link, plain: found.plain };
  }).catch((error) => {
    console.warn("[plexus] margin relabel failed", error);
    env.toast("Could not write the label to the graph", { kind: "error" });
    return null;
  });
  if (!held) return null;
  if (held.value.message) { env.toast(held.value.message); return null; }
  remember(check.label);
  // Every arrow of that link on the drawing changes with it, and its record names the link's quote from now on.
  const { link, plain } = held.value;
  const quote = link.quote ?? null;
  const ok = env.apply(ed, "Relabel margin link", (current) => {
    const ofLink = current.filter((el) => {
      const m = marginOf(el);
      return el.id === hit.arrow.id || (!!m && m.note === hit.margin.note && arrowMatches(m, link, plain));
    });
    const patches = new Map();
    for (const arrow of ofLink) for (const [k, v] of relabelPatches(current, arrow, check.label, env.measure, { quote })) patches.set(k, v);
    return replaceById(current, patches);
  }, { select: [hit.arrow.id] });
  env.toast(ok === false ? `Relabelled in the graph as “${check.label}”, but the arrow was not changed` : `Relabelled as “${check.label}”`);
  return { writes: held.value.writes };
}

export async function unlinkLink(env, deps = {}) {
  const ed = env.need();
  if (!ed) return null;
  const parts = partsOf(env, deps);
  const all = env.all(ed.app);
  const hit = selectedMarginArrow(all, env.selected(ed.app, { groups: true, boundText: true }));
  if (!hit) { env.toast("Select one margin arrow first"); return null; }
  const passThrough = parts.roam.passThrough();
  const held = await locked(env, parts, ed, async () => {
    const found = linkOfArrow(parts, hit.margin, passThrough);
    if (!found.link) return { gone: found.message };
    const plan = planUnlink(found.tree, found.link);
    if (!plan.ok) return { message: plan.reason === "sub-content" ? SUB_CONTENT : `Not unlinked: ${planReason(plan.reason)}` };
    await parts.roam.run(plan.ops);
    return { writes: plan.ops.length };
  }).catch((error) => {
    console.warn("[plexus] margin unlink failed", error);
    env.toast("Could not remove the link from the graph", { kind: "error" });
    return null;
  });
  if (!held) return null;
  if (held.value.message) { env.toast(held.value.message); return null; }
  const ok = env.apply(ed, "Unlink margin link", (current) => replaceById(current, removeArrowPatches(current, current.find((el) => el.id === hit.arrow.id) ?? hit.arrow)));
  if (held.value.gone) env.toast(ok === false ? held.value.gone : "The link was not in the graph any more; removed the arrow");
  else env.toast(ok === false ? "Unlinked in the graph, but the arrow is still on the drawing" : "Unlinked");
  return { writes: held.value.writes ?? 0 };
}

const linkable = (el) => isClip(el) || isAnchor(el);

export function commands(env, deps = {}) {
  return [
    {
      id: "link",
      label: "Link note to highlights",
      keywords: ["margin", "note", "annotate", "highlight", "clipping", "label", "connect", "pdf"],
      when: { min: 1, match: linkable },
      hint: "Links the selected note to highlights in clippings",
      interactive: true,
      run: () => linkNote(env, deps),
    },
    {
      id: "draw",
      label: "Draw links from the graph",
      keywords: ["margin", "note", "highlight", "links", "arrows", "sync", "graph"],
      when: "any",
      hint: "Draws the note links the graph has and the drawing lacks",
      run: () => drawLinks(env, deps),
    },
    {
      id: "relabel",
      label: "Relabel margin link",
      keywords: ["margin", "note", "highlight", "label", "rename"],
      when: { min: 1, types: ["arrow"], match: (el) => !!marginOf(el) },
      hint: "Changes the label of a note link in the graph",
      interactive: true,
      run: () => relabelLink(env, deps),
    },
    {
      id: "unlink",
      label: "Unlink margin link",
      keywords: ["margin", "note", "highlight", "remove", "delete", "link"],
      when: { min: 1, types: ["arrow"], match: (el) => !!marginOf(el) },
      hint: "Removes a note link from the graph and the drawing",
      run: () => unlinkLink(env, deps),
    },
  ];
}
