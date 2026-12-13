// Cards pack: notes behind shapes, text to block, selection to a new drawing. Pure logic lives in src/model/card-tools.js.
// These commands write to the graph, each one only on an explicit run and only blocks they create themselves.
import { bump, replaceById } from "../model/elements.js";
import { embedLabel, makeEmbedAnchor, parseEmbedRef } from "../model/embeds.js";
import { CARD_PRESETS, DEFAULT_CARD_PRESET, applyOrderRewrite, cardFrame, cardPresetSize, nextSlideSlot, planOrders } from "../model/frames.js";
import { canCarry, linkPatches, targetsOf } from "../model/link-tools.js";
import {
  NOTES_TITLE, TEXT_CAP, blockPlan, boundsOf, cardToPage, cleanTitle, cloneSelection, drawingCard, filesFor, firstNote,
  freeTexts, imagesWithoutUpload, isBlockCard, nestable, nestCard, nestedDeletable, noteRows, notesBlockOf, noteLabel,
  noteUidOf, parseBackTemplate, removeSelection, replaceWithNested, safeBlockString, textsToCards, withInnerArrows,
  writeBackTemplate,
} from "../model/card-tools.js";
import { isInternalChild } from "../model/flip-draw.js";
import { createNestedWriter } from "../host/nested-write.js";
import { lockName, withLock } from "../host/locks.js";
import { rawText } from "../model/raw-text.js";
import { openEmbedPicker } from "../view/embed-picker.js";
import { controllerFor as mdControllerFor } from "./mdimage.js";

const BLOCK_UID = /^[A-Za-z0-9_-]{9}$/;
const ALIAS_REF = /^\[[^\]]*\]\(\(\(([A-Za-z0-9_-]{9})\)\)\)$/;
const isFrameEl = (el) => !!el && !el.isDeleted && (el.type === "frame" || el.type === "magicframe");

// Every block uid one element stands for on its own: its link (plain or alias), its embed card, its markdown image,
// the text bound to it. Bound text answers nothing for itself: its container is asked instead.
export function blockUidsOf(elements, el) {
  const out = new Set();
  if (!el || el.isDeleted || (el.type === "text" && el.containerId)) return out;
  const add = (uid) => { if (typeof uid === "string" && BLOCK_UID.test(uid)) out.add(uid); };
  add(noteUidOf(elements, el));
  const embed = parseEmbedRef(el.customData?.plexus?.embed);
  if (embed?.kind === "block") add(embed.uid);
  add(el.customData?.plexusMd?.uid);
  add(ALIAS_REF.exec(String(el.link ?? "").trim())?.[1]);
  return out;
}

// Why a nested drawing must not be deleted for its content: a non-empty Notes block, or any block that is not one of
// the drawing's own Plexus children (Name::, roam/meta::, {{[[plexus-*]]}}). Null when only those are left.
export function nestedContentReason(children, childrenOf) {
  for (const c of Array.isArray(children) ? children : []) {
    if (!c) continue;
    if (String(c.string ?? "").trim() === NOTES_TITLE) {
      if ((childrenOf(c.uid) ?? []).length) return "This drawing has notes under it. Move or delete the notes in the outline first";
      continue;
    }
    if (isInternalChild(c.string)) continue;
    return "This drawing has blocks under it. Move or delete them in the outline first";
  }
  return null;
}

export const id = "cards";
export const group = "Cards";

const last = new Map();
// The selections "Selection to new drawing" set aside, one entry per new drawing: targetUid to
// { elements, files, count, sourceUid, removeIds }. Memory only.
const staged = new Map();
// Source drawings that still hold shapes already placed elsewhere: sourceUid to { ids: Set, count }. They are removed
// the next time that drawing opens, never before, so a failed or skipped move leaves a copy and not a loss.
const pendingRemoval = new Map();

const shapes = (n) => `${n} ${n === 1 ? "shape" : "shapes"}`;
const COPY_CAP = 200;

// CMD-089: patches that point shapes at `newUid` where they pointed at `oldUid`: their ((link)) or [alias](((link))),
// and the embed of a block card. Map of id -> new element.
export function relinkPatches(elements, ids, oldUid, newUid) {
  const want = new Set(ids);
  const out = new Map();
  const swap = (text) => (typeof text === "string" ? text.split(`((${oldUid}))`).join(`((${newUid}))`) : text);
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.locked || !want.has(el.id)) continue;
    const patch = {};
    const link = swap(el.link);
    if (link !== el.link) patch.link = link;
    const plexus = el.customData?.plexus;
    if (plexus && typeof plexus.embed === "string") {
      const embed = swap(plexus.embed);
      if (embed !== plexus.embed) patch.customData = { ...el.customData, plexus: { ...plexus, embed } };
    }
    if (Object.keys(patch).length) out.set(el.id, bump(el, patch));
  }
  return out;
}

