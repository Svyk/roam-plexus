// What the Slides tab needs from the host, built from the pack env: the decks stored on the drawing block, speaker notes under a
// frame's region block, slide thumbnails, reordering, fitting a frame to the screen shape and presenting a deck.
// The tab itself is src/view/slides-panel.js; this file is the only place it meets Roam.
import { unitIds } from "../model/frame-tools.js";
import { isMarker, fitPatchesToRatio } from "../model/marker-tools.js";
import { serializeRegion } from "../model/region.js";
import { replaceById } from "../model/elements.js";
import { cleanName, moveInList, planDeck, readDrawingDecks, stepsOf } from "../model/slide-decks.js";
import { notesRegionFor, planNotes } from "../model/slide-notes.js";
import { frameMembers } from "../model/slides.js";
import { moveSlide } from "../model/slide-steps.js";
import { execute } from "../packs/options.js";

const warn = (what, error) => console.warn(`[plexus] slides ${what} failed`, error);

// deps for createSlidesTab. present({ deck, from }) starts a presentation (the pack owns it).
export function createPanelDeps(env, { present }) {
  const edOf = () => env.editor();
  // Decks the drawing holds, as the tab last saw them, while writes are still on their way to the graph.
  let optimistic = null;
  let writes = 0;
  let chain = Promise.resolve();

  const readGraph = (ed) => {
    try { return readDrawingDecks((u) => env.host.pullBlock(u), ed.drawingUid); } catch (error) { warn("decks read", error); return { children: [], metaChildren: null, metaUid: null, decks: [] }; }
  };
  const decks = () => {
    const ed = edOf();
    if (!ed) return [];
    if (writes > 0 && optimistic?.uid === ed.drawingUid) return optimistic.list;
    return readGraph(ed).decks;
  };

  const saveDeck = (deck, name) => {
    const ed = edOf();
    if (!ed) return Promise.resolve(false);
    const uid = ed.drawingUid;
    const key = String(name ?? "").trim().toLowerCase();
    const before = decks();
    const cleaned = deck ? cleanName(deck.name) : "";
    if (deck && !cleaned) { env.toast("Give the deck a name with letters or digits"); return Promise.resolve(false); }
    if (deck && before.some((d) => d.name.toLowerCase() === cleaned.toLowerCase() && d.name.toLowerCase() !== key)) {
      env.toast("A deck with that name exists");
      return Promise.resolve(false);
    }
    const kept = before.filter((d) => d.name.toLowerCase() !== key);
    const at = before.findIndex((d) => d.name.toLowerCase() === key);
    const next = deck ? [...kept.slice(0, at < 0 ? kept.length : at), { uid: before[at]?.uid ?? null, name: cleaned, aspect: deck.aspect, ids: deck.ids }, ...kept.slice(at < 0 ? kept.length : at)] : kept;
    optimistic = { uid, list: next };
    writes += 1;
    const run = async () => {
      const state = readGraph(ed);
      const plan = planDeck(state, deck, name);
      if (plan.action === "refuse") { env.toast(plan.reason, { kind: "error" }); return false; }
      const steps = stepsOf(plan);
      if (!steps.length) return true;
      await execute(env, uid, steps);
      return true;
    };
    const result = chain.then(run).catch((error) => {
      warn("deck save", error);
      env.toast("Could not save the deck", { kind: "error" });
      return false;
    }).finally(() => { writes -= 1; if (writes <= 0) { writes = 0; optimistic = null; } });
    chain = result.then(() => undefined, () => undefined);
    return result;
  };

  // Moves one slide. All slides: the slide order of the drawing, one undo step. A deck: its id list in the graph.
  const move = (deckName, id, to) => {
    const ed = edOf();
    if (!ed) return false;
    if (!deckName) {
      if (!moveSlide(env.all(ed.app), id, to).size) return false;
      return env.apply(ed, "Reorder slides", (current) => replaceById(current, moveSlide(current, id, to)), { select: [id] }) !== false;
    }
    const deck = decks().find((d) => d.name === deckName);
    if (!deck) return false;
    const ids = moveInList(deck.ids, id, to);
    if (ids === deck.ids) return false;
    saveDeck({ ...deck, ids }, deck.name);
    return true;
  };

  const fit = (id, aspect) => {
    const ed = edOf();
    if (!ed) return false;
    const target = env.live(ed.app).find((el) => el.id === id);
    if (!target) return false;
    if (!fitPatchesToRatio(env.all(ed.app), [target], aspect, "grow").size) { env.toast("Already that shape"); return false; }
    return env.apply(ed, "Fit frame to screen", (current) => replaceById(current, fitPatchesToRatio(current, current.filter((el) => el.id === id), aspect, "grow")), { select: [id] }) !== false;
  };

  const thumb = async (row) => {
    const ed = edOf();
    const scene = ed ? env.plexus?.()?.scene?.(ed.drawingUid) : null;
    if (!scene?.exportSvg) return null;
    const all = env.all(ed.app);
    const frame = env.live(ed.app).find((el) => el.id === row.id);
    if (!frame) return null;
    // A marker never exports: its thumbnail is what lies inside it.
    const ids = isMarker(frame) ? frameMembers(all, frame.id).map((el) => el.id) : [frame.id, ...unitIds(all, frame)];
    if (!ids.length) return null;
    const svg = await scene.exportSvg(ids);
    return typeof svg === "string" && svg ? new env.win.Blob([svg], { type: "image/svg+xml" }) : null;
  };

  // ----- speaker notes: the child blocks of a frame's region block (src/model/slide-notes.js) -----
  const regionFor = (ed, frameId) => {
    const regions = env.host?.regionsOf?.(ed.drawingUid) ?? [];
    return notesRegionFor(regions, frameId, (uid) => env.host.pullBlock?.(uid)?.children?.length || 0);
  };
  const noteKids = (regionUid) => (env.host?.pullBlock?.(regionUid)?.children ?? []).map((c) => ({
    uid: c.uid, string: c.string, hasChildren: (env.host.pullBlock?.(c.uid)?.children?.length || 0) > 0,
  }));
  const notes = {
    read(frameId) {
      const ed = edOf();
      if (!ed || !env.host) return null;
      try {
        const region = regionFor(ed, frameId);
        return region ? { children: noteKids(region.uid) } : { children: [] };
      } catch (error) { warn("notes read", error); return null; }
    },
    async write(frameId, text) {
      const ed = edOf();
      if (!ed || !env.host) return false;
      try {
        let region = regionFor(ed, frameId);
        const kids = region ? noteKids(region.uid) : [];
        const plan = planNotes(kids, text);
        if (plan.refused) { env.toast(plan.refused); return false; }
        if (!plan.steps.length) return true;
        let regionUid = region?.uid ?? null;
        if (!regionUid) {
          const frame = env.live(ed.app).find((el) => el.id === frameId);
          regionUid = await env.host.createRegion(ed.drawingUid, serializeRegion({ kind: "cframe", drawingUid: ed.drawingUid, frameId, caption: String(frame?.name ?? "").trim() }));
        }
        for (const step of plan.steps) {
          if (step.action === "create") await env.host.createBlock({ parentUid: regionUid, order: "last", string: step.string });
          else if (step.action === "update") await env.api.data.block.update({ block: { uid: step.uid, string: step.string } });
          else if (step.action === "delete") await env.host.deleteBlock(step.uid);
        }
        return true;
      } catch (error) {
        warn("notes write", error);
        env.toast("Could not save the notes", { kind: "error" });
        return false;
      }
    },
  };

  const ask = async (title, label, value) => {
    const values = await env.form({ title, submitLabel: "Save", fields: [{ key: "name", type: "text", label, value: value ?? "" }] });
    return values ? String(values.name ?? "") : null;
  };

  return {
    doc: env.doc,
    editor: edOf,
    elements: (ed) => env.all(ed.app),
    onScene: (ed, cb) => {
      const off = ed?.app?.onChangeEmitter?.on?.(cb);
      return typeof off === "function" ? off : null;
    },
    decks, saveDeck, move, fit, thumb, notes, ask, present,
    write: (label, next, opts) => {
      const ed = edOf();
      return ed ? env.apply(ed, label, next, opts) : false;
    },
    select: (ids) => { const ed = edOf(); if (ed) env.select(ed, ids); },
    reveal: (ids) => {
      const ed = edOf();
      const target = ed ? env.live(ed.app).find((el) => el.id === ids[0]) : null;
      if (target) { try { ed.app.scrollToContent?.(target, { animate: true }); } catch (error) { warn("reveal", error); } }
    },
    focusCanvas: () => { const el = edOf()?.el; if (!el?.focus) return false; el.focus(); return true; },
  };
}
