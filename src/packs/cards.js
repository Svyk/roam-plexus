// Cards pack: notes behind shapes, text to block, selection to a new drawing. Pure logic lives in src/model/card-tools.js.
// These commands write to the graph, each one only on an explicit run and only blocks they create themselves.
import { replaceById } from "../model/elements.js";
import { embedLabel } from "../model/embeds.js";
import { canCarry, linkPatches, targetsOf } from "../model/link-tools.js";
import {
  NOTES_TITLE, TEXT_CAP, blockPlan, boundsOf, cardToPage, cleanTitle, cloneSelection, drawingCard, filesFor, firstNote,
  freeTexts, isBlockCard, noteRows, notesBlockOf, noteLabel, removeSelection, safeBlockString, textsToCards, withInnerArrows,
} from "../model/card-tools.js";
import { lockName, withLock } from "../host/locks.js";

export const id = "cards";
export const group = "Cards";

const last = new Map();
// The selection a "Selection to new drawing" run set aside for the new drawing. Memory only.
let staged = null;

export function commands(env) {
  const host = env.host;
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
      const plan = blockPlan(el.originalText ?? el.text, !!values.split);
      const uid = await host.createBlock({ parentUid, order: "last", string: plan.string });
      for (const line of plan.children) await host.createBlock({ parentUid: uid, order: "last", string: line });
      jobs.push({ id: el.id, ref: `((${uid}))`, label: embedLabel(plan.string) || noteLabel(plan.string) });
    }
    const made = textsToCards(env.all(ed.app), jobs);
    const ok = env.apply(ed, "Text to block", (current) => textsToCards(current, jobs).next, { select: made.cards });
    env.toast(ok === false ? `Created ${jobs.length} ${jobs.length === 1 ? "block" : "blocks"} in ${place}, but the drawing was not changed` : `Created ${jobs.length} ${jobs.length === 1 ? "block" : "blocks"} in ${place}`);
  });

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
        { key: "leave", label: "Leave a link card here", type: "checkbox", value: prev.leave ?? true },
        { key: "keep", label: "Keep the originals", type: "checkbox", value: prev.keep ?? true },
      ],
    });
    if (!values) return;
    last.set("drawing", { leave: !!values.leave, keep: !!values.keep });
    const info = host.blockInfo?.(ed.drawingUid);
    if (!info?.parentUid) return env.toast("Could not find where to put the drawing", { kind: "error" });
    const args = { parentUid: info.parentUid, order: info.order + 1 };
    const pub = env.plexus?.();
    const made = pub?.create ? await pub.create(args) : await host.createDrawing(args);
    if (!made?.uid) return env.toast("Could not create the drawing", { kind: "error" });
    const area = boundsOf(picked);
    const files = ed.app.files ?? ed.app.getFiles?.() ?? {};
    const copy = cloneSelection(picked, { newId: env.newId, dx: -area.x, dy: -area.y });
    staged = { targetUid: made.uid, elements: copy.elements, files: filesFor(picked, files), count: picked.length };
    const first = picked.find((el) => el.type === "text") ?? null;
    const label = (first && embedLabel(first.originalText ?? first.text)) || `${picked.length} ${picked.length === 1 ? "shape" : "shapes"}`;
    const card = values.leave ? drawingCard(made.uid, label, area) : null;
    if (card || !values.keep) {
      const gone = new Set(picked.filter((el) => !el.locked).map((el) => el.id));
      env.apply(ed, "Selection to new drawing", (current) => {
        const base = values.keep ? current : removeSelection(current, current.filter((el) => gone.has(el.id)));
        return card ? [...base, ...card] : base;
      }, card ? { select: [card[0].id] } : {});
    }
    env.toast(`Created a drawing${where(ed)}. Open it and run Place staged selection`);
  });

  const placeStaged = guarded(async () => {
    const ed = env.need();
    if (!ed) return;
    if (!staged) return env.toast("Nothing staged. Run Selection to new drawing first");
    const area = boundsOf(staged.elements);
    const c = env.center(ed.app);
    const dx = (Number.isFinite(c?.x) ? c.x : 0) - area.width / 2;
    const dy = (Number.isFinite(c?.y) ? c.y : 0) - area.height / 2;
    const copy = cloneSelection(staged.elements, { newId: env.newId, dx, dy });
    if (staged.files.length) env.addFiles(ed, staged.files);
    const ok = env.insert(ed, "Place staged selection", copy.elements);
    if (ok !== false && ed.drawingUid === staged.targetUid) staged = null;
  });

  return [
    { id: "addNote", label: "Add note behind shape…", keywords: ["back", "flip", "child block", "notes"], when: { min: 1, match: canCarry }, hint: "Adds a block under Notes and links the shape to it", run: addNote },
    { id: "openNote", label: "Open note behind shape", keywords: ["flip", "back", "sidebar", "image"], when: { min: 1 }, hint: "Opens the linked block in the sidebar", run: openNote(true) },
    { id: "openNoteMain", label: "Open note in main window", keywords: ["flip", "back", "navigate"], when: { min: 1 }, hint: "Opens the linked block in the main window", run: openNote(false) },
    { id: "pickNote", label: "Pick note…", keywords: ["choose", "link", "notes"], when: { min: 1, match: canCarry }, hint: "Links the shape to a block under Notes", run: pickNote },
    { id: "noteToPage", label: "Move note to its own page…", keywords: ["page", "promote"], when: { min: 1 }, hint: "Moves the note block to a page; references keep working", run: noteToPage },
    { id: "textToBlock", label: "Text to block…", keywords: ["page", "convert", "text"], when: { min: 1, types: ["text"] }, hint: "Turns text into blocks and leaves a card in its place", run: textToBlock },
    { id: "cardToPage", label: "Card to its own page…", keywords: ["block card", "page", "promote"], when: { min: 1, match: isBlockCard }, hint: "Moves the card's note block to a page", run: cardToOwnPage },
    { id: "selectionToDrawing", label: "Selection to new drawing…", keywords: ["move", "copy", "split", "deconstruct"], when: { min: 1 }, hint: "Creates a drawing below this one and sets the shapes aside", run: selectionToDrawing },
    { id: "placeStaged", label: "Place staged selection", keywords: ["paste", "new drawing"], when: "any", hint: "Puts the set-aside shapes into the open drawing", run: placeStaged },
  ];
}

export function setup(env) {
  const off = env.onEditorOpen?.((ed) => {
    if (staged && ed?.drawingUid === staged.targetUid) env.toast(`Run Place staged selection to add ${staged.count} ${staged.count === 1 ? "shape" : "shapes"}`);
  });
  return () => {
    try { off?.(); } catch { /* already gone */ }
    staged = null;
  };
}