// Puts one staged entry into the open drawing. True when the shapes went in.
function placeEntry(env, ed, entry) {
  const area = boundsOf(entry.elements);
  const c = env.center(ed.app);
  const dx = (Number.isFinite(c?.x) ? c.x : 0) - area.width / 2;
  const dy = (Number.isFinite(c?.y) ? c.y : 0) - area.height / 2;
  const copy = cloneSelection(entry.elements, { newId: env.newId, dx, dy });
  if (entry.files.length) env.addFiles(ed, entry.files);
  return env.insert(ed, "Place staged selection", copy.elements) !== false;
}

// Placed into its own target: the entry is done, and the originals wait for the source to open again.
function finishEntry(targetUid, entry) {
  staged.delete(targetUid);
  if (!entry.removeIds?.length || !entry.sourceUid) return;
  const waiting = pendingRemoval.get(entry.sourceUid) ?? { ids: new Set(), count: 0 };
  for (const id of entry.removeIds) waiting.ids.add(id);
  waiting.count += entry.removeIds.length;
  pendingRemoval.set(entry.sourceUid, waiting);
}

// Runs fn once the editor's scene has loaded (isLoading false), polling for up to 5 s. False from fn's caller side
// means it never ran. Stops when the editor is gone or another drawing became the active one.
function whenLoaded(env, ed, fn, onGiveUp) {
  const win = env.win;
  const set = win?.setTimeout ? win.setTimeout.bind(win) : setTimeout;
  const same = () => (typeof env.editor !== "function" ? true : env.editor()?.app === ed.app);
  const wait = (left) => {
    if (!same()) return;
    if (ed.app?.state?.isLoading !== true) return fn();
    if (left <= 0) return onGiveUp?.();
    set(() => wait(left - 1), 50);
  };
  wait(100);
}

// Size of a back-of-note embed card: 360×200, taller for a long note and wider for a long heading, capped.
export function backCardSize(heading, rows = []) {
  const lines = (Array.isArray(rows) ? rows.length : 0) + 1;
  const longest = Math.max(String(heading ?? "").length, ...(Array.isArray(rows) ? rows : []).map((r) => String(r?.text ?? "").length + 2 * (r?.depth ?? 0)));
  const width = Math.min(560, Math.max(360, Math.round(longest * 8.5) + 40));
  const height = Math.min(600, Math.max(200, 40 + lines * 24));
  return { width, height };
}

