// Study mode: steps through the fronts that have a back, one at a time. Each front is zoomed to with its back hidden;
// Space turns it over. A bar at the bottom of the canvas shows where you are. Writes nothing to the drawing or the graph.
// Everything outside is injected: editor() -> { app, el }, flip() -> { flipSelection(), layer }, listen, select.
import { animateTo, animateView } from "../host/camera.js";
import { captureView } from "../host/canvas-prefs.js";
import { MINIMAP_MOVE_EVENT } from "./minimap.js";
import { barText, isTextTarget, shuffled, studyBarBottom, studyKey } from "../model/flip-study.js";

const STUDY_ZOOM_MAX = 1.5;
const OBSTACLES = ".plexus-portal.plexus-toolbar, .plexus-portal.plexus-minimap, .layer-ui__wrapper__footer";

export function createFlipStudy({
  doc, editor, flip, toast = () => {}, motion = () => true, listen, select, rnd = Math.random, zIndex = () => 1000,
} = {}) {
  let run = null;

  const live = (app, id) => (app?.getSceneElementsIncludingDeleted?.() ?? []).find((el) => el && el.id === id && !el.isDeleted) ?? null;

  // The bar stands above the toolbar, the minimap and the Excalidraw footer it would overlap. Read on start, on each card
  // and on resize, never per frame.
  const placeBar = () => {
    const bar = run?.bar;
    if (!bar?.style) return;
    try {
      const box = run.canvas?.getBoundingClientRect?.();
      if (!box) return;
      const rects = [];
      for (const node of Array.from(doc.querySelectorAll?.(OBSTACLES) ?? [])) {
        if (node === bar || bar.contains?.(node)) continue;
        const r = node.getBoundingClientRect?.();
        if (r) rects.push({ left: r.left, top: r.top, right: r.right ?? r.left + r.width, bottom: r.bottom ?? r.top + r.height });
      }
      const width = Number(bar.getBoundingClientRect?.().width) || 0;
      bar.style.bottom = `${Math.round(studyBarBottom({ left: box.left, top: box.top, right: box.right ?? box.left + box.width, bottom: box.bottom ?? box.top + box.height }, width, rects))}px`;
    } catch { /* the bar keeps its default place */ }
  };

  const paint = () => {
    if (!run) return;
    if (run.text) run.text.textContent = run.cards.length ? barText(run.index, run.cards.length) : "";
    if (run.shuffleBtn) run.shuffleBtn.setAttribute("aria-pressed", run.shuffle ? "true" : "false");
    placeBar();
  };

  const flippedNow = (id) => !!flip()?.layer?.isFlipped?.(id);

  async function backCurrent() {
    const card = run?.cards[run.index];
    if (!card || !run.mine.has(card.id)) return;
    run.mine.delete(card.id);
    try { if (flippedNow(card.id)) await flip()?.layer?.flipBack?.(card.id); } catch (error) { console.warn("[plexus] study flip back failed", error); }
  }

  async function show(index) {
    if (!run) return;
    const token = ++run.token;
    await backCurrent();
    if (!run || token !== run.token) return;
    const ed = editor();
    if (!ed?.app || ed.app !== run.app) return stop();
    // Skip a front that was deleted since the run began.
    let i = index;
    const n = run.cards.length;
    for (let tries = 0; tries < n && !live(ed.app, run.cards[i].id); tries += 1) i = (i + (run.dir || 1) + n) % n;
    const card = run.cards[i];
    const el = live(ed.app, card.id);
    if (!el) return stop();
    run.index = i;
    // A front the person already turned over starts the card face up again.
    try { if (flippedNow(card.id)) await flip()?.layer?.flipBack?.(card.id); } catch { /* the layer is gone */ }
    select?.(ed, [card.id]);
    paint();
    const w = Math.abs(Number(el.width) || 0);
    const h = Math.abs(Number(el.height) || 0);
    await animateTo(ed.app, [el.x, el.y, el.x + w, el.y + h], { maxZoom: STUDY_ZOOM_MAX, animate: motion(), doc });
  }

  function step(delta) {
    if (!run || !run.cards.length) return;
    run.dir = delta < 0 ? -1 : 1;
    const n = run.cards.length;
    return show((run.index + delta + n) % n);
  }

  function turn() {
    if (!run) return;
    const card = run.cards[run.index];
    const ed = editor();
    const api = flip();
    if (!card || !ed?.app || !api) return;
    if (api.layer?.isFlipped?.(card.id)) {
      run.mine.delete(card.id);
      return api.layer.flipBack(card.id);
    }
    select?.(ed, [card.id]);
    run.mine.add(card.id);
    api.flipSelection();
  }

  function stop() {
    const current = run;
    if (!current) return;
    run = null;
    current.token += 1;
    try { current.off?.(); } catch { /* already gone */ }
    try { current.offResize?.(); } catch { /* already gone */ }
    try { current.offPlace?.(); } catch { /* already gone */ }
    try { current.bar?.remove?.(); } catch { /* already gone */ }
    const layer = flip()?.layer;
    for (const id of current.mine) { try { if (layer?.isFlipped?.(id)) void layer.flipBack(id); } catch { /* gone */ } }
    const ed = editor();
    if (ed?.app && ed.app === current.app) {
      if (current.before) { try { animateView(ed.app, current.before, { animate: false, doc }); } catch (error) { console.warn("[plexus] study restore view failed", error); } }
      select?.(ed, current.selected);
    }
  }

  function onKey(event) {
    if (!run) return;
    const action = studyKey(event, { typing: isTextTarget(doc.activeElement) || isTextTarget(event?.target) });
    if (!action) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (action === "stop") stop();
    else if (action === "flip") turn();
    else void step(action === "next" ? 1 : -1);
  }

  function makeBar(host) {
    const bar = doc.createElement("div");
    bar.className = "plexus-study-bar";
    bar.setAttribute("role", "status");
    if (bar.style) bar.style.zIndex = String(zIndex());
    const text = doc.createElement("span");
    text.className = "plexus-study-text";
    const shuffleBtn = doc.createElement("button");
    shuffleBtn.className = "plexus-study-btn";
    shuffleBtn.textContent = "Shuffle";
    shuffleBtn.setAttribute("type", "button");
    shuffleBtn.addEventListener("click", () => toggleShuffle());
    const stopBtn = doc.createElement("button");
    stopBtn.className = "plexus-study-btn";
    stopBtn.textContent = "Stop";
    stopBtn.setAttribute("type", "button");
    stopBtn.addEventListener("click", () => stop());
    bar.append(text, shuffleBtn, stopBtn);
    host.append(bar);
    return { bar, text, shuffleBtn };
  }

  function toggleShuffle() {
    if (!run) return;
    run.shuffle = !run.shuffle;
    const current = run.cards[run.index];
    run.cards = run.shuffle ? shuffled(run.ordered, rnd) : [...run.ordered];
    run.index = Math.max(0, run.cards.findIndex((c) => c.id === current?.id));
    paint();
  }

  // cards: the deck from studyDeck. Resolves true when a run began.
  async function start(cards, { shuffle = false } = {}) {
    if (run) stop();
    const ed = editor();
    if (!ed?.app || !ed.el || !cards?.length) return false;
    const view = (() => { try { return captureView(ed.app); } catch { return null; } })();
    const ids = (() => { try { return Object.keys(ed.app.state?.selectedElementIds ?? {}).filter((k) => ed.app.state.selectedElementIds[k]); } catch { return []; } })();
    const parts = makeBar(ed.el);
    run = {
      app: ed.app, ordered: [...cards], cards: shuffle ? shuffled(cards, rnd) : [...cards], index: 0, dir: 1, token: 0,
      shuffle, mine: new Set(), before: view && Number.isFinite(view.zoom) ? { scrollX: view.scrollX, scrollY: view.scrollY, zoom: view.zoom } : null,
      selected: ids, ...parts, off: null,
    };
    run.canvas = ed.el;
    const win = doc.defaultView;
    if (typeof win?.addEventListener === "function") {
      win.addEventListener("resize", placeBar);
      run.offResize = () => win.removeEventListener?.("resize", placeBar);
    }
    // The minimap moves, and the properties panel opens or closes after a click or a key: place the bar again.
    const onPanel = () => {
      const again = () => { if (run) placeBar(); };
      if (typeof win?.requestAnimationFrame === "function") win.requestAnimationFrame(again);
      else again();
    };
    const outer = ed.el.closest?.(".excalidraw") ?? ed.el;
    doc.addEventListener?.(MINIMAP_MOVE_EVENT, placeBar);
    outer.addEventListener?.("pointerup", onPanel, true);
    outer.addEventListener?.("keyup", onPanel, true);
    run.offPlace = () => {
      doc.removeEventListener?.(MINIMAP_MOVE_EVENT, placeBar);
      outer.removeEventListener?.("pointerup", onPanel, true);
      outer.removeEventListener?.("keyup", onPanel, true);
    };
    run.off = listen ? listen(doc, "keydown", onKey, true) : null;
    await show(0);
    return true;
  }

  return { start, stop, step, turn, toggleShuffle, active: () => !!run, current: () => (run ? run.cards[run.index] ?? null : null), dispose: stop };
}
