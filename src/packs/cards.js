// Cards pack: notes behind shapes, text to block, selection to a new drawing. Pure logic lives in src/model/card-tools.js.
// These commands write to the graph, each one only on an explicit run and only blocks they create themselves.
import { replaceById } from "../model/elements.js";
import { embedLabel } from "../model/embeds.js";
import { canCarry, linkPatches, targetsOf } from "../model/link-tools.js";
import {
  NOTES_TITLE, TEXT_CAP, blockPlan, boundsOf, cardToPage, cleanTitle, cloneSelection, drawingCard, filesFor, firstNote,
  freeTexts, imagesWithoutUpload, isBlockCard, nestable, nestCard, nestedDeletable, noteRows, notesBlockOf, noteLabel,
  removeSelection, replaceWithNested, safeBlockString, textsToCards, withInnerArrows,
} from "../model/card-tools.js";
import { createNestedWriter } from "../host/nested-write.js";
import { lockName, withLock } from "../host/locks.js";
import { rawText } from "../model/raw-text.js";
import { openEmbedPicker } from "../view/embed-picker.js";

const BLOCK_UID = /^[A-Za-z0-9_-]{9}$/;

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

  // Moves one note of this drawing to a page of its own. Returns the page title, or null when nothing moved.
  const moveNote = async (ed, uid) => {
    const info = host.blockInfo?.(uid);
    const notes = notesBlockOf(childrenOf(ed.drawingUid));
    if (!info || !notes || info.parentUid !== notes.uid) {
      env.toast(`Only blocks under ${NOTES_TITLE} of this drawing can move`);
      return null;
    }
    const values = await env.form({
      title: "Move note to its own page",
      submitLabel: "Move",
      fields: [{ key: "title", label: "Page title", type: "text", value: cleanTitle(info.string) || "Note", hint: "An existing page gets the note at its end" }],
    });
    if (!values) return null;
    const title = cleanTitle(values.title);
    if (!title) { env.toast("Enter a page title"); return null; }
    const pageUid = await host.ensurePage(title);
    await env.api.data.block.move({ location: { "parent-uid": pageUid, order: "last" }, block: { uid } });
    return title;
  };

  const noteToPage = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const shapes = shapesOf(ed);
    if (!shapes) return;
    const hit = firstNote(env.all(ed.app), shapes);
    if (!hit) return env.toast("This shape has no note yet");
    const title = await moveNote(ed, hit.uid);
    if (title) env.toast(`Moved the note to [[${title}]]`);
  });

  const cardToOwnPage = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    const cards = env.selected(ed.app).filter((el) => isBlockCard(el) && !el.locked);
    if (!cards.length) return env.toast("Select a block card first");
    const hit = firstNote(env.all(ed.app), cards);
    if (!hit) return env.toast("This card has no block");
    const title = await moveNote(ed, hit.uid);
    if (!title) return;
    const patched = cardToPage(hit.el, title);
    if (patched) env.apply(ed, "Card to its own page", (current) => replaceById(current, new Map(current.filter((el) => el.id === patched.id).map((el) => [el.id, cardToPage(el, title) ?? el]))), { select: [patched.id] });
    env.toast(`Moved the block to [[${title}]]`);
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
    await host.deleteBlock(uid);
    env.toast("Deleted the new drawing");
  });

  // Puts the shapes into a new drawing block that is written directly, and leaves a live nested card in their place, in
  // one undo step of the parent. Writing the child comes first: when it fails the parent is not touched.
  const nestSelection = async (ed, selection) => {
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
    const first = picked.find((el) => el.type === "text") ?? null;
    const label = (first && embedLabel(first.originalText ?? first.text)) || shapes(picked.length);
    const card = nestCard(made.uid, label, area);
    const ids = new Set(picked.map((el) => el.id));
    const ok = env.apply(ed, "Replace with nested drawing", (current) => replaceWithNested(current, ids, card).next, { select: [card[0].id] });
    if (ok === false) {
      await discard();
      return env.toast("Could not change this drawing. Nothing was changed", { kind: "error" });
    }
    env.toast(`Replaced ${shapes(picked.length)} with a nested drawing${where(ed)}. Undo brings the shapes back; the new drawing stays`, {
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
    const values = await env.form({
      title: "Selection to new drawing",
      submitLabel: "Create drawing",
      fields: [
        { key: "nest", label: "Replace with nested drawing", type: "checkbox", value: prev.nest ?? true, hint: "Moves the shapes into the new drawing and shows it live here" },
        { key: "leave", label: "Leave a link card here", type: "checkbox", value: prev.leave ?? true, hint: "When not replacing" },
        { key: "keep", label: "Keep the originals", type: "checkbox", value: prev.keep ?? true, hint: "When not replacing" },
      ],
    });
    if (!values) return;
    last.set("drawing", { nest: !!values.nest, leave: !!values.leave, keep: !!values.keep });
    if (values.nest) return nestSelection(ed, selection);
    const info = host.blockInfo?.(ed.drawingUid);
    if (!info?.parentUid) return env.toast("Could not find where to put the drawing", { kind: "error" });
    const args = { parentUid: info.parentUid, order: info.order + 1 };
    const pub = env.plexus?.();
    const made = pub?.create ? await pub.create(args) : await host.createDrawing(args);
    if (!made?.uid) return env.toast("Could not create the drawing", { kind: "error" });
    const area = boundsOf(picked);
    const files = ed.app.files ?? ed.app.getFiles?.() ?? {};
    const copy = cloneSelection(picked, { newId: env.newId, dx: -area.x, dy: -area.y });
    staged.set(made.uid, {
      elements: copy.elements, files: filesFor(picked, files), count: picked.length,
      sourceUid: ed.drawingUid, removeIds: values.keep ? [] : picked.filter((el) => !el.locked).map((el) => el.id),
    });
    const first = picked.find((el) => el.type === "text") ?? null;
    const label = (first && embedLabel(first.originalText ?? first.text)) || shapes(picked.length);
    const card = values.leave ? drawingCard(made.uid, label, area) : null;
    if (card) env.apply(ed, "Selection to new drawing", (current) => [...current, ...card], { select: [card[0].id] });
    env.toast(`Created a drawing${where(ed)}. Open it to ${values.keep ? "copy" : "move"} ${shapes(picked.length)} there`);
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