export function commands(env, deps = {}) {
  const host = env.host;
  const writer = deps.writer ?? createNestedWriter({ api: env.api, host });
  const where = (ed) => {
    let title = null;
    try { title = host?.blockInfo?.(ed.drawingUid)?.pageTitle ?? null; } catch { title = null; }
    return title ? ` on ${title}` : "";
  };
  const guarded = (fn) => async (...args) => {
    try { return await fn(...args); } catch (error) {
      console.warn("[plexus] cards command failed", error);
      env.toast("Could not write to the graph", { kind: "error" });
      return undefined;
    }
  };
  const childrenOf = (uid) => { try { return host.pullBlock(uid)?.children ?? []; } catch { return []; } };

  // The `Notes` block of the drawing, created once, under the drawing lock.
  const ensureNotes = async (ed) => {
    const res = await withLock(lockName(host.graphName?.() ?? "", ed.drawingUid), async () => {
      const found = notesBlockOf(childrenOf(ed.drawingUid));
      if (found) return found.uid;
      return host.createBlock({ parentUid: ed.drawingUid, order: "last", string: NOTES_TITLE });
    });
    if (!res.acquired) throw new Error("could not lock the drawing");
    return res.value;
  };

  const shapesOf = (ed) => {
    const found = targetsOf(env.all(ed.app), env.selected(ed.app));
    if (!found.targets.length) {
      env.toast(found.locked ? "Those shapes are locked" : "Select a shape first");
      return null;
    }
    return found.targets;
  };

  const openBlock = async (uid, sidebar) => {
    if (env.scripted?.()) return env.toast("Would open the note");
    try { await host.openBlock(uid, { sidebar }); } catch (error) {
      console.warn("[plexus] open note failed", error);
      env.toast("Could not open the note", { kind: "error" });
    }
  };

  const linkAll = (ed, label, shapes, uid) => {
    const ids = shapes.map((el) => el.id);
    return env.apply(ed, label, (current) => replaceById(current, linkPatches(current, ids, `((${uid}))`)), { select: ids });
  };

  const openNote = (sidebar) => () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = shapesOf(ed);
    if (!shapes) return;
    const hit = firstNote(env.all(ed.app), shapes);
    if (!hit) return env.toast("This shape has no note yet");
    return openBlock(hit.uid, sidebar);
  };

  const addNote = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = shapesOf(ed);
    if (!shapes) return;
    const hit = firstNote(env.all(ed.app), shapes);
    if (hit) return openBlock(hit.uid, true);
    const values = await env.form({
      title: "Add note behind shape",
      submitLabel: "Add note",
      fields: [{ key: "text", label: "Note", type: "textarea", value: "", hint: "Leave empty to type it in the sidebar" }],
    });
    if (!values) return;
    const text = safeBlockString(values.text);
    const notesUid = await ensureNotes(ed);
    const uid = await host.createBlock({ parentUid: notesUid, order: "last", string: text });
    const tpl = parseBackTemplate(env.settings?.()?.cardBackTemplate);
    if (tpl.length) await writeBackTemplate((args) => host.createBlock(args), uid, tpl);
    const ok = linkAll(ed, "Add note behind shape", shapes, uid);
    if (ok === false) return env.toast(`Note created under ${NOTES_TITLE}${where(ed)}, but the shape was not linked`);
    if (!text) return openBlock(uid, true);
    env.toast(`Note added under ${NOTES_TITLE}${where(ed)}`);
  });

  const pickNote = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = shapesOf(ed);
    if (!shapes) return;
    const notes = notesBlockOf(childrenOf(ed.drawingUid));
    const rows = notes ? noteRows(childrenOf(notes.uid)) : [];
    if (!rows.length) return env.toast("No notes yet. Use Add note behind shape first");
    const chosen = await env.pick({ title: "Notes of this drawing", items: rows });
    if (!chosen) return;
    const ok = linkAll(ed, "Link note to shape", shapes, chosen.id);
    if (ok !== false) env.toast(`Linked to “${chosen.label}”`);
  });

  // Any block in the graph, found by search, becomes the back of the selected shapes. Several shapes on several drawings
  // can share one back this way.
  const pickAnyBlock = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = shapesOf(ed);
    if (!shapes) return;
    const open = typeof env.pickBlock === "function" ? env.pickBlock : openEmbedPicker;
    const chosen = await new Promise((resolve) => {
      let done = false;
      const finish = (value) => { if (!done) { done = true; resolve(value); } };
      let rect = { left: 100, top: 100, width: 0 };
      try { rect = ed.el?.getBoundingClientRect?.() ?? rect; } catch { /* keep default */ }
      const anchorRect = { left: rect.left + Math.max(0, (rect.width - 400) / 2), top: rect.top + 80, bottom: rect.top + 80 };
      try {
        const handle = open({
          doc: env.doc, api: env.api, anchorRect, zIndex: 0, blocksOnly: true,
          title: "Pick any block", placeholder: "Search blocks or paste ((uid))",
          onPick: (got) => finish(got?.kind === "block" && BLOCK_UID.test(got.uid ?? "") ? { uid: got.uid, title: got.title ?? "" } : null),
          onClose: ({ picked } = {}) => { if (!picked) finish(null); },
        });
        if (!handle) finish(null);
      } catch (error) {
        console.warn("[plexus] pick block failed", error);
        finish(null);
      }
    });
    if (!chosen) return;
    const ok = linkAll(ed, "Link block to shape", shapes, chosen.uid);
    if (ok !== false) env.toast(chosen.title ? `Linked to “${noteLabel(chosen.title)}”` : "Linked to the block");
  });

  // True when `uid` is the drawing block or one of the blocks above it (moving it would carry the drawing along).
  const holdsDrawing = (ed, uid) => {
    let at = ed.drawingUid;
    for (let i = 0; at && i < 64; i++) {
      if (at === uid) return true;
      try { at = host.blockInfo?.(at)?.parentUid ?? null; } catch { at = null; }
    }
    return false;
  };

  // Copies a block and its children (COPY_CAP blocks at most) to the end of `parentUid`. Returns the new block's uid.
  const copyTree = async (uid, parentUid) => {
    let left = COPY_CAP;
    const one = async (from, under) => {
      const block = host.pullBlock(from);
      if (!block || left <= 0) return null;
      left--;
      const made = await host.createBlock({ parentUid: under, order: "last", string: block.string ?? "" });
      for (const child of block.children ?? []) {
        if (left <= 0) break;
        await one(child.uid, made);
      }
      return made;
    };
    return one(uid, parentUid);
  };

  // Puts one block on a page of its own. A note under this drawing's Notes moves. Any other block (a back shared from
  // another page, an embedded block) asks first: copy it to the page and link the shape to the copy (the default, so
  // nothing leaves its page by surprise), or move it. Returns { title, uid, copied } or null when nothing happened.
  const moveNote = async (ed, uid, { what = "note" } = {}) => {
    const info = host.blockInfo?.(uid);
    if (!info) { env.toast("That block was not found"); return null; }
    if (uid === ed.drawingUid) { env.toast("That is the drawing itself"); return null; }
    const notes = notesBlockOf(childrenOf(ed.drawingUid));
    const own = !!notes && info.parentUid === notes.uid;
    const fields = [{ key: "title", label: "Page title", type: "text", value: cleanTitle(info.string) || "Note", hint: own ? "An existing page gets the note at its end" : "An existing page gets the block at its end" }];
    if (!own) {
      fields.push({
        key: "how", label: "This block is not one of this drawing's notes", type: "radio", value: "copy",
        hint: info.pageTitle ? `It lives on ${info.pageTitle}` : undefined,
        options: [
          { value: "copy", label: "Copy it to the page and link the shape to the copy" },
          { value: "move", label: "Move it (it leaves where it is now)" },
        ],
      });
    }
    const values = await env.form({
      title: own ? "Move note to its own page" : `Put this ${what} on its own page`,
      submitLabel: own ? "Move" : "Go",
      fields,
    });
    if (!values) return null;
    const title = cleanTitle(values.title);
    if (!title) { env.toast("Enter a page title"); return null; }
    const copy = !own && values.how !== "move";
    if (!own && !copy && holdsDrawing(ed, uid)) { env.toast("That block holds this drawing. Copy it instead"); return null; }
    const pageUid = await host.ensurePage(title);
    if (copy) {
      const made = await copyTree(uid, pageUid);
      if (!made) { env.toast("Could not copy the block", { kind: "error" }); return null; }
      return { title, uid: made, copied: true };
    }
    await env.api.data.block.move({ location: { "parent-uid": pageUid, order: "last" }, block: { uid } });
    return { title, uid, copied: false };
  };

  const noteToPage = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = shapesOf(ed);
    if (!shapes) return;
    const hit = firstNote(env.all(ed.app), shapes);
    if (!hit) return env.toast("This shape has no note yet");
    const done = await moveNote(ed, hit.uid);
    if (!done) return;
    if (!done.copied) return env.toast(`Moved the note to [[${done.title}]]`);
    const ids = shapes.filter((el) => noteUidOf(env.all(ed.app), el) === hit.uid).map((el) => el.id);
    const ok = env.apply(ed, "Link shape to the copy", (current) => replaceById(current, relinkPatches(current, ids, hit.uid, done.uid)), { select: ids });
    env.toast(ok === false ? `Copied the block to [[${done.title}]], but the shape still points at the original` : `Copied the block to [[${done.title}]] and linked the shape to the copy`);
  });

  const cardToOwnPage = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const cards = env.selected(ed.app).filter((el) => isBlockCard(el) && !el.locked);
    if (!cards.length) return env.toast("Select a block card first");
    const hit = firstNote(env.all(ed.app), cards);
    if (!hit) return env.toast("This card has no block");
    const done = await moveNote(ed, hit.uid, { what: "block" });
    if (!done) return;
    const { title } = done;
    const patched = cardToPage(hit.el, title);
    if (patched) env.apply(ed, "Card to its own page", (current) => replaceById(current, new Map(current.filter((el) => el.id === patched.id).map((el) => [el.id, cardToPage(el, title) ?? el]))), { select: [patched.id] });
    env.toast(done.copied ? `Copied the block to [[${title}]]; the original stays where it was` : `Moved the block to [[${title}]]`);
  });

  const textToBlock = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const texts = freeTexts(env.selected(ed.app));
    if (!texts.length) return env.toast("Select a text element first");
    if (texts.length > TEXT_CAP) return env.toast(`Select at most ${TEXT_CAP} texts`);
    const prev = last.get("text") ?? {};
    const values = await env.form({
      title: "Text to block",
      submitLabel: "Create blocks",
      fields: [
        { key: "dest", label: "Put the blocks", type: "select", value: prev.dest ?? "notes", options: [{ value: "notes", label: `Under ${NOTES_TITLE} of this drawing` }, { value: "page", label: "On a page" }] },
        { key: "page", label: "Page title", type: "text", value: prev.page ?? "", hint: "Used when the blocks go on a page" },
        { key: "split", label: "Split lines into child blocks", type: "checkbox", value: !!prev.split },
      ],
    });
    if (!values) return;
    last.set("text", { dest: values.dest, page: values.page, split: !!values.split });
    let parentUid;
    let place;
    if (values.dest === "page") {
      const title = cleanTitle(values.page);
      if (!title) return env.toast("Enter a page title");
      parentUid = await host.ensurePage(title);
      place = `[[${title}]]`;
    } else {
      parentUid = await ensureNotes(ed);
      place = `${NOTES_TITLE}${where(ed)}`;
    }
    const jobs = [];
    for (const el of texts) {
      const plan = blockPlan(rawText(el), !!values.split);
      const uid = await host.createBlock({ parentUid, order: "last", string: plan.string });
      for (const line of plan.children) await host.createBlock({ parentUid: uid, order: "last", string: line });
      jobs.push({ id: el.id, ref: `((${uid}))`, label: embedLabel(plan.string) || noteLabel(plan.string) });
    }
    const made = textsToCards(env.all(ed.app), jobs);
    const ok = env.apply(ed, "Text to block", (current) => textsToCards(current, jobs).next, { select: made.cards });
    env.toast(ok === false ? `Created ${jobs.length} ${jobs.length === 1 ? "block" : "blocks"} in ${place}, but the drawing was not changed` : `Created ${jobs.length} ${jobs.length === 1 ? "block" : "blocks"} in ${place}`);
  });

  // The new drawing's block count that still points at it, for the "Delete the new drawing" action.
  const refCountOf = (uid) => {
    try {
      const raw = env.api.data.pull("[{:block/_refs [:block/uid]}]", [":block/uid", uid]);
      const refs = raw?.[":block/_refs"];
      return Array.isArray(refs) ? refs.length : refs ? 1 : 0;
    } catch { return 0; }
  };

  // Deletes the new drawing block, only while nothing shows or names it. Never touches anything else.
  const deleteNested = guarded(async (uid, drawingUid) => {
    const open = env.editor?.();
    let elements = [];
    if (open?.drawingUid === drawingUid) elements = env.all(open.app);
    else { try { elements = host.drawing?.(drawingUid)?.elements ?? []; } catch { elements = []; } }
    const check = nestedDeletable(uid, elements, refCountOf(uid));
    if (!check.ok) return env.toast(`${check.reason}. Delete the drawing from the outline once nothing uses it`);
    // Notes moved here by Deconstruct (or typed since) belong to the user: the drawing then stays.
    const content = nestedContentReason(childrenOf(uid), childrenOf);
    if (content) return env.toast(content);
    await host.deleteBlock(uid);
    env.toast("Deleted the new drawing");
  });

  // Notes directly under this drawing's `Notes` block that the moving shapes stand for (link, alias link, embed card,
  // markdown image, bound text), in shape order. Shapes left on this drawing may still link them: block uids survive a move.
  const linkedNotesIn = (drawingUid, all, picked) => {
    const notes = notesBlockOf(childrenOf(drawingUid));
    if (!notes) return [];
    const childSet = new Set(childrenOf(notes.uid).map((c) => c.uid));
    if (!childSet.size) return [];
    const out = [];
    for (const el of picked) for (const uid of blockUidsOf(all, el)) if (childSet.has(uid) && !out.includes(uid)) out.push(uid);
    return out;
  };

  // Puts the shapes into a new drawing block that is written directly, and leaves a live nested card in their place, in
  // one undo step of the parent. Writing the child comes first: when it fails the parent is not touched.
  const nestSelection = async (ed, selection, { name = "", moveNotes = false, linkedNotes = [] } = {}) => {
    const picked = nestable(env.all(ed.app), selection);
    if (!picked.length) return env.toast("Those shapes are locked");
    if (imagesWithoutUpload(picked).length) return env.toast("Upload the pictures first, or turn off Replace with nested drawing");
    const info = host.blockInfo?.(ed.drawingUid);
    if (!info?.parentUid) return env.toast("Could not find where to put the drawing", { kind: "error" });
    const args = { parentUid: info.parentUid, order: info.order + 1 };
    const pub = env.plexus?.();
    const made = pub?.create ? await pub.create(args) : await host.createDrawing(args);
    if (!made?.uid) return env.toast("Could not create the drawing", { kind: "error" });
    const discard = async () => { try { await host.deleteBlock(made.uid); } catch (error) { console.warn("[plexus] nested cleanup failed", error); } };
    const area = boundsOf(picked);
    const copy = cloneSelection(picked, { newId: env.newId, dx: -area.x, dy: -area.y });
    let parentState = {};
    try { parentState = host.drawing?.(ed.drawingUid)?.appState ?? {}; } catch { parentState = {}; }
    try {
      await writer.write(made.uid, {
        elements: copy.elements,
        appState: { viewBackgroundColor: parentState.viewBackgroundColor ?? "#ffffff", gridSize: null },
        parentUid: ed.drawingUid,
      });
    } catch (error) {
      console.warn("[plexus] nested drawing write failed", error);
      await discard();
      return env.toast("Could not write the new drawing. Nothing was changed", { kind: "error" });
    }
    const cardName = cleanTitle(name);
    const first = picked.find((el) => el.type === "text") ?? null;
    const label = cardName || (first && embedLabel(first.originalText ?? first.text)) || shapes(picked.length);
    const card = nestCard(made.uid, label, area);
    const ids = new Set(picked.map((el) => el.id));
    const ok = env.apply(ed, "Replace with nested drawing", (current) => replaceWithNested(current, ids, card).next, { select: [card[0].id] });
    if (ok === false) {
      await discard();
      return env.toast("Could not change this drawing. Nothing was changed", { kind: "error" });
    }
    if (cardName && typeof host.createBlock === "function") {
      try { await host.createBlock({ parentUid: made.uid, order: 0, string: `Name:: ${cardName}` }); } catch (error) { console.warn("[plexus] nested Name:: failed", error); }
    }
    let movedCount = 0;
    let moveFailed = false;
    // Only notes still sitting directly under this drawing's Notes block move: one moved or deleted meanwhile is left alone.
    const parentNotes = moveNotes ? notesBlockOf(childrenOf(ed.drawingUid)) : null;
    const stillHere = parentNotes ? new Set(childrenOf(parentNotes.uid).map((c) => c.uid)) : new Set();
    const moving = linkedNotes.filter((uid) => stillHere.has(uid));
    if (moving.length && typeof host.createBlock === "function" && typeof env.api?.data?.block?.move === "function") {
      try {
        const childNotesUid = await host.createBlock({ parentUid: made.uid, order: "last", string: NOTES_TITLE });
        if (!childNotesUid) throw new Error("no Notes block");
        for (const uid of moving) {
          await env.api.data.block.move({ location: { "parent-uid": childNotesUid, order: "last" }, block: { uid } });
          movedCount++;
        }
      } catch (error) {
        moveFailed = true;
        console.warn("[plexus] nested move notes failed", error);
      }
    }
    const left = moveFailed ? moving.length - movedCount : 0;
    const movedNote = (movedCount ? ` and moved ${movedCount} ${movedCount === 1 ? "note" : "notes"}` : "")
      + (left ? `; ${left} ${left === 1 ? "note" : "notes"} could not move and stay under ${NOTES_TITLE} here` : "");
    env.toast(`Replaced ${shapes(picked.length)} with a nested drawing${where(ed)}${movedNote}. Undo brings the shapes back; the new drawing stays`, {
      ms: 10000,
      action: { label: "Delete the new drawing", run: () => { void deleteNested(made.uid, ed.drawingUid); } },
    });
  };

  const selectionToDrawing = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const selection = env.selected(ed.app);
    if (!selection.length) return env.toast("Select shapes first");
    const picked = withInnerArrows(env.all(ed.app), selection);
    const prev = last.get("drawing") ?? {};
    const first = picked.find((el) => el.type === "text") ?? null;
    const suggestedName = first ? cleanTitle(first.originalText ?? first.text).slice(0, 80) : "";
    const all = env.all(ed.app);
    const linkedNotes = linkedNotesIn(ed.drawingUid, all, nestable(all, selection));
    const fields = [
      { key: "name", label: "Card name", type: "text", value: suggestedName, hint: "Optional Name:: stored on the new drawing" },
      { key: "nest", label: "Replace with nested drawing", type: "checkbox", value: prev.nest ?? true, hint: "Moves the shapes into the new drawing and shows it live here" },
      ...(linkedNotes.length ? [{ key: "moveNotes", label: `Move ${linkedNotes.length} linked ${linkedNotes.length === 1 ? "note" : "notes"} to the new card`, type: "checkbox", value: prev.moveNotes ?? true, hint: "Moves shape backs from this drawing's Notes to the new card" }] : []),
      { key: "leave", label: "Leave a link card here", type: "checkbox", value: prev.leave ?? true, hint: "When not replacing" },
      { key: "keep", label: "Keep the originals", type: "checkbox", value: prev.keep ?? true, hint: "When not replacing" },
    ];
    const values = await env.form({
      title: "Selection to new drawing",
      submitLabel: "Create drawing",
      fields,
    });
    if (!values) return;
    last.set("drawing", { nest: !!values.nest, moveNotes: values.moveNotes !== undefined ? !!values.moveNotes : prev.moveNotes, leave: !!values.leave, keep: !!values.keep });
    if (values.nest) return nestSelection(ed, selection, { name: values.name, moveNotes: !!values.moveNotes, linkedNotes });
    const info = host.blockInfo?.(ed.drawingUid);
    if (!info?.parentUid) return env.toast("Could not find where to put the drawing", { kind: "error" });
    const args = { parentUid: info.parentUid, order: info.order + 1 };
    const pub = env.plexus?.();
    const made = pub?.create ? await pub.create(args) : await host.createDrawing(args);
    if (!made?.uid) return env.toast("Could not create the drawing", { kind: "error" });
    const cardName = cleanTitle(values.name);
    if (cardName && typeof host.createBlock === "function") {
      try { await host.createBlock({ parentUid: made.uid, order: 0, string: `Name:: ${cardName}` }); } catch (error) { console.warn("[plexus] drawing Name:: failed", error); }
    }
    const area = boundsOf(picked);
    const files = ed.app.files ?? ed.app.getFiles?.() ?? {};
    const copy = cloneSelection(picked, { newId: env.newId, dx: -area.x, dy: -area.y });
    staged.set(made.uid, {
      elements: copy.elements, files: filesFor(picked, files), count: picked.length,
      sourceUid: ed.drawingUid, removeIds: values.keep ? [] : picked.filter((el) => !el.locked).map((el) => el.id),
    });
    const label = cardName || (first && embedLabel(first.originalText ?? first.text)) || shapes(picked.length);
    const card = values.leave ? drawingCard(made.uid, label, area) : null;
    if (card) env.apply(ed, "Selection to new drawing", (current) => [...current, ...card], { select: [card[0].id] });
    env.toast(`Created a drawing${where(ed)}. Open it to ${values.keep ? "copy" : "move"} ${shapes(picked.length)} there`);
  });

  // Back-on-the-front card: creates a block under the drawing's `Notes` (optionally seeded with body/template) and
  // places it on the canvas either as a live embed card or as an annotatable markdown image.
  const backCard = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const prev = last.get("backCard") ?? {};
    const values = await env.form({
      title: "Add back-of-note card",
      submitLabel: "Add card",
      fields: [
        { key: "title", label: "Card heading", type: "text", value: "", hint: `First line of the new block under ${NOTES_TITLE}` },
        { key: "body", label: "Notes", type: "textarea", value: "", hint: "Optional child lines (blank uses Card back template)" },
        {
          key: "as",
          label: "Place as",
          type: "select",
          value: prev.as ?? "embed",
          options: [
            { value: "embed", label: "Live embed card" },
            { value: "mdimage", label: "Markdown image (annotate on top)" },
          ],
        },
      ],
    });
    if (!values) return;
    const as = values.as === "mdimage" ? "mdimage" : "embed";
    last.set("backCard", { as });
    const heading = safeBlockString(values.title).split("\n")[0].trim() || "Note";
    const notesUid = await ensureNotes(ed);
    const uid = await host.createBlock({ parentUid: notesUid, order: "last", string: heading });
    if (!uid) return env.toast("Could not write the note", { kind: "error" });
    const bodyLines = parseBackTemplate(values.body);
    const seed = bodyLines.length ? bodyLines : parseBackTemplate(env.settings?.()?.cardBackTemplate);
    if (seed.length) await writeBackTemplate((args) => host.createBlock(args), uid, seed);
    const kept = `The note stays under ${NOTES_TITLE}${where(ed)}`;
    if (as === "mdimage") {
      let ok = false;
      try { ok = await mdControllerFor(env).insertUid(ed, uid, { label: "Add back-of-note card", quiet: true }); }
      catch (error) { console.warn("[plexus] back card image failed", error); ok = false; }
      env.toast(ok ? `Added markdown card under ${NOTES_TITLE}${where(ed)}` : `Could not place the markdown image. ${kept}`, ok ? undefined : { kind: "error" });
      return;
    }
    const size = backCardSize(heading, seed);
    const c = env.center(ed.app);
    const els = makeEmbedAnchor({
      ref: `((${uid}))`,
      label: embedLabel(heading) || "Note",
      x: Math.round((Number.isFinite(c?.x) ? c.x : 0) - size.width / 2),
      y: Math.round((Number.isFinite(c?.y) ? c.y : 0) - size.height / 2),
      width: size.width,
      height: size.height,
      idPrefix: "plexus-embed-",
    });
    const ok = env.insert(ed, "Add back-of-note card", els);
    env.toast(ok !== false ? `Added card under ${NOTES_TITLE}${where(ed)}` : `Could not place the card. ${kept}`, ok !== false ? undefined : { kind: "error" });
  });

  // Standard LEGO / index-card frame (1x1, 2x1, 1x2, 2x2) centred in the viewport.
  const addCardFrame = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const prev = last.get("cardFrame") ?? {};
    const options = Object.entries(CARD_PRESETS).map(([k, s]) => ({ value: k, label: `${k} (${s.width}×${s.height})` }));
    const hasFrames = env.all(ed.app).some(isFrameEl);
    const fields = [
      { key: "preset", label: "Card size", type: "select", value: cardPresetSize(prev.preset) ? prev.preset : DEFAULT_CARD_PRESET, options },
      { key: "name", label: "Card title", type: "text", value: "", hint: "Optional name shown above the frame" },
    ];
    if (hasFrames) {
      fields.push({
        key: "place", label: "Place", type: "select", value: prev.place === "center" ? "center" : "next",
        options: [{ value: "next", label: "Beside existing frames" }, { value: "center", label: "Viewport centre" }],
      });
    }
    const values = await env.form({ title: "Add card frame", submitLabel: "Add frame", fields });
    if (!values) return;
    const preset = cardPresetSize(values.preset) ? values.preset : DEFAULT_CARD_PRESET;
    const place = values.place === "next" ? "next" : "center";
    last.set("cardFrame", { preset, ...(hasFrames ? { place } : { place: prev.place }) });
    const size = cardPresetSize(preset);
    const name = cleanTitle(values.name) || null;
    const id = env.newId();
    const spot = (current) => {
      const slot = place === "next" ? nextSlideSlot(current) : null;
      if (slot) return { x: Math.round(slot.x), y: Math.round(slot.y) };
      const c = env.center(ed.app);
      return {
        x: Math.round((Number.isFinite(c?.x) ? c.x : 0) - size.width / 2),
        y: Math.round((Number.isFinite(c?.y) ? c.y : 0) - size.height / 2),
      };
    };
    const now = env.all(ed.app);
    const plan = planOrders(now, 1);
    let ok;
    if (!plan.rewrite.size) {
      const frame = cardFrame({ preset, ...spot(now), order: plan.orders[0], name, id });
      if (!frame) return;
      ok = env.insert(ed, "Add card frame", [frame]);
    } else {
      // Frames without an order get numbered first, so the new card presents after them.
      ok = env.apply(ed, "Add card frame", (current) => {
        const p = planOrders(current, 1);
        const frame = cardFrame({ preset, ...spot(current), order: p.orders[0], name, id });
        return frame ? [...applyOrderRewrite(current, p.rewrite), frame] : current;
      }, { select: [id] });
    }
    env.toast(ok !== false ? `Added ${preset} card frame` : "Could not add the card frame", ok !== false ? undefined : { kind: "error" });
  });

  const placeStaged = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    let key = ed.drawingUid;
    let entry = staged.get(key);
    if (!entry) {
      if (!staged.size) return env.toast("Nothing staged. Run Selection to new drawing first");
      if (staged.size > 1) return env.toast(`${staged.size} drawings have shapes waiting. Open one of them and run Place staged selection`);
      [key, entry] = [...staged][0];
    }
    if (placeEntry(env, ed, entry) && ed.drawingUid === key) finishEntry(key, entry);
  });

  return [
    { id: "addNote", label: "Add note behind shape…", keywords: ["back", "flip", "child block", "notes"], when: { min: 1, match: canCarry }, hint: "Adds a block under Notes and links the shape to it", run: addNote },
    { id: "openNote", label: "Open note behind shape", keywords: ["flip", "back", "sidebar", "image"], when: { min: 1 }, hint: "Opens the linked block in the sidebar", run: openNote(true) },
    { id: "openNoteMain", label: "Open note in main window", keywords: ["flip", "back", "navigate"], when: { min: 1 }, hint: "Opens the linked block in the main window", run: openNote(false) },
    { id: "pickNote", label: "Pick note…", keywords: ["choose", "link", "notes"], when: { min: 1, match: canCarry }, hint: "Links the shape to a block under Notes", run: pickNote },
    { id: "pickAnyBlock", label: "Pick any block…", keywords: ["choose", "link", "back", "share", "search"], when: { min: 1 }, hint: "Links the shape to any block, so shapes can share one back", run: pickAnyBlock },
    { id: "noteToPage", label: "Move note to its own page…", keywords: ["page", "promote"], when: { min: 1 }, hint: "Moves the note block to a page; references keep working", run: noteToPage },
    { id: "textToBlock", label: "Text to block…", keywords: ["page", "convert", "text"], when: { min: 1, types: ["text"] }, hint: "Turns text into blocks and leaves a card in its place", run: textToBlock },
    { id: "cardToPage", label: "Card to its own page…", keywords: ["block card", "page", "promote"], when: { min: 1, match: isBlockCard }, hint: "Moves the card's note block to a page", run: cardToOwnPage },
    { id: "selectionToDrawing", label: "Selection to new drawing…", keywords: ["move", "copy", "split", "deconstruct"], when: { min: 1 }, hint: "Moves the shapes into a new drawing shown live here", run: selectionToDrawing },
    { id: "placeStaged", label: "Place staged selection", keywords: ["paste", "new drawing"], when: "any", hint: "Puts the set-aside shapes into the open drawing", run: placeStaged },
    { id: "backCard", label: "Add back-of-note card…", keywords: ["back", "front", "notes", "card", "markdown", "image", "annotate"], when: "any", hint: "Adds a note under Notes and puts it on the canvas", run: backCard },
    { id: "cardFrame", label: "Add card frame…", keywords: ["lego", "shipping", "container", "forcing", "postcard", "index", "size"], when: "any", hint: "Adds an index-card frame (1×1, 2×1, 1×2, or 2×2)", run: addCardFrame },
  ];
}

