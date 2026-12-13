import { NOTES_TITLE, notesBlockOf, parseBackTemplate, writeBackTemplate } from "./model/card-tools.js";
import { replaceById } from "./model/elements.js";
import { FLIP_ALL_CAP, flipUnits, nearestFirst } from "./model/flip-card.js";
import { canCarry, linkPatches } from "./model/link-tools.js";
import { isDrawingString } from "./model/nesting.js";
import { lockName, withLock } from "./host/locks.js";

// Flip a shape or an embedded card in place. The view is src/view/flip-layer.js (getLayer); this decides what flips and
// makes the note behind a shape that has none. Flip state is the layer's memory only, nothing is saved for it.
export function createFlipCardActions({ doc, native, host, api = globalThis.roamAlphaAPI, toaster, guard, getLayer = () => null, getBackTemplate = () => "", withLockFn = withLock } = {}) {
  const making = new Set();
  const pull = (uid) => { try { return host?.pullBlock?.(uid) ?? null; } catch { return null; } };
  const toast = (message, opts) => { try { toaster?.show?.(message, opts); } catch { /* ignore */ } };

  // A back must never draw the drawing inside itself: the drawing block itself, a block above this drawing, or a raw
  // drawing block rendered as note/children. A nested drawing card (kind "drawing") is safe because the layer renders
  // only that nested drawing's Notes child, never the drawing block itself.
  function unsafeBack(drawingUid, uid, kind = "note") {
    if (!uid) return false;
    if (uid === drawingUid) return true;
    if (kind !== "drawing") {
      try { if (isDrawingString(host.pullBlock(uid)?.string)) return true; } catch { return false; }
    }
    if (!drawingUid) return false;
    try {
      const raw = api.data.pull("[{:block/parents [:block/uid]}]", [":block/uid", drawingUid]);
      return (raw?.[":block/parents"] || []).some((p) => p[":block/uid"] === uid);
    } catch { return false; }
  }

  async function ensureNotes(drawingUid) {
    const res = await withLockFn(lockName(host.graphName?.() ?? "", drawingUid), async () => {
      let kids = [];
      try { kids = host.pullBlock(drawingUid)?.children ?? []; } catch { kids = []; }
      const found = notesBlockOf(kids);
      if (found) return found.uid;
      return host.createBlock({ parentUid: drawingUid, order: "last", string: NOTES_TITLE });
    });
    if (!res.acquired) throw new Error("could not lock the drawing");
    return res.value;
  }

  // Makes a note for each shape that has none, links the shape to it, then turns it over. Runs after flipSelection has
  // answered, so a hotkey never waits on the graph.
  async function makeNotes(editor, layer, units) {
    const { app, drawingUid } = editor;
    try {
      const notesUid = await ensureNotes(drawingUid);
      const tpl = (() => { try { return parseBackTemplate(getBackTemplate?.()); } catch { return []; } })();
      const made = [];
      for (const unit of units) {
        const uid = await host.createBlock({ parentUid: notesUid, order: "last", string: "" });
        if (uid && tpl.length) await writeBackTemplate((args) => host.createBlock(args), uid, tpl);
        made.push({ unit, uid });
      }
      if (native.activeEditor(doc)?.app !== app) return;
      const ok = guard.guardedWrite(app, {
        drawingUid,
        label: "Flip shape",
        captureUpdate: "IMMEDIATELY",
        next: (current) => made.reduce((out, { unit, uid }) => replaceById(out, linkPatches(out, [unit.id], `((${uid}))`)), current),
      });
      if (!ok) return toast(`Note created under ${NOTES_TITLE}, but the shape was not linked`);
      for (const { unit, uid } of made) layer.flip({ id: unit.id, back: { kind: "note", uid } });
    } catch (error) {
      console.warn("[plexus] flip note failed", error);
      toast("Could not write to the graph", { kind: "error" });
    } finally {
      for (const unit of units) making.delete(unit.id);
    }
  }

  // True when the selection has something to flip (it flipped, flips back, or a reason was toasted). False only when
  // nothing in the selection can flip at all, so the caller may fall back to another gesture.
  function flipSelection() {
    const editor = native?.activeEditor?.(doc);
    if (!getLayer?.() || !editor?.app) return false;
    if (editor.app.state?.editingTextElement) return false;
    return flipIds(editor, native.selectedElementIds(editor.app));
  }

  // The dog-ear flips the one shape it sits on, whatever is selected.
  function flipElement(id) {
    const editor = native?.activeEditor?.(doc);
    if (!getLayer?.() || !editor?.app || typeof id !== "string") return false;
    return flipIds(editor, [id]);
  }

  // Turned over: the next face, and after the last face the front.
  function flipIds(editor, ids) {
    const layer = getLayer?.();
    const app = editor.app;
    const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
    const units = flipUnits(elements, ids, { pull });
    if (!units.length) return false;
    if (units.every((u) => layer.isFlipped(u.id) || making.has(u.id))) {
      for (const u of units) if (layer.isFlipped(u.id)) void (layer.advance ?? layer.flipBack)(u.id);
      return true;
    }
    const need = [];
    const skipped = { blocked: 0, none: 0, locked: 0, unsafe: 0, region: 0 };
    let flipped = 0;
    for (const unit of units) {
      if (layer.isFlipped(unit.id) || making.has(unit.id)) continue;
      const back = unit.back;
      if (!back) {
        if (unit.el.locked) skipped.locked += 1;
        else need.push(unit);
      } else if (back.kind === "region") skipped.region += 1;
      else if (back.kind === "blocked") skipped.blocked += 1;
      else if (back.kind === "none") skipped.none += 1;
      else if ((back.kind === "note" || back.kind === "children" || back.kind === "drawing") && unsafeBack(editor.drawingUid, back.uid, back.kind)) skipped.unsafe += 1;
      else if (layer.flip(unit)) flipped += 1;
    }
    if (need.length) {
      if (!editor.drawingUid) toast("Could not identify this drawing", { kind: "error" });
      else {
        for (const unit of need) making.add(unit.id);
        void makeNotes(editor, layer, need);
        flipped += need.length;
      }
    }
    if (!flipped) {
      if (skipped.locked) toast("Those shapes are locked");
      else if (skipped.region) toast("This shape links to a region");
      else if (skipped.blocked) toast("This shape already links to a page");
      else if (skipped.none) toast("This card has no back");
      else if (skipped.unsafe) toast("This block cannot flip here");
    }
    return true;
  }

  // Flips every front with a block back that is in view, the ones nearest the centre first.
  function flipAll() {
    const layer = getLayer?.();
    const editor = native?.activeEditor?.(doc);
    if (!layer || !editor?.app || typeof layer.isVisible !== "function") return false;
    const app = editor.app;
    const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
    const ids = elements.filter((el) => el && !el.isDeleted && canCarry(el) && !(el.type === "text" && el.containerId) && layer.isVisible(el)).map((el) => el.id);
    const units = flipUnits(elements, ids, { pull }).filter((u) => (u.back?.kind === "note" || u.back?.kind === "children" || u.back?.kind === "drawing")
      && !layer.isFlipped(u.id) && !making.has(u.id) && !unsafeBack(editor.drawingUid, u.back.uid, u.back.kind));
    if (!units.length) { toast("Nothing here has a back"); return true; }
    const { picked, total } = nearestFirst(units, layer.viewCentre(), FLIP_ALL_CAP);
    let done = 0;
    for (const unit of picked) if (layer.flip(unit)) done += 1;
    if (done < total) toast(`Flipped ${done} of ${total}`);
    return true;
  }

  return {
    flipSelection,
    flipElement,
    flipAll,
    flipBackAll: () => { const layer = getLayer?.(); return layer ? layer.flipAllBack() : Promise.resolve(); },
    hasFlipped: () => (getLayer?.()?.flippedIds?.().length ?? 0) > 0,
  };
}