export function setup(env) {
  const off = env.onEditorOpen?.((ed) => {
    const uid = ed?.drawingUid;
    if (!uid || !ed.app) return;
    const entry = staged.get(uid);
    if (entry) {
      whenLoaded(env, ed, () => {
        const current = staged.get(uid);
        if (current !== entry) return;
        if (placeEntry(env, ed, entry)) {
          finishEntry(uid, entry);
          env.toast(`Placed ${shapes(entry.count)}`);
        } else env.toast(`Run Place staged selection to add ${shapes(entry.count)}`);
      }, () => env.toast(`Run Place staged selection to add ${shapes(entry.count)}`));
    }
    const waiting = pendingRemoval.get(uid);
    if (waiting) {
      whenLoaded(env, ed, () => {
        if (pendingRemoval.get(uid) !== waiting) return;
        const gone = env.all(ed.app).filter((el) => waiting.ids.has(el.id) && !el.isDeleted && !el.locked);
        if (!gone.length) { pendingRemoval.delete(uid); return; }
        const ids = new Set(gone.map((el) => el.id));
        const ok = env.apply(ed, "Move selection to the other drawing", (current) => removeSelection(current, current.filter((el) => ids.has(el.id) && !el.isDeleted && !el.locked)));
        if (ok === false) return;
        pendingRemoval.delete(uid);
        env.toast(`Moved ${shapes(gone.length)} to the other drawing`);
      });
    }
  });
  return () => {
    try { off?.(); } catch { /* already gone */ }
    staged.clear();
    pendingRemoval.clear();
  };
}
